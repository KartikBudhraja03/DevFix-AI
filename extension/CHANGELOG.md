# Change Log

All notable changes to the "devfix-ai" extension are documented in this file.

## [0.1.0]

### Added
- Settings: Python path, Ollama URL/model/timeout, AI on/off, max AI file length, analyze-on-save.
- Commands: Clear Diagnostics and Suggested Fixes, Show Analysis Output; editor context-menu entry for Python files.
- AST rules: `str + number` concatenation, mutable default arguments, bare `except:`, `== None`, `is` with literals, division by zero for `/=` etc.
- Cancellable progress notification; one summary message instead of several pop-ups.
- Unit, end-to-end and Python test suites; demo files in `examples/`.

### Fixed
- Python interpreter was hard-coded to `.venv/Scripts/python.exe` (Windows only), and the analyzer script was not included in the packaged extension.
- Analyzer failures were silently treated as "no bugs"; they are now reported.
- Analysis used the saved file on disk while the AI used the editor buffer; both now use the buffer.
- A Quick Fix could overwrite the wrong line when the AI added or removed lines, or after the user edited the file. Fixes are now computed with a line diff, re-anchored to the real change, and validated before being offered.
- Qwen3 `<think>` output polluted the results and could be parsed as bugs.
- `while True` loops that exit via `return`/`raise`/`exit()` were flagged; an outer infinite loop with a `break` only in an inner loop was missed.
- Unreachable code inside `try`/`with`/handlers was not detected and every following line was reported instead of the first.
- `py_compile` wrote `.pyc` files into the user's project; syntax checking no longer writes to disk.
- Ollama errors (HTTP status, missing model, timeout) were all reported as "could not connect".

## [0.0.1]

- Initial prototype: syntax check, AST analyzer, Ollama integration, Quick Fix.
