"""
DevFix AI - Cross-File Impact Analyzer

Detects:
1. Missing imported functions.
2. Missing imported symbols.
3. Positional argument count mismatches.
4. Unexpected keyword arguments.
5. Potential breaking changes in dependent Python files.

Uses Python standard library only.
"""

import ast
import json
import os
import sys
from pathlib import Path


EXCLUDED_DIRS = {
    ".git",
    "node_modules",
    ".venv",
    "venv",
    "env",
    "__pycache__",
    "dist",
    "build",
}

MAX_FILES = 2000


def module_name(file_path, root):
    """Convert a Python file path into a dotted module name."""

    relative = Path(file_path).resolve().relative_to(
        Path(root).resolve()
    )

    parts = list(relative.with_suffix("").parts)

    if parts and parts[-1] == "__init__":
        parts.pop()

    return ".".join(parts)


def resolve_relative_import(module, level, imported_module):
    """Resolve relative imports."""

    parts = module.split(".")

    if parts:
        parts.pop()

    for _ in range(max(0, level - 1)):
        if parts:
            parts.pop()

    if imported_module:
        parts.extend(imported_module.split("."))

    return ".".join(parts)


def collect_python_files(root):
    """Find Python files while ignoring virtual environments."""

    files = []

    for current_root, directories, filenames in os.walk(root):

        directories[:] = [
            directory
            for directory in directories
            if directory not in EXCLUDED_DIRS
        ]

        for filename in filenames:
            if filename.endswith(".py"):
                files.append(
                    Path(current_root) / filename
                )

                if len(files) >= MAX_FILES:
                    return files

    return files


def parse_file(file_path):
    """Read and parse a Python file."""

    try:
        source = Path(file_path).read_text(
            encoding="utf-8-sig"
        )

        return ast.parse(source), None

    except (SyntaxError, UnicodeError, OSError) as error:
        return None, str(error)


def get_function_signatures(tree):
    """Collect top-level function definitions."""

    functions = {}

    for node in tree.body:

        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):

            args = node.args

            positional = (
                list(args.posonlyargs)
                + list(args.args)
            )

            defaults_start = len(positional) - len(args.defaults)

            positional_names = [
                argument.arg for argument in positional
            ]

            required = {
                argument.arg
                for index, argument in enumerate(positional)
                if index < defaults_start
            }

            functions[node.name] = {
                "line": node.lineno,
                "parameters": set(positional_names),
                "positional_names": positional_names,
                "positional_only": {
                    argument.arg for argument in args.posonlyargs
                },
                "required": required,
                "positional_count": len(positional),
                "has_varargs": args.vararg is not None,
                "has_kwargs": args.kwarg is not None,
                "keyword_only": {
                    argument.arg for argument in args.kwonlyargs
                },
                "required_keyword_only": {
                    argument.arg
                    for argument, default in zip(
                        args.kwonlyargs,
                        args.kw_defaults
                    )
                    if default is None
                },
            }

    return functions


def collect_imports(tree, current_module):
    """Collect imported functions and modules."""

    imported_functions = {}
    imported_modules = {}

    for node in ast.walk(tree):

        if isinstance(node, ast.Import):

            for alias in node.names:

                local_name = alias.asname or alias.name.split(".")[0]

                imported_modules[local_name] = alias.name

        elif isinstance(node, ast.ImportFrom):

            if node.level:
                base_module = resolve_relative_import(
                    current_module,
                    node.level,
                    node.module
                )
            else:
                base_module = node.module or ""

            for alias in node.names:

                if alias.name == "*":
                    continue

                local_name = alias.asname or alias.name

                imported_functions[local_name] = {
                    "module": base_module,
                    "original": alias.name,
                    "line": node.lineno,
                }

    return imported_functions, imported_modules


def resolve_module(imported_module, module_index):
    """Resolve module names, including common root/package variations."""

    if imported_module in module_index:
        return imported_module

    matches = [
        name
        for name in module_index
        if name.endswith("." + imported_module)
    ]

    if len(matches) == 1:
        return matches[0]

    return None


def get_call_name(node):
    """Return the function name and optional module alias."""

    if isinstance(node.func, ast.Name):
        return node.func.id, None

    if isinstance(node.func, ast.Attribute):

        if isinstance(node.func.value, ast.Name):
            return node.func.attr, node.func.value.id

    return None, None


def check_call_arguments(call, signature):
    """Check a call against a known function signature.

    Parameter order is taken from positional_names, never from a set.
    Calls using *args or **kwargs are treated conservatively because their
    runtime contents cannot be known from static syntax alone.
    """

    issues = []

    positional_names = signature["positional_names"]
    positional_only = signature.get("positional_only", set())
    parameters = signature["parameters"]
    keyword_only = signature["keyword_only"]

    has_starred_args = any(
        isinstance(argument, ast.Starred)
        for argument in call.args
    )

    has_dynamic_keywords = any(
        keyword.arg is None
        for keyword in call.keywords
    )

    positional_count = len(call.args)
    keyword_names = {
        keyword.arg
        for keyword in call.keywords
        if keyword.arg is not None
    }

    invalid_positional_only_keywords = (
        keyword_names & positional_only
    )

    if invalid_positional_only_keywords:
        issues.append(
            "Positional-only argument(s) passed by keyword: "
            + ", ".join(sorted(invalid_positional_only_keywords))
        )

    supplied_positionally = set()
    if not has_starred_args:
        supplied_positionally = set(
            positional_names[:positional_count]
        )

    missing = (
        signature["required"]
        - supplied_positionally
        - keyword_names
    )

    if has_dynamic_keywords:
        missing.clear()

    if missing:
        issues.append(
            "Missing required argument(s): "
            + ", ".join(sorted(missing))
        )

    if (
        not has_starred_args
        and not signature["has_varargs"]
        and positional_count > signature["positional_count"]
    ):
        issues.append(
            f"Too many positional arguments: expected at most "
            f"{signature['positional_count']}, received {positional_count}."
        )

    allowed_keywords = parameters | keyword_only
    unexpected = keyword_names - allowed_keywords - positional_only

    if (
        unexpected
        and not signature["has_kwargs"]
        and not has_dynamic_keywords
    ):
        issues.append(
            "Unexpected keyword argument(s): "
            + ", ".join(sorted(unexpected))
        )

    required_keyword_only = (
        signature["required_keyword_only"] - keyword_names
    )

    if has_dynamic_keywords:
        required_keyword_only.clear()

    if required_keyword_only:
        issues.append(
            "Missing required keyword-only argument(s): "
            + ", ".join(sorted(required_keyword_only))
        )

    return issues



def analyze_workspace(root, changed_file):
    """Analyze direct dependants of the changed file."""

    root = Path(root).resolve()
    changed_file = Path(changed_file).resolve()

    if not changed_file.exists():
        raise FileNotFoundError(
            f"Changed file not found: {changed_file}"
        )

    if not changed_file.is_relative_to(root):
        raise ValueError(
            "Changed file must be inside the workspace."
        )

    files = collect_python_files(root)

    module_index = {}
    parsed_files = {}

    # First pass: build the module index.
    for file_path in files:

        name = module_name(file_path, root)

        module_index[name] = file_path

        tree, error = parse_file(file_path)

        if tree is not None:
            parsed_files[file_path] = tree

    changed_module = module_name(changed_file, root)

    changed_tree = parsed_files.get(changed_file)

    if changed_tree is None:
        raise ValueError(
            "The changed Python file could not be parsed."
        )

    changed_functions = get_function_signatures(
        changed_tree
    )

    diagnostics = []
    affected_files = set()

    # Second pass: inspect direct dependants.
    for file_path, tree in parsed_files.items():

        if file_path == changed_file:
            continue

        current_module = module_name(file_path, root)

        imported_functions, imported_modules = collect_imports(
            tree,
            current_module
        )

        dependent_functions = {}

        # Resolve imported functions.
        for local_name, imported in imported_functions.items():

            resolved = resolve_module(
                imported["module"],
                module_index
            )

            if resolved != changed_module:
                continue

            affected_files.add(file_path)

            original_name = imported["original"]

            dependent_functions[local_name] = original_name

            if original_name not in changed_functions:

                diagnostics.append({
                    "file": str(file_path.relative_to(root)),
                    "line": imported["line"],
                    "severity": "error",
                    "rule": "missing-imported-function",
                    "message": (
                        f"Imported function '{original_name}' "
                        f"does not exist in '{changed_module}'."
                    ),
                })

        # Inspect function calls.
        for node in ast.walk(tree):

            if not isinstance(node, ast.Call):
                continue

            called_name, module_alias = get_call_name(node)

            if not called_name:
                continue

            original_name = None

            # from module import function
            if module_alias is None:
                original_name = dependent_functions.get(
                    called_name
                )

            # import module as alias; alias.function()
            else:
                imported_module = imported_modules.get(
                    module_alias
                )

                if imported_module:
                    resolved = resolve_module(
                        imported_module,
                        module_index
                    )

                    if resolved == changed_module:
                        original_name = called_name
                        affected_files.add(file_path)

            if not original_name:
                continue

            signature = changed_functions.get(
                original_name
            )

            if not signature:
                continue

            problems = check_call_arguments(
                node,
                signature
            )

            for problem in problems:

                diagnostics.append({
                    "file": str(file_path.relative_to(root)),
                    "line": node.lineno,
                    "severity": "error",
                    "rule": "cross-file-argument-mismatch",
                    "message": (
                        f"Potential breaking change in "
                        f"'{original_name}': {problem}"
                    ),
                })

    return {
        "changedFile": str(changed_file.relative_to(root)),
        "scannedFiles": len(files),
        "affectedFiles": [
            str(file.relative_to(root))
            for file in sorted(affected_files)
        ],
        "totalIssues": len(diagnostics),
        "diagnostics": diagnostics,
    }


def main():

    if len(sys.argv) != 4:
        print(json.dumps({
            "error": (
                "Usage: pythonImpactAnalyzer.py "
                "--analyze WORKSPACE CHANGED_FILE"
            )
        }))
        return 1

    try:

        result = analyze_workspace(
            sys.argv[2],
            sys.argv[3]
        )

        print(json.dumps(result))
        return 0

    except Exception as error:

        print(json.dumps({
            "error": str(error)
        }))

        return 1


if __name__ == "__main__":
    sys.exit(main())