import * as http from 'http';
import { AddressInfo } from 'net';

export interface MockReply {
    status?: number;
    /** Object is JSON-encoded; a string is sent as-is. */
    body?: unknown;
    delayMs?: number;
}

export interface MockOllama {
    url: string;
    requests: { prompt: string; model: string }[];
    setReply(reply: MockReply | ((prompt: string) => MockReply)): void;
    close(): Promise<void>;
}

/** Start a fake Ollama server on a random free port. */
export async function startMockOllama(): Promise<MockOllama> {

    let reply: MockReply | ((prompt: string) => MockReply) = { body: { response: 'NO BUGS FOUND' } };
    const requests: { prompt: string; model: string }[] = [];
    const sockets = new Set<import('net').Socket>();

    const server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
            let payload = { prompt: '', model: '' };
            try {
                payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            } catch { /* ignore */ }
            requests.push({ prompt: payload.prompt, model: payload.model });

            const current = typeof reply === 'function' ? reply(payload.prompt) : reply;
            const send = () => {
                if (res.destroyed) {
                    return;
                }
                res.statusCode = current.status ?? 200;
                res.setHeader('Content-Type', 'application/json');
                res.end(typeof current.body === 'string' ? current.body : JSON.stringify(current.body ?? {}));
            };
            if (current.delayMs) {
                setTimeout(send, current.delayMs);
            } else {
                send();
            }
        });
    });

    server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    return {
        url: `http://127.0.0.1:${port}`,
        requests,
        setReply(next) { reply = next; },
        close: () => new Promise<void>((resolve) => {
            sockets.forEach((socket) => socket.destroy());
            server.close(() => resolve());
        })
    };
}

/** A port that nothing listens on (for "Ollama is not running" tests). */
export async function closedPortUrl(): Promise<string> {
    const server = http.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    return `http://127.0.0.1:${port}`;
}

/** Build the model answer format that the extension expects. */
export function aiBug(line: number, description: string, correctedFile: string): string {
    return [
        'BUG:',
        `LINE: ${line}`,
        description,
        '',
        'EXPLANATION:',
        'Because reasons.',
        '',
        'SUGGESTED FIX:',
        'Do the thing.',
        '',
        'CORRECTED CODE:',
        '```python',
        correctedFile,
        '```'
    ].join('\n');
}
