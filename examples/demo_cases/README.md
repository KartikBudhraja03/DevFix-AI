# DevFix AI – Python Bug Examples Library

Welcome to the **DevFix AI Educational Bug Library** (`examples/demo_cases/`). These 10 beginner-friendly Python examples let students practice identifying, understanding, and fixing common Python errors using **DevFix AI: Analyze Current File**.

> **Important Note on Detection Scope (Static AST vs. AI Deep Analysis):**
> - **Static AST Analysis** (`pythonAstAnalyzer.py`) detects structural and compile-time patterns automatically: `01_syntax_error.py`, `02_type_error.py`, and `10_unreachable_code.py` (as well as literal `/ 0`, duplicate conditions, infinite `while True` loops, mutable defaults, bare `except:`, `== None`, and `is` with literals).
> - **AI Deep Analysis** (Ollama + `qwen3:8b`) reviews the full file context to catch runtime and logical issues that static AST rules cannot infer without execution or data-flow analysis, such as `03_zero_division.py` (zero passed via a function parameter), `04_name_error.py`, `05_index_error.py`, `06_key_error.py`, `07_unbound_local_error.py`, `08_attribute_error.py`, and `09_logical_error.py`.
> - Static analysis alone cannot catch every runtime error, and **logical errors** execute without raising any Python exception.

## How to Use with DevFix AI

1. Open any `.py` file inside `examples/demo_cases/` in VS Code (Extension Development Host).
2. Run **DevFix AI: Analyze Current File** from the Command Palette (`Ctrl+Shift+P`) or editor right-click menu.
3. Read the **English + Hinglish** explanation in **Output → DevFix AI**.
4. Hover over flagged lines or click the lightbulb (`Ctrl+.`) to preview and apply a Quick Fix manually (DevFix AI never overwrites your files automatically).

---

## Example 1: `01_syntax_error.py`

1. **Bug Name:** `SyntaxError` (Missing Colon in Function Definition)
2. **Definition:** A `SyntaxError` occurs when Python code breaks the grammar rules of the Python language, so the parser cannot compile or run the file.
3. **Buggy Python Code:**
```python
def greet_student(name)
    print("Welcome to DevFix AI,", name)


greet_student("Aarav")
```
4. **Expected Error or Incorrect Behaviour:** Python stops at compile/parse time with `SyntaxError: expected ':'` (detected statically by DevFix AI).
5. **Exact Problematic Line:** Line 1 (`def greet_student(name)`)
6. **English Explanation:** In Python, every function definition header must end with a colon `:` before the indented function body starts. Because the colon is missing on line 1, Python cannot parse the file.
7. **Hinglish Explanation:** Python mein har function header ke end mein colon `:` lagana zaroori hota hai. Line 1 par `def greet_student(name)` ke baad `:` missing hai, isliye Python code ko parse nahi kar pa raha aur SyntaxError de raha hai.
8. **Root Cause:** Compound statements (`def`, `if`, `for`, `while`, `class`) require a trailing `:` to introduce an indented block.
9. **Suggested Fix:** Add `:` at the end of `def greet_student(name)` on line 1.
10. **Complete Corrected Code:**
```python
def greet_student(name):
    print("Welcome to DevFix AI,", name)


greet_student("Aarav")
```
11. **Expected Output After Correction:**
```text
Welcome to DevFix AI, Aarav
```
12. **One Viva Question:** What is the difference between a `SyntaxError` and a runtime error in Python?
13. **Viva Answer in English:** A `SyntaxError` is caught before execution during parsing/compilation because the code violates Python grammar, whereas a runtime error happens while valid syntax code is executing.
14. **Viva Answer in Hinglish:** `SyntaxError` program run hone se pehle hi parsing/compile time par pakda jaata hai jab Python grammar galat ho, jabki runtime error tab aata hai jab valid code execute ho raha hota hai.

---

## Example 2: `02_type_error.py`

1. **Bug Name:** `TypeError` (String and Integer Concatenation)
2. **Definition:** A `TypeError` occurs when an operation or function is applied to values of incompatible data types.
3. **Buggy Python Code:**
```python
message = "Hello " + 10
print(message)
```
4. **Expected Error or Incorrect Behaviour:** Python raises `TypeError: can only concatenate str (not "int") to str` (detected by both Static AST Analysis and AI Deep Analysis).
5. **Exact Problematic Line:** Line 1 (`message = "Hello " + 10`)
6. **English Explanation:** Python does not allow joining a string and an integer directly using the `+` operator. You must explicitly convert the integer to a string first.
7. **Hinglish Explanation:** Python mein string aur integer ko directly `+` operator se add nahi kar sakte. Yahan `"Hello "` ek string hai aur `10` ek integer hai, isliye `TypeError` generate hota hai.
8. **Root Cause:** The operands have incompatible types (`str` and `int`), and Python does not implicitly coerce numbers into strings during concatenation.
9. **Suggested Fix:** Convert `10` with `str(10)` or use an f-string (`f"Hello {10}"`).
10. **Complete Corrected Code:**
```python
message = "Hello " + str(10)
print(message)
```
11. **Expected Output After Correction:**
```text
Hello 10
```
12. **One Viva Question:** Why does `"Hello " + 10` fail in Python unlike some other languages such as JavaScript?
13. **Viva Answer in English:** Python is strongly typed and refuses implicit conversion between `str` and `int` with `+`, preventing accidental type bugs.
14. **Viva Answer in Hinglish:** Python ek strongly typed language hai, isliye woh integer ko automatically string mein convert nahi karta; `+` ke liye dono operands ka type compatible hona zaroori hai.

---

## Example 3: `03_zero_division.py`

1. **Bug Name:** `ZeroDivisionError` (Division by Zero via Function Argument)
2. **Definition:** A `ZeroDivisionError` is a runtime exception raised when a number is divided (`/`, `//`, or `%`) by zero.
3. **Buggy Python Code:**
```python
def calculate_average(total_marks, subjects):
    return total_marks / subjects


average = calculate_average(450, 0)
print("Average:", average)
```
4. **Expected Error or Incorrect Behaviour:** Calling `calculate_average(450, 0)` raises `ZeroDivisionError: division by zero` on line 2 when `subjects` is `0` (detected by AI Deep Analysis).
5. **Exact Problematic Line:** Line 2 (`return total_marks / subjects`) triggered by line 5 (`calculate_average(450, 0)`).
6. **English Explanation:** In mathematics and Python, dividing any number by `0` is undefined and immediately crashes the program with a `ZeroDivisionError`. Here `0` is passed into `subjects`, so `total_marks / subjects` fails at runtime.
7. **Hinglish Explanation:** Maths aur Python dono mein kisi bhi number ko `0` se divide karna allowed nahi hai. Line 5 par `subjects` ki value `0` pass hui hai, isliye line 2 par division ke time `ZeroDivisionError` aata hai.
8. **Root Cause:** The function performs division without validating whether the denominator parameter `subjects` is zero.
9. **Suggested Fix:** Guard against `subjects == 0` inside `calculate_average` before dividing (and pass a valid non-zero divisor when appropriate).
10. **Complete Corrected Code:**
```python
def calculate_average(total_marks, subjects):
    if subjects == 0:
        print("Error: Number of subjects cannot be zero.")
        return None
    return total_marks / subjects


average = calculate_average(450, 0)
if average is not None:
    print("Average:", average)
```
11. **Expected Output After Correction:**
```text
Error: Number of subjects cannot be zero.
```
12. **One Viva Question:** Which Python operators can trigger `ZeroDivisionError`?
13. **Viva Answer in English:** True division (`/`), floor division (`//`), and modulo (`%`) all raise `ZeroDivisionError` when the right-hand operand is zero.
14. **Viva Answer in Hinglish:** Python mein `/` (division), `//` (floor division), aur `%` (modulo) teeno operators `ZeroDivisionError` raise kar sakte hain agar divisor `0` ho.

---

## Example 4: `04_name_error.py`

1. **Bug Name:** `NameError` (Undefined Variable Access)
2. **Definition:** A `NameError` is raised when Python tries to read a variable or function name that has not been defined in the current or enclosing scope.
3. **Buggy Python Code:**
```python
def show_score():
    score = 95
    print("Final score:", total_score)


show_score()
```
4. **Expected Error or Incorrect Behaviour:** Raises `NameError: name 'total_score' is not defined` on line 3 (detected by AI Deep Analysis).
5. **Exact Problematic Line:** Line 3 (`print("Final score:", total_score)`)
6. **English Explanation:** The variable `score` was created on line 2, but line 3 tries to print `total_score`, which does not exist anywhere in the function or module.
7. **Hinglish Explanation:** Line 2 par aapne `score` variable banaya hai, lekin line 3 par `total_score` print karne ki koshish ho rahi hai jo kabhi define hi nahi hua. Isliye Python `NameError` deta hai.
8. **Root Cause:** Misspelled or undeclared identifier (`total_score` instead of `score`).
9. **Suggested Fix:** Replace `total_score` with the defined variable `score` on line 3.
10. **Complete Corrected Code:**
```python
def show_score():
    score = 95
    print("Final score:", score)


show_score()
```
11. **Expected Output After Correction:**
```text
Final score: 95
```
12. **One Viva Question:** What causes a `NameError` in Python?
13. **Viva Answer in English:** Referencing a variable, function, or module name before it has been assigned or imported in an accessible scope (often due to a typo).
14. **Viva Answer in Hinglish:** Jab hum kisi aise variable ya function ko use karte hain jo abhi tak define ya import nahi hua hai (aksar spelling mistake ki wajah se), tab `NameError` aata hai.

---

## Example 5: `05_index_error.py`

1. **Bug Name:** `IndexError` (List Index Out of Range)
2. **Definition:** An `IndexError` occurs when trying to access a sequence (such as a `list` or `tuple`) using an index that does not exist.
3. **Buggy Python Code:**
```python
marks = [85, 90, 78]
print("Third student's mark:", marks[3])
```
4. **Expected Error or Incorrect Behaviour:** Raises `IndexError: list index out of range` on line 2 (detected by AI Deep Analysis).
5. **Exact Problematic Line:** Line 2 (`print("Third student's mark:", marks[3])`)
6. **English Explanation:** Python lists use 0-based indexing. Since `marks` has 3 elements, its valid positive indices are `0`, `1`, and `2`, so `marks[3]` is out of bounds.
7. **Hinglish Explanation:** Python list mein indexing `0` se start hoti hai. `marks` list mein 3 elements hain jinke valid indices `0`, `1`, aur `2` hain, isliye `marks[3]` access karne par `IndexError` aata hai.
8. **Root Cause:** Off-by-one indexing mistake treating 1-based position 3 as index `3` instead of index `2`.
9. **Suggested Fix:** Use `marks[2]` (or `marks[-1]`) to access the third element.
10. **Complete Corrected Code:**
```python
marks = [85, 90, 78]
print("Third student's mark:", marks[2])
```
11. **Expected Output After Correction:**
```text
Third student's mark: 78
```
12. **One Viva Question:** For a Python list of length `n`, what are the valid non-negative indices?
13. **Viva Answer in English:** Valid non-negative indices range from `0` to `n - 1` inclusive.
14. **Viva Answer in Hinglish:** Length `n` wali list ke liye valid positive indices `0` se lekar `n - 1` tak hote hain.

---

## Example 6: `06_key_error.py`

1. **Bug Name:** `KeyError` (Missing Dictionary Key)
2. **Definition:** A `KeyError` is raised when a dictionary is accessed with `[key]` and that `key` is not present in the dictionary.
3. **Buggy Python Code:**
```python
student = {"name": "Riya", "branch": "CSE"}
print("Roll number:", student["roll_no"])
```
4. **Expected Error or Incorrect Behaviour:** Raises `KeyError: 'roll_no'` on line 2 (detected by AI Deep Analysis).
5. **Exact Problematic Line:** Line 2 (`print("Roll number:", student["roll_no"])`)
6. **English Explanation:** The dictionary `student` only contains `"name"` and `"branch"`. Accessing `student["roll_no"]` directly fails because `"roll_no"` is missing.
7. **Hinglish Explanation:** `student` dictionary mein sirf `"name"` aur `"branch"` keys hain. `"roll_no"` key exist nahi karti, isliye direct `student["roll_no"]` likhne par `KeyError` aata hai.
8. **Root Cause:** Unchecked square-bracket dictionary lookup for an optional or missing key.
9. **Suggested Fix:** Use `student.get("roll_no", "Not assigned")` (or check `if "roll_no" in student:`) so missing keys return a safe default.
10. **Complete Corrected Code:**
```python
student = {"name": "Riya", "branch": "CSE"}
print("Roll number:", student.get("roll_no", "Not assigned"))
```
11. **Expected Output After Correction:**
```text
Roll number: Not assigned
```
12. **One Viva Question:** How does `dict.get(key, default)` differ from `dict[key]`?
13. **Viva Answer in English:** `dict[key]` raises `KeyError` if `key` is missing, whereas `dict.get(key, default)` safely returns `default` (or `None` if omitted).
14. **Viva Answer in Hinglish:** `dict[key]` key na milne par `KeyError` raise karta hai, jabki `dict.get(key, default)` bina crash hue safe default value return kar deta hai.

---

## Example 7: `07_unbound_local_error.py`

1. **Bug Name:** `UnboundLocalError` (Local Variable Referenced Before Assignment)
2. **Definition:** An `UnboundLocalError` occurs inside a function when Python treats a variable as local (because it is assigned somewhere in that function) and the variable is read before receiving a local value.
3. **Buggy Python Code:**
```python
count = 10


def increment():
    count = count + 1
    print("Count:", count)


increment()
```
4. **Expected Error or Incorrect Behaviour:** Raises `UnboundLocalError: cannot access local variable 'count' where it is not associated with a value` on line 5 (detected by AI Deep Analysis).
5. **Exact Problematic Line:** Line 5 (`count = count + 1`)
6. **English Explanation:** Because `count = ...` appears inside `increment()`, Python decides `count` is a local variable for the whole function. When evaluating the right-hand side `count + 1`, the local `count` has no value yet.
7. **Hinglish Explanation:** `increment()` function ke andar `count = count + 1` assign karne ki wajah se Python `count` ko local variable maan leta hai. Lekin right side mein `count + 1` calculate karte waqt local `count` ko abhi koi value mili hi nahi hai, isliye `UnboundLocalError` aata hai.
8. **Root Cause:** Assigning to a variable inside a function shadows the outer global variable without declaring `global` or passing it as a parameter.
9. **Suggested Fix:** Pass `count` as a function parameter and return the updated value (recommended), or declare `global count` inside `increment()` if mutating the global variable is intentional.
10. **Complete Corrected Code:**
```python
count = 10


def increment():
    global count
    count = count + 1
    print("Count:", count)


increment()
```
11. **Expected Output After Correction:**
```text
Count: 11
```
12. **One Viva Question:** Why does `print(count)` work in a function if `count` is global, while `count = count + 1` fails?
13. **Viva Answer in English:** Reading a variable without assigning to it resolves to the global scope, whereas any assignment anywhere in the function makes Python treat that name as local unless `global` or `nonlocal` is declared.
14. **Viva Answer in Hinglish:** Sirf read karne par Python global variable dhoondh leta hai, lekin agar function mein kahin bhi assignment (`=`) ho toh Python us variable ko local maan leta hai jab tak `global` ya `nonlocal` na likha ho.

---

## Example 8: `08_attribute_error.py`

1. **Bug Name:** `AttributeError` (Invalid Method Call on an Object)
2. **Definition:** An `AttributeError` is raised when you try to access a method or attribute that does not exist on that object's data type.
3. **Buggy Python Code:**
```python
number = 123
number.append(4)
print(number)
```
4. **Expected Error or Incorrect Behaviour:** Raises `AttributeError: 'int' object has no attribute 'append'` on line 2 (detected by AI Deep Analysis).
5. **Exact Problematic Line:** Line 2 (`number.append(4)`)
6. **English Explanation:** `number` is an integer (`int`), not a `list`. Only list objects have the `.append()` method, so calling `number.append(4)` raises an `AttributeError`.
7. **Hinglish Explanation:** `number` ek integer (`int`) hai, list nahi hai. `.append()` method sirf `list` type ke paas hota hai, isliye integer par `.append(4)` call karne se `AttributeError` aata hai.
8. **Root Cause:** Calling a `list`-only method (`.append()`) on an `int` object.
9. **Suggested Fix:** Store the values in a `list` (`numbers = [123]`) before calling `.append(4)`.
10. **Complete Corrected Code:**
```python
numbers = [123]
numbers.append(4)
print(numbers)
```
11. **Expected Output After Correction:**
```text
[123, 4]
```
12. **One Viva Question:** What is the difference between `AttributeError` and `NameError`?
13. **Viva Answer in English:** `NameError` happens when a standalone variable/function name is undefined, while `AttributeError` happens when the object exists but does not have the requested `.attribute` or `.method()`.
14. **Viva Answer in Hinglish:** `NameError` tab aata hai jab variable ka naam hi define na ho, jabki `AttributeError` tab aata hai jab object toh exist karta hai par uske paas woh `.attribute` ya `.method()` nahi hota.

---

## Example 9: `09_logical_error.py`

1. **Bug Name:** Logical Error (Operator Precedence Mistake — Not a Python Exception)
2. **Definition:** A logical error is a flaw in program logic that executes completely **without raising any Python exception**, yet produces the wrong result.
3. **Buggy Python Code:**
```python
def average_of_two(a, b):
    return a + b / 2


result = average_of_two(10, 20)
print("Average:", result)
```
4. **Expected Error or Incorrect Behaviour:** Runs without throwing any exception and prints `Average: 20.0` instead of the true average `15.0` (detected by AI Deep Analysis).
5. **Exact Problematic Line:** Line 2 (`return a + b / 2`)
6. **English Explanation:** This code runs cleanly without any error message, but division `/` has higher precedence than addition `+`. Python computes `10 + (20 / 2) = 20.0` instead of `(10 + 20) / 2 = 15.0`.
7. **Hinglish Explanation:** Yeh code bina kisi error ke run ho jaata hai, lekin output galat aata hai! Python mein `/` (division) ki priority `+` se zyada hoti hai, isliye `10 + 20 / 2` pehle `20 / 2 = 10` karta hai aur phir `10 + 10 = 20.0` deta hai, jabki sahi average `15.0` hona chahiye.
8. **Root Cause:** Missing parentheses around `a + b` caused `b / 2` to be evaluated before addition.
9. **Suggested Fix:** Wrap `a + b` in parentheses: `return (a + b) / 2`.
10. **Complete Corrected Code:**
```python
def average_of_two(a, b):
    return (a + b) / 2


result = average_of_two(10, 20)
print("Average:", result)
```
11. **Expected Output After Correction:**
```text
Average: 15.0
```
12. **One Viva Question:** Why are logical errors often harder to detect than syntax or runtime errors?
13. **Viva Answer in English:** Because the code has valid syntax and throws no exception at runtime; you only discover the bug by checking the actual output against expected behavior or writing tests.
14. **Viva Answer in Hinglish:** Kyunki logical error mein na toh `SyntaxError` aata hai aur na hi program crash hota hai; galti sirf tab pata chalti hai jab aap actual output ko expected result se compare karte hain.

---

## Example 10: `10_unreachable_code.py`

1. **Bug Name:** Unreachable Code (Statement After `return`)
2. **Definition:** Unreachable code refers to statements inside a block that can never be executed because control always leaves the block earlier (e.g., via `return`, `raise`, `break`, or `continue`).
3. **Buggy Python Code:**
```python
def square(n):
    return n * n
    print("Square calculated successfully")


print("Result:", square(5))
```
4. **Expected Error or Incorrect Behaviour:** Runs without raising an exception, but `print("Square calculated successfully")` on line 3 never executes (detected statically by AST rule `unreachable-code` and by AI Deep Analysis).
5. **Exact Problematic Line:** Line 3 (`print("Square calculated successfully")`)
6. **English Explanation:** As soon as Python executes `return n * n` on line 2, the `square` function immediately exits. Therefore, the `print(...)` statement on line 3 can never run.
7. **Hinglish Explanation:** Line 2 par `return n * n` execute hote hi `square` function turant exit ho jaata hai. Is wajah se line 3 par likha `print("Square calculated successfully")` kabhi run hi nahi hoga.
8. **Root Cause:** Placing executable statements after an unconditional `return` statement in the same block.
9. **Suggested Fix:** Move `print("Square calculated successfully")` above `return n * n`, or remove it if it is not needed.
10. **Complete Corrected Code:**
```python
def square(n):
    print("Square calculated successfully")
    return n * n


print("Result:", square(5))
```
11. **Expected Output After Correction:**
```text
Square calculated successfully
Result: 25
```
12. **One Viva Question:** How does DevFix AI detect unreachable code without running the program?
13. **Viva Answer in English:** DevFix AI parses the source into a Python AST (Abstract Syntax Tree) and checks each statement block for statements immediately following `return`, `raise`, `break`, or `continue`.
14. **Viva Answer in Hinglish:** DevFix AI code ko run kiye bina Python AST (Abstract Syntax Tree) ke through har block check karta hai aur dekhta hai ki `return`, `raise`, `break`, ya `continue` ke baad koi statement toh nahi likha hai.
