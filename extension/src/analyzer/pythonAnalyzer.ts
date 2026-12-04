import { spawn } from 'child_process';

export interface PythonDiagnostic {
    line: number;
    message: string;
    severity: 'error' | 'warning' | 'info';
    /** Stable rule id, e.g. "unreachable-code" or "syntax-error". */
    rule?: string;
}

export interface AnalyzerResult {
    diagnostics: PythonDiagnostic[];
    /** True when the source does not compile; the only diagnostic is then the syntax error. */
    hasSyntaxError: boolean;
}

export interface AnalyzerOptions {
    /** Executable (or launcher such as "py") used to run the analyzer script. */
    pythonPath: string;
    /** Extra arguments placed before the script, e.g. ["-3"] for the Windows "py" launcher. */
    pythonArgs?: string[];
    /** Absolute path of pythonAstAnalyzer.py. */
    scriptPath: string;
    timeoutMs?: number;
}

const SYNTAX_RULE = 'syntax-error';

/**
 * Run the Python AST analyzer on source text (passed via stdin, so unsaved editor
 * contents are analysed and nothing is written to disk).
 *
 * Rejects when the analyzer itself fails, so a broken setup can never be
 * mistaken for "no bugs found".
 */
export function analyzePythonSource(
    source: string,
    options: AnalyzerOptions
): Promise<AnalyzerResult> {

    return new Promise((resolve, reject) => {

        const child = spawn(
            options.pythonPath,
            [...(options.pythonArgs ?? []), options.scriptPath, '--stdin'],
            { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
        );

        let stdout = '';
        let stderr = '';
        let settled = false;

        const finish = (action: () => void) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            action();
        };

        const timer = setTimeout(() => {
            finish(() => {
                child.kill();
                reject(new Error('The Python analyzer timed out.'));
            });
        }, options.timeoutMs ?? 20000);

        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => { stdout += chunk; });
        child.stderr.on('data', (chunk: string) => { stderr += chunk; });

        child.on('error', (error: NodeJS.ErrnoException) => {
            finish(() => reject(new Error(
                error.code === 'ENOENT'
                    ? `Python was not found ("${options.pythonPath}"). Set "devfix-ai.python.path" to your Python executable.`
                    : `Could not start Python: ${error.message}`
            )));
        });

        child.on('close', (code) => {
            finish(() => {
                if (code !== 0) {
                    reject(new Error(`The Python analyzer exited with code ${code}: ${stderr.trim() || 'no details'}`));
                    return;
                }
                try {
                    const diagnostics = JSON.parse(stdout) as PythonDiagnostic[];
                    resolve({
                        diagnostics,
                        hasSyntaxError: diagnostics.some((d) => d.rule === SYNTAX_RULE)
                    });
                } catch {
                    reject(new Error(`Could not parse the analyzer output: ${stdout.slice(0, 200)}`));
                }
            });
        });

        // A process that dies before reading stdin raises EPIPE; 'close' reports the real cause.
        child.stdin.on('error', () => undefined);
        child.stdin.end(source, 'utf8');
    });
}
