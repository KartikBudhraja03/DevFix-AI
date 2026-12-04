"""DevFix AI - static (AST) analyzer for Python source files.

Usage:
    python pythonAstAnalyzer.py <file.py>     analyze a file on disk
    python pythonAstAnalyzer.py --stdin       analyze UTF-8 source read from stdin

Prints a JSON array to stdout. Each item has:
    line      1-based line number
    message   human readable description
    severity  "error" | "warning" | "info"
    rule      stable rule identifier (e.g. "unreachable-code")

Syntax errors are reported as a single item with rule "syntax-error".
The process exits with status 0 whenever analysis itself completed, even
if the analyzed code is broken.
"""

import ast
import json
import sys
import warnings

SYNTAX_ERROR_RULE = "syntax-error"

# Statements after which the rest of a block can never run.
TERMINATORS = (ast.Return, ast.Raise, ast.Break, ast.Continue)

# Calls that terminate the process (a `while True` containing one is not infinite).
EXIT_CALLS = {"exit", "quit", "sys.exit", "os._exit", "os.abort"}

SCOPE_NODES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)
LOOP_NODES = (ast.For, ast.AsyncFor, ast.While)


def _call_name(node):
    """Return a dotted name like 'sys.exit' for a Call node, else ''."""
    func = node.func
    parts = []
    while isinstance(func, ast.Attribute):
        parts.append(func.attr)
        func = func.value
    if isinstance(func, ast.Name):
        parts.append(func.id)
        return ".".join(reversed(parts))
    return ""


class BugDetector(ast.NodeVisitor):

    def __init__(self):
        self.diagnostics = []

    def add_diagnostic(self, node, message, severity="warning", rule="general"):
        self.diagnostics.append({
            "line": getattr(node, "lineno", 1),
            "message": message,
            "severity": severity,
            "rule": rule,
        })

    # -----------------------------------------
    # Visiting: run block-level checks on every node that owns statements
    # -----------------------------------------

    def visit(self, node):
        for field in ("body", "orelse", "finalbody"):
            block = getattr(node, field, None)
            if isinstance(block, list) and block and isinstance(block[0], ast.stmt):
                self.check_unreachable(block)
        return super().visit(node)

    def visit_If(self, node):
        self.check_duplicate_conditions(node)
        self.generic_visit(node)

    def visit_While(self, node):
        self.check_infinite_loop(node)
        self.generic_visit(node)

    # -----------------------------------------
    # 1. UNREACHABLE CODE
    # -----------------------------------------

    def check_unreachable(self, statements):
        """Report the first statement that follows return/raise/break/continue."""
        for previous, statement in zip(statements, statements[1:]):
            if isinstance(previous, TERMINATORS):
                self.add_diagnostic(
                    statement,
                    "Unreachable code detected. This statement will never execute.",
                    "warning",
                    "unreachable-code",
                )
                return  # one report per block is enough

    # -----------------------------------------
    # 2. DUPLICATE CONDITIONS
    # -----------------------------------------

    def check_duplicate_conditions(self, node):
        conditions = set()
        current = node

        while isinstance(current, ast.If):
            condition = ast.dump(current.test, include_attributes=False)

            if condition in conditions:
                self.add_diagnostic(
                    current.test,
                    "Duplicate condition detected. This condition was already checked.",
                    "warning",
                    "duplicate-condition",
                )

            conditions.add(condition)

            # Follow the elif chain
            if len(current.orelse) == 1 and isinstance(current.orelse[0], ast.If):
                current = current.orelse[0]
            else:
                break

    # -----------------------------------------
    # 3. DIVISION BY ZERO  (a / 0, a // 0, a % 0, a /= 0 ...)
    # -----------------------------------------

    @staticmethod
    def _is_zero_constant(node):
        return (
            isinstance(node, ast.Constant)
            and isinstance(node.value, (int, float))
            and node.value == 0
        )

    def _check_zero_division(self, node):
        if isinstance(node.op, (ast.Div, ast.FloorDiv, ast.Mod)) and self._is_zero_constant(node.right if isinstance(node, ast.BinOp) else node.value):
            self.add_diagnostic(
                node,
                "Possible division by zero detected. The denominator is 0.",
                "error",
                "division-by-zero",
            )

    # -----------------------------------------
    # 4. STRING + NUMBER CONCATENATION (TypeError)
    # -----------------------------------------

    @staticmethod
    def _is_string_like(node):
        return isinstance(node, ast.JoinedStr) or (
            isinstance(node, ast.Constant) and isinstance(node.value, str)
        )

    @staticmethod
    def _is_number_constant(node):
        return isinstance(node, ast.Constant) and isinstance(
            node.value, (int, float, complex, bool)
        )

    def _check_str_number_concat(self, node):
        if not isinstance(node.op, ast.Add):
            return
        left, right = node.left, node.right
        if (self._is_string_like(left) and self._is_number_constant(right)) or (
            self._is_number_constant(left) and self._is_string_like(right)
        ):
            self.add_diagnostic(
                node,
                "Cannot concatenate a string and a number with '+'. "
                "This raises TypeError; convert the number with str() or use an f-string.",
                "error",
                "str-number-concat",
            )

    def visit_BinOp(self, node):
        self._check_zero_division(node)
        self._check_str_number_concat(node)
        self.generic_visit(node)

    def visit_AugAssign(self, node):
        self._check_zero_division(node)
        self.generic_visit(node)

    # -----------------------------------------
    # 5. INFINITE LOOP
    # -----------------------------------------

    def check_infinite_loop(self, node):
        test = node.test
        always_true = isinstance(test, ast.Constant) and bool(test.value)
        if not always_true:
            return

        if not self._loop_can_exit(node.body):
            self.add_diagnostic(
                node,
                "Potential infinite loop detected. The loop condition is always true "
                "and no break, return, raise or exit call was found.",
                "warning",
                "infinite-loop",
            )

    def _loop_can_exit(self, statements, in_inner_loop=False):
        """True if control can leave the loop that owns `statements`.

        A `break` only counts when it belongs to *this* loop (not to a nested
        loop). return / raise / exit() / yield leave or hand back control from
        anywhere. Nested functions and classes are not inspected.
        """
        for statement in statements:
            if self._node_can_exit(statement, in_inner_loop):
                return True
        return False

    def _node_can_exit(self, node, in_inner_loop):
        if isinstance(node, SCOPE_NODES):
            return False
        if isinstance(node, (ast.Return, ast.Raise, ast.Yield, ast.YieldFrom)):
            return True
        if isinstance(node, ast.Break) and not in_inner_loop:
            return True
        if isinstance(node, ast.Call) and _call_name(node) in EXIT_CALLS:
            return True

        if isinstance(node, LOOP_NODES):
            # `break` inside the nested loop's body belongs to the nested loop,
            # but a `break` in its `else:` clause belongs to the outer loop.
            for child in node.body:
                if self._node_can_exit(child, True):
                    return True
            for child in node.orelse:
                if self._node_can_exit(child, in_inner_loop):
                    return True
            for child in ast.iter_child_nodes(node):
                if isinstance(child, ast.expr) and self._node_can_exit(child, in_inner_loop):
                    return True
            return False

        return any(
            self._node_can_exit(child, in_inner_loop)
            for child in ast.iter_child_nodes(node)
        )

    # -----------------------------------------
    # 6. MUTABLE DEFAULT ARGUMENTS
    # -----------------------------------------

    @staticmethod
    def _is_mutable_default(node):
        if isinstance(node, (ast.List, ast.Dict, ast.Set)):
            return True
        return (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id in {"list", "dict", "set"}
        )

    def _check_defaults(self, node):
        defaults = list(node.args.defaults) + [
            d for d in node.args.kw_defaults if d is not None
        ]
        for default in defaults:
            if self._is_mutable_default(default):
                self.add_diagnostic(
                    default,
                    "Mutable default argument. The same object is shared between calls; "
                    "use None and create the object inside the function.",
                    "warning",
                    "mutable-default-arg",
                )

    def visit_FunctionDef(self, node):
        self._check_defaults(node)
        self.generic_visit(node)

    def visit_AsyncFunctionDef(self, node):
        self._check_defaults(node)
        self.generic_visit(node)

    # -----------------------------------------
    # 7. BARE EXCEPT
    # -----------------------------------------

    def visit_ExceptHandler(self, node):
        if node.type is None:
            self.add_diagnostic(
                node,
                "Bare 'except:' also catches KeyboardInterrupt and SystemExit. "
                "Catch 'Exception' (or something more specific) instead.",
                "warning",
                "bare-except",
            )
        self.generic_visit(node)

    # -----------------------------------------
    # 8. COMPARISON PITFALLS
    # -----------------------------------------

    def visit_Compare(self, node):
        operands = [node.left] + list(node.comparators)
        for index, op in enumerate(node.ops):
            left, right = operands[index], operands[index + 1]
            is_none = any(isinstance(o, ast.Constant) and o.value is None for o in (left, right))
            is_literal = any(
                isinstance(o, ast.Constant) and isinstance(o.value, (str, bytes, int, float))
                and not isinstance(o.value, bool)
                for o in (left, right)
            )
            if isinstance(op, (ast.Eq, ast.NotEq)) and is_none:
                self.add_diagnostic(
                    node,
                    "Comparison to None with '==' / '!='. Use 'is None' / 'is not None'.",
                    "info",
                    "none-comparison",
                )
            elif isinstance(op, (ast.Is, ast.IsNot)) and is_literal:
                self.add_diagnostic(
                    node,
                    "Using 'is' to compare with a literal checks identity, not equality. "
                    "Use '==' instead.",
                    "warning",
                    "is-literal",
                )
        self.generic_visit(node)


def _syntax_error_result(error):
    return [{
        "line": error.lineno or 1,
        "message": f"{type(error).__name__}: {error.msg}",
        "severity": "error",
        "rule": SYNTAX_ERROR_RULE,
    }]


def analyze_source(source, filename="<source>"):
    """Analyze Python source text and return a list of diagnostics."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            # compile() catches everything py_compile would (e.g. 'return'
            # outside a function) but, unlike py_compile, writes no .pyc file.
            compile(source, filename, "exec", dont_inherit=True)
            tree = ast.parse(source, filename)

        detector = BugDetector()
        detector.visit(tree)
        return sorted(detector.diagnostics, key=lambda d: d["line"])

    except SyntaxError as error:
        return _syntax_error_result(error)

    except Exception as error:  # noqa: BLE001 - report instead of crashing
        return [{
            "line": 1,
            "message": f"Analyzer error: {error}",
            "severity": "error",
            "rule": "analyzer-error",
        }]


def analyze_file(file_path):
    """Analyze a Python file on disk (kept for backwards compatibility)."""
    try:
        with open(file_path, "r", encoding="utf-8-sig") as file:
            source = file.read()
    except Exception as error:  # noqa: BLE001
        return [{
            "line": 1,
            "message": f"Analyzer error: {error}",
            "severity": "error",
            "rule": "analyzer-error",
        }]
    return analyze_source(source, file_path)


def main(argv):
    if len(argv) < 2:
        print(json.dumps([{
            "line": 1,
            "message": "No Python file was provided.",
            "severity": "error",
            "rule": "analyzer-error",
        }]))
        return 1

    if argv[1] == "--stdin":
        source = sys.stdin.buffer.read().decode("utf-8-sig", errors="replace")
        results = analyze_source(source)
    else:
        results = analyze_file(argv[1])

    print(json.dumps(results))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
