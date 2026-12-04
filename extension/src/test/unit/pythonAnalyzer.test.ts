import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as path from 'path';
import { analyzePythonSource } from '../../analyzer/pythonAnalyzer';

// out/test/unit -> extension root
const SCRIPT = path.resolve(__dirname, '..', '..', '..', 'src', 'analyzer', 'pythonAstAnalyzer.py');

function findPython(): string | undefined {
    for (const candidate of ['python3', 'python']) {
        try {
            execFileSync(candidate, ['--version'], { stdio: 'ignore' });
            return candidate;
        } catch { /* try next */ }
    }
    return undefined;
}

const python = findPython();

suite('pythonAnalyzer (TypeScript bridge to the real Python script)', function () {

    suiteSetup(function () {
        if (!python) {
            this.skip();
        }
    });

    const run = (source: string) =>
        analyzePythonSource(source, { pythonPath: python as string, scriptPath: SCRIPT });

    test('clean code gives no diagnostics', async () => {
        const result = await run('print(1)\n');
        assert.deepStrictEqual(result, { diagnostics: [], hasSyntaxError: false });
    });

    test('syntax error is flagged and reported as such', async () => {
        const result = await run('x = 1\ndef f(:\n');
        assert.strictEqual(result.hasSyntaxError, true);
        assert.strictEqual(result.diagnostics[0].line, 2);
    });

    test('analyzes the text passed in (unsaved buffer), including unicode', async () => {
        const result = await run('s = "héllo ✓"\nx = 1 / 0\n');
        assert.strictEqual(result.diagnostics.length, 1);
        assert.strictEqual(result.diagnostics[0].rule, 'division-by-zero');
        assert.strictEqual(result.diagnostics[0].line, 2);
    });

    test('large input is handled', async () => {
        const source = Array.from({ length: 5000 }, (_, i) => `v${i} = ${i}`).join('\n');
        assert.strictEqual((await run(source)).diagnostics.length, 0);
    });

    test('a missing interpreter is an error, never "no bugs"', async () => {
        await assert.rejects(
            analyzePythonSource('x = 1', { pythonPath: 'definitely-not-python-xyz', scriptPath: SCRIPT }),
            /Python was not found/
        );
    });

    test('a missing script is an error, never "no bugs"', async () => {
        await assert.rejects(
            analyzePythonSource('x = 1', { pythonPath: python as string, scriptPath: '/no/such/script.py' }),
            /exited with code/
        );
    });
});
