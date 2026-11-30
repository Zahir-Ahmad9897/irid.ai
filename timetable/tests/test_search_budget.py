from timetable.api import attempt_time_limits, search_budget_minutes


def test_default_and_bounds():
    assert search_budget_minutes({}) == 5
    assert search_budget_minutes({"search_budget_minutes": 60}) == 60
    assert search_budget_minutes({"search_budget_minutes": 7}) == 5
    assert search_budget_minutes({"search_budget_minutes": 999}) == 5


def test_limits_scale_with_selected_minutes():
    assert attempt_time_limits(5) == (200, 50, 50)
    assert sum(attempt_time_limits(60)) == 3600


def test_every_selectable_attempt_budget_is_accepted_by_the_generator():
    # Regression: the generator used to reject attempts above 300 s, so any
    # search limit of 15 minutes or more failed before solving.
    from timetable.api import SEARCH_BUDGET_MINUTES
    from timetable.home_priority import MAX_ATTEMPT_BUDGET_SECONDS
    assert all(max(attempt_time_limits(m)) <= MAX_ATTEMPT_BUDGET_SECONDS for m in SEARCH_BUDGET_MINUTES)
    # With rollover the last attempt may receive the whole limit.
    assert max(SEARCH_BUDGET_MINUTES) * 60 <= MAX_ATTEMPT_BUDGET_SECONDS


def test_unused_attempt_time_rolls_over():
    from timetable.api import attempt_time_limit
    # Full budget: the planned 200:50:50 split.
    assert attempt_time_limit(1, 900) == 600
    assert attempt_time_limit(2, 300) == 150
    assert attempt_time_limit(3, 150) == 150
    # Attempt 1 ended after 100 s of 900: attempt 2 gets half of the 800 s left.
    assert attempt_time_limit(2, 800) == 400
    # From attempt 3 on, an attempt may use everything that is left.
    assert attempt_time_limit(3, 500) == 500
    assert attempt_time_limit(5, 75) == 75


def test_decomposed_subproblems_may_use_unused_time():
    from timetable.home_priority import MIN_SUBPROBLEM_SECONDS, _subproblem_limit
    # First of 18 semesters in a 240 s attempt: half of what is left after a
    # 5 s reserve for each of the 17 later ones (formerly ~26 s for CS 5th).
    assert _subproblem_limit(240, 17, share=0.5) == (240 - 17 * MIN_SUBPROBLEM_SECONDS) / 2
    # A department-level step may use everything beyond the reserve.
    assert _subproblem_limit(420, 4, share=1.0) == 420 - 4 * MIN_SUBPROBLEM_SECONDS
    # Short on time: split what is left evenly, never below one second.
    assert _subproblem_limit(20, 9, share=0.5) == 2.0
    assert _subproblem_limit(0.5, 3, share=0.5) == 1.0
