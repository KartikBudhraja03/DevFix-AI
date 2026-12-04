import * as vscode from 'vscode';
import { execFile } from 'child_process';

export interface PythonCommand {
    command: string;
    args: string[];
}

let cached: PythonCommand | undefined;

/** Forget the detected interpreter (called when settings change). */
export function resetPythonCache(): void {
    cached = undefined;
}

function works(command: string, args: string[]): Promise<boolean> {
    return new Promise((resolve) => {
        execFile(command, [...args, '--version'], { timeout: 8000, windowsHide: true }, (error) => {
            resolve(!error);
        });
    });
}

/** Interpreter selected through the Microsoft Python extension, if it is installed. Best effort. */
async function interpreterFromPythonExtension(resource?: vscode.Uri): Promise<string | undefined> {
    try {
        const extension = vscode.extensions.getExtension<{
            environments?: {
                getActiveEnvironmentPath(resource?: vscode.Uri): { path: string };
                resolveEnvironment(env: { path: string }): Promise<{ executable?: { uri?: vscode.Uri } } | undefined>;
            };
        }>('ms-python.python');

        if (!extension) {
            return undefined;
        }
        const api = extension.isActive ? extension.exports : await extension.activate();
        const environments = api?.environments;
        if (!environments) {
            return undefined;
        }
        const active = environments.getActiveEnvironmentPath(resource);
        const resolved = await environments.resolveEnvironment(active);
        return resolved?.executable?.uri?.fsPath ?? undefined;
    } catch {
        return undefined;
    }
}

/**
 * Find a working Python interpreter:
 *   1. the "devfix-ai.python.path" setting,
 *   2. the interpreter selected in the Python extension,
 *   3. python3 / python / the Windows "py" launcher on PATH.
 */
export async function resolvePython(
    configuredPath: string,
    resource?: vscode.Uri
): Promise<PythonCommand | undefined> {

    if (configuredPath.trim() !== '') {
        const explicit = { command: configuredPath.trim(), args: [] };
        return (await works(explicit.command, explicit.args)) ? explicit : undefined;
    }

    if (cached) {
        return cached;
    }

    const candidates: PythonCommand[] = [];

    const fromExtension = await interpreterFromPythonExtension(resource);
    if (fromExtension) {
        candidates.push({ command: fromExtension, args: [] });
    }

    if (process.platform === 'win32') {
        candidates.push(
            { command: 'python', args: [] },
            { command: 'py', args: ['-3'] },
            { command: 'python3', args: [] }
        );
    } else {
        candidates.push(
            { command: 'python3', args: [] },
            { command: 'python', args: [] }
        );
    }

    for (const candidate of candidates) {
        if (await works(candidate.command, candidate.args)) {
            cached = candidate;
            return candidate;
        }
    }

    return undefined;
}
