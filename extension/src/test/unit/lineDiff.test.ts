import * as assert from 'assert';
import {
    applyEditSpec, diffLines, hunkMatches, hunkToEdit, pickHunk, toComparableLines
} from '../../fix/lineDiff';

const L = (text: string) => text.split('\n');

suite('lineDiff', () => {

    suite('toComparableLines', () => {
        test('splits LF and CRLF and drops trailing blank lines', () => {
            assert.deepStrictEqual(toComparableLines('a\r\nb\n\n\n'), ['a', 'b']);
        });
        test('keeps leading indentation and inner blank lines', () => {
            assert.deepStrictEqual(toComparableLines('  a\n\n  b'), ['  a', '', '  b']);
        });
    });

    suite('diffLines', () => {
        test('identical input has no hunks', () => {
            assert.deepStrictEqual(diffLines(L('a\nb'), L('a\nb')), []);
        });

        test('single line replacement', () => {
            assert.deepStrictEqual(diffLines(L('a\nb\nc'), L('a\nB\nc')), [
                { start: 1, end: 2, replacement: ['B'] }
            ]);
        });

        test('pure insertion', () => {
            assert.deepStrictEqual(diffLines(L('a\nc'), L('a\nb\nc')), [
                { start: 1, end: 1, replacement: ['b'] }
            ]);
        });

        test('pure deletion', () => {
            assert.deepStrictEqual(diffLines(L('a\nb\nc'), L('a\nc')), [
                { start: 1, end: 2, replacement: [] }
            ]);
        });

        test('two separate changes give two hunks in order', () => {
            const hunks = diffLines(L('a\nb\nc\nd\ne'), L('A\nb\nc\nd\nE'));
            assert.deepStrictEqual(hunks, [
                { start: 0, end: 1, replacement: ['A'] },
                { start: 4, end: 5, replacement: ['E'] }
            ]);
        });

        test('adjacent insert + replace is merged into one hunk', () => {
            const hunks = diffLines(L('a\nbug\nc'), L('a\nimport x\nfixed\nc'));
            assert.strictEqual(hunks.length, 1);
            assert.strictEqual(hunks[0].start, 1);
            assert.strictEqual(hunks[0].end, 2);
            assert.deepStrictEqual(hunks[0].replacement, ['import x', 'fixed']);
        });

        test('applying all hunks reproduces the corrected text', () => {
            const original = L('one\ntwo\nthree\nfour\nfive\nsix');
            const corrected = L('one\n2\nthree\nfive\nsix\nseven');
            const hunks = diffLines(original, corrected);
            let rebuilt = [...original];
            for (const hunk of [...hunks].reverse()) {
                rebuilt.splice(hunk.start, hunk.end - hunk.start, ...hunk.replacement);
            }
            assert.deepStrictEqual(rebuilt, corrected);
        });

        test('adjacent 1:1 replacements are split so each bug is its own fix', () => {
            assert.deepStrictEqual(diffLines(L('a\nb\nc\nd'), L('a\nB\nC\nd')), [
                { start: 1, end: 2, replacement: ['B'] },
                { start: 2, end: 3, replacement: ['C'] }
            ]);
        });

        test('unequal replacement sizes stay one hunk', () => {
            assert.deepStrictEqual(diffLines(L('a\nb\nc\nd'), L('a\nB\nd')), [
                { start: 1, end: 3, replacement: ['B'] }
            ]);
        });

        test('empty original or corrected falls back to one hunk', () => {
            assert.deepStrictEqual(diffLines([], ['x']), [{ start: 0, end: 0, replacement: ['x'] }]);
            assert.deepStrictEqual(diffLines(['x'], []), [{ start: 0, end: 1, replacement: [] }]);
        });

        test('very large input does not blow up (coarse single hunk)', () => {
            const original = Array.from({ length: 2500 }, (_, i) => `a${i}`);
            const corrected = Array.from({ length: 2500 }, (_, i) => `b${i}`);
            const hunks = diffLines(original, corrected);
            assert.strictEqual(hunks.length, 1);
            assert.strictEqual(hunks[0].end - hunks[0].start, 2500);
        });
    });

    suite('pickHunk', () => {
        const hunks = [
            { start: 2, end: 3, replacement: ['x'] },
            { start: 10, end: 10, replacement: ['ins'] }
        ];
        test('exact hit', () => assert.strictEqual(pickHunk(hunks, 2), hunks[0]));
        test('off by one or two lines is tolerated', () => {
            assert.strictEqual(pickHunk(hunks, 3), hunks[0]);
            assert.strictEqual(pickHunk(hunks, 4), hunks[0]);
            assert.strictEqual(pickHunk(hunks, 0), hunks[0]);
        });
        test('too far away returns undefined', () => assert.strictEqual(pickHunk(hunks, 6, 1), undefined));
        test('closest hunk wins', () => assert.strictEqual(pickHunk(hunks, 9), hunks[1]));
        test('no hunks', () => assert.strictEqual(pickHunk([], 0), undefined));
    });

    suite('hunkMatches', () => {
        const hunk = { start: 1, end: 2, replacement: ['x'] };
        test('true when the lines are unchanged', () =>
            assert.ok(hunkMatches(hunk, ['b'], ['a', 'b', 'c'])));
        test('false when the line was edited', () =>
            assert.ok(!hunkMatches(hunk, ['b'], ['a', 'edited', 'c'])));
        test('false when the document got shorter', () =>
            assert.ok(!hunkMatches(hunk, ['b'], ['a'])));
        test('insertion hunk (no original lines) always matches', () =>
            assert.ok(hunkMatches({ start: 1, end: 1, replacement: ['n'] }, [], ['a'])));
    });

    suite('hunkToEdit + applyEditSpec (edits really produce the corrected text)', () => {
        const cases: [string, string, string][] = [
            ['replace middle line', 'a\nb\nc\n', 'a\nB\nc\n'],
            ['replace first line', 'a\nb\n', 'A\nb\n'],
            ['replace last line (file ends with newline)', 'a\nb\n', 'a\nB\n'],
            ['replace last line (no trailing newline)', 'a\nb', 'a\nB'],
            ['replace one line with two', 'a\nb\nc\n', 'a\nB1\nB2\nc\n'],
            ['insert in the middle', 'a\nc\n', 'a\nb\nc\n'],
            ['insert at end with trailing newline', 'a\n', 'a\nb\n'],
            ['delete middle line', 'a\nb\nc\n', 'a\nc\n'],
            ['delete last line', 'a\nb\nc', 'a\nb'],
            ['delete first line', 'a\nb\n', 'b\n']
        ];

        for (const [name, before, after] of cases) {
            for (const eol of ['\n', '\r\n']) {
                test(`${name} (${eol === '\n' ? 'LF' : 'CRLF'})`, () => {
                    const orig = before.split('\n').join(eol);
                    const expected = after.split('\n').join(eol);

                    const docLines = orig.split(/\r?\n/);
                    const hunks = diffLines(toComparableLines(orig), toComparableLines(expected));
                    assert.strictEqual(hunks.length, 1, 'expected exactly one hunk');

                    const edit = hunkToEdit(hunks[0], docLines, eol);
                    const result = applyEditSpec(docLines, edit, eol).join(eol);

                    // Trailing-newline handling: compare ignoring trailing line breaks
                    // (the diff intentionally ignores trailing blank lines).
                    assert.strictEqual(result.replace(/(\r?\n)+$/, ''), expected.replace(/(\r?\n)+$/, ''));
                });
            }
        }
    });
});
