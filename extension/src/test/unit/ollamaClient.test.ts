import * as assert from 'assert';
import { OllamaError, askOllama } from '../../ai/ollamaClient';
import { MockOllama, closedPortUrl, startMockOllama } from './helpers';

async function failure(promise: Promise<unknown>): Promise<OllamaError> {
    try {
        await promise;
    } catch (error) {
        assert.ok(error instanceof OllamaError, `expected OllamaError, got ${String(error)}`);
        return error;
    }
    throw new Error('expected the promise to reject');
}

suite('ollamaClient', () => {

    let server: MockOllama;
    const options = () => ({ baseUrl: server.url, model: 'qwen3:8b', timeoutMs: 5000 });

    setup(async () => { server = await startMockOllama(); });
    teardown(async () => { await server.close(); });

    test('returns the model answer and sends model + prompt', async () => {
        server.setReply({ body: { response: 'hello from model' } });
        const answer = await askOllama('my prompt', options());
        assert.strictEqual(answer, 'hello from model');
        assert.deepStrictEqual(server.requests, [{ prompt: 'my prompt', model: 'qwen3:8b' }]);
    });

    test('model not installed (HTTP 404) gives an actionable message', async () => {
        server.setReply({ status: 404, body: { error: "model 'qwen3:8b' not found" } });
        const error = await failure(askOllama('p', options()));
        assert.strictEqual(error.kind, 'model');
        assert.ok(error.message.includes('ollama pull qwen3:8b'));
    });

    test('other HTTP errors include status and server message', async () => {
        server.setReply({ status: 500, body: { error: 'out of memory' } });
        const error = await failure(askOllama('p', options()));
        assert.strictEqual(error.kind, 'http');
        assert.ok(error.message.includes('500') && error.message.includes('out of memory'));
    });

    test('200 with an error field is reported', async () => {
        server.setReply({ body: { error: 'something broke' } });
        const error = await failure(askOllama('p', options()));
        assert.strictEqual(error.kind, 'http');
    });

    test('non-JSON body is a parse error', async () => {
        server.setReply({ body: '<html>nope</html>' });
        assert.strictEqual((await failure(askOllama('p', options()))).kind, 'parse');
    });

    test('empty answer is reported', async () => {
        server.setReply({ body: { response: '   ' } });
        assert.strictEqual((await failure(askOllama('p', options()))).kind, 'empty');
    });

    test('connection refused tells the user to start Ollama', async () => {
        const error = await failure(askOllama('p', { ...options(), baseUrl: await closedPortUrl() }));
        assert.strictEqual(error.kind, 'connection');
        assert.ok(/ollama serve/.test(error.message));
    });

    test('times out', async () => {
        server.setReply({ delayMs: 1500, body: { response: 'late' } });
        const error = await failure(askOllama('p', { ...options(), timeoutMs: 200 }));
        assert.strictEqual(error.kind, 'timeout');
    });

    test('can be cancelled while waiting', async () => {
        server.setReply({ delayMs: 1500, body: { response: 'late' } });
        const controller = new AbortController();
        const pending = askOllama('p', { ...options(), signal: controller.signal });
        setTimeout(() => controller.abort(), 50);
        assert.strictEqual((await failure(pending)).kind, 'cancelled');
    });

    test('an already-cancelled signal never contacts the server', async () => {
        const controller = new AbortController();
        controller.abort();
        const error = await failure(askOllama('p', { ...options(), signal: controller.signal }));
        assert.strictEqual(error.kind, 'cancelled');
        assert.strictEqual(server.requests.length, 0);
    });

    test('invalid URL is a config error', async () => {
        assert.strictEqual((await failure(askOllama('p', { ...options(), baseUrl: 'not a url' }))).kind, 'config');
        assert.strictEqual((await failure(askOllama('p', { ...options(), baseUrl: 'ftp://x' }))).kind, 'config');
    });

    test('parses NDJSON streaming responses and reports progress chunks', async () => {
        server.setReply({
            body: '{"response":"hello ","done":false}\n{"response":"world","done":true}\n'
        });
        const progress: number[] = [];
        const answer = await askOllama('p', {
            ...options(),
            onProgress: (count) => progress.push(count)
        });
        assert.strictEqual(answer, 'hello world');
        assert.deepStrictEqual(progress, [1, 2]);
    });

    test('retries without think parameter if model rejects thinking option (HTTP 400)', async () => {
        let attempt = 0;
        server.setReply(() => {
            attempt++;
            if (attempt === 1) {
                return { status: 400, body: { error: 'model does not support thinking' } };
            }
            return { body: { response: 'fallback ok' } };
        });
        const answer = await askOllama('p', options());
        assert.strictEqual(answer, 'fallback ok');
        assert.strictEqual(server.requests.length, 2);
    });
});
