/**
 * End-to-end tests of the real extension code (extension.ts) running against:
 *   - the REAL Python analyzer (spawned as a subprocess),
 *   - a MOCK Ollama HTTP server (so AI answers are deterministic),
 *   - an in-memory FAKE of the vscode API (see fakeVscode.ts).
 */
import * as assert from 'assert';
import * as path from 'path';
import { activate } from '../../extension';
import {
    FakeDocument, Range, Uri, WorkspaceEdit, channel, collection, pressCancel, resetState, state
} from './fakeVscode';
import { MockOllama, aiBug, closedPortUrl, startMockOllama } from './helpers';

const EXTENSION_ROOT = path.resolve(__dirname, '..', '..', '..');
const ANALYZE = 'devfix-ai.analyzeCurrentFile';

const BUGGY = 'def greet(name):\n    return "Hello " + 10\n\nprint(greet("x"))\n';
const BUGGY_FIXED = 'def greet(name):\n    return "Hello " + str(10)\n\nprint(greet("x"))';

function offsetOf(text: string, line: number, character: number): number {
    const lines = text.split(/\r?\n/);
    const eolLength = text.includes('\r\n') ? 2 : 1;
    let offset = 0;
    for (let i = 0; i < line; i++) {
        offset += lines[i].length + eolLength;
    }
    return offset + character;
}

function applyEdit(text: string, edit: WorkspaceEdit): string {
    let result = text;
    const ordered = [...edit.edits].sort((a, b) => b.range.start.line - a.range.start.line);
    for (const item of ordered) {
        const start = offsetOf(result, item.range.start.line, item.range.start.character);
        const end = offsetOf(result, item.range.end.line, item.range.end.character);
        result = result.slice(0, start) + item.newText + result.slice(end);
    }
    return result;
}

suite('extension end-to-end (real analyzer + mock Ollama + fake VS Code)', function () {

    this.timeout(20000);

    let ollama: MockOllama;

    const newDoc = (text: string, name = 'sample.py') => {
        const doc = new FakeDocument(Uri.file(`/tmp/${name}`), text);
        state.activeEditor = { document: doc };
        return doc;
    };
    const analyze = () => state.commands.get(ANALYZE)!() as Promise<void>;
    const diagnosticsFor = (doc: FakeDocument) => collection('devfix-ai').get(doc.uri) ?? [];
    // Like VS Code, only hand the provider the diagnostics that overlap the requested range.
    const actionsAt = (doc: FakeDocument, line: number) =>
        state.providers[0].provider.provideCodeActions(
            doc,
            new Range(line, 0, line, 0),
            { diagnostics: diagnosticsFor(doc).filter((d) => d.range.start.line === line) }
        );
    const notices = (level: string) => state.notices.filter((n) => n.level === level).map((n) => n.message);

    setup(async () => {
        resetState();
        ollama = await startMockOllama();
        state.settings['ollama.url'] = ollama.url;
        activate({ subscriptions: [], extensionPath: EXTENSION_ROOT } as never);
    });

    teardown(async () => { await ollama.close(); });

    test('registers its commands, a Python code-action provider and the output channels', () => {
        for (const id of [ANALYZE, 'devfix-ai.fixApplied', 'devfix-ai.clearDiagnostics', 'devfix-ai.showOutput']) {
            assert.ok(state.commands.has(id), `missing command ${id}`);
        }
        assert.deepStrictEqual(state.providers[0].selector, { language: 'python' });
        assert.ok(channel('DevFix AI') && channel('DevFix AI (log)'));
    });

    test('syntax error: diagnostic on the right line, AI is NOT called, bilingual output shown', async () => {
        const doc = newDoc('x = 1\ndef broken(:\n    pass\n');
        await analyze();

        const diags = diagnosticsFor(doc);
        assert.strictEqual(diags.length, 1);
        assert.strictEqual(diags[0].range.start.line, 1);
        assert.strictEqual(diags[0].code, 'syntax-error');
        assert.ok(diags[0].message.startsWith('DevFix AI: SyntaxError'));
        assert.strictEqual(ollama.requests.length, 0);
        assert.ok(notices('error').some((m) => /syntax error/i.test(m)));
        const out = channel('DevFix AI').text;
        assert.ok(out.includes('ENGLISH EXPLANATION'));
        assert.ok(out.includes('HINGLISH EXPLANATION'));
    });

    test('FULL FLOW: detect -> AI explain -> Quick Fix -> apply -> re-analyze', async () => {
        const doc = newDoc(BUGGY);
        ollama.setReply({
            body: { response: '<think>\nBUG:\nLINE: 99\nfake reasoning bug\n</think>\n' + aiBug(2, 'Cannot concatenate str and int', BUGGY_FIXED) }
        });

        await analyze();

        // prompt contained the code and the static finding
        assert.strictEqual(ollama.requests.length, 1);
        assert.ok(ollama.requests[0].prompt.includes('return "Hello " + 10'));
        assert.ok(/Line 2: Cannot concatenate a string and a number/.test(ollama.requests[0].prompt));

        // diagnostics: static + AI, both on line index 1
        const diags = diagnosticsFor(doc);
        assert.deepStrictEqual(diags.map((d) => d.code).sort(), ['ai-suggestion', 'str-number-concat']);
        assert.ok(diags.every((d) => d.range.start.line === 1));

        // output channel shows the answer without the chain of thought
        const out = channel('DevFix AI').text;
        assert.ok(out.includes('Cannot concatenate str and int'));
        assert.ok(!out.includes('<think>') && !out.includes('fake reasoning bug'));

        // lightbulb on the bug line offers exactly one fix, never "preferred"
        const actions = actionsAt(doc, 1);
        assert.strictEqual(actions.length, 1);
        assert.strictEqual(actions[0].isPreferred, false);
        assert.ok(actions[0].title.includes('Cannot concatenate str and int'));
        assert.strictEqual(actions[0].command?.command, 'devfix-ai.fixApplied');

        // nothing is offered on unrelated lines
        assert.strictEqual(actionsAt(doc, 3).length, 0);

        // applying the edit changes ONLY the affected line
        const patched = applyEdit(BUGGY, actions[0].edit!);
        assert.strictEqual(patched, BUGGY.replace('"Hello " + 10', '"Hello " + str(10)'));

        // the user applies it -> command re-runs the analysis on the new text
        doc.setText(patched);
        ollama.setReply({ body: { response: 'NO BUGS FOUND' } });
        state.notices.length = 0;
        await state.commands.get('devfix-ai.fixApplied')!();

        assert.strictEqual(ollama.requests.length, 2, 'file was analyzed again');
        assert.deepStrictEqual(diagnosticsFor(doc), [], 'diagnostics refreshed after the fix');
        assert.strictEqual(actionsAt(doc, 1).length, 0, 'old fix is gone');
        assert.ok(notices('info').some((m) => /applied successfully/.test(m)));
    });

    test('REGRESSION: AI that inserts a line above does not make the fix overwrite the wrong line', async () => {
        const original = 'a = 1\nb = "x" + 2\nc = 3\n';
        const corrected = 'import os\na = 1\nb = "x" + str(2)\nc = 3';
        const doc = newDoc(original);
        ollama.setReply({ body: { response: aiBug(2, 'concat', corrected) } });

        await analyze();

        const actions = actionsAt(doc, 1);
        assert.strictEqual(actions.length, 1);
        const patched = applyEdit(original, actions[0].edit!);
        assert.ok(patched.includes('a = 1\n'), 'line 1 untouched');
        assert.ok(patched.includes('c = 3'), 'line 3 untouched');
        assert.ok(patched.includes('b = "x" + str(2)'));
        assert.ok(!patched.includes('b = "x" + 2'));
    });

    test('REGRESSION: a fix goes stale (not offered) once the user edits those lines', async () => {
        const doc = newDoc(BUGGY);
        ollama.setReply({ body: { response: aiBug(2, 'concat', BUGGY_FIXED) } });
        await analyze();
        assert.strictEqual(actionsAt(doc, 1).length, 1);

        doc.setText(BUGGY.replace('"Hello " + 10', '"Hello " + 11')); // user edits the line
        assert.strictEqual(actionsAt(doc, 1).length, 0);
    });

    test('REGRESSION: lines inserted ABOVE the fix also invalidate it (never patch shifted lines)', async () => {
        const doc = newDoc(BUGGY);
        ollama.setReply({ body: { response: aiBug(2, 'concat', BUGGY_FIXED) } });
        await analyze();

        doc.setText('# new comment\n' + BUGGY);
        assert.strictEqual(actionsAt(doc, 1).length, 0);
        assert.strictEqual(actionsAt(doc, 2).length, 0);
    });

    test('analyzes the editor buffer, not the file on disk (path does not even exist)', async () => {
        const doc = newDoc('x = 5 / 0\n', 'does_not_exist_on_disk.py');
        state.settings['ai.enabled'] = false;
        await analyze();
        assert.deepStrictEqual(diagnosticsFor(doc).map((d) => d.code), ['division-by-zero']);
    });

    test('AI disabled: static checks only, Ollama never contacted', async () => {
        const doc = newDoc('x = 1 / 0\n');
        state.settings['ai.enabled'] = false;
        await analyze();
        assert.strictEqual(ollama.requests.length, 0);
        assert.strictEqual(diagnosticsFor(doc).length, 1);
        assert.ok(notices('info').concat(notices('warn')).some((m) => /AI review is turned off/.test(m)));
    });

    test('large files skip the AI review but keep static results', async () => {
        const doc = newDoc('x = 1 / 0\n' + 'y = 1\n'.repeat(50));
        state.settings['ai.maxLines'] = 10;
        await analyze();
        assert.strictEqual(ollama.requests.length, 0);
        assert.strictEqual(diagnosticsFor(doc).length, 1);
        assert.ok(notices('warn').some((m) => /skipped the AI review/.test(m)));
    });

    test('Ollama not running: clear error, static diagnostics survive', async () => {
        const doc = newDoc('x = 1 / 0\n');
        state.settings['ollama.url'] = await closedPortUrl();
        await analyze();
        assert.ok(notices('error').some((m) => /Could not connect to Ollama/.test(m)), JSON.stringify(state.notices));
        assert.deepStrictEqual(diagnosticsFor(doc).map((d) => d.code), ['division-by-zero']);
    });

    test('model not installed: tells the user how to pull it', async () => {
        newDoc('x = 1\n');
        ollama.setReply({ status: 404, body: { error: "model 'qwen3:8b' not found" } });
        await analyze();
        assert.ok(notices('error').some((m) => /ollama pull qwen3:8b/.test(m)));
    });

    test('uses the model name from settings', async () => {
        newDoc('x = 1\n');
        state.settings['ollama.model'] = 'llama3.2:3b';
        await analyze();
        assert.strictEqual(ollama.requests[0].model, 'llama3.2:3b');
    });

    test('"NO BUGS FOUND" on clean code reports success and sets no diagnostics', async () => {
        const doc = newDoc('print("ok")\n');
        ollama.setReply({ body: { response: 'NO BUGS FOUND' } });
        await analyze();
        assert.deepStrictEqual(diagnosticsFor(doc), []);
        assert.ok(notices('info').some((m) => /found no bugs/.test(m)));
    });

    test('cancelling stops the run quietly and offers no fixes', async () => {
        const doc = newDoc(BUGGY);
        ollama.setReply({ delayMs: 2000, body: { response: aiBug(2, 'concat', BUGGY_FIXED) } });

        const running = analyze();
        await new Promise((resolve) => setTimeout(resolve, 600)); // analyzer done, waiting on the model
        pressCancel();
        await running;

        assert.strictEqual(notices('error').length, 0);
        assert.strictEqual(actionsAt(doc, 1).length, 0);
    });

    test('file edited while the AI is thinking: no (possibly misplaced) fixes are offered', async () => {
        const doc = newDoc(BUGGY);
        ollama.setReply({ delayMs: 800, body: { response: aiBug(2, 'concat', BUGGY_FIXED) } });

        const running = analyze();
        await new Promise((resolve) => setTimeout(resolve, 500));
        doc.setText('# edited\n' + BUGGY);
        await running;

        assert.strictEqual(actionsAt(doc, 2).length, 0);
        assert.ok(notices('warn').some((m) => /file changed during analysis/i.test(m)));
    });

    test('analyze-on-save runs silently (no pop-ups, output panel stays closed)', async () => {
        const doc = newDoc('x = 1 / 0\n');
        state.settings['analyzeOnSave'] = true;
        ollama.setReply({ body: { response: 'NO BUGS FOUND' } });

        state.saveListeners.forEach((listener) => listener(doc));
        for (let i = 0; i < 100 && ollama.requests.length === 0; i++) {
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await new Promise((resolve) => setTimeout(resolve, 200));

        assert.strictEqual(ollama.requests.length, 1);
        assert.strictEqual(state.notices.length, 0, JSON.stringify(state.notices));
        assert.strictEqual(channel('DevFix AI').shown, 0);
        assert.deepStrictEqual(diagnosticsFor(doc).map((d) => d.code), ['division-by-zero']);
    });

    test('analyze-on-save is off by default', async () => {
        const doc = newDoc('x = 1 / 0\n');
        state.saveListeners.forEach((listener) => listener(doc));
        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.strictEqual(ollama.requests.length, 0);
    });

    test('non-Python file is politely ignored', async () => {
        const doc = newDoc('hello', 'notes.txt');
        doc.languageId = 'plaintext';
        await analyze();
        assert.strictEqual(ollama.requests.length, 0);
        assert.ok(notices('info').some((m) => /Python files/.test(m)));
    });

    test('no open editor shows a warning', async () => {
        state.activeEditor = undefined;
        await analyze();
        assert.ok(notices('warn').some((m) => /open a file first/i.test(m)));
    });

    test('missing Python interpreter: actionable error that opens the setting', async () => {
        newDoc('x = 1\n');
        state.settings['python.path'] = '/definitely/not/python';
        state.errorChoice = 'Open Settings';
        await analyze();
        assert.ok(notices('error').some((m) => /could not find Python/.test(m)));
        assert.ok(state.executed.some((e) => e.command === 'workbench.action.openSettings'));
    });

    test('clearDiagnostics removes diagnostics and fixes', async () => {
        const doc = newDoc(BUGGY);
        ollama.setReply({ body: { response: aiBug(2, 'concat', BUGGY_FIXED) } });
        await analyze();
        assert.ok(diagnosticsFor(doc).length > 0);

        await state.commands.get('devfix-ai.clearDiagnostics')!();
        assert.strictEqual(diagnosticsFor(doc).length, 0);
        assert.strictEqual(actionsAt(doc, 1).length, 0);
    });

    test('closing a document releases its diagnostics and fixes', async () => {
        const doc = newDoc(BUGGY);
        ollama.setReply({ body: { response: aiBug(2, 'concat', BUGGY_FIXED) } });
        await analyze();

        state.closeListeners.forEach((listener) => listener(doc));
        assert.strictEqual(diagnosticsFor(doc).length, 0);
        assert.strictEqual(actionsAt(doc, 1).length, 0);
    });

    test('CRLF documents get CRLF-correct edits', async () => {
        const crlf = BUGGY.replace(/\n/g, '\r\n');
        const doc = newDoc(crlf);
        ollama.setReply({ body: { response: aiBug(2, 'concat', BUGGY_FIXED) } });
        await analyze();

        const actions = actionsAt(doc, 1);
        assert.strictEqual(actions.length, 1);
        assert.strictEqual(
            applyEdit(crlf, actions[0].edit!),
            crlf.replace('"Hello " + 10', '"Hello " + str(10)')
        );
    });

    test('two bugs on different lines give two independent fixes', async () => {
        const original = 'a = 1 / 0\nok = 1\nb = "x" + 2\n';
        const both = 'a = 1\nok = 1\nb = "x" + str(2)';
        const doc = newDoc(original);
        ollama.setReply({ body: { response: aiBug(1, 'zero division', both) + '\n\n' + aiBug(3, 'concat', both) } });
        await analyze();

        const first = actionsAt(doc, 0);
        const third = actionsAt(doc, 2);
        assert.strictEqual(first.length, 1);
        assert.strictEqual(third.length, 1);
        // applying only the first fix leaves line 3 untouched
        assert.strictEqual(applyEdit(original, first[0].edit!), 'a = 1\nok = 1\nb = "x" + 2\n');
        assert.strictEqual(applyEdit(original, third[0].edit!), 'a = 1 / 0\nok = 1\nb = "x" + str(2)\n');
    });

    test('a newer run supersedes an older one for the same file', async () => {
        const doc = newDoc(BUGGY);
        ollama.setReply({ delayMs: 1200, body: { response: aiBug(2, 'OLD run', BUGGY_FIXED) } });
        const first = analyze();
        await new Promise((resolve) => setTimeout(resolve, 500));

        ollama.setReply({ body: { response: aiBug(2, 'NEW run', BUGGY_FIXED) } });
        await analyze();
        await first;

        const actions = actionsAt(doc, 1);
        assert.strictEqual(actions.length, 1);
        assert.ok(actions[0].title.includes('NEW run'));
        assert.strictEqual(notices('error').length, 0);
    });

    test('analyze-on-save avoids duplicate AI requests when document version is unchanged', async () => {
        const doc = newDoc(BUGGY);
        state.settings['analyzeOnSave'] = true;
        ollama.setReply({ body: { response: aiBug(2, 'concat', BUGGY_FIXED) } });

        await analyze();
        assert.strictEqual(ollama.requests.length, 1);

        state.saveListeners.forEach((listener) => listener(doc));
        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.strictEqual(ollama.requests.length, 1);
    });

    test('bilingual AI response produces Quick Fix and displays English + Hinglish output', async () => {
        const doc = newDoc(BUGGY);
        ollama.setReply({
            body: {
                response: [
                    'BUG NAME:',
                    'String and Integer Concatenation TypeError',
                    '',
                    'LINE NUMBER:',
                    '2',
                    '',
                    '1. ENGLISH EXPLANATION:',
                    'Python cannot concatenate a string and an integer.',
                    '',
                    '2. HINGLISH EXPLANATION:',
                    'Python mein string aur integer ko directly + se add nahi kar sakte.',
                    '',
                    '3. ROOT CAUSE:',
                    'English: Incompatible types str and int.',
                    'Hinglish: Dono values ke data types alag hain.',
                    '',
                    '4. SUGGESTED FIX:',
                    'Convert 10 to str(10).',
                    '',
                    '5. CORRECTED CODE:',
                    '```python',
                    BUGGY_FIXED,
                    '```',
                    '',
                    '6. WHY DOES THE FIX WORK?',
                    'English: str() converts integer to string.',
                    'Hinglish: str(10) integer ko string mein convert kar deta hai.'
                ].join('\n')
            }
        });

        await analyze();

        const out = channel('DevFix AI').text;
        assert.ok(out.includes('DEVFIX AI – BILINGUAL BUG ANALYSIS'));
        assert.ok(out.includes('1. ENGLISH EXPLANATION:'));
        assert.ok(out.includes('2. HINGLISH EXPLANATION:'));
        const actions = actionsAt(doc, 1);
        assert.strictEqual(actions.length, 1);
        assert.ok(actions[0].title.includes('String and Integer Concatenation TypeError'));
        assert.strictEqual(applyEdit(BUGGY, actions[0].edit!), BUGGY.replace('"Hello " + 10', '"Hello " + str(10)'));
    });
});
