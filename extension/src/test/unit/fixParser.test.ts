import * as assert from 'assert';
import { extractAIFixes, saysNoBugs, stripThinking } from '../../ai/fixParser';
import { buildFixes } from '../../fix/fixBuilder';
import { aiBug } from './helpers';

const ORIGINAL = 'def f():\n    return "Hello " + 10\n\nprint(f())\n';
const FIXED = 'def f():\n    return "Hello " + str(10)\n\nprint(f())';

suite('fixParser', () => {

    suite('stripThinking', () => {
        test('removes a complete think block', () => {
            assert.strictEqual(stripThinking('<think>BUG: fake\nstuff</think>\nreal answer'), 'real answer');
        });
        test('removes multiple blocks and is case-insensitive', () => {
            assert.strictEqual(stripThinking('<THINK>a</THINK>x<think>b</think>y'), 'xy');
        });
        test('removes an unterminated think block (truncated answer)', () => {
            assert.strictEqual(stripThinking('answer<think>cut off'), 'answer');
        });
        test('leaves normal text alone', () => {
            assert.strictEqual(stripThinking('  hello  '), 'hello');
        });
    });

    suite('saysNoBugs', () => {
        test('detects the marker', () => assert.ok(saysNoBugs('NO BUGS FOUND')));
        test('is lenient about case/spacing', () => assert.ok(saysNoBugs('no bug found')));
        test('false if a BUG section exists', () => assert.ok(!saysNoBugs('BUG:\nLINE: 1\nx\nNO BUGS FOUND')));
        test('false for unrelated text', () => assert.ok(!saysNoBugs('looks fine to me')));
    });

    suite('extractAIFixes', () => {
        test('parses the documented format', () => {
            const fixes = extractAIFixes(aiBug(2, 'Cannot add str and int', FIXED));
            assert.strictEqual(fixes.length, 1);
            assert.strictEqual(fixes[0].line, 2);
            assert.strictEqual(fixes[0].description, 'Cannot add str and int');
            assert.strictEqual(fixes[0].correctedCode, FIXED);
        });

        test('parses several bugs, each with its own block', () => {
            const text = aiBug(2, 'First', 'a = 1') + '\n\n' + aiBug(7, 'Second', 'b = 2');
            const fixes = extractAIFixes(text);
            assert.deepStrictEqual(fixes.map((f) => [f.line, f.description, f.correctedCode]), [
                [2, 'First', 'a = 1'],
                [7, 'Second', 'b = 2']
            ]);
        });

        test('ignores BUG sections inside <think> blocks', () => {
            const text = '<think>\nBUG:\nLINE: 99\nfake bug\nCORRECTED CODE:\n```python\nx\n```\n</think>\n' +
                aiBug(2, 'Real one', FIXED);
            const fixes = extractAIFixes(text);
            assert.strictEqual(fixes.length, 1);
            assert.strictEqual(fixes[0].description, 'Real one');
        });

        test('preserves indentation of the first code line', () => {
            const fixes = extractAIFixes(aiBug(1, 'x', '    indented = 1\nother = 2'));
            assert.strictEqual(fixes[0].correctedCode, '    indented = 1\nother = 2');
        });

        test('reuses a combined block when later bugs have none', () => {
            const text = aiBug(2, 'First', 'a = 1') + '\n\nBUG:\nLINE: 5\nSecond bug\nEXPLANATION:\nx';
            const fixes = extractAIFixes(text);
            assert.strictEqual(fixes.length, 2);
            assert.strictEqual(fixes[1].correctedCode, 'a = 1');
            assert.strictEqual(fixes[1].line, 5);
        });

        test('falls back to bare corrected blocks when the BUG format is ignored', () => {
            const fixes = extractAIFixes('CORRECTED CODE:\n```python\nx = 1\n```', [4]);
            assert.deepStrictEqual(fixes, [{ line: 4, description: 'AI suggested fix', correctedCode: 'x = 1' }]);
        });

        test('uses fallback line when LINE is missing', () => {
            const fixes = extractAIFixes('BUG:\nsomething\nCORRECTED CODE:\n```python\ny\n```', [9]);
            assert.strictEqual(fixes[0].line, 9);
        });

        test('no bugs / empty / garbage returns no fixes', () => {
            assert.deepStrictEqual(extractAIFixes('NO BUGS FOUND'), []);
            assert.deepStrictEqual(extractAIFixes(''), []);
            assert.deepStrictEqual(extractAIFixes('lorem ipsum'), []);
        });

        test('parses the bilingual BUG NAME / LINE NUMBER / 5. CORRECTED CODE format', () => {
            const bilingual = [
                'BUG NAME:',
                'String and Integer Concatenation TypeError',
                '',
                'LINE NUMBER:',
                '2',
                '',
                '1. ENGLISH EXPLANATION:',
                'Python cannot add a string and an integer.',
                '',
                '2. HINGLISH EXPLANATION:',
                'Python mein string aur int ko + se add nahi kar sakte.',
                '',
                '5. CORRECTED CODE:',
                '```python',
                FIXED,
                '```'
            ].join('\n');
            const fixes = extractAIFixes(bilingual);
            assert.strictEqual(fixes.length, 1);
            assert.strictEqual(fixes[0].line, 2);
            assert.strictEqual(fixes[0].description, 'String and Integer Concatenation TypeError');
            assert.strictEqual(fixes[0].correctedCode, FIXED);
            assert.ok(!saysNoBugs(bilingual + '\nNO BUGS FOUND'));
        });
    });

    suite('buildFixes (AI answer -> safe, minimal fixes)', () => {

        test('re-anchors to the line that really changes', () => {
            const raw = extractAIFixes(aiBug(3, 'wrong line claimed', FIXED)); // AI says 3, real change is line 2
            const { fixes } = buildFixes(ORIGINAL, raw);
            assert.strictEqual(fixes.length, 1);
            assert.strictEqual(fixes[0].line, 2);
            assert.deepStrictEqual(fixes[0].originalLines, ['    return "Hello " + 10']);
            assert.deepStrictEqual(fixes[0].hunk.replacement, ['    return "Hello " + str(10)']);
        });

        test('a model that inserts a line does NOT cause the wrong line to be replaced', () => {
            const original = 'a = 1\nb = "x" + 2\nc = 3\n';
            const corrected = 'import os\na = 1\nb = "x" + str(2)\nc = 3';
            const { fixes } = buildFixes(original, extractAIFixes(aiBug(2, 'concat', corrected)));
            assert.strictEqual(fixes.length, 1);
            assert.deepStrictEqual(fixes[0].originalLines, ['b = "x" + 2']);
            assert.ok(!fixes[0].hunk.replacement.includes('a = 1') || fixes[0].originalLines[0] === 'b = "x" + 2');
        });

        test('identical corrected code is skipped with a reason', () => {
            const { fixes, skipped } = buildFixes(ORIGINAL, extractAIFixes(aiBug(2, 'noop', ORIGINAL)));
            assert.strictEqual(fixes.length, 0);
            assert.strictEqual(skipped.length, 1);
        });

        test('a change far from the reported line is not offered', () => {
            const original = Array.from({ length: 30 }, (_, i) => `x${i} = ${i}`).join('\n');
            const corrected = original.replace('x25 = 25', 'x25 = 0');
            const { fixes, skipped } = buildFixes(original, extractAIFixes(aiBug(3, 'claims line 3', corrected)));
            assert.strictEqual(fixes.length, 0);
            assert.ok(/changes other lines/.test(skipped[0]));
        });

        test('whole-file rewrites are rejected (maxHunkLines)', () => {
            const original = Array.from({ length: 30 }, (_, i) => `x${i} = ${i}`).join('\n');
            const corrected = Array.from({ length: 30 }, (_, i) => `y${i} = ${i}`).join('\n');
            const { fixes, skipped } = buildFixes(original, extractAIFixes(aiBug(1, 'rewrite', corrected)));
            assert.strictEqual(fixes.length, 0);
            assert.ok(/limit/.test(skipped[0]));
        });

        test('a model that fixes every bug in every block yields one fix per distinct change', () => {
            const original = 'a = 1 / 0\nb = "x" + 1\n';
            const both = 'a = 1\nb = "x" + str(1)';
            const raw = [
                ...extractAIFixes(aiBug(1, 'zero div', both)),
                ...extractAIFixes(aiBug(2, 'concat', both))
            ];
            const { fixes } = buildFixes(original, raw);
            assert.deepStrictEqual(fixes.map((f) => f.line), [1, 2]);
        });

        test('two reports resolving to the same edit are de-duplicated', () => {
            const original = 'a = 1 / 0\nb = 2\n';
            const corrected = 'a = 1\nb = 2';
            const raw = [
                ...extractAIFixes(aiBug(1, 'one', corrected)),
                ...extractAIFixes(aiBug(2, 'two', corrected))
            ];
            assert.strictEqual(buildFixes(original, raw).fixes.length, 1);
        });

        test('trailing newline differences do not create phantom changes', () => {
            const { fixes } = buildFixes('a = 1\n', extractAIFixes(aiBug(1, 'noop', 'a = 1')));
            assert.strictEqual(fixes.length, 0);
        });
    });
});
