# DevFix AI – Intelligent AI-Powered Python Debugging VS Code Extension

![TypeScript](https://img.shields.io/badge/TypeScript-6.0.3-3178C6?logo=typescript&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.8%2B-3776AB?logo=python&logoColor=white)
![VS Code](https://img.shields.io/badge/VS%20Code-%5E1.125.0-007ACC?logo=visualstudiocode&logoColor=white)
![Ollama](https://img.shields.io/badge/Local%20AI-Ollama%20%2B%20Qwen3%3A8B-000000)

---

## Project Overview

**DevFix AI** is a Visual Studio Code extension designed to help developers and students detect, understand, and safely fix bugs in Python code. It combines deterministic **Python static analysis** (compile-time syntax checks, Abstract Syntax Tree rules, and cross-file dependency impact analysis) with **local LLM-powered deep analysis** via **Ollama (`qwen3:8b`)**.

Unlike cloud-only coding assistants, DevFix AI runs completely locally so source code never leaves the developer's machine. Every bug is explained in **bilingual English and Roman-script Hinglish**, and suggested fixes are presented as minimal, line-diffed **VS Code Quick Fix** (`Ctrl+.`) actions that are applied only after explicit user approval.

---

## Problem Statement

Beginners and intermediate Python developers frequently struggle with debugging for several reasons:

- **Cryptic error messages and tracebacks:** Standard Python errors (such as `UnboundLocalError`, `TypeError`, or `SyntaxError`) tell *where* execution failed, not *why* it happened or how to fix the underlying cause.
- **Silent logical and structural bugs:** Unreachable statements, duplicate `if`/`elif` conditions, mutable default arguments, and operator-precedence mistakes execute without raising exceptions, making them hard to spot manually.
- **Cross-file regressions:** Changing a function signature in one module can silently break callers in other Python files across the workspace.
- **Lack of accessible explanations:** Most debugging tools assume strong English fluency and prior compiler/runtime knowledge, creating a steep learning curve for students.
- **Unsafe automated edits:** Blindly rewriting entire files with AI can overwrite unrelated lines or introduce new bugs.

---

## Proposed Solution

DevFix AI addresses these challenges with a hybrid, privacy-preserving debugging pipeline inside VS Code:

1. **In-Memory Static & AST Analysis:** Parses the live editor buffer with Python's `compile()` and `ast` modules (`pythonAstAnalyzer.py`) without writing `.pyc` or `__pycache__` artifacts to disk.
2. **Cross-File Dependency & Impact Analysis:** Tracks module imports across the workspace (`projectAnalyzer.ts` and `pythonImpactAnalyzer.py`) to catch missing imported symbols and argument mismatches in dependent files.
3. **Local AI Deep Analysis:** Sends the buffer and static findings to a local **Ollama** server running **`qwen3:8b`** (`ollamaClient.ts` and `prompt.ts`) to trace runtime-style issues (`ZeroDivisionError` through calls, `NameError`, `IndexError`, `KeyError`, `UnboundLocalError`, `AttributeError`, and logical errors) and generate beginner-friendly **English + Hinglish** explanations.
4. **Validated Minimal Quick Fixes:** Extracts corrected code blocks (`fixParser.ts`), computes line-level diffs (`lineDiff.ts`), applies size and proximity guards (`fixBuilder.ts`), and exposes safe Quick Fixes (`quickFixProvider.ts`) that verify the underlying lines have not changed before applying edits.

---

## Key Features

All features listed below are implemented and verified in the repository source code:

- **Python syntax error detection:** Uses `compile()` on the live editor buffer (including unsaved edits) without generating `.pyc` files, reports exact error lines, skips AI calls on syntax errors, and displays deterministic bilingual syntax guidance.
- **AST-based static bug analysis (`pythonAstAnalyzer.py`):**
  - `division-by-zero`: Literal `0` / `0.0` denominators in `/`, `//`, `%`, `/=`, `//=`, `%=`.
  - `str-number-concat`: Concatenating strings/f-strings with numeric literals using `+` (`TypeError`).
  - `unreachable-code`: Statements following `return`, `raise`, `break`, or `continue` (including inside `try`, `except`, `finally`, `with`, and loops).
  - `infinite-loop`: `while True` / constant-truthy loops lacking a reachable `break`, `return`, `raise`, `yield`, or exit call (`exit`, `quit`, `sys.exit`, `os._exit`, `os.abort`).
  - `duplicate-condition`: Repeated conditions in `if` / `elif` chains.
  - `mutable-default-arg`: Mutable default values (`[]`, `{}`, `set()`, `list()`, `dict()`, `set()`) in function signatures.
  - `bare-except`: Unqualified `except:` blocks.
  - `none-comparison`: `== None` / `!= None` comparisons.
  - `is-literal`: `is` / `is not` comparisons against literals.
- **Cross-file impact analysis (`pythonImpactAnalyzer.py` & `projectAnalyzer.ts`):**
  - Detects missing imported functions/symbols and positional or keyword argument mismatches across workspace files importing the edited module.
  - Automatically scans direct dependants when a Python file is saved, and optionally queues a concise AI Impact Explanation in the log channel.
- **Project-wide analysis (`devfix-ai.analyzeProject`):** Scans up to 2,000 `.py` files across the workspace (excluding `.git`, `node_modules`, `.venv`, `venv`, `env`, `__pycache__`, `dist`, `build`) with cancellable progress and a summary report.
- **AI-powered deep analysis (`ollamaClient.ts`):** Connects to local Ollama (`/api/generate`) using `qwen3:8b` by default, strips `<think>` reasoning blocks, streams chunk progress, and surfaces clear errors for connection failures, missing models, or timeouts.
- **Bilingual English + Hinglish explanations:** Formats bug name, line number, English explanation, Roman-script Hinglish explanation, bilingual root cause, suggested fix, and why the fix works in the **DevFix AI** Output panel.
- **Suggested fixes & corrected code generation:** Parses AI responses, computes minimal line diffs, re-anchors shifted lines within tolerance, and enforces safety limits (max 10 lines per hunk, max 20 total changed lines).
- **VS Code Quick Fix / Lightbulb integration:** Offers `✨ Apply fix: ...` (`isPreferred: false`), rejects stale fixes if the buffer changed, and triggers automatic re-analysis after applying a fix.
- **Clean code detection & student-friendly workflow:** Recognizes `NO BUGS FOUND` responses, provides optional silent `devfix-ai.analyzeOnSave`, supports cancellable runs (superseding older runs on the same file), and auto-discovers the Python interpreter (`devfix-ai.python.path` → Microsoft Python extension → `python` / `py -3` / `python3`).

---

## How It Works

```text
Python Source Code (Editor Buffer)
  │
  ▼
VS Code Extension (extension.ts)
  │
  ├─► Cross-File Impact Analyzer (pythonImpactAnalyzer.py) ──► Dependent File Diagnostics
  │
  ├─► Python AST & Syntax Analyzer (pythonAstAnalyzer.py)  ──► Static Diagnostics
  │       │
  │       ├─[Syntax Error]──► Deterministic English/Hinglish Output (AI skipped)
  │       │
  │       └─[Valid Syntax]──► AI Deep Analysis via Ollama (qwen3:8b)
  │                               │
  │                               ▼
  │                       Bilingual Bug Explanation + Suggested Fix (Output Panel)
  │                               │
  │                               ▼
  │                       Line Diff & Safety Guards (lineDiff.ts, fixBuilder.ts)
  │                               │
  │                               ▼
  │                       VS Code Quick Fix Lightbulb (Ctrl+.) ──► Re-Analyze File
```

### Independent vs. Ollama-Dependent Capabilities

| Component | Works Without Ollama? | Requires Ollama (`qwen3:8b`)? |
|---|---|---|
| Python syntax check (`compile()`) + bilingual syntax explanation | Yes | No |
| All 9 AST static analysis rules (`pythonAstAnalyzer.py`) | Yes | No |
| Project-wide static scan (**DevFix AI: Analyze Entire Project**) | Yes | No |
| Cross-file dependency & argument mismatch scan (`pythonImpactAnalyzer.py`) | Yes | No |
| AI Deep Analysis (runtime/logical error tracing, e.g. `NameError`, `IndexError`, `KeyError`, `UnboundLocalError`, `AttributeError`, argument-driven `ZeroDivisionError`, precedence bugs) | No | Yes |
| AI bilingual explanations, corrected code generation & Quick Fixes | No | Yes |
| Background AI Impact Explanation for cross-file breaks | No | Yes |

---

## Technology Stack

| Layer | Technology / Version (Verified in Project) |
|---|---|
| Extension Language | TypeScript (`^6.0.3`, compiled to CommonJS / `ES2022`) |
| Editor Platform | Visual Studio Code Extension API (`engines.vscode: ^1.125.0`, `@types/vscode: ^1.125.0`) |
| Static & Impact Analysis | Python 3.8+ standard library (`ast`, `compile`, `json`, `pathlib`, `os`, `sys`) |
| Runtime & Package Manager | Node.js (`@types/node: 24.x`) & npm |
| Local AI Engine | Ollama HTTP API (`/api/generate`, default `http://127.0.0.1:11434`) |
| Default AI Model | `qwen3:8b` (configurable via `devfix-ai.ollama.model`) |
| TypeScript Testing | Mocha (`^11.8.0`, TDD UI) + in-memory VS Code fake & mock Ollama server |
| VS Code Window Tests | `@vscode/test-cli` (`^0.0.15`), `@vscode/test-electron` (`^3.0.0`) |
| Python Testing | Python `unittest` (`extension/tests/python/test_ast_analyzer.py`) |
| Linting | ESLint (`^10.5.0`) + `typescript-eslint` (`^8.61.1`) |

---

## System Requirements

### Software Requirements
- **Operating System:** Windows 10/11 (also compatible with macOS/Linux)
- **Visual Studio Code:** `1.125.0` or newer
- **Node.js & npm:** Node.js 20+ / 22+ / 24+ with `npm`
- **Python:** Python 3.10+ recommended (minimum Python 3.8+ supported by analyzer scripts)
- **Ollama (for AI Deep Analysis only):** Local Ollama installation with `qwen3:8b` pulled. Static syntax, AST, cross-file impact, and project-wide scans run independently even if Ollama is stopped or `devfix-ai.ai.enabled` is `false`.

### Hardware Requirements
- **Static Analysis Only:** Any standard workstation capable of running VS Code and Python.
- **With Local AI (`qwen3:8b`):** Minimum 8 GB RAM (16 GB RAM recommended) or a GPU with 6–8 GB+ VRAM for fast inference. On CPU-only machines, responses may take longer; adjust `devfix-ai.ollama.timeoutSeconds` (default `300` seconds) if needed.

---

## Installation and Setup

Follow these steps on Windows (PowerShell or Command Prompt):

1. **Clone the repository:**
   ```powershell
   git clone https://github.com/KartikBudhraja03/DevFix-AI.git
   cd DevFix-AI
   ```

2. **Open the extension directory:**
   ```powershell
   cd extension
   ```

3. **Install npm dependencies:**
   ```powershell
   npm install
   ```

4. **Compile TypeScript:**
   ```powershell
   npm run compile
   ```

5. **Install Python 3.10+:**
   Ensure `python` (or `py -3`) is available in your terminal (`python --version`), or set `devfix-ai.python.path` in VS Code Settings.

6. **Install Ollama:**
   Download and install Ollama for Windows from [https://ollama.com](https://ollama.com).

7. **Pull the `qwen3:8b` model:**
   ```powershell
   ollama pull qwen3:8b
   ```

8. **Start Ollama:**
   ```powershell
   ollama serve
   ```
   *(Skip if the Ollama Windows desktop service is already running on `http://127.0.0.1:11434`.)*

9. **Open the extension in VS Code:**
   ```powershell
   code .
   ```
   *(Open the `extension/` folder as the VS Code workspace.)*

10. **Launch the Extension Development Host:**
    Press **`F5`** in VS Code to build and launch a new Extension Development Host window with DevFix AI loaded.

---

## How to Use

### Registered Commands

| Command ID | Command Palette Title | Purpose |
|---|---|---|
| `devfix-ai.analyzeCurrentFile` | **DevFix AI: Analyze Current File** | Runs syntax, AST, cross-file impact, and local AI analysis on the active `.py` file (also in editor right-click menu). |
| `devfix-ai.analyzeProject` | **DevFix AI: Analyze Entire Project** | Runs a static scan across all `.py` files in the open workspace (no AI calls). |
| `devfix-ai.clearDiagnostics` | **DevFix AI: Clear Diagnostics and Suggested Fixes** | Cancels in-flight runs and clears diagnostics, suggested fixes, and output. |
| `devfix-ai.showOutput` | **DevFix AI: Show Analysis Output** | Opens the **DevFix AI** output channel. |

### Workflow Guide

- **Analyze Current File:** Open any Python file, open the Command Palette (`Ctrl+Shift+P`), and run **DevFix AI: Analyze Current File** (or right-click inside a Python editor and choose it from the context menu).
- **Analyze Entire Project:** Open a folder containing Python files and run **DevFix AI: Analyze Entire Project** to inspect all `.py` files for syntax and AST issues.
- **AI Deep Analysis:** Ensure Ollama is running and `devfix-ai.ai.enabled` is `true` (default). DevFix AI sends the file and static findings to `qwen3:8b` (up to `devfix-ai.ai.maxLines`, default `800`).
- **Quick Fix (`Ctrl+.`):** Place the cursor on any line highlighted by DevFix AI, click the lightbulb or press `Ctrl+.`, and select **`✨ Apply fix: <description>`**. Applying a fix automatically triggers re-analysis.
- **English / Hinglish Explanations:** Open **Output → DevFix AI** (`devfix-ai.showOutput`) to read numbered sections (`1. ENGLISH EXPLANATION`, `2. HINGLISH EXPLANATION`, `3. ROOT CAUSE`, `4. SUGGESTED FIX`, `5. CORRECTED CODE`, `6. WHY DOES THE FIX WORK?`). Execution logs and cross-file impact reports appear in **Output → DevFix AI (log)**.
- **Running Demo Examples:** Open any file in `examples/demo_cases/` inside the Extension Development Host and run **DevFix AI: Analyze Current File**.

### Extension Settings

| Setting | Default | Description |
|---|---|---|
| `devfix-ai.python.path` | `""` | Custom Python executable path (empty = auto-detect). |
| `devfix-ai.ai.enabled` | `true` | Enable/disable Ollama AI deep analysis (static checks still run). |
| `devfix-ai.ai.maxLines` | `800` | Maximum file line count for AI review. |
| `devfix-ai.ollama.url` | `http://127.0.0.1:11434` | Local Ollama server base URL. |
| `devfix-ai.ollama.model` | `qwen3:8b` | Ollama model name. |
| `devfix-ai.ollama.timeoutSeconds` | `300` | AI request timeout in seconds (minimum 10). |
| `devfix-ai.analyzeOnSave` | `false` | Quietly analyze Python files whenever saved. |

---

## Demo Examples

The repository includes 10 standalone beginner-friendly Python bug cases in [`examples/demo_cases/`](examples/demo_cases/README.md) with complete English/Hinglish study notes and viva Q&A, plus cross-file demonstration scripts in [`examples/`](examples/).

| # | File | Intended Bug Demonstrated | Primary Detection Path |
|---|---|---|---|
| 1 | [`examples/demo_cases/01_syntax_error.py`](examples/demo_cases/01_syntax_error.py) | `SyntaxError` — Missing `:` in `def greet_student(name)` | Static (`compile()`) |
| 2 | [`examples/demo_cases/02_type_error.py`](examples/demo_cases/02_type_error.py) | `TypeError` — String + integer concatenation (`"Hello " + 10`) | Static AST + AI |
| 3 | [`examples/demo_cases/03_zero_division.py`](examples/demo_cases/03_zero_division.py) | `ZeroDivisionError` — Passing `0` to `subjects` in `calculate_average(450, 0)` | AI Deep Analysis |
| 4 | [`examples/demo_cases/04_name_error.py`](examples/demo_cases/04_name_error.py) | `NameError` — Undefined variable `total_score` instead of `score` | AI Deep Analysis |
| 5 | [`examples/demo_cases/05_index_error.py`](examples/demo_cases/05_index_error.py) | `IndexError` — Accessing out-of-range index `marks[3]` on a 3-item list | AI Deep Analysis |
| 6 | [`examples/demo_cases/06_key_error.py`](examples/demo_cases/06_key_error.py) | `KeyError` — Accessing missing dictionary key `student["roll_no"]` | AI Deep Analysis |
| 7 | [`examples/demo_cases/07_unbound_local_error.py`](examples/demo_cases/07_unbound_local_error.py) | `UnboundLocalError` — Reassigning global `count` inside `increment()` without `global` | AI Deep Analysis |
| 8 | [`examples/demo_cases/08_attribute_error.py`](examples/demo_cases/08_attribute_error.py) | `AttributeError` — Calling `.append(4)` on an `int` (`number = 123`) | AI Deep Analysis |
| 9 | [`examples/demo_cases/09_logical_error.py`](examples/demo_cases/09_logical_error.py) | Logical / Precedence Error — `a + b / 2` instead of `(a + b) / 2` | AI Deep Analysis |
| 10 | [`examples/demo_cases/10_unreachable_code.py`](examples/demo_cases/10_unreachable_code.py) | Unreachable Code — `print(...)` placed after `return n * n` | Static AST + AI |

Additional workspace demo files:
- [`examples/buggy_demo.py`](examples/buggy_demo.py), [`examples/clean_demo.py`](examples/clean_demo.py), and [`examples/second_dependent.py`](examples/second_dependent.py) demonstrate cross-file dependency scanning and argument mismatch detection (`divide(a, b, c)` vs `divide(20, 5)`).

---

## Project Structure

```text
DevFix-AI/
├── .gitignore
├── PROJECT_PROGRESS.md
├── README.md
├── test_bug.py
├── examples/
│   ├── buggy_demo.py
│   ├── clean_demo.py
│   ├── second_dependent.py
│   ├── syntax_error_demo.py
│   └── demo_cases/
│       ├── README.md
│       ├── 01_syntax_error.py
│       ├── 02_type_error.py
│       ├── 03_zero_division.py
│       ├── 04_name_error.py
│       ├── 05_index_error.py
│       ├── 06_key_error.py
│       ├── 07_unbound_local_error.py
│       ├── 08_attribute_error.py
│       ├── 09_logical_error.py
│       └── 10_unreachable_code.py
└── extension/
    ├── .vscode/
    │   ├── extensions.json
    │   ├── launch.json
    │   ├── settings.json
    │   └── tasks.json
    ├── .vscode-test.mjs
    ├── .vscodeignore
    ├── CHANGELOG.md
    ├── README.md
    ├── eslint.config.mjs
    ├── package-lock.json
    ├── package.json
    ├── tsconfig.json
    ├── vsc-extension-quickstart.md
    ├── scripts/
    │   └── runPythonTests.js
    ├── src/
    │   ├── config.ts
    │   ├── extension.ts
    │   ├── ai/
    │   │   ├── fixParser.ts
    │   │   ├── ollamaClient.ts
    │   │   └── prompt.ts
    │   ├── analyzer/
    │   │   ├── projectAnalyzer.ts
    │   │   ├── pythonAnalyzer.ts
    │   │   ├── pythonAstAnalyzer.py
    │   │   ├── pythonImpactAnalyzer.py
    │   │   └── pythonRuntime.ts
    │   ├── fix/
    │   │   ├── fixBuilder.ts
    │   │   ├── lineDiff.ts
    │   │   └── quickFixProvider.ts
    │   └── test/
    │       ├── extension.test.ts
    │       └── unit/
    │           ├── extension.e2e.test.ts
    │           ├── fakeVscode.ts
    │           ├── fixParser.test.ts
    │           ├── helpers.ts
    │           ├── lineDiff.test.ts
    │           ├── ollamaClient.test.ts
    │           ├── pythonAnalyzer.test.ts
    │           └── setup.ts
    └── tests/
        └── python/
            └── test_ast_analyzer.py
```

---

## Testing

Run all automated checks from the `extension/` directory:

```powershell
cd extension
npm run compile   # Compile TypeScript -> out/
npm run lint      # Run ESLint across src/
npm test          # Run Mocha unit/E2E suite + Python unittest suite
```

Individual test commands:
- `npm run test:unit` — Runs Mocha unit and end-to-end tests (`src/test/unit/**/*.test.ts` using a fake VS Code API, a mock Ollama HTTP server, and the real Python analyzer subprocess).
- `npm run test:python` — Runs `scripts/runPythonTests.js`, executing `python -m unittest discover -s tests/python -v`.
- `npm run test:vscode` — Runs `src/test/extension.test.ts` inside a real VS Code desktop window via `@vscode/test-cli` (requires desktop GUI and downloading VS Code on first run).

### Observed Verification Results (Windows, Node.js `v24.19.0`, npm `11.17.0`, Python `3.14.7`)

| Check | Command | Observed Result |
|---|---|---|
| TypeScript Build | `npm run compile` | Passed (0 errors) |
| Linter | `npm run lint` | Passed (0 errors, 0 warnings) |
| Unit & E2E Suite | `npm run test:unit` | **113 passing** (11s) |
| Python AST Tests | `npm run test:python` | **39 tests OK** (1.024s) |
| Real VS Code Window Suite | `npm run test:vscode` | Not executed in this CLI session (requires desktop VS Code download/window) |

---

## Screenshots and Demonstration

> **Note:** Actual captured screenshots are not yet committed to the repository. Add screenshots to a `docs/images/` folder when preparing final presentation slides.

| Demonstration View | Placeholder |
|---|---|
| **1. Static + AI Diagnostics in Editor** | `[Placeholder: Screenshot of VS Code Extension Development Host showing red/yellow squiggly diagnostics and Problems panel]` |
| **2. Bilingual Output Panel (English + Hinglish)** | `[Placeholder: Screenshot of Output -> DevFix AI showing numbered English and Roman-script Hinglish bug explanation]` |
| **3. Quick Fix Lightbulb (`Ctrl+.`)** | `[Placeholder: Screenshot of Quick Fix menu offering "✨ Apply fix: ..."]` |
| **4. Cross-File Impact & Project Scan** | `[Placeholder: Screenshot of DevFix AI: Analyze Entire Project summary and Impact Report in Output -> DevFix AI (log)]` |

---

## Limitations

- **Language scope:** Supports Python (`.py`) files only; Jupyter notebooks (`.ipynb`) and other programming languages are not supported.
- **Static vs. runtime scope:** AST rules evaluate structural patterns rather than runtime values (for example, `calculate_average(450, 0)` requires AI Deep Analysis to trace the `0` argument).
- **Cross-file scope:** `pythonImpactAnalyzer.py` checks top-level function definitions and direct module imports rather than class methods, dynamic imports, or transitive call graphs.
- **Local LLM dependency & hardware:** AI Deep Analysis quality, formatting consistency, and speed depend on `qwen3:8b` and local CPU/GPU hardware.
- **Patch size guards:** `fixBuilder.ts` intentionally rejects AI fixes touching more than 10 lines in a hunk or more than 20 lines overall to prevent destructive edits.

---

## Future Scope

- Support for additional programming languages beyond Python.
- Deeper contextual debugging with variable-type tracking and richer call-graph analysis.
- Advanced project-wide dependency analysis covering classes, methods, and multi-hop imports.
- Support for additional local/configurable AI models and live token streaming in the Output panel.
- Improved automatic multi-line fix generation and interactive diff previews.
- Expanded automated testing inside real VS Code desktop environments (`npm run test:vscode`) and evaluation benchmarks against live Ollama outputs.

---

## Contributors

- **Kartik Budhraja** ([@KartikBudhraja03](https://github.com/KartikBudhraja03)) — Repository Owner & Developer
- **Vanshika Sharma** — Project Team Member (documented in [`PROJECT_PROGRESS.md`](PROJECT_PROGRESS.md))
- **Ishika Khera** — Project Team Member (documented in [`PROJECT_PROGRESS.md`](PROJECT_PROGRESS.md))

---

## License

This project currently has **no specified open-source license** (no `LICENSE` file is present in the repository and no `license` field is declared in `extension/package.json`).

---

## Author / Project Information

- **Author:** Kartik Budhraja
- **GitHub Profile:** [https://github.com/KartikBudhraja03](https://github.com/KartikBudhraja03)
- **Repository:** [https://github.com/KartikBudhraja03/DevFix-AI](https://github.com/KartikBudhraja03/DevFix-AI)
