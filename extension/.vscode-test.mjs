import { defineConfig } from '@vscode/test-cli';

// Only the tests that need a real VS Code window live directly in out/test.
// The fast unit/end-to-end tests in out/test/unit run under plain mocha (npm run test:unit).
export default defineConfig({
	files: 'out/test/*.test.js',
});
