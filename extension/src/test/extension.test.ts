/**
 * Integration tests that run inside a REAL VS Code window (npm run test:vscode).
 *
 * They need a desktop environment and download VS Code on first run, so they are not part of
 * `npm test`. The fast unit and end-to-end suites in src/test/unit cover the logic without VS Code.
 */
import * as assert from 'assert';
import * as vscode from 'vscode';

const EXTENSION_ID = 'devfix-ai.devfix-ai';

async function waitFor(condition: () => boolean, timeoutMs = 15000): Promise<void> {
	const started = Date.now();
	while (!condition()) {
		if (Date.now() - started > timeoutMs) {
			throw new Error('Timed out waiting for the condition.');
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

suite('DevFix AI in VS Code', () => {

	suiteSetup(async () => {
		await vscode.workspace.getConfiguration('devfix-ai').update('ai.enabled', false, vscode.ConfigurationTarget.Global);
	});

	suiteTeardown(async () => {
		await vscode.workspace.getConfiguration('devfix-ai').update('ai.enabled', undefined, vscode.ConfigurationTarget.Global);
	});

	test('the extension is present and registers its commands', async () => {
		const extension = vscode.extensions.getExtension(EXTENSION_ID);
		assert.ok(extension, `extension ${EXTENSION_ID} not found`);
		await extension.activate();

		const commands = await vscode.commands.getCommands(true);
		for (const id of [
			'devfix-ai.analyzeCurrentFile',
			'devfix-ai.clearDiagnostics',
			'devfix-ai.showOutput'
		]) {
			assert.ok(commands.includes(id), `command ${id} is not registered`);
		}
	});

	test('analyzing a file with division by zero produces a diagnostic on the right line', async () => {
		const document = await vscode.workspace.openTextDocument({
			language: 'python',
			content: 'x = 10\ny = x / 0\n'
		});
		await vscode.window.showTextDocument(document);

		await vscode.commands.executeCommand('devfix-ai.analyzeCurrentFile');

		await waitFor(() => vscode.languages.getDiagnostics(document.uri).length > 0);
		const diagnostics = vscode.languages.getDiagnostics(document.uri);
		assert.strictEqual(diagnostics[0].range.start.line, 1);
		assert.ok(/division by zero/i.test(diagnostics[0].message));
	});

	test('a syntax error is reported as an error diagnostic', async () => {
		const document = await vscode.workspace.openTextDocument({
			language: 'python',
			content: 'def broken(:\n    pass\n'
		});
		await vscode.window.showTextDocument(document);

		await vscode.commands.executeCommand('devfix-ai.analyzeCurrentFile');

		await waitFor(() => vscode.languages.getDiagnostics(document.uri).length > 0);
		const diagnostic = vscode.languages.getDiagnostics(document.uri)[0];
		assert.strictEqual(diagnostic.severity, vscode.DiagnosticSeverity.Error);
		assert.strictEqual(diagnostic.range.start.line, 0);
	});
});
