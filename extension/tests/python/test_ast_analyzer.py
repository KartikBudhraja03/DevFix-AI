"""Unit tests for the DevFix AI AST analyzer.

Run from the extension/ folder:
    python -m unittest discover -s tests/python -v
"""

import json
import os
import subprocess
import sys
import tempfile
import textwrap
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ANALYZER_DIR = os.path.join(HERE, "..", "..", "src", "analyzer")
ANALYZER_PATH = os.path.abspath(os.path.join(ANALYZER_DIR, "pythonAstAnalyzer.py"))
sys.path.insert(0, os.path.abspath(ANALYZER_DIR))

import pythonAstAnalyzer as analyzer  # noqa: E402


def run(code):
    return analyzer.analyze_source(textwrap.dedent(code))


def rules(code):
    return [d["rule"] for d in run(code)]


def lines_for(code, rule):
    return [d["line"] for d in run(code) if d["rule"] == rule]


class SyntaxTests(unittest.TestCase):
    def test_syntax_error_reported_with_line(self):
        result = analyzer.analyze_source("x = 1\ndef f(:\n    pass\n")
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["rule"], "syntax-error")
        self.assertEqual(result[0]["severity"], "error")
        self.assertEqual(result[0]["line"], 2)

    def test_indentation_error_named(self):
        result = analyzer.analyze_source("def f():\nreturn 1\n")
        self.assertIn("IndentationError", result[0]["message"])

    def test_return_outside_function_is_caught_like_py_compile(self):
        result = analyzer.analyze_source("return 1\n")
        self.assertEqual(result[0]["rule"], "syntax-error")

    def test_clean_code_has_no_findings(self):
        self.assertEqual(run("""
            def add(a, b):
                return a + b

            print(add(1, 2))
        """), [])

    def test_empty_source(self):
        self.assertEqual(analyzer.analyze_source(""), [])


class UnreachableTests(unittest.TestCase):
    def test_after_return(self):
        self.assertEqual(lines_for("""
            def f():
                return 1
                print("never")
        """, "unreachable-code"), [4])

    def test_reports_only_first_unreachable_statement_per_block(self):
        self.assertEqual(lines_for("""
            def f():
                return
                a = 1
                b = 2
                c = 3
        """, "unreachable-code"), [4])

    def test_inside_try_with_and_handlers(self):
        code = """
            def f():
                try:
                    return 1
                    print("a")
                except Exception:
                    raise
                    print("b")
                finally:
                    pass

            def g(p):
                with open(p) as fh:
                    raise ValueError()
                    print("c")
        """
        self.assertEqual(lines_for(code, "unreachable-code"), [5, 8, 15])

    def test_after_break_and_continue(self):
        self.assertEqual(lines_for("""
            for i in range(3):
                if i:
                    break
                    print("x")
                continue
                print("y")
        """, "unreachable-code"), [5, 7])

    def test_reachable_code_not_flagged(self):
        self.assertEqual(rules("""
            def f(x):
                if x:
                    return 1
                return 2
        """), [])


class DivisionTests(unittest.TestCase):
    def test_constant_zero_denominators(self):
        self.assertEqual(lines_for("""
            a = 1 / 0
            b = 1 // 0
            c = 1 % 0
            d = 1 / 0.0
        """, "division-by-zero"), [2, 3, 4, 5])

    def test_augmented_assignment(self):
        self.assertEqual(lines_for("""
            x = 10
            x /= 0
        """, "division-by-zero"), [3])

    def test_non_zero_and_variable_denominators_ok(self):
        self.assertEqual(rules("""
            def f(a, b):
                return a / b + a / 2 + a * 0
        """), [])

    def test_severity_is_error(self):
        self.assertEqual(run("x = 1 / 0\n")[0]["severity"], "error")


class StrNumberConcatTests(unittest.TestCase):
    def test_string_plus_int(self):
        self.assertEqual(lines_for('print("Hello " + 10)\n', "str-number-concat"), [1])

    def test_int_plus_string_and_fstring(self):
        self.assertEqual(lines_for("""
            a = 5 + "x"
            b = f"v={a}" + 3
        """, "str-number-concat"), [2, 3])

    def test_valid_concatenations_ok(self):
        self.assertEqual(rules("""
            a = "a" + "b"
            b = 1 + 2
            c = "n=" + str(10)
        """), [])


class InfiniteLoopTests(unittest.TestCase):
    def test_while_true_without_exit(self):
        self.assertEqual(lines_for("""
            while True:
                pass
        """, "infinite-loop"), [2])

    def test_while_one(self):
        self.assertEqual(lines_for("""
            while 1:
                pass
        """, "infinite-loop"), [2])

    def test_break_makes_loop_finite(self):
        self.assertEqual(rules("""
            while True:
                if input():
                    break
        """), [])

    def test_return_raise_and_exit_make_loop_finite(self):
        self.assertEqual(rules("""
            import sys
            def a():
                while True:
                    return 1
            def b():
                while True:
                    raise RuntimeError()
            def c():
                while True:
                    sys.exit(1)
        """), [])

    def test_break_in_inner_loop_does_not_end_outer_loop(self):
        self.assertEqual(lines_for("""
            def outer():
                while True:
                    for i in range(3):
                        if i == 2:
                            break
        """, "infinite-loop"), [3])

    def test_break_in_inner_loop_else_belongs_to_outer_loop(self):
        self.assertEqual(rules("""
            while True:
                for i in range(3):
                    pass
                else:
                    break
        """), [])

    def test_nested_function_break_is_ignored(self):
        self.assertEqual(lines_for("""
            while True:
                def f():
                    return 1
        """, "infinite-loop"), [2])

    def test_generator_loop_is_not_flagged(self):
        self.assertEqual(rules("""
            def gen():
                while True:
                    yield 1
        """), [])

    def test_conditional_loop_not_flagged(self):
        self.assertEqual(rules("""
            running = True
            while running:
                pass
        """), [])


class DuplicateConditionTests(unittest.TestCase):
    def test_duplicate_in_elif_chain(self):
        self.assertEqual(lines_for("""
            def f(x):
                if x == 1:
                    return 1
                elif x == 2:
                    return 2
                elif x == 1:
                    return 3
        """, "duplicate-condition"), [7])

    def test_distinct_conditions_ok(self):
        self.assertEqual(rules("""
            def f(x):
                if x == 1:
                    return 1
                elif x == 2:
                    return 2
        """), [])


class MiscRuleTests(unittest.TestCase):
    def test_mutable_defaults(self):
        self.assertEqual(lines_for("""
            def a(x=[]): pass
            def b(x={}): pass
            def c(x=set()): pass
            async def d(*, x=list()): pass
            def ok(x=None, y=(1, 2)): pass
        """, "mutable-default-arg"), [2, 3, 4, 5])

    def test_bare_except(self):
        self.assertEqual(lines_for("""
            try:
                pass
            except:
                pass
            try:
                pass
            except Exception:
                pass
        """, "bare-except"), [4])

    def test_none_comparison(self):
        self.assertEqual(lines_for("""
            x = None
            a = x == None
            b = x != None
            c = x is None
        """, "none-comparison"), [3, 4])

    def test_is_with_literal(self):
        self.assertEqual(lines_for("""
            x = 1
            a = x is 1
            b = x is "s"
            c = x is True
            d = x is None
        """, "is-literal"), [3, 4])


class OutputContractTests(unittest.TestCase):
    def test_results_sorted_and_well_formed(self):
        result = run("""
            def f():
                return
                x = 1 / 0
            y = 2 / 0
        """)
        self.assertEqual([d["line"] for d in result], sorted(d["line"] for d in result))
        for item in result:
            self.assertEqual(set(item), {"line", "message", "severity", "rule"})
            self.assertIn(item["severity"], {"error", "warning", "info"})
            self.assertIsInstance(item["line"], int)

    def test_unicode_source(self):
        self.assertEqual(rules('name = "héllo wörld ✓"\nprint(name)\n'), [])


class CliTests(unittest.TestCase):
    def _cli(self, *args, stdin=None):
        proc = subprocess.run(
            [sys.executable, ANALYZER_PATH, *args],
            input=stdin, capture_output=True, check=False,
        )
        return proc.returncode, json.loads(proc.stdout.decode("utf-8"))

    def test_stdin_mode(self):
        code, data = self._cli("--stdin", stdin=b"x = 1 / 0\n")
        self.assertEqual(code, 0)
        self.assertEqual(data[0]["rule"], "division-by-zero")

    def test_stdin_with_bom_and_unicode(self):
        code, data = self._cli("--stdin", stdin="\ufeffprint('é')\n".encode("utf-8"))
        self.assertEqual((code, data), (0, []))

    def test_file_mode_and_no_pyc_side_effect(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "sample.py")
            with open(path, "w", encoding="utf-8") as handle:
                handle.write("x = 1 / 0\n")
            code, data = self._cli(path)
            self.assertEqual(code, 0)
            self.assertEqual(data[0]["line"], 1)
            self.assertFalse(os.path.exists(os.path.join(folder, "__pycache__")))

    def test_missing_file_reports_error_not_crash(self):
        code, data = self._cli(os.path.join(tempfile.gettempdir(), "definitely_missing_file.py"))
        self.assertEqual(code, 0)
        self.assertEqual(data[0]["rule"], "analyzer-error")

    def test_no_arguments(self):
        code, data = self._cli()
        self.assertEqual(code, 1)
        self.assertEqual(data[0]["rule"], "analyzer-error")


if __name__ == "__main__":
    unittest.main()
