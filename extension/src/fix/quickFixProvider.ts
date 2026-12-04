import * as vscode from 'vscode';
import { SuggestedFix } from './fixBuilder';
import { hunkMatches, hunkToEdit } from './lineDiff';

/** Internal command run after a Quick Fix has been applied (re-analyses the file). */
export const FIX_APPLIED_COMMAND = 'devfix-ai.fixApplied';

/** Diagnostic `source` used by every DevFix AI diagnostic. */
export const DIAGNOSTIC_SOURCE = 'DevFix AI';

/**
 * In-memory store of suggested fixes per document.
 * Fixes are only ever applied when the user explicitly clicks a Quick Fix.
 */
export class FixStore {

    private readonly fixes = new Map<string, SuggestedFix[]>();

    set(uri: vscode.Uri, fixes: SuggestedFix[]): void {
        if (fixes.length === 0) {
            this.fixes.delete(uri.toString());
        } else {
            this.fixes.set(uri.toString(), fixes);
        }
    }

    get(uri: vscode.Uri): SuggestedFix[] {
        return this.fixes.get(uri.toString()) ?? [];
    }

    has(uri: vscode.Uri): boolean {
        return this.get(uri).length > 0;
    }

    delete(uri: vscode.Uri): void {
        this.fixes.delete(uri.toString());
    }

    clear(): void {
        this.fixes.clear();
    }
}

export function documentLines(document: vscode.TextDocument): string[] {
    return document.getText().split(/\r?\n/);
}

export class DevFixCodeActionProvider implements vscode.CodeActionProvider {

    constructor(private readonly store: FixStore) { }

    provideCodeActions(
        document: vscode.TextDocument,
        range: vscode.Range | vscode.Selection,
        context: vscode.CodeActionContext
    ): vscode.CodeAction[] {

        const fixes = this.store.get(document.uri);
        if (fixes.length === 0) {
            return [];
        }

        const lines = documentLines(document);
        const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
        const actions: vscode.CodeAction[] = [];

        for (const fix of fixes) {

            const first = fix.hunk.start;
            const last = Math.max(fix.hunk.end, fix.hunk.start + 1) - 1;

            const diagnosticsHere = context.diagnostics.filter(
                (diagnostic) =>
                    diagnostic.source === DIAGNOSTIC_SOURCE &&
                    diagnostic.range.start.line >= first &&
                    diagnostic.range.start.line <= last
            );

            const rangeTouchesFix = range.start.line <= last && range.end.line >= first;

            if (!rangeTouchesFix && diagnosticsHere.length === 0) {
                continue;
            }

            // The file changed since the analysis: never apply a fix to lines that are not
            // exactly what the AI looked at.
            if (!hunkMatches(fix.hunk, fix.originalLines, lines)) {
                continue;
            }

            const spec = hunkToEdit(fix.hunk, lines, eol);
            const edit = new vscode.WorkspaceEdit();
            edit.replace(
                document.uri,
                new vscode.Range(spec.startLine, spec.startChar, spec.endLine, spec.endChar),
                spec.newText
            );

            const action = new vscode.CodeAction(
                `✨ Apply fix: ${fix.description}`,
                vscode.CodeActionKind.QuickFix
            );
            action.edit = edit;
            action.diagnostics = diagnosticsHere;
            // Never mark as preferred: VS Code must not pick a fix on the user's behalf.
            action.isPreferred = false;
            action.command = {
                title: 'DevFix AI: Apply suggested fix',
                command: FIX_APPLIED_COMMAND
            };

            actions.push(action);
        }

        return actions;
    }
}
