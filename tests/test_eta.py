import pytest

from backend import config, eta


def test_speed_ignores_halted_samples():
    assert eta.estimate_speed_kmph([30, 30, 0, 0, 30, 30]) == pytest.approx(30)


def test_speed_default_when_never_moved():
    assert eta.estimate_speed_kmph([0, 0, 0]) == config.DEFAULT_SPEED_KMPH
    assert eta.estimate_speed_kmph([]) == config.DEFAULT_SPEED_KMPH


def test_speed_reacts_to_recent_slowdown_but_not_fully():
    est = eta.estimate_speed_kmph([30] * 30 + [6] * 10)
    assert 6 < est < 30


def test_speed_never_below_floor():
    assert eta.estimate_speed_kmph([2.0] * 10) >= config.SPEED_FLOOR_KMPH


def test_eta_basic_distance_over_speed():
    # 1 km at 36 km/h (= 10 m/s) -> 100 s
    assert eta.eta_seconds(0, 1000, 36) == pytest.approx(100)


def test_eta_adds_dwell_for_intermediate_stops():
    base = eta.eta_seconds(0, 1000, 36, 0)
    assert eta.eta_seconds(0, 1000, 36, 3) == pytest.approx(base + 3 * config.DWELL_S)


def test_eta_none_when_stop_already_passed():
    assert eta.eta_seconds(2000, 1000, 30) is None


def test_eta_zero_when_at_stop():
    assert eta.eta_seconds(1000, 1000, 30) == 0
    assert eta.eta_seconds(1005, 1000, 30) == 0   # within arrival tolerance
