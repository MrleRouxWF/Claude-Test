# Claude-Test
Making a countdown solver for students

## countdown.py

A solver for the Countdown numbers game. Given a target and a set of source
numbers, it finds a way to combine the numbers with `+`, `-`, `*`, `/` to
reach the target. Each number is used at most once, divisions must be exact,
and no intermediate result may be negative. If no exact solution exists, the
closest achievable value is reported.

### Usage

```
python countdown.py TARGET NUM [NUM ...]
```

### Example

```
$ python countdown.py 952 25 50 75 100 3 6
Exact solution for 952:
  ((((75 * 3) * (100 + 6)) - 50) / 25) = 952
```
