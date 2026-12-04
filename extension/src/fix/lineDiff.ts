/**
 * Minimal line-based diff used to turn "the AI rewrote the whole file" into
 * "change exactly these lines". Pure functions only (no VS Code imports) so
 * they can be unit-tested outside the editor.
 */

/** A contiguous change: original lines [start, end) are replaced by `replacement`. */
export interface Hunk {
    /** 0-based index of the first original line affected. */
    start: number;
    /** 0-based exclusive end index in the original. start === end means a pure insertion. */
    end: number;
    replacement: string[];
}

/** A text edit expressed with plain numbers so it can be applied without VS Code types. */
export interface TextEditSpec {
    startLine: number;
    startChar: number;
    endLine: number;
    endChar: number;
    newText: string;
}

/** Above this many cells the O(n*m) LCS table is skipped and one coarse hunk is returned. */
const MAX_LCS_CELLS = 4_000_000;

/** Split text into lines (LF or CRLF) and drop trailing empty lines. */
export function toComparableLines(text: string): string[] {
    const lines = text.split(/\r?\n/);
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
        lines.pop();
    }
    return lines;
}

/**
 * Compute the hunks that turn `original` into `corrected`.
 * Hunks are returned in ascending order and never overlap.
 */
export function diffLines(original: string[], corrected: string[]): Hunk[] {

    let prefix = 0;
    while (
        prefix < original.length &&
        prefix < corrected.length &&
        original[prefix] === corrected[prefix]
    ) {
        prefix++;
    }

    let suffix = 0;
    while (
        suffix < original.length - prefix &&
        suffix < corrected.length - prefix &&
        original[original.length - 1 - suffix] === corrected[corrected.length - 1 - suffix]
    ) {
        suffix++;
    }

    const a = original.slice(prefix, original.length - suffix);
    const b = corrected.slice(prefix, corrected.length - suffix);

    if (a.length === 0 && b.length === 0) {
        return [];
    }

    if (a.length === 0 || b.length === 0 || a.length * b.length > MAX_LCS_CELLS) {
        return [{ start: prefix, end: prefix + a.length, replacement: b }];
    }

    // lcs[i][j] = length of the longest common subsequence of a[i..] and b[j..]
    const width = b.length + 1;
    const lcs = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
            lcs[i * width + j] = a[i] === b[j]
                ? lcs[(i + 1) * width + j + 1] + 1
                : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
        }
    }

    const hunks: Hunk[] = [];
    let current: Hunk | undefined;
    let i = 0;
    let j = 0;

    const flush = () => {
        if (current) {
            hunks.push(current);
            current = undefined;
        }
    };

    while (i < a.length || j < b.length) {
        if (i < a.length && j < b.length && a[i] === b[j]) {
            flush();
            i++;
            j++;
        } else if (
            j >= b.length ||
            (i < a.length && lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])
        ) {
            current ??= { start: prefix + i, end: prefix + i, replacement: [] };
            i++;
            current.end = prefix + i;
        } else {
            current ??= { start: prefix + i, end: prefix + i, replacement: [] };
            current.replacement.push(b[j]);
            j++;
        }
    }
    flush();

    return hunks.flatMap(splitLineForLine);
}

/**
 * Adjacent changed lines are one hunk in a diff. When they map 1:1 (n lines replaced by
 * n lines) each line is an independent fix, so split them: one Quick Fix must never
 * silently change a neighbouring line that belongs to a different bug.
 */
function splitLineForLine(hunk: Hunk): Hunk[] {
    const count = hunk.end - hunk.start;
    if (count <= 1 || hunk.replacement.length !== count) {
        return [hunk];
    }
    return hunk.replacement.map((line, offset) => ({
        start: hunk.start + offset,
        end: hunk.start + offset + 1,
        replacement: [line]
    }));
}

/** Number of original lines a hunk touches (an insertion counts as one line of context). */
function spanEnd(hunk: Hunk): number {
    return Math.max(hunk.end, hunk.start + 1);
}

/**
 * Choose the hunk that best matches a reported (0-based) line.
 * LLMs are often off by a line or two, so hunks within `tolerance` lines are accepted
 * and the closest one wins. Returns undefined if nothing is close enough.
 */
export function pickHunk(hunks: Hunk[], line0: number, tolerance = 2): Hunk | undefined {
    let best: Hunk | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (const hunk of hunks) {
        const last = spanEnd(hunk) - 1;
        const distance = line0 < hunk.start
            ? hunk.start - line0
            : line0 > last
                ? line0 - last
                : 0;

        if (distance < bestDistance) {
            best = hunk;
            bestDistance = distance;
        }
    }

    return bestDistance <= tolerance ? best : undefined;
}

/** True if the document still contains exactly the lines the hunk was computed against. */
export function hunkMatches(hunk: Hunk, originalLines: string[], docLines: string[]): boolean {
    if (hunk.start + originalLines.length > docLines.length) {
        return false;
    }
    return originalLines.every((text, offset) => docLines[hunk.start + offset] === text);
}

/**
 * Convert a hunk into a single text edit against the real document lines.
 * `docLines` must be the document's lines exactly as stored (including a trailing
 * empty line when the file ends with a newline).
 */
export function hunkToEdit(hunk: Hunk, docLines: string[], eol: string): TextEditSpec {

    const lineLength = (index: number) => docLines[index]?.length ?? 0;
    const text = hunk.replacement.join(eol);

    // Pure insertion
    if (hunk.start === hunk.end) {
        if (hunk.start < docLines.length) {
            return {
                startLine: hunk.start, startChar: 0,
                endLine: hunk.start, endChar: 0,
                newText: text + eol
            };
        }
        const last = Math.max(docLines.length - 1, 0);
        return {
            startLine: last, startChar: lineLength(last),
            endLine: last, endChar: lineLength(last),
            newText: eol + text
        };
    }

    // Replacement
    if (hunk.replacement.length > 0) {
        return {
            startLine: hunk.start, startChar: 0,
            endLine: hunk.end - 1, endChar: lineLength(hunk.end - 1),
            newText: text
        };
    }

    // Pure deletion: remove the whole lines including one line break.
    if (hunk.end < docLines.length) {
        return {
            startLine: hunk.start, startChar: 0,
            endLine: hunk.end, endChar: 0,
            newText: ''
        };
    }
    if (hunk.start > 0) {
        return {
            startLine: hunk.start - 1, startChar: lineLength(hunk.start - 1),
            endLine: hunk.end - 1, endChar: lineLength(hunk.end - 1),
            newText: ''
        };
    }
    return {
        startLine: 0, startChar: 0,
        endLine: hunk.end - 1, endChar: lineLength(hunk.end - 1),
        newText: ''
    };
}

/** Apply a TextEditSpec to an array of lines. Used by tests to verify edits are correct. */
export function applyEditSpec(docLines: string[], edit: TextEditSpec, eol = '\n'): string[] {
    const full = docLines.join(eol);
    const offsetOf = (line: number, character: number) => {
        let offset = 0;
        for (let i = 0; i < line; i++) {
            offset += docLines[i].length + eol.length;
        }
        return offset + character;
    };
    const start = offsetOf(edit.startLine, edit.startChar);
    const end = offsetOf(edit.endLine, edit.endChar);
    return (full.slice(0, start) + edit.newText + full.slice(end)).split(eol);
}
