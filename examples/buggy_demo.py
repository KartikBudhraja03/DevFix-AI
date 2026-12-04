# Dependency test
def divide(a, b ,c):
    if b == 0:
        raise ValueError("Division by zero is not allowed")
    return a / b      


def greet(name):
    return "Hello " + str(10)   # String and integer error


def calculate():
    return 100
    # print("Hello")      # Unreachable code removed


print(divide(10, 2))
print(greet("Kartik"))
calculate()
