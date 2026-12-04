import * as http from 'http';
import * as https from 'https';

export type OllamaErrorKind =
    | 'config'
    | 'connection'
    | 'timeout'
    | 'model'
    | 'http'
    | 'parse'
    | 'empty'
    | 'cancelled';

/** Error with a machine-readable kind so the UI can show a precise message. */
export class OllamaError extends Error {
    constructor(message: string, public readonly kind: OllamaErrorKind) {
        super(message);
        this.name = 'OllamaError';
    }
}

export interface OllamaOptions {
    /** e.g. http://127.0.0.1:11434 */
    baseUrl: string;
    model: string;
    timeoutMs: number;
    signal?: AbortSignal;
    /** Low temperature keeps bug fixing deterministic. */
    temperature?: number;
    /** Disable thinking tokens (e.g. Qwen3) by default for faster, predictable replies. */
    think?: boolean;
    /** Optional upper bound on generated tokens so replies stay concise without cutting off. */
    numPredict?: number;
    /** Called genuinely as response chunks arrive from Ollama. */
    onProgress?: (chunksReceived: number) => void;
}

interface OllamaGenerateChunk {
    response?: string;
    error?: string;
    done?: boolean;
}

function parseOllamaUrl(baseUrl: string): URL {
    try {
        const url = new URL(baseUrl);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            throw new Error('unsupported protocol');
        }
        return url;
    } catch {
        throw new OllamaError(
            `Invalid Ollama URL "${baseUrl}". Check the "devfix-ai.ollama.url" setting.`,
            'config'
        );
    }
}

function sendOllamaRequest(
    url: URL,
    prompt: string,
    options: OllamaOptions,
    includeThink: boolean,
    remainingMs: number
): Promise<string> {
    return new Promise((resolve, reject) => {
        if (options.signal?.aborted) {
            reject(new OllamaError('The request was cancelled.', 'cancelled'));
            return;
        }

        const modelOptions: Record<string, number> = {
            temperature: options.temperature ?? 0.2
        };

        if (typeof options.numPredict === 'number' && options.numPredict > 0) {
            modelOptions.num_predict = Math.round(options.numPredict);
        }

        const payload: Record<string, unknown> = {
            model: options.model,
            prompt,
            stream: true,
            options: modelOptions
        };

        if (includeThink) {
            payload.think = options.think ?? false;
        }

        const body = JSON.stringify(payload);
        const transport = url.protocol === 'https:' ? https : http;
        const basePath = url.pathname.replace(/\/+$/, '');

        let settled = false;
        let activeRequest: http.ClientRequest | undefined;

        const finish = (action: () => void) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', onAbort);
            action();
        };

        const timer = setTimeout(() => {
            finish(() => {
                activeRequest?.destroy();
                reject(new OllamaError(
                    `Ollama did not answer within ${Math.round(options.timeoutMs / 1000)} seconds. ` +
                    'Try a smaller file/model or raise "devfix-ai.ollama.timeoutSeconds".',
                    'timeout'
                ));
            });
        }, Math.max(50, remainingMs));

        const onAbort = () => {
            finish(() => {
                activeRequest?.destroy();
                reject(new OllamaError('The request was cancelled.', 'cancelled'));
            });
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });

        activeRequest = transport.request(
            {
                protocol: url.protocol,
                hostname: url.hostname,
                port: url.port || (url.protocol === 'https:' ? 443 : 80),
                path: `${basePath}/api/generate`,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(body)
                }
            },
            (response) => {
                const status = response.statusCode ?? 0;

                if (status < 200 || status >= 300) {
                    const errorChunks: Buffer[] = [];
                    response.on('data', (chunk: Buffer) => errorChunks.push(chunk));
                    response.on('error', (error) =>
                        finish(() => reject(new OllamaError(`Connection to Ollama was lost: ${error.message}`, 'connection')))
                    );
                    response.on('end', () => {
                        const raw = Buffer.concat(errorChunks).toString('utf8');
                        let parsed: OllamaGenerateChunk | undefined;
                        try {
                            parsed = JSON.parse(raw) as OllamaGenerateChunk;
                        } catch {
                            parsed = undefined;
                        }

                        const detail = parsed?.error ?? raw.slice(0, 200).trim();

                        if (status === 404 && /model/i.test(detail)) {
                            finish(() => reject(new OllamaError(
                                `Model "${options.model}" is not installed. Run: ollama pull ${options.model}`,
                                'model'
                            )));
                            return;
                        }

                        if (status === 400 && includeThink && /think/i.test(detail)) {
                            finish(() => reject(new OllamaError('RETRY_WITHOUT_THINK', 'http')));
                            return;
                        }

                        finish(() => reject(new OllamaError(
                            `Ollama returned HTTP ${status}${detail ? `: ${detail}` : ''}`,
                            'http'
                        )));
                    });
                    return;
                }

                let lineBuffer = '';
                let fullResponse = '';
                let parsedObjects = 0;
                let progressChunks = 0;

                const consumeLine = (rawLine: string): boolean => {
                    const trimmed = rawLine.trim();
                    if (!trimmed) {
                        return true;
                    }

                    let parsed: OllamaGenerateChunk;
                    try {
                        parsed = JSON.parse(trimmed) as OllamaGenerateChunk;
                    } catch {
                        finish(() => {
                            activeRequest?.destroy();
                            reject(new OllamaError('Could not parse the response from Ollama.', 'parse'));
                        });
                        return false;
                    }

                    parsedObjects++;

                    if (parsed.error) {
                        finish(() => {
                            activeRequest?.destroy();
                            reject(new OllamaError(`Ollama error: ${parsed.error}`, 'http'));
                        });
                        return false;
                    }

                    if (typeof parsed.response === 'string' && parsed.response.length > 0) {
                        fullResponse += parsed.response;
                        progressChunks++;
                        options.onProgress?.(progressChunks);
                    }

                    return true;
                };

                response.on('data', (chunk: Buffer) => {
                    if (settled) {
                        return;
                    }
                    lineBuffer += chunk.toString('utf8');
                    let newlineIndex: number;
                    while ((newlineIndex = lineBuffer.indexOf('\n')) !== -1) {
                        const line = lineBuffer.slice(0, newlineIndex);
                        lineBuffer = lineBuffer.slice(newlineIndex + 1);
                        if (!consumeLine(line)) {
                            return;
                        }
                    }
                });

                response.on('error', (error) =>
                    finish(() => reject(new OllamaError(`Connection to Ollama was lost: ${error.message}`, 'connection')))
                );

                response.on('end', () => {
                    if (settled) {
                        return;
                    }
                    if (lineBuffer.trim().length > 0 && !consumeLine(lineBuffer)) {
                        return;
                    }

                    if (parsedObjects === 0) {
                        finish(() => reject(new OllamaError('Could not parse the response from Ollama.', 'parse')));
                        return;
                    }

                    if (fullResponse.trim() === '') {
                        finish(() => reject(new OllamaError('Ollama returned an empty response.', 'empty')));
                        return;
                    }

                    finish(() => resolve(fullResponse));
                });
            }
        );

        activeRequest.on('error', (error: NodeJS.ErrnoException) => {
            finish(() => reject(new OllamaError(
                error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND'
                    ? `Could not connect to Ollama at ${options.baseUrl}. Make sure Ollama is running (ollama serve).`
                    : `Could not reach Ollama: ${error.message}`,
                'connection'
            )));
        });

        activeRequest.write(body);
        activeRequest.end();
    });
}

/**
 * Ask a local Ollama server (POST /api/generate) and return the raw answer text.
 * Supports NDJSON streaming as well as single-JSON responses, disables thinking
 * tokens by default (falling back automatically for non-thinking models), and
 * rejects with an OllamaError describing exactly what went wrong.
 */
export async function askOllama(prompt: string, options: OllamaOptions): Promise<string> {
    const url = parseOllamaUrl(options.baseUrl);
    const deadline = Date.now() + options.timeoutMs;

    try {
        return await sendOllamaRequest(url, prompt, options, true, options.timeoutMs);
    } catch (error) {
        if (
            error instanceof OllamaError &&
            error.kind === 'http' &&
            error.message === 'RETRY_WITHOUT_THINK'
        ) {
            const remainingMs = deadline - Date.now();
            if (remainingMs <= 0) {
                throw new OllamaError(
                    `Ollama did not answer within ${Math.round(options.timeoutMs / 1000)} seconds. ` +
                    'Try a smaller file/model or raise "devfix-ai.ollama.timeoutSeconds".',
                    'timeout'
                );
            }
            return sendOllamaRequest(url, prompt, options, false, remainingMs);
        }
        throw error;
    }
}
