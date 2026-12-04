// Runs the Python unit tests with whichever Python interpreter is available.
// Usage: npm run test:python
const { spawnSync } = require('child_process');
const path = require('path');

const candidates = process.platform === 'win32'
    ? [['python'], ['py', '-3'], ['python3']]
    : [['python3'], ['python']];

const args = ['-m', 'unittest', 'discover', '-s', path.join('tests', 'python'), '-v'];

for (const [command, ...prefix] of candidates) {
    const probe = spawnSync(command, [...prefix, '--version'], { encoding: 'utf8' });
    if (probe.error || probe.status !== 0) {
        continue;
    }
    const run = spawnSync(command, [...prefix, ...args], { stdio: 'inherit' });
    process.exit(run.status ?? 1);
}

console.error('No Python interpreter found (tried: ' + candidates.map((c) => c.join(' ')).join(', ') + ').');
process.exit(1);
