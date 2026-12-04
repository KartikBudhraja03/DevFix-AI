import { spawn } from 'child_process';
import * as vscode from 'vscode';
import * as path from 'path';
import { analyzePythonSource, PythonDiagnostic } from './analyzer/pythonAnalyzer';
import { resetPythonCache, resolvePython } from './analyzer/pythonRuntime';
import { analyzeProjectDependencies } from './analyzer/projectAnalyzer';
import { OllamaError, askOllama } from './ai/ollamaClient';
import { buildPrompt, describeFindings } from './ai/prompt';
import { extractAIFixes, saysNoBugs, stripThinking } from './ai/fixParser';
import { buildFixes } from './fix/fixBuilder';
import {
    DIAGNOSTIC_SOURCE,
    DevFixCodeActionProvider,
    FIX_APPLIED_COMMAND,
    FixStore
} from './fix/quickFixProvider';
import { DevFixConfig, getConfig } from './config';

const COMMAND_ANALYZE = 'devfix-ai.analyzeCurrentFile';
const COMMAND_ANALYZE_PROJECT = 'devfix-ai.analyzeProject';
const COMMAND_CLEAR = 'devfix-ai.clearDiagnostics';
const COMMAND_SHOW_OUTPUT = 'devfix-ai.showOutput';

interface Services {
    diagnostics: vscode.DiagnosticCollection;
    output: vscode.OutputChannel;
    log: vscode.OutputChannel;
    store: FixStore;
    scriptPath: string;
    inflight: Map<string, AbortController>;
    crossFileDiagnosticUris: Set<vscode.Uri>;
    impactAiController?: AbortController;
    aiQueue: Promise<void>;
    lastCompleted: Map<string, { version: number; aiEnabled: boolean; model: string }>;
}

const CROSS_FILE_CODES = new Set<string>([
    'cross-file-argument-mismatch',
    'missing-imported-function'
]);

function isCrossFileDiagnostic(diagnostic: vscode.Diagnostic): boolean {
    return typeof diagnostic.code === 'string' && CROSS_FILE_CODES.has(diagnostic.code);
}

/**
 * Run AI requests one at a time so local Ollama GPU inference never contends
 * between main deep analysis and background cross-file impact explanation.
 */
function enqueueOllama<T>(services: Services, task: () => Promise<T>): Promise<T> {
    const run = services.aiQueue.then(task, task);
    services.aiQueue = run.then(
        () => undefined,
        () => undefined
    );
    return run;
}

interface Messenger {
    readonly silent: boolean;
    info(message: string): void;
    warn(message: string): void;
    error(message: string, ...actions: string[]): Thenable<string | undefined> | void;
}

function isPython(document: vscode.TextDocument): boolean {
    return document.languageId === 'python' || document.fileName.endsWith('.py');
}

function createMessenger(silent: boolean, log: (message: string) => void): Messenger {
    if (silent) {
        return {
            silent,
            info: (message) => log(message),
            warn: (message) => log(message),
            error: (message) => log(message)
        };
    }

    return {
        silent,
        info: (message) => { void vscode.window.showInformationMessage(message); },
        warn: (message) => { void vscode.window.showWarningMessage(message); },
        error: (message, ...actions) => vscode.window.showErrorMessage(message, ...actions)
    };
}

function toDiagnostic(
    document: vscode.TextDocument,
    line: number,
    message: string,
    severity: vscode.DiagnosticSeverity,
    code?: string
): vscode.Diagnostic {
    const lineIndex = Math.min(Math.max(line - 1, 0), document.lineCount - 1);
    const text = document.lineAt(lineIndex);

    const diagnostic = new vscode.Diagnostic(
        new vscode.Range(lineIndex, 0, lineIndex, text.text.length),
        `${DIAGNOSTIC_SOURCE}: ${message}`,
        severity
    );

    diagnostic.source = DIAGNOSTIC_SOURCE;

    if (code) {
        diagnostic.code = code;
    }

    return diagnostic;
}

function formatSyntaxErrorBilingual(finding: PythonDiagnostic): string {
    const isIndentation = /IndentationError|TabError/i.test(finding.message);
    const missingColon = /expected ':'/i.test(finding.message);

    const englishExplanation = isIndentation
        ? `Python detected an indentation problem (${finding.message}). Code blocks must use consistent spaces.`
        : missingColon
            ? `Python expected a colon ':' at the end of the statement on line ${finding.line} (${finding.message}).`
            : `Python could not parse this line because its syntax is invalid (${finding.message}).`;

    const hinglishExplanation = isIndentation
        ? `Python mein line ${finding.line} par indentation (spacing) galat hai. Block ke andar consistent spaces use karne padte hain.`
        : missingColon
            ? `Line ${finding.line} ke end mein colon ':' lagana bhool gaye hain. Python mein function, loop, ya if statement ke baad ':' zaroori hota hai.`
            : `Line ${finding.line} par Python syntax rule break hua hai (${finding.message}), isliye Python code ko parse nahi kar pa raha.`;

    const rootCauseEn = isIndentation
        ? 'Python uses indentation to define code blocks instead of curly braces.'
        : missingColon
            ? 'Compound statements in Python require a trailing colon before an indented block.'
            : 'The statement violates Python grammar rules during parsing.';

    const rootCauseHi = isIndentation
        ? 'Python mein code blocks curly braces se nahi balki spaces (indentation) se define hote hain.'
        : missingColon
            ? 'Python mein def, if, for, while jaisi lines ke end mein colon ":" lagana compulsory hota hai.'
            : 'Code Python ke grammar rule ko follow nahi karta, isliye compile stage par SyntaxError aata hai.';

    const suggestedFix = isIndentation
        ? `Fix the leading spaces on line ${finding.line} (typically 4 spaces per indent level).`
        : missingColon
            ? `Add ':' at the end of line ${finding.line}.`
            : `Check line ${finding.line} for missing colons, brackets, quotes, or invalid keywords.`;

    return [
        '========================================',
        'DEVFIX AI – BILINGUAL BUG ANALYSIS',
        '========================================',
        '',
        'BUG NAME:',
        isIndentation ? 'IndentationError (Syntax Error)' : 'SyntaxError',
        '',
        'LINE NUMBER:',
        String(finding.line),
        '',
        '1. ENGLISH EXPLANATION:',
        englishExplanation,
        '',
        '2. HINGLISH EXPLANATION:',
        hinglishExplanation,
        '',
        '3. ROOT CAUSE:',
        `English: ${rootCauseEn}`,
        `Hinglish: ${rootCauseHi}`,
        '',
        '4. SUGGESTED FIX:',
        suggestedFix,
        '',
        '6. WHY DOES THE FIX WORK?',
        'English: Fixing the syntax lets Python parse and run the file properly.',
        'Hinglish: Syntax sahi karne ke baad Python AST aur compiler code ko bina error ke samajh paate hain.',
        '',
        '========================================'
    ].join('\n');
}

function severityOf(finding: PythonDiagnostic): vscode.DiagnosticSeverity {
    switch (finding.severity) {
        case 'error': return vscode.DiagnosticSeverity.Error;
        case 'info': return vscode.DiagnosticSeverity.Information;
        default: return vscode.DiagnosticSeverity.Warning;
    }
}
interface CrossFileScanOutcome {
    changedFile: string;
    totalIssues: number;
    impactPrompt?: string;
}

/**
 * Detect cross-file breaking changes when a Python file is modified.
 * Reports static issues in dependent files without modifying their code,
 * and prepares an optional AI explanation prompt to run after main analysis.
 */
async function analyzeCrossFileImpact(
    document: vscode.TextDocument,
    services: Services,
    config: DevFixConfig,
    signal: AbortSignal
): Promise<CrossFileScanOutcome | undefined> {
    if (
        document.uri.scheme !== 'file' ||
        typeof vscode.workspace.getWorkspaceFolder !== 'function'
    ) {
        return undefined;
    }

    let workspaceFolder: vscode.WorkspaceFolder | undefined;
    try {
        workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
    } catch {
        return undefined;
    }

    if (!workspaceFolder) {
        services.log.appendLine('Cross-file analysis skipped: no workspace folder found.');
        return undefined;
    }

    const python = await resolvePython(config.pythonPath, document.uri);

    if (!python || signal.aborted) {
        if (!python) {
            services.log.appendLine('Cross-file analysis skipped: Python interpreter not found.');
        }
        return undefined;
    }

    const analyzerPath = path.join(
        path.dirname(services.scriptPath),
        'pythonImpactAnalyzer.py'
    );

    const workspacePath = workspaceFolder.uri.fsPath;
    const changedFilePath = document.uri.fsPath;

    // Clear only previously generated cross-file diagnostics.
    for (const uri of services.crossFileDiagnosticUris) {
        const existing = services.diagnostics.get(uri) ?? [];
        const remaining = existing.filter((diagnostic) => !isCrossFileDiagnostic(diagnostic));
        services.diagnostics.set(uri, remaining);
    }

    services.crossFileDiagnosticUris.clear();
    services.log.appendLine(`Starting cross-file impact analysis: ${document.fileName}`);

    return new Promise((resolve) => {
        const child = spawn(python.command, [
            ...python.args,
            analyzerPath,
            '--analyze',
            workspacePath,
            changedFilePath
        ], {
            cwd: workspacePath,
            windowsHide: true
        });

        let stdout = '';
        let stderr = '';
        let settled = false;

        const finish = (outcome: CrossFileScanOutcome | undefined) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
            resolve(outcome);
        };

        const timer = setTimeout(() => {
            child.kill();
            services.log.appendLine('Cross-file analyzer timed out.');
            finish(undefined);
        }, 15000);

        const onAbort = () => {
            child.kill();
            finish(undefined);
        };
        signal.addEventListener('abort', onAbort, { once: true });

        child.stdout.on('data', (data: Buffer) => {
            stdout += data.toString();
        });

        child.stderr.on('data', (data: Buffer) => {
            stderr += data.toString();
        });

        child.on('error', (error) => {
            services.log.appendLine(`Cross-file analyzer error: ${error.message}`);
            finish(undefined);
        });

        child.on('close', async (code) => {
            if (settled) {
                return;
            }

            if (code !== 0) {
                services.log.appendLine(
                    `Cross-file analyzer exited with code ${code}: ${stderr}`
                );
                finish(undefined);
                return;
            }

            try {
                const result = JSON.parse(stdout);

                services.log.appendLine(
                    `Cross-file scan completed: ${result.scannedFiles} files scanned, ` +
                    `${result.affectedFiles?.length ?? 0} affected files, ` +
                    `${result.totalIssues} issue(s).`
                );

                const impactReport: string[] = [];

                impactReport.push('');
                impactReport.push('==========================================');
                impactReport.push('       DEVFIX AI - IMPACT REPORT');
                impactReport.push('==========================================');
                impactReport.push(`Changed File: ${result.changedFile}`);
                impactReport.push(`Files Scanned: ${result.scannedFiles}`);
                impactReport.push(`Affected Files: ${result.affectedFiles?.length ?? 0}`);
                impactReport.push(`Total Breaking Issues: ${result.totalIssues}`);
                impactReport.push('');
                impactReport.push('AFFECTED FILE DETAILS');
                impactReport.push('------------------------------------------');

                if (result.diagnostics?.length) {
                    for (const finding of result.diagnostics) {
                        impactReport.push(`File: ${finding.file}`);
                        impactReport.push(`Line: ${finding.line}`);
                        impactReport.push(`Severity: ${finding.severity}`);
                        impactReport.push(`Rule: ${finding.rule}`);
                        impactReport.push(`Issue: ${finding.message}`);
                        impactReport.push('------------------------------------------');
                    }
                } else {
                    impactReport.push('No breaking changes detected.');
                }

                impactReport.push('==========================================');
                impactReport.push('           END OF IMPACT REPORT');
                impactReport.push('==========================================');

                services.log.appendLine(impactReport.join('\n'));

                let impactPrompt: string | undefined;
                if (config.aiEnabled && result.diagnostics?.length > 0) {
                    impactPrompt = `/no_think

You are DevFix AI, a Python debugging assistant.

Analyze these cross-file breaking changes.

Changed File: ${result.changedFile}

Issues:
${result.diagnostics.slice(0, 4).map((finding: { file: string; line: number; rule: string; message: string }) =>
    `${finding.file}:${finding.line}
Rule: ${finding.rule}
Problem: ${finding.message}`
).join('\n\n')}

Provide:
1. Why the dependent calls are broken.
2. Which arguments are missing or mismatched.
3. Short corrected Python call examples.

Rules:
- Maximum 120 words.
- Simple language, no chain-of-thought.
- Do not claim an unverified fix is guaranteed to work.
`;
                }

                for (const finding of result.diagnostics ?? []) {
                    const affectedPath = path.resolve(workspacePath, finding.file);

                    try {
                        const affectedDocument = await vscode.workspace.openTextDocument(
                            vscode.Uri.file(affectedPath)
                        );

                        const diagnostic = toDiagnostic(
                            affectedDocument,
                            finding.line,
                            finding.message,
                            severityOf(finding),
                            finding.rule
                        );

                        const existing = services.diagnostics.get(affectedDocument.uri) ?? [];

                        const duplicate = existing.some(
                            (item) => item.code === diagnostic.code &&
                                item.message === diagnostic.message &&
                                item.range.start.line === diagnostic.range.start.line
                        );

                        if (!duplicate) {
                            services.diagnostics.set(
                                affectedDocument.uri,
                                [...existing, diagnostic]
                            );
                            services.crossFileDiagnosticUris.add(affectedDocument.uri);
                        }

                        services.log.appendLine(
                            `Impact found in ${finding.file}:${finding.line} - ${finding.message}`
                        );
                    } catch (error) {
                        services.log.appendLine(
                            `Could not open affected file ${finding.file}: ${String(error)}`
                        );
                    }
                }

                finish({
                    changedFile: String(result.changedFile ?? changedFilePath),
                    totalIssues: Number(result.totalIssues ?? 0),
                    impactPrompt
                });
            } catch (error) {
                services.log.appendLine(
                    `Could not parse cross-file analyzer output: ${String(error)}`
                );
                services.log.appendLine(stdout);
                finish(undefined);
            }
        });
    });
}

function scheduleImpactExplanation(
    outcome: CrossFileScanOutcome | undefined,
    config: DevFixConfig,
    services: Services
): void {
    if (!outcome?.impactPrompt || !config.aiEnabled) {
        return;
    }

    services.impactAiController?.abort();
    const impactController = new AbortController();
    services.impactAiController = impactController;

    services.log.appendLine('Queued AI Impact Explanation after main analysis...');

    const prompt = outcome.impactPrompt;

    void enqueueOllama(services, () =>
        askOllama(prompt, {
            baseUrl: config.ollamaUrl,
            model: config.model,
            timeoutMs: config.timeoutMs,
            temperature: 0.1,
            think: false,
            numPredict: 350,
            signal: impactController.signal
        })
    )
        .then((aiExplanation) => {
            const clean = stripThinking(aiExplanation);
            services.log.appendLine('');
            services.log.appendLine('==========================================');
            services.log.appendLine('       AI IMPACT EXPLANATION');
            services.log.appendLine('==========================================');
            services.log.appendLine(clean);
            services.log.appendLine('==========================================');
            services.log.appendLine('AI Impact Explanation completed.');
        })
        .catch((error) => {
            if (error instanceof OllamaError && error.kind === 'cancelled') {
                return;
            }
            services.log.appendLine(
                `AI Impact Explanation failed: ${String(error)}`
            );
        })
        .finally(() => {
            if (services.impactAiController === impactController) {
                services.impactAiController = undefined;
            }
        });
}

/**
 * Run static analysis on a related Python file.
 * AI is intentionally not called for dependent files to keep analysis fast.
 */
async function analyzeRelatedDocument(
    document: vscode.TextDocument,
    python: { command: string; args: string[] },
    services: Services
): Promise<number> {
    const result = await analyzePythonSource(document.getText(), {
        pythonPath: python.command,
        pythonArgs: python.args,
        scriptPath: services.scriptPath
    });

    const diagnostics = result.diagnostics.map((finding) =>
        toDiagnostic(
            document,
            finding.line,
            finding.message,
            severityOf(finding),
            finding.rule
        )
    );

    const existingCrossFile = (services.diagnostics.get(document.uri) ?? []).filter(isCrossFileDiagnostic);

    services.diagnostics.set(document.uri, [...diagnostics, ...existingCrossFile]);
    services.store.delete(document.uri);

    return diagnostics.length;
}

/**
 * Analyze direct dependants of a saved Python file.
 */
async function analyzeRelatedFiles(
    document: vscode.TextDocument,
    services: Services
): Promise<void> {
    const log = (message: string) =>
        services.log.appendLine(`[${new Date().toISOString()}] ${message}`);

    try {
        const dependencies = await analyzeProjectDependencies(document.uri);

        log(
            `Dependency scan: ${dependencies.scannedFiles} Python file(s) scanned; ` +
            `${dependencies.relatedFiles.length} related file(s) found.`
        );

        if (dependencies.relatedFiles.length === 0) {
            return;
        }

        const config = getConfig(document.uri);
        const python = await resolvePython(config.pythonPath, document.uri);

        if (!python) {
            log('Related-file analysis skipped: Python interpreter not found.');
            return;
        }

        let totalIssues = 0;
        let analyzedFiles = 0;

        for (const dependency of dependencies.relatedFiles) {
            try {
                const relatedDocument = await vscode.workspace.openTextDocument(
                    dependency.file
                );

                const count = await analyzeRelatedDocument(
                    relatedDocument,
                    python,
                    services
                );

                totalIssues += count;
                analyzedFiles++;

                log(
                    `Related file analyzed: ${dependency.relativePath} — ${count} finding(s).`
                );
            } catch (error) {
                log(
                    `Could not analyze ${dependency.relativePath}: ${String(error)}`
                );
            }
        }

        log(
            `Related-file analysis completed: ${analyzedFiles} file(s), ` +
            `${totalIssues} static finding(s).`
        );

        if (analyzedFiles > 0) {
            void vscode.window.showInformationMessage(
                `DevFix AI: Checked ${analyzedFiles} related file(s); ` +
                `found ${totalIssues} static issue(s).`
            );
        }
    } catch (error) {
        log(`Dependency analysis failed: ${String(error)}`);
    }
}

/**
 * Analyze every Python file in the current workspace.
 * This is a static project-wide scan; no AI requests are made.
 */
async function analyzeEntireProject(services: Services): Promise<void> {
    const folders = vscode.workspace.workspaceFolders;

    if (!folders || folders.length === 0) {
        void vscode.window.showWarningMessage(
            'DevFix AI: Open a project folder first.'
        );
        return;
    }

    const files = await vscode.workspace.findFiles(
        '**/*.py',
        '**/{.git,node_modules,.venv,venv,env,__pycache__,dist,build}/**',
        2000
    );

    if (files.length === 0) {
        void vscode.window.showInformationMessage(
            'DevFix AI: No Python files found in the workspace.'
        );
        return;
    }

    const firstFolder = folders[0];
    const config = getConfig(firstFolder.uri);
    const python = await resolvePython(config.pythonPath, firstFolder.uri);

    if (!python) {
        void vscode.window.showErrorMessage(
            'DevFix AI: Python interpreter not found.'
        );
        return;
    }

    let analyzedFiles = 0;
    let totalIssues = 0;
    let failedFiles = 0;

    services.output.clear();
    services.output.appendLine('========================================');
    services.output.appendLine('       DEVFIX AI PROJECT ANALYSIS');
    services.output.appendLine('========================================');
    services.output.appendLine(`Python files discovered: ${files.length}`);
    services.output.appendLine('');

    await vscode.window.withProgress(
        {
            location: vscode.ProgressLocation.Notification,
            title: 'DevFix AI: Analyzing Project',
            cancellable: true
        },
        async (progress, token) => {
            for (let index = 0; index < files.length; index++) {
                if (token.isCancellationRequested) {
                    break;
                }

                const file = files[index];

                progress.report({
                    message: `Checking ${index + 1}/${files.length}: ${path.basename(file.fsPath)}`,
                    increment: 100 / files.length
                });

                try {
                    const document = await vscode.workspace.openTextDocument(file);

                    const result = await analyzePythonSource(
                        document.getText(),
                        {
                            pythonPath: python.command,
                            pythonArgs: python.args,
                            scriptPath: services.scriptPath
                        }
                    );

                    const diagnostics = result.diagnostics.map((finding) =>
                        toDiagnostic(
                            document,
                            finding.line,
                            finding.message,
                            severityOf(finding),
                            finding.rule
                        )
                    );

                    services.diagnostics.set(file, diagnostics);
                    services.store.delete(file);

                    analyzedFiles++;
                    totalIssues += diagnostics.length;

                    const relativePath = path.relative(
                        firstFolder.uri.fsPath,
                        file.fsPath
                    );

                    services.output.appendLine(
                        `${relativePath}: ${diagnostics.length} issue(s)`
                    );
                } catch (error) {
                    failedFiles++;
                    services.output.appendLine(
                        `FAILED: ${file.fsPath} — ${String(error)}`
                    );
                }
            }
        }
    );

    services.output.appendLine('');
    services.output.appendLine('========================================');
    services.output.appendLine(`Files analyzed: ${analyzedFiles}`);
    services.output.appendLine(`Total issues: ${totalIssues}`);
    services.output.appendLine(`Failed files: ${failedFiles}`);
    services.output.appendLine('========================================');

    services.output.show(true);

    void vscode.window.showInformationMessage(
        `DevFix AI: Project scan completed. ${analyzedFiles} files analyzed, ` +
        `${totalIssues} issue(s) found, ${failedFiles} failed.`
    );
}

/**
 * Full pipeline for one document:
 * syntax check + AST analysis -> local AI review -> diagnostics and Quick Fixes.
 */
async function analyzeDocument(
    document: vscode.TextDocument,
    config: DevFixConfig,
    services: Services,
    signal: AbortSignal,
    report: (message: string) => void,
    ui: Messenger
): Promise<boolean> {
    const { diagnostics, output, store } = services;
    const key = document.uri.toString();

    const log = (message: string) =>
        services.log.appendLine(`[${new Date().toISOString()}] ${message}`);

    const startedAt = Date.now();

    report('Starting analysis...');
    log('STEP 1/5: Starting analysis.');

    const python = await resolvePython(config.pythonPath, document.uri);

    if (!python) {
        report('Analysis failed: Python interpreter not found.');
        const choice = await ui.error(
            '❌ DevFix AI could not find Python. Install Python or set "devfix-ai.python.path".',
            'Open Settings'
        );

        if (choice === 'Open Settings') {
            void vscode.commands.executeCommand(
                'workbench.action.openSettings',
                'devfix-ai.python.path'
            );
        }

        return false;
    }

    const source = document.getText();
    const version = document.version;

    report('Running static analysis (syntax + AST)...');
    log('STEP 2/5: Running static analysis (syntax + AST).');

    let analysis;

    try {
        analysis = await analyzePythonSource(source, {
            pythonPath: python.command,
            pythonArgs: python.args,
            scriptPath: services.scriptPath
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log(`Static analyzer failed: ${message}`);
        report('Analysis failed.');
        if (!ui.silent) {
            output.clear();
            output.appendLine('========================================');
            output.appendLine('        ❌ DEVFIX AI ANALYSIS FAILED');
            output.appendLine('========================================');
            output.appendLine(message);
            output.show(true);
        }
        ui.error(`❌ DevFix AI analysis failed: ${message}`);
        return false;
    }

    if (signal.aborted) {
        return false;
    }

    store.delete(document.uri);

    const staticDiagnostics = analysis.diagnostics.map((finding) =>
        toDiagnostic(
            document,
            finding.line,
            finding.message,
            severityOf(finding),
            finding.rule
        )
    );

    diagnostics.set(document.uri, staticDiagnostics);

    if (analysis.hasSyntaxError) {
        log('Syntax error found; skipping AI analysis.');
        if (analysis.diagnostics.length > 0) {
            output.clear();
            output.appendLine(formatSyntaxErrorBilingual(analysis.diagnostics[0]));
            if (!ui.silent) {
                output.show(true);
            }
        }
        report('Completed with syntax error.');
        ui.error('❌ DevFix AI found a Python syntax error.');
        return true;
    }

    log(`Static analysis finished: ${analysis.diagnostics.length} finding(s).`);

    if (!config.aiEnabled) {
        services.lastCompleted.set(key, {
            version,
            aiEnabled: config.aiEnabled,
            model: config.model
        });
        report('Analysis completed (static only).');
        ui.info(
            analysis.diagnostics.length > 0
                ? `⚠️ DevFix AI found ${analysis.diagnostics.length} issue(s). (AI review is turned off.)`
                : '✅ DevFix AI found no issues. (AI review is turned off.)'
        );
        return true;
    }

    if (document.lineCount > config.maxAiLines) {
        services.lastCompleted.set(key, {
            version,
            aiEnabled: config.aiEnabled,
            model: config.model
        });
        report('Analysis completed (AI skipped for large file).');
        ui.warn(
            `DevFix AI skipped the AI review: the file has more than ${config.maxAiLines} lines ` +
            '(see "devfix-ai.ai.maxLines"). Static findings are still shown.'
        );
        return true;
    }

    report(`Waiting for AI (${config.model})...`);
    log('STEP 3/5: Waiting for AI response.');
    log(`Calling Ollama (${config.model}) at ${config.ollamaUrl}`);

    const prompt = buildPrompt(
        source,
        describeFindings(analysis.diagnostics)
    );

    const numPredict = Math.min(2400, Math.max(1100, document.lineCount * 20 + 600));
    let receivingStarted = false;
    let aiResult: string;

    try {
        aiResult = await enqueueOllama(services, () =>
            askOllama(prompt, {
                baseUrl: config.ollamaUrl,
                model: config.model,
                timeoutMs: config.timeoutMs,
                think: false,
                numPredict,
                signal,
                onProgress: (chunks) => {
                    if (!receivingStarted) {
                        receivingStarted = true;
                        log('Receiving AI response from Ollama...');
                        report('Receiving AI response...');
                    } else if (chunks % 15 === 0) {
                        report(`Receiving AI response (${chunks} tokens)...`);
                    }
                }
            })
        );
    } catch (error) {
        const failure = error instanceof OllamaError ? error : undefined;
        const message = error instanceof Error ? error.message : String(error);

        log(`Ollama request failed (${failure?.kind ?? 'unknown'}): ${message}`);

        if (failure?.kind !== 'cancelled') {
            report('AI analysis failed.');
            if (!ui.silent) {
                output.clear();
                output.appendLine('========================================');
                output.appendLine('     ⚠️ DEVFIX AI - AI ANALYSIS FAILED');
                output.appendLine('========================================');
                output.appendLine('');
                output.appendLine(`Error: ${message}`);
                output.appendLine('');
                output.appendLine(
                    `Static analysis still completed with ${analysis.diagnostics.length} finding(s) shown in the Problems panel.`
                );
                output.appendLine('========================================');
                output.show(true);
            }
            ui.error(`❌ ${message}`);
        }

        if (analysis.diagnostics.length > 0 && failure?.kind !== 'cancelled') {
            ui.warn(
                `⚠️ DevFix AI found ${analysis.diagnostics.length} static issue(s).`
            );
        }

        return false;
    }

    const answer = stripThinking(aiResult);
    report('Preparing suggested fixes...');
    log('STEP 4/5: AI response received. Preparing suggested fixes.');

    const documentChanged = document.version !== version;

    const rawFixes = extractAIFixes(
        answer,
        analysis.diagnostics.map((finding) => finding.line)
    );

    const { fixes, skipped } = buildFixes(source, rawFixes);

    const aiDiagnostics: vscode.Diagnostic[] = [];

    if (!documentChanged) {
        store.set(document.uri, fixes);
        services.lastCompleted.set(key, {
            version,
            aiEnabled: config.aiEnabled,
            model: config.model
        });

        const seen = new Set(
            staticDiagnostics.map((d) => `${d.range.start.line}:${d.message}`)
        );

        for (const fix of fixes) {
            const diagnostic = toDiagnostic(
                document,
                fix.line,
                fix.description,
                vscode.DiagnosticSeverity.Error,
                'ai-suggestion'
            );

            const key = `${diagnostic.range.start.line}:${diagnostic.message}`;

            if (!seen.has(key)) {
                seen.add(key);
                aiDiagnostics.push(diagnostic);
            }
        }

        diagnostics.set(document.uri, [
            ...staticDiagnostics,
            ...aiDiagnostics
        ]);
    }

    output.clear();
    output.appendLine('========================================');
    output.appendLine('DEVFIX AI – BILINGUAL BUG ANALYSIS');
    output.appendLine('========================================');
    output.appendLine('');
    output.appendLine(answer);
    output.appendLine('');
    output.appendLine(`Analysis time: ${((Date.now() - startedAt) / 1000).toFixed(2)} seconds`);
    report('Analysis completed.');
    log('STEP 5/5: Analysis pipeline completed.');
    output.appendLine('========================================');

    if (fixes.length > 0 && !documentChanged) {
        output.appendLine('✨ Suggested fix(es) available.');
        output.appendLine('Use the lightbulb / Quick Fix on each affected line.');
        output.appendLine('========================================');
    }

    for (const reason of skipped) {
        output.appendLine(`ℹ️ Not offered as Quick Fix - ${reason}`);
    }

    if (documentChanged) {
        ui.warn(
            'DevFix AI: the file changed during analysis, so no Quick Fixes were offered. Run the analysis again.'
        );
        return false;
    }

    if (fixes.length > 0) {
        ui.info(
            `✨ DevFix AI found ${analysis.diagnostics.length} static issue(s) and ` +
            `${fixes.length} suggested fix(es). Use the lightbulb to apply them.`
        );
    } else if (analysis.diagnostics.length > 0) {
        ui.warn(
            `⚠️ DevFix AI found ${analysis.diagnostics.length} issue(s). See the DevFix AI output.`
        );
    } else if (saysNoBugs(answer)) {
        ui.info('✅ DevFix AI found no bugs.');
    } else if (rawFixes.length === 0) {
        ui.info(
            'DevFix AI finished, but the AI answer contained no applicable fix. See the output.'
        );
    } else {
        ui.info(
            'DevFix AI has suggestions but none can be applied as a Quick Fix. See the output.'
        );
    }

    if (!ui.silent) {
        output.show(true);
    }

    return true;
}

async function runAnalysis(
    document: vscode.TextDocument,
    services: Services,
    silent: boolean
): Promise<void> {
    const key = document.uri.toString();
    const config = getConfig(document.uri);

    if (silent) {
        if (services.inflight.has(key)) {
            return;
        }
        const previous = services.lastCompleted.get(key);
        if (
            previous &&
            previous.version === document.version &&
            previous.aiEnabled === config.aiEnabled &&
            previous.model === config.model
        ) {
            return;
        }
    }

    services.inflight.get(key)?.abort();
    services.impactAiController?.abort();

    const controller = new AbortController();
    services.inflight.set(key, controller);

    const log = (message: string) =>
        services.log.appendLine(`[${new Date().toISOString()}] ${message}`);

    const ui = createMessenger(silent, log);

    try {
        await vscode.window.withProgress(
            {
                location: silent
                    ? vscode.ProgressLocation.Window
                    : vscode.ProgressLocation.Notification,
                title: 'DevFix AI',
                cancellable: !silent
            },
            async (progress, token) => {
                token.onCancellationRequested(() => controller.abort());

                const crossFileOutcome = await analyzeCrossFileImpact(
                    document,
                    services,
                    config,
                    controller.signal
                );

                const completed = await analyzeDocument(
                    document,
                    config,
                    services,
                    controller.signal,
                    (message) => progress.report({ message }),
                    ui
                );

                if (completed && !controller.signal.aborted) {
                    scheduleImpactExplanation(crossFileOutcome, config, services);
                }
            }
        );
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log(`Unexpected error: ${message}`);
        ui.error(`❌ DevFix AI hit an unexpected error: ${message}`);
    } finally {
        if (services.inflight.get(key) === controller) {
            services.inflight.delete(key);
        }
    }
}

export function activate(context: vscode.ExtensionContext): void {
    const services: Services = {
        diagnostics: vscode.languages.createDiagnosticCollection('devfix-ai'),
        output: vscode.window.createOutputChannel('DevFix AI'),
        log: vscode.window.createOutputChannel('DevFix AI (log)'),
        store: new FixStore(),
        scriptPath: path.join(
            context.extensionPath,
            'src',
            'analyzer',
            'pythonAstAnalyzer.py'
        ),
        inflight: new Map<string, AbortController>(),
        crossFileDiagnosticUris: new Set<vscode.Uri>(),
        aiQueue: Promise.resolve(),
        lastCompleted: new Map()
    };

    context.subscriptions.push(
        services.diagnostics,
        services.output,
        services.log
    );

    services.log.appendLine('DevFix AI extension activated.');

    context.subscriptions.push(
        vscode.languages.registerCodeActionsProvider(
            { language: 'python' },
            new DevFixCodeActionProvider(services.store),
            { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
        )
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(COMMAND_ANALYZE, async () => {
            const editor = vscode.window.activeTextEditor;

            if (!editor) {
                void vscode.window.showWarningMessage(
                    'DevFix AI: Please open a file first.'
                );
                return;
            }

            if (!isPython(editor.document)) {
                void vscode.window.showInformationMessage(
                    'DevFix AI currently analyzes Python files.'
                );
                return;
            }

            await runAnalysis(editor.document, services, false);
        })
    );

    // Analyze the complete workspace.
    context.subscriptions.push(
        vscode.commands.registerCommand(
            COMMAND_ANALYZE_PROJECT,
            async () => analyzeEntireProject(services)
        )
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(FIX_APPLIED_COMMAND, async () => {
            void vscode.window.showInformationMessage(
                '✨ DevFix AI fix applied successfully!'
            );

            services.log.appendLine('Fix applied. Re-analyzing file...');

            await vscode.commands.executeCommand(COMMAND_ANALYZE);
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(COMMAND_CLEAR, () => {
            for (const controller of services.inflight.values()) {
                controller.abort();
            }
            services.impactAiController?.abort();
            services.lastCompleted.clear();
            services.crossFileDiagnosticUris.clear();

            services.diagnostics.clear();
            services.store.clear();
            services.output.clear();
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand(
            COMMAND_SHOW_OUTPUT,
            () => services.output.show(true)
        )
    );

    // On save, analyze direct dependent files.
    context.subscriptions.push(
        vscode.workspace.onDidSaveTextDocument((document) => {
            if (!isPython(document)) {
                return;
            }

            void analyzeRelatedFiles(document, services);

            if (getConfig(document.uri).analyzeOnSave) {
                void runAnalysis(document, services, true);
            }
        })
    );

    context.subscriptions.push(
        vscode.workspace.onDidCloseTextDocument((document) => {
            const key = document.uri.toString();
            services.inflight.get(key)?.abort();
            services.lastCompleted.delete(key);
            services.store.delete(document.uri);
            services.diagnostics.delete(document.uri);
        })
    );

    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration('devfix-ai.python.path')) {
                resetPythonCache();
            }
        })
    );
}

export function deactivate(): void { }
