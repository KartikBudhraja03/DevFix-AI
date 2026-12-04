import * as vscode from 'vscode';
import * as path from 'path';

export interface ProjectDependency {
    file: vscode.Uri;
    relativePath: string;
    importsChangedFile: boolean;
}

export interface ProjectAnalysisResult {
    changedFile: string;
    relatedFiles: ProjectDependency[];
    scannedFiles: number;
}

/**
 * Convert a Python file path into its module name.
 *
 * Example:
 * package/database.py -> package.database
 * package/__init__.py -> package
 */
function getModuleName(filePath: string, rootPath: string): string {
    let relative = path.relative(rootPath, filePath);

    relative = relative.replace(/\.py$/i, '');
    relative = relative.replace(/[/\\]/g, '.');

    if (relative.endsWith('.__init__')) {
        relative = relative.slice(0, -9);
    }

    return relative.replace(/^\.+/, '');
}

/**
 * Resolve a relative Python import against the importing file.
 */
function resolveRelativeImport(
    importerModule: string,
    importName: string
): string {
    const dots = importName.match(/^\.+/)?.[0].length ?? 0;

    if (dots === 0) {
        return importName;
    }

    const parts = importerModule.split('.');

    // Remove the importing module name to get its package.
    parts.pop();

    // One dot means current package, two dots mean parent package.
    for (let i = 1; i < dots; i++) {
        parts.pop();
    }

    const remaining = importName.slice(dots);

    if (remaining) {
        parts.push(...remaining.split('.'));
    }

    return parts.filter(Boolean).join('.');
}

/**
 * Extract imported module names from Python source.
 *
 * Handles:
 * import database
 * import package.database
 * from database import get_user
 * from package import database
 * from .database import get_user
 */
function extractImports(
    source: string,
    importerModule: string
): Set<string> {
    const imports = new Set<string>();

    const lines = source.split(/\r?\n/);

    for (const line of lines) {
        const trimmed = line.trim();

        if (!trimmed || trimmed.startsWith('#')) {
            continue;
        }

        // import package.database
        const importMatch = trimmed.match(
            /^import\s+([\w.,\s]+)(?:\s+#.*)?$/
        );

        if (importMatch) {
            const names = importMatch[1].split(',');

            for (const name of names) {
                const moduleName = name.trim().split(/\s+as\s+/)[0];

                if (moduleName) {
                    imports.add(moduleName);
                }
            }

            continue;
        }

        // from package.database import function
        const fromMatch = trimmed.match(
            /^from\s+([.\w]+)\s+import\s+(.+)$/
        );

        if (fromMatch) {
            const baseModule = resolveRelativeImport(
                importerModule,
                fromMatch[1]
            );

            imports.add(baseModule);

            const importedNames = fromMatch[2]
                .replace(/[()]/g, '')
                .split(',');

            for (const item of importedNames) {
                const name = item.trim().split(/\s+as\s+/)[0];

                if (
                    name &&
                    name !== '*' &&
                    /^[a-zA-Z_]\w*$/.test(name)
                ) {
                    imports.add(`${baseModule}.${name}`);
                }
            }
        }
    }

    return imports;
}

/**
 * Check whether an importing file depends on the changed module.
 */
function dependsOnModule(
    imports: Set<string>,
    changedModule: string
): boolean {
    if (!changedModule) {
        return false;
    }

    return imports.has(changedModule);
}

/**
 * Find Python files that directly import the changed Python file.
 *
 * This performs dependency discovery only. It does not modify files.
 */
export async function analyzeProjectDependencies(
    changedFile: vscode.Uri,
    workspaceFolder?: vscode.WorkspaceFolder
): Promise<ProjectAnalysisResult> {

    const folder =
        workspaceFolder ??
        vscode.workspace.getWorkspaceFolder(changedFile);

    if (!folder) {
        throw new Error(
            'DevFix AI: No workspace folder found. Open a project folder first.'
        );
    }

    const rootPath = folder.uri.fsPath;
    const changedPath = changedFile.fsPath;

    const changedModule = getModuleName(
        changedPath,
        rootPath
    );

    const pythonFiles = await vscode.workspace.findFiles(
        '**/*.py',
        '**/{.git,node_modules,.venv,venv,env,__pycache__,dist,build}/**',
        2000
    );

    const relatedFiles: ProjectDependency[] = [];

    for (const file of pythonFiles) {
        if (file.fsPath === changedPath) {
            continue;
        }

        try {
            const content = await vscode.workspace.fs.readFile(file);
            const source = Buffer.from(content).toString('utf8');

            const importerModule = getModuleName(
                file.fsPath,
                rootPath
            );

            const imports = extractImports(
                source,
                importerModule
            );

            if (dependsOnModule(imports, changedModule)) {
                relatedFiles.push({
                    file,
                    relativePath: path.relative(
                        rootPath,
                        file.fsPath
                    ),
                    importsChangedFile: true
                });
            }

        } catch {
            // Ignore unreadable files and continue scanning.
        }
    }

    return {
        changedFile: path.relative(rootPath, changedPath),
        relatedFiles,
        scannedFiles: pythonFiles.length
    };
}