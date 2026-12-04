# DevFix-AI - PROJECT_PROGRESS.md

_Last updated: 30 Oct 2026. This file is the resume point: read it first when continuing work._

## 1. Project overview

**DevFix-AI** is a VS Code extension (GLA University B.Tech CSE mini project, Team 17: Kartik Budhraja, Vanshika Sharma, Ishika Khera; mentor Preshit Desai). For the active Python file it:

1. checks syntax and runs AST-based static rules,
2. sends the code and static findings to a **local** Ollama server (`qwen3:8b`),
3. shows issues as diagnostics, the AI explanation in an output panel, and
4. offers a **Quick Fix** (lightbulb) that changes only the affected line(s), only after the user clicks it,
5. re-analyzes after a fix is applied.

By design (see synopsis section 2) there is **no backend server, database, authentication or cloud service**; the generic "full-stack" items in the original brief (DB, API auth, routing, responsive layout, deployment servers) do not apply. Deployment = packaging a `.vsix`.

## 2. Technology stack

| Layer | Technology |
|---|---|
| Extension | TypeScript 6, VS Code Extension API (`engines.vscode ^1.125.0`), compiled to CommonJS in `out/` |
| Static analysis | Python 3.8+ (`ast`, `compile`), run as a subprocess (`pythonAstAnalyzer.py`, source via stdin) |
| AI | Ollama HTTP API (`/api/generate`), model `qwen3:8b` (configurable) |
| Tooling | ESLint 10 + typescript-eslint, mocha 11 (TDD UI), Python `unittest`, `@vscode/vsce` (via npx) |

## 3. Architecture (existing design preserved, internals modularised)

```
extension/src/
  extension.ts                  entry point: commands, orchestration, progress/messages, event wiring
  config.ts                     reads devfix-ai.* settings
  analyzer/
    pythonAstAnalyzer.py        AST rules + syntax check (JSON on stdout)
    pythonAnalyzer.ts           spawns Python, passes buffer via stdin, rejects on failure
    pythonRuntime.ts            finds a Python interpreter (setting -> Python extension -> PATH)
  ai/
    ollamaClient.ts             HTTP client: status handling, timeout, cancel, typed errors
    prompt.ts                   the prompt (unchanged apart from one added line, see 6)
    fixParser.ts                strips <think>, parses BUG/LINE/CORRECTED CODE blocks (pure)
  fix/
    lineDiff.ts                 line diff, hunk selection, edit generation (pure)
    fixBuilder.ts               AI answer -> minimal, validated fixes (pure)
    quickFixProvider.ts         FixStore + CodeActionProvider (validates fix vs. current text)
  test/
    extension.test.ts           tests for a REAL VS Code window (npm run test:vscode) - NOT RUN YET
    unit/                       mocha tests + fake vscode, mock Ollama server, helpers
extension/tests/python/         unittest suite for the analyzer
extension/scripts/              runPythonTests.js (picks python3/python/py)
examples/                       demo files for presentations / manual testing
```

Data flow: `activate` registers commands + CodeActionProvider -> `analyze` command -> `runAnalysis` (progress, cancel, supersede older run) -> `analyzeDocument` (analyzer -> diagnostics -> Ollama -> parse -> diff -> fixes + diagnostics + output).

## 4. Completed features (already in the project at hand-over, status verified)

- Extension scaffold, `Analyze Current File` command, diagnostics collection, output channel.
- Python syntax check and AST rules (unreachable code, duplicate conditions, division by zero, infinite loop).
- Ollama/qwen3 integration with a detailed prompt; multi-bug parsing; Quick Fix with manual approval; re-analysis after fix.
- TypeScript compiled with 0 errors (confirmed at baseline).

## 5. Newly implemented

- **Settings**: `python.path`, `ai.enabled`, `ai.maxLines`, `ollama.url`, `ollama.model`, `ollama.timeoutSeconds`, `analyzeOnSave` (synopsis 10.3 listed these as "to be provided").
- **Commands/menus**: Clear Diagnostics and Suggested Fixes, Show Analysis Output, editor context-menu entry, command-palette `when` clauses; `onLanguage:python` activation.
- **Analyze-on-save** (silent mode; mentioned in the project PPT, was missing).
- **Cancellable progress** notification replacing 5+ pop-ups; a newer run supersedes an older run of the same file.
- **New AST rules**: `str + number` TypeError, mutable default argument, bare `except`, `== None`, `is` with literal; division by zero for augmented assignment.
- **Interpreter discovery** (setting -> Python extension API -> `python3`/`python`/`py`), with an "Open Settings" action when none is found.
- **Typed Ollama errors** (not running, model missing + `ollama pull` hint, timeout, HTTP error, cancelled).
- **Safe fix pipeline** (diff based; stale-fix validation; size guards; per-line fixes).
- Real READMEs, CHANGELOG, demo files, test suites, packaging config.

## 6. Bugs fixed

| # | Bug | Fix |
|---|---|---|
| 1 | Python path hard-coded to `.venv/Scripts/python.exe` (Windows only); script path assumed repo layout; `.vscodeignore` excluded `src/**` so the analyzer was **missing from packaged extensions** | `pythonRuntime.ts`; script resolved from `context.extensionPath`; `.vscodeignore` whitelists the `.py` (verified inside the built `.vsix`) |
| 2 | Analyzer failure silently became `[]` ("no bugs") | Promise now rejects; UI shows the cause |
| 3 | `while True: ... return` flagged (false positive); outer loop with `break` only in an inner loop missed (false negative) | Loop-exit analysis honours return/raise/exit/yield and loop ownership of `break` (incl. `for/else`) |
| 4 | Unreachable code not found inside `try`/`with`/handlers; every following line reported | Checks every statement block; reports the first only |
| 5 | `x /= 0`, `"a" + 10` missed by AST layer | New visitors |
| 6 | AST read the file on disk, AI read the editor buffer (line mismatch, unsaved edits ignored) | Buffer passed via stdin to the analyzer |
| 7 | Quick Fix copied line N of the AI's rewritten file: **wrong line overwritten** if the AI added/removed lines | Line diff; fix re-anchored to the real change; tolerance +/-2 lines |
| 8 | Fixes stayed valid after the user edited the file | Fix stores original lines; provider re-checks them against the live document |
| 9 | Qwen3 `<think>` text shown and parsable as bugs | `stripThinking` |
| 10 | `py_compile` wrote `.pyc` into the user's project (one was in the zip) | `compile()` in memory; no disk writes |
| 11 | Every Ollama failure reported as "could not connect"; HTTP status ignored; fixed 120 s timeout; hard-coded host/port/model | `ollamaClient.ts` + settings |
| 12 | Quick Fix logic duplicated in two blocks; diagnostics/fixes leaked for closed documents | Single provider; cleanup on close |
| 13 | Adjacent buggy lines merged into one fix (found by my own test) | Equal-size replacements split per line |
| 14 | Whole-file AI rewrites could slip through as one-line fixes (found by my own test) | Guards: max 10 lines per fix, max 20 changed lines per AI answer |

## 7. Files

**Modified:** `.gitignore`, `README.md`, `extension/package.json`, `extension/package-lock.json`, `extension/.vscodeignore`, `extension/.vscode-test.mjs`, `extension/CHANGELOG.md`, `extension/README.md`, `extension/src/extension.ts`, `extension/src/analyzer/pythonAnalyzer.ts`, `extension/src/analyzer/pythonAstAnalyzer.py`, `extension/src/test/extension.test.ts`.

**Created:** `PROJECT_PROGRESS.md`, `examples/{buggy_demo,syntax_error_demo,clean_demo}.py`, `extension/src/config.ts`, `extension/src/analyzer/pythonRuntime.ts`, `extension/src/ai/{ollamaClient,prompt,fixParser}.ts`, `extension/src/fix/{lineDiff,fixBuilder,quickFixProvider}.ts`, `extension/src/test/unit/{fakeVscode,setup,helpers,lineDiff.test,fixParser.test,ollamaClient.test,pythonAnalyzer.test,extension.e2e.test}.ts`, `extension/tests/python/test_ast_analyzer.py`, `extension/scripts/runPythonTests.js`.

**Removed:** `__pycache__/test_bug.cpython-314.pyc` (generated by the old `py_compile` call; git-ignored). Nothing else was deleted. `.venv/` (a Windows virtualenv with no project dependencies) and `node_modules/` are not shipped; `npm install` recreates the latter.

**Not touched:** `DevFix-AI_Synopsis.docx`, `DevFix-ppt.pptx`, `test_bug.py`.

## 8. Dependencies

- Runtime: **none added** (Node built-ins only: `http`, `https`, `child_process`, `path`).
- Dev: `mocha ^11.8.0` added explicitly (it was only present transitively via `@vscode/test-cli`); lockfile synced with no other package changes (234 packages before and after).
- External requirements: Python 3.8+; Ollama + `ollama pull qwen3:8b` for the AI part.

## 9. Testing results (what was actually executed)

Environment: Linux sandbox, Node 22.22.2, npm 10.9.7, Python 3.12.3.

| Check | Result |
|---|---|
| `tsc` compile (baseline, before changes) | 0 errors |
| `tsc` compile + `eslint src` (after) | 0 errors, 0 warnings |
| Clean-room: copy project -> `npm ci` -> `npm run lint` -> `npm test` | **108 TypeScript tests pass, 39 Python tests pass** |
| `vsce package` | builds a 16-file `.vsix`; contains `src/analyzer/pythonAstAnalyzer.py` |
| Packaged `.vsix` code activated from the unzipped package and run on a sample | found division-by-zero and `str + int`, as expected |
| Mutation check (broke stale-fix validation / `<think>` stripping / hunk selection on purpose) | tests failed (4, 6, 7 failures) -> tests detect these regressions |

What the 108 TS tests cover: line diff and edit generation (LF/CRLF, insert/replace/delete), AI response parsing, fix building guards, the Ollama client against a mock server (success, 404 model, 500, bad JSON, empty, refused, timeout, cancel, bad URL), the TS<->Python bridge, and **25 end-to-end scenarios of the real `extension.ts`** (real Python subprocess, mock Ollama, fake VS Code API): syntax error path, full detect->explain->fix->apply->re-analyze flow, wrong-line regression, stale fixes, cancel, supersede, file edited during analysis, analyze-on-save silence, CRLF, multi-bug, missing Python, Ollama down, model missing, AI disabled, large file, cleanup on close.

### NOT verified (be honest about this in the demo/report)

1. **Not run inside a real VS Code window.** The end-to-end tests use an in-memory fake of the VS Code API that I wrote; real UI behaviour (lightbulb rendering, notification look, progress cancel button, context menu) is untested. `src/test/extension.test.ts` (`npm run test:vscode`) is written and type-checks but **has not been executed** (this sandbox cannot download VS Code).
2. **Not run against a real Ollama / real qwen3:8b.** All AI answers in tests are scripted. Real model output quality, speed, and exact answer formatting are untested. The prompt got one added line ("Keep the original indentation and line structure; change as few lines as possible."); its effect on a real model is unmeasured.
3. **Not run on Windows or macOS.** Windows-specific paths (`py -3` launcher, `python` Store alias) are coded but untested. The Microsoft Python extension interpreter lookup (`environments` API) is best-effort and untested.
4. Packaging used placeholder metadata (see section 10).

### Manual test checklist for you (about 10 minutes, needs Ollama running)

1. `cd extension && npm install && npm test` -> expect 108 + 39 passing. 2. Open `extension/` in VS Code, press F5. 3. In the new window open `examples/buggy_demo.py` -> **DevFix AI: Analyze Current File**. Expect 5 static findings (lines 8, 12, 16, 22, 25) then AI suggestions. 4. Click the lightbulb on line 12; confirm only that line changes and analysis re-runs. 5. Open `examples/syntax_error_demo.py` -> red error on line 1, no AI call. 6. Stop Ollama, analyze -> clear "Could not connect" message while static findings remain. 7. Set `devfix-ai.ai.enabled` to false -> static checks only. 8. Edit a flagged line after analysis -> its Quick Fix disappears.

## 10. Remaining tasks / decisions for the team

- **Metadata placeholders:** `publisher` is `devfix-ai` (a placeholder; create or use your real Marketplace publisher ID) and the `repository` URL was taken from your git remote. **No `license` was chosen** (that is your decision; add a `LICENSE` file and the `license` field).
- Run the manual checklist above; run `npm run test:vscode` on a machine with a desktop.
- Update the synopsis/PPT: section 13.2 "Automated test suite" row is now fillable; section 10.3 settings are now exposed; section 9 can list analyze-on-save and the new AST rules.
- Tune the prompt/model settings on real code; consider `qwen3:4b` or disabling thinking if responses are too slow on your hardware (not tested).
- Only the `.py` extension is analyzed (`languageId == python`, so notebooks `.ipynb` cells are not supported).
- Git: the working tree shows every file as "modified" only because of Windows CRLF line endings; my new files use LF. Consider adding a `.gitattributes` (`* text=auto`).

## 11. Next steps (suggested order)

1. Manual verification on your machine (checklist). 2. Fix anything found with real Ollama output. 3. Fill metadata/LICENSE, `npx @vscode/vsce package`, install the `.vsix`, rehearse the demo with `examples/`. 4. Optional enhancements: streaming Ollama responses, hover with the explanation, "dismiss" action per issue, per-file result cache, simple local variable type inference for `str + int` through variables.
