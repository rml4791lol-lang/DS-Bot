#!/usr/bin/env python3
"""Replay the grade rules of docs/plans/2026-12-03-evolution-and-grades.md.

The plan lists what each scenario must give; the implementation ports these
scenarios as its unit tests. Rules (all constants live at the top):

  - Grades F < E < D < C < B < A. A grade is reached when the one-sided 95%
    Wilson lower bound of a dimension is at or above the grade's line and the
    dimension has the grade's minimum number of samples.
  - The overall grade is the lower of the weighted bound (0.6 completion,
    0.4 fit) and the weaker dimension's grade plus one.
  - Upgrades look at real evidence only. Downgrades look at the upper bound
    over real evidence plus the start pseudo-counts, move one grade at a time
    and need the next grade's minimum of real samples.
  - The start pseudo-counts are the start grade's minimum samples, counted as
    all-successful in both dimensions.

Usage: python3 ds-bot/dev/grade-sim.py
"""

from math import sqrt

Z = 1.645
LINES = {"E": .50, "D": .60, "C": .70, "B": .80, "A": .90}
MIN_SAMPLES = {"E": 3, "D": 5, "C": 8, "B": 12, "A": 30}
ORDER = ["F", "E", "D", "C", "B", "A"]
INDEX = {grade: i for i, grade in enumerate(ORDER)}
WINDOW_DAYS = 180


def wilson(successes, samples):
    if samples == 0:
        return 0.0, 1.0
    share = successes / samples
    scale = 1 + Z * Z / samples
    center = (share + Z * Z / (2 * samples)) / scale
    half = Z * sqrt(share * (1 - share) / samples + Z * Z / (4 * samples * samples)) / scale
    return max(0.0, center - half), min(1.0, center + half)


def grade_at(bound, samples=None):
    grade = "F"
    for candidate in ORDER[1:]:
        enough = samples is None or samples >= MIN_SAMPLES[candidate]
        if bound >= LINES[candidate] and enough:
            grade = candidate
    return grade


def next_grade(grade):
    return ORDER[min(INDEX[grade] + 1, len(ORDER) - 1)]


def lower_target(completion_ok, completion_n, fit_ok, fit_n):
    completion_lb, _ = wilson(completion_ok, completion_n)
    fit_lb, _ = wilson(fit_ok, fit_n)
    samples = min(completion_n, fit_n)
    weakest = grade_at(min(completion_lb, fit_lb), samples)
    return min(grade_at(.6 * completion_lb + .4 * fit_lb, samples), next_grade(weakest), key=INDEX.get)


def upper_target(completion_ok, completion_n, fit_ok, fit_n, pseudo):
    _, completion_ub = wilson(completion_ok + pseudo, completion_n + pseudo)
    _, fit_ub = wilson(fit_ok + pseudo, fit_n + pseudo)
    weakest = grade_at(min(completion_ub, fit_ub))
    return min(grade_at(.6 * completion_ub + .4 * fit_ub), next_grade(weakest), key=INDEX.get)


class Bot:
    def __init__(self, start="F"):
        self.grade = start
        self.pseudo = MIN_SAMPLES.get(start, 0)
        self.log = []  # (day, completion_ok, fit_ok)

    def counts(self, day):
        window = [e for e in self.log if day - e[0] <= WINDOW_DAYS]
        completion_ok = sum(e[1] for e in window)
        fit_ok = sum(e[2] for e in window)
        return completion_ok, len(window), fit_ok, sum(1 for e in window if e[2] is not None)

    def evaluate(self, day):
        completion_ok, completion_n, fit_ok, fit_n = self.counts(day)
        lower = lower_target(completion_ok, completion_n, fit_ok, fit_n)
        upper = upper_target(completion_ok, completion_n, fit_ok, fit_n, self.pseudo)
        if INDEX[lower] > INDEX[self.grade]:
            self.grade = lower
            return True
        below = ORDER[INDEX[self.grade] - 1] if self.grade != "F" else None
        if below and INDEX[upper] < INDEX[self.grade] and completion_n >= MIN_SAMPLES[below]:
            self.grade = below
            return True
        return False


def run(start, outcomes, label, start_day=0):
    bot = Bot(start)
    changes = []
    for i, outcome in enumerate(outcomes, 1):
        bot.log.append((start_day + i, outcome[0], outcome[1]))
        before = bot.grade
        if bot.evaluate(start_day + i):
            changes.append(f"{i}:{before}>{bot.grade}")
    print(f"  {label:<50} {start} -> {bot.grade}   {' '.join(changes) or 'no change'}")
    return bot


OK = (1, 1)
FAIL = (0, 1)
DIRTY = (1, 0)
BAD = (0, 0)


def spread(numerator, denominator, count):
    # exactly numerator/denominator of the units succeed, spread evenly; both
    # dimensions move together (a failed unit is also not fit-clean)
    return [OK if (k * numerator) % denominator < numerator else BAD for k in range(count)]


def main():
    print("all or nothing")
    run("F", [OK] * 80, "F start, every unit clean")
    run("B", [OK] * 80, "B start, every unit clean")
    run("B", [FAIL] * 60, "B start, every unit fails")
    run("B", [DIRTY] * 60, "B start, fit never clean")
    run("A", [BAD] * 40, "A start, everything fails")
    print("success rates (a failed unit is also not fit-clean, 400 units)")
    for numerator, denominator in ((1, 2), (7, 10), (17, 20), (9, 10), (93, 100), (19, 20)):
        label = f"F start, success rate {100 * numerator // denominator}%"
        run("F", spread(numerator, denominator, 400), label)
    run("F", [OK if (k * 9) % 10 < 9 else FAIL for k in range(400)], "F start, success rate 90%, fit always clean")
    print("good then bad")
    run("F", [OK] * 40 + [FAIL] * 25, "F start, 40 clean then failures")
    run("B", [OK] * 20 + [BAD] * 20, "B start, 20 clean then everything fails")
    print("idle (real evidence leaves the window)")
    bot = Bot("B")
    for k in range(1, 21):
        bot.log.append((k, 1, 1))
    bot.evaluate(20)
    before = bot.grade
    bot.evaluate(220)
    print(f"  {'B start, 20 clean then idle 200 days':<50} {before} -> {bot.grade}")
    for k in range(1, 16):
        bot.log.append((220 + k, 0, 1))
        bot.evaluate(220 + k)
    print(f"  {'then 15 failures in a row':<50} -> {bot.grade}")
    print("flapping")
    run("B", [OK, FAIL] * 60, "B start, alternating clean and failed")
    run("F", ([OK] * 5 + [FAIL]) * 40, "F start, one failure in six")
    print("lopsided")
    run("F", [OK] * 60 + [DIRTY] * 40, "F start, 60 clean then fit dirty")
    run("B", [DIRTY] * 30 + [OK] * 60, "B start, fit dirty 30 then clean 60")


if __name__ == "__main__":
    main()
