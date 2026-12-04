/**
 * Parsing of the AI model's answer. Pure functions (no VS Code imports).
 *
 * Supports both the classic format:
 *   BUG:
 *   LINE: 2
 *   <short bug description>
 *   ...
 *   CORRECTED CODE:
 *   ```python ... ```
 *
 * And the bilingual educational format:
 *   BUG NAME:
 *   <name>
 *   LINE NUMBER:
 *   2
 *   ...
 *   5. CORRECTED CODE:
 *   ```python ... ```
 */

export interface RawAIFix {
    /** 1-based line the model says the bug is on. */
    line: number;
    description: string;
    /** The complete corrected file as returned by the model. */
    correctedCode: string;
}

const CODE_BLOCK = /CORRECTED CODE\s*:\s*```(?:python|py)?[^\S\r\n]*\r?\n?([\s\S]*?)```/i;
const CODE_BLOCK_GLOBAL = new RegExp(CODE_BLOCK.source, 'gi');
const SECTION_SPLIT = /(?=^\s*(?:BUG\s*:|(?:BUG\s+NAME\s*:)))/im;
const SECTION_START = /^\s*(?:BUG\s*:|BUG\s+NAME\s*:)/i;

/**
 * Qwen3 and other reasoning models emit their chain of thought inside <think> tags.
 * Remove it so it can neither pollute the output nor be mistaken for a BUG section.
 * An unterminated <think> (truncated answer) is removed to the end of the text.
 */
export function stripThinking(text: string): string {
    return text
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/<think>[\s\S]*$/i, '')
        .trim();
}

/** True when the model explicitly says the code is fine. */
export function saysNoBugs(text: string): boolean {
    return /\bNO\s+BUGS?\s+FOUND\b/i.test(text) && !SECTION_START.test(text) && !/^\s*(?:BUG\s*:|BUG\s+NAME\s*:)/im.test(text);
}

/** Remove leading blank lines and trailing whitespace but keep the first line's indentation. */
function cleanCode(code: string): string {
    return code.replace(/^(?:[^\S\r\n]*\r?\n)+/, '').replace(/\s+$/, '');
}

export function extractAIFixes(
    aiResponse: string,
    fallbackLines: number[] = []
): RawAIFix[] {

    const response = stripThinking(aiResponse);
    const fixes: RawAIFix[] = [];

    const globalBlocks = [...response.matchAll(CODE_BLOCK_GLOBAL)]
        .map((match) => cleanCode(match[1]))
        .filter((code) => code.length > 0);

    const sections = response
        .split(SECTION_SPLIT)
        .filter((section) => SECTION_START.test(section));

    // The model ignored the BUG format: still offer every corrected block it produced.
    if (sections.length === 0) {
        globalBlocks.forEach((correctedCode, index) => {
            fixes.push({
                line: fallbackLines[index] ?? fallbackLines[0] ?? 1,
                description: 'AI suggested fix',
                correctedCode
            });
        });
        return fixes;
    }

    sections.forEach((section, index) => {

        const lineMatch =
            section.match(/\bLINE\s+NUMBER\s*:\s*(?:\r?\n)?\s*(\d+)\b/i) ??
            section.match(/\bLINE\s*:\s*(\d+)\b/i) ??
            section.match(/\bLine\s+(\d+)\s*:/i);

        const line = lineMatch
            ? parseInt(lineMatch[1], 10)
            : (fallbackLines[index] ?? fallbackLines[0] ?? 1);

        const bugNameMatch = section.match(
            /^\s*BUG\s+NAME\s*:\s*(?:\r?\n)?([^\r\n]+)/i
        );
        const bugMatch = section.match(
            /^\s*BUG\s*:\s*(?:\r?\n)?(?:LINE\s*:\s*\d+\s*)?\r?\n?([^\r\n]+)/i
        );

        const description = (bugNameMatch?.[1] ?? bugMatch?.[1] ?? 'AI detected a possible bug').trim();

        const sectionBlock = section.match(CODE_BLOCK);
        // If the model supplied one combined block instead of one per bug, reuse it.
        const correctedCode = sectionBlock
            ? cleanCode(sectionBlock[1])
            : (globalBlocks[index] ?? globalBlocks[0] ?? '');

        if (!correctedCode) {
            return;
        }

        fixes.push({ line, description, correctedCode });
    });

    return fixes;
}
