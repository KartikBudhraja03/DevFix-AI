# DevFix AI

AI-assisted Python bug detection, bilingual explanation, and safe fixing for VS Code. DevFix AI combines **static analysis** (Python syntax check, AST rules, and cross-file dependency/impact checks) with a **locally running language model** (Ollama + `qwen3:8b`) to *detect* bugs, *explain* them in English and Hinglish, and *suggest minimal fixes* applied through VS Code's Quick Fix (lightbulb) flow. Your code stays on your machine, and nothing is modified without your explicit approval.

## How it works

```text
Python file (editor buffer)
   -> syntax check + AST analysis (pythonAstAnalyzer.py)     -> squiggly diagnostics
   -> cross-file impact scan (pythonImpactAnalyzer.py)       -> dependent file warnings/errors
   -> code + findings sent to local Ollama (qwen3:8b)        -> English + Hinglish explanation in "DevFix AI" output
   -> corrected code diffed against your file                -> minimal Quick Fix on the affected line(s)
   -> you click the lightbulb to apply                       -> file is re-analyzed automatically
```

## Features

- **Syntax error detection:** Checks the live editor buffer via Python's `compile()` without writing `.pyc` or `__pycache__` files to disk, and provides bilingual English + Hinglish syntax guidance without requiring Ollama.
- **Static AST rules:** Detects division by zero (`/`, `//`, `%`, `/=`, `//=`, `%=`), `str + number` concatenation (`TypeError`), unreachable code (including inside `try`/`except`/`finally`/`with`/loops), infinite `while True` loops, duplicate `if`/`elif` conditions, mutable default arguments, bare `except:`, `== None` / `!= None`, and `is` / `is not` comparisons with literals.
- **Cross-file impact & project-wide analysis:** Scans workspace Python files for broken imported functions or mismatched call signatures (`pythonImpactAnalyzer.py`), checks direct dependants on save (`projectAnalyzer.ts`), and supports full static workspace scans via **DevFix AI: Analyze Entire Project**.
- **Local AI deep analysis (English + Hinglish):** Sends code and static findings to local Ollama (`qwen3:8b` by default), strips `<think>` reasoning blocks, and displays beginner-friendly English and Roman-script Hinglish explanations, root causes, and fix rationale in **Output -> DevFix AI**.
- **Safe Quick Fixes:** Diffs AI-generated corrected code against your buffer and offers only small, localized hunks near the reported line. Fixes are never auto-applied and are never offered if the affected lines changed after analysis.
- **Re-analysis & controls:** Automatically re-analyzes after applying a Quick Fix, supports optional silent `analyzeOnSave`, provides cancellable progress notifications, and reports actionable errors (missing Python, Ollama not running, missing model, or timeout).

## Requirements

1. **Python 3.8+** (Python 3.10+ recommended) available to VS Code (auto-detected from `devfix-ai.python.path`, the Microsoft Python extension, or `python` / `py -3` / `python3` on PATH).
2. **Ollama** running locally with `qwen3:8b` pulled (only needed for AI Deep Analysis; static checks and project-wide scans work without Ollama):
   ```bash
   ollama pull qwen3:8b
   ollama serve        # if Ollama is not already running
   ```

## Commands & Usage

Open a Python file or workspace and run any command from the Command Palette (`Ctrl+Shift+P`):

- `devfix-ai.analyzeCurrentFile` — **DevFix AI: Analyze Current File** (also available in the Python editor right-click menu)
- `devfix-ai.analyzeProject` — **DevFix AI: Analyze Entire Project** (static workspace-wide scan)
- `devfix-ai.clearDiagnostics` — **DevFix AI: Clear Diagnostics and Suggested Fixes**
- `devfix-ai.showOutput` — **DevFix AI: Show Analysis Output**

To apply a suggested fix, place the cursor on a flagged line, press `Ctrl+.` (or click the lightbulb), and select **✨ Apply fix: ...**.

## Settings

| Setting | Default | Description |
|---|---|---|
| `devfix-ai.python.path` | *(empty)* | Python executable. Empty = auto-detect. |
| `devfix-ai.ai.enabled` | `true` | Turn off to run only static checks (no Ollama needed). |
| `devfix-ai.ai.maxLines` | `800` | Files longer than this skip the AI review. |
| `devfix-ai.ollama.url` | `http://127.0.0.1:11434` | Ollama server base URL. |
| `devfix-ai.ollama.model` | `qwen3:8b` | Ollama model used for analysis. |
| `devfix-ai.ollama.timeoutSeconds` | `300` | Request timeout in seconds for local inference. |
| `devfix-ai.analyzeOnSave` | `false` | Analyze Python files quietly on save. |

## Known limitations

- Analyzes `.py` Python files only (Jupyter `.ipynb` notebooks and other languages are not supported).
- Static AST rules inspect structural patterns rather than runtime values; runtime-dependent and logical bugs rely on AI Deep Analysis.
- Cross-file impact analysis inspects top-level function definitions and direct imports.
- AI response speed and accuracy depend on local hardware and model output formatting; safety guards skip fixes exceeding 10 lines per hunk or 20 total changed lines.

## Development

```bash
cd extension
npm install
npm run compile        # TypeScript -> out/
npm run lint           # ESLint
npm test               # unit + end-to-end tests + Python unittest suite
npm run test:vscode    # integration tests inside a real VS Code window (requires desktop & VS Code download)
```

Press `F5` in VS Code with the `extension/` folder open to launch an Extension Development Host. Try the demo files in `../examples/demo_cases/`.

Package a `.vsix`: `npx @vscode/vsce package`.
