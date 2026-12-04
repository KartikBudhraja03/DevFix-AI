import * as vscode from 'vscode';

export interface DevFixConfig {
    pythonPath: string;
    aiEnabled: boolean;
    ollamaUrl: string;
    model: string;
    timeoutMs: number;
    analyzeOnSave: boolean;
    maxAiLines: number;
}

/** Read the user's "devfix-ai.*" settings (defaults are declared in package.json). */
export function getConfig(resource?: vscode.Uri): DevFixConfig {
    const config = vscode.workspace.getConfiguration('devfix-ai', resource);

    return {
        pythonPath: config.get<string>('python.path', ''),
        aiEnabled: config.get<boolean>('ai.enabled', true),
        ollamaUrl: config.get<string>('ollama.url', 'http://127.0.0.1:11434'),
        model: config.get<string>('ollama.model', 'qwen3:8b'),
        timeoutMs: Math.max(10, config.get<number>('ollama.timeoutSeconds', 300)) * 1000,
        analyzeOnSave: config.get<boolean>('analyzeOnSave', false),
        maxAiLines: Math.max(1, config.get<number>('ai.maxLines', 800))
    };
}
