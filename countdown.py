#!/usr/bin/env python3
"""Solver for the Countdown numbers game.

Given a set of source numbers and a target, find a way to combine the
numbers using +, -, *, / (each number used at most once, no fractions or
negative intermediate results allowed) to reach the target.

Usage:
    python countdown.py TARGET NUM [NUM ...]

Example:
    python countdown.py 952 25 50 75 100 3 6
"""

import sys
from functools import lru_cache
from itertools import combinations


class Expr:
    """An arithmetic expression with its computed value."""

    __slots__ = ("value", "text")

    def __init__(self, value, text):
        self.value = value
        self.text = text

    def __repr__(self):
        return f"{self.text} = {self.value}"


def combine(a, b):
    """Yield all valid (value, text) results from combining two expressions.

    Only the four basic operations are allowed. Division must be exact and
    subtraction must not produce a negative result. Operations that have no
    useful effect (e.g. multiplying or dividing by 1) are skipped to prune
    the search space.
    """
    # Order so that a.value >= b.value for subtraction/division.
    if a.value < b.value:
        a, b = b, a

    yield Expr(a.value + b.value, f"({a.text} + {b.text})")

    if a.value > b.value:  # avoid producing 0
        yield Expr(a.value - b.value, f"({a.text} - {b.text})")

    if a.value != 1 and b.value != 1:  # *1 is pointless
        yield Expr(a.value * b.value, f"({a.text} * {b.text})")

    if b.value != 1 and a.value % b.value == 0:  # /1 is pointless
        yield Expr(a.value // b.value, f"({a.text} / {b.text})")


def solve(numbers, target):
    """Search for an exact solution, returning an Expr or None.

    Tracks the closest result found and returns it if no exact match
    exists, mirroring the behaviour of the TV show.
    """
    best = [None, None]  # [expr, distance]

    def consider(expr):
        dist = abs(expr.value - target)
        if best[0] is None or dist < best[1]:
            best[0], best[1] = expr, dist
        return dist == 0

    seen = set()

    def recurse(exprs):
        # Record current numbers as candidate answers.
        for e in exprs:
            if consider(e):
                return e

        # Snapshot of values to dedupe symmetric sub-states.
        key = tuple(sorted(e.value for e in exprs))
        if key in seen:
            return None
        seen.add(key)

        n = len(exprs)
        for i, j in combinations(range(n), 2):
            rest = [exprs[k] for k in range(n) if k != i and k != j]
            for merged in combine(exprs[i], exprs[j]):
                result = recurse(rest + [merged])
                if result is not None:
                    return result
        return None

    exact = recurse([Expr(x, str(x)) for x in numbers])
    if exact is not None:
        return exact, True
    return best[0], best[0] is not None and best[1] == 0


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 1

    try:
        target = int(argv[1])
        numbers = [int(x) for x in argv[2:]]
    except ValueError:
        print("Error: target and numbers must be integers.")
        return 1

    if any(n <= 0 for n in numbers):
        print("Error: source numbers must be positive.")
        return 1

    expr, exact = solve(numbers, target)

    if expr is None:
        print("No solution found.")
        return 1

    if exact:
        print(f"Exact solution for {target}:")
    else:
        print(f"No exact solution. Closest is {expr.value} "
              f"(off by {abs(expr.value - target)}):")
    print(f"  {expr.text} = {expr.value}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
