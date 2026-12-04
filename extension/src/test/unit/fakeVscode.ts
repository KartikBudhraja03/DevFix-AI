/**
 * A tiny in-memory stand-in for the parts of the `vscode` API that DevFix AI uses.
 * It lets the real extension code run under plain Node + mocha so the whole pipeline
 * (real Python analyzer, mock Ollama server, Quick Fix provider) can be tested
 * without launching VS Code.
 *
 * This is NOT a substitute for testing inside real VS Code (see src/test/extension.test.ts).
 */

export class Position {
    constructor(public line: number, public character: number) { }
}

export class Range {
    start: Position;
    end: Position;
    constructor(a: number | Position, b: number | Position, c?: number, d?: number) {
        if (typeof a === 'number') {
            this.start = new Position(a, b as number);
            this.end = new Position(c as number, d as number);
        } else {
            this.start = a;
            this.end = b as Position;
        }
    }
}

export enum DiagnosticSeverity { Error = 0, Warning = 1, Information = 2, Hint = 3 }
export enum EndOfLine { LF = 1, CRLF = 2 }
export enum ProgressLocation { Notification = 15, Window = 10 }

export class Diagnostic {
    source?: string;
    code?: string | number;
    constructor(public range: Range, public message: string, public severity: DiagnosticSeverity = DiagnosticSeverity.Error) { }
}

export class CodeActionKind {
    static readonly QuickFix = new CodeActionKind('quickfix');
    constructor(public value: string) { }
}

export class CodeAction {
    edit?: WorkspaceEdit;
    command?: { title: string; command: string };
    diagnostics?: Diagnostic[];
    isPreferred?: boolean;
    constructor(public title: string, public kind?: CodeActionKind) { }
}

export class WorkspaceEdit {
    edits: { uri: Uri; range: Range; newText: string }[] = [];
    replace(uri: Uri, range: Range, newText: string) {
        this.edits.push({ uri, range, newText });
    }
}

export class Uri {
    constructor(public readonly fsPath: string) { }
    static file(path: string) { return new Uri(path); }
    toString() { return `file://${this.fsPath}`; }
}

export class FakeDocument {
    version = 1;
    languageId = 'python';
    constructor(public uri: Uri, private text: string) { }
    get fileName() { return this.uri.fsPath; }
    get eol() { return this.text.includes('\r\n') ? EndOfLine.CRLF : EndOfLine.LF; }
    get lineCount() { return this.text.split(/\r?\n/).length; }
    getText() { return this.text; }
    lineAt(index: number) {
        const text = this.text.split(/\r?\n/)[index];
        return { text, range: new Range(index, 0, index, text.length) };
    }
    /** Simulate the user typing. */
    setText(text: string) { this.text = text; this.version++; }
}

// ---------------------------------------------------------------------------
// Observable state shared with tests
// ---------------------------------------------------------------------------

type Handler = (...args: unknown[]) => unknown;

class FakeCollection {
    readonly map = new Map<string, Diagnostic[]>();
    set(uri: Uri, diagnostics: Diagnostic[]) { this.map.set(uri.toString(), diagnostics); }
    get(uri: Uri) { return this.map.get(uri.toString()); }
    delete(uri: Uri) { this.map.delete(uri.toString()); }
    clear() { this.map.clear(); }
    dispose() { /* nothing */ }
}

class FakeChannel {
    lines: string[] = [];
    shown = 0;
    appendLine(line: string) { this.lines.push(line); }
    clear() { this.lines = []; }
    show() { this.shown++; }
    dispose() { /* nothing */ }
    get text() { return this.lines.join('\n'); }
}

export interface Notice { level: 'info' | 'warn' | 'error'; message: string }

export const state = {
    commands: new Map<string, Handler>(),
    providers: [] as { selector: unknown; provider: { provideCodeActions: (...args: unknown[]) => CodeAction[] } }[],
    collections: new Map<string, FakeCollection>(),
    channels: new Map<string, FakeChannel>(),
    notices: [] as Notice[],
    settings: {} as Record<string, unknown>,
    activeEditor: undefined as { document: FakeDocument } | undefined,
    saveListeners: [] as ((doc: FakeDocument) => void)[],
    closeListeners: [] as ((doc: FakeDocument) => void)[],
    cancelListeners: [] as (() => void)[],
    errorChoice: undefined as string | undefined,
    executed: [] as { command: string; args: unknown[] }[]
};

export function resetState(): void {
    state.commands.clear();
    state.providers.length = 0;
    state.collections.clear();
    state.channels.clear();
    state.notices.length = 0;
    state.settings = {};
    state.activeEditor = undefined;
    state.saveListeners.length = 0;
    state.closeListeners.length = 0;
    state.cancelListeners.length = 0;
    state.errorChoice = undefined;
    state.executed.length = 0;
}

/** Simulate the user pressing Cancel on the progress notification. */
export function pressCancel(): void {
    state.cancelListeners.forEach((listener) => listener());
}

export function channel(name: string): FakeChannel {
    return state.channels.get(name) as FakeChannel;
}

export function collection(name: string): FakeCollection {
    return state.collections.get(name) as FakeCollection;
}

const disposable = { dispose() { /* nothing */ } };

const notice = (level: Notice['level']) => (message: string) => {
    state.notices.push({ level, message });
    return Promise.resolve(level === 'error' ? state.errorChoice : undefined);
};

// ---------------------------------------------------------------------------
// The module that `require('vscode')` resolves to under test
// ---------------------------------------------------------------------------

export const fakeVscode = {
    Position, Range, Diagnostic, DiagnosticSeverity, CodeAction, CodeActionKind,
    WorkspaceEdit, EndOfLine, ProgressLocation, Uri,

    languages: {
        createDiagnosticCollection(name: string) {
            const created = new FakeCollection();
            state.collections.set(name, created);
            return created;
        },
        registerCodeActionsProvider(selector: unknown, provider: never) {
            state.providers.push({ selector, provider });
            return disposable;
        }
    },

    window: {
        createOutputChannel(name: string) {
            const created = new FakeChannel();
            state.channels.set(name, created);
            return created;
        },
        showInformationMessage: notice('info'),
        showWarningMessage: notice('warn'),
        showErrorMessage: notice('error'),
        get activeTextEditor() { return state.activeEditor; },
        withProgress(_options: unknown, task: (progress: { report(v: unknown): void }, token: { onCancellationRequested(cb: () => void): void }) => Promise<void>) {
            return task(
                { report() { /* ignore */ } },
                { onCancellationRequested(cb) { state.cancelListeners.push(cb); } }
            );
        }
    },

    commands: {
        registerCommand(id: string, handler: Handler) {
            state.commands.set(id, handler);
            return disposable;
        },
        executeCommand(id: string, ...args: unknown[]) {
            state.executed.push({ command: id, args });
            const handler = state.commands.get(id);
            return Promise.resolve(handler ? handler(...args) : undefined);
        }
    },

    workspace: {
        getConfiguration() {
            return {
                get<T>(key: string, fallback: T): T {
                    return (key in state.settings ? state.settings[key] : fallback) as T;
                }
            };
        },
        onDidSaveTextDocument(listener: (doc: FakeDocument) => void) {
            state.saveListeners.push(listener);
            return disposable;
        },
        onDidCloseTextDocument(listener: (doc: FakeDocument) => void) {
            state.closeListeners.push(listener);
            return disposable;
        },
        onDidChangeConfiguration() { return disposable; }
    },

    extensions: {
        getExtension() { return undefined; }
    }
};
