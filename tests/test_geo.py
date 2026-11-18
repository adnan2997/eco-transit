import pytest

from backend import geo

PTS = [(13.0, 77.0), (13.0, 77.01), (13.01, 77.01)]   # east, then north
CUM = geo.cumulative(PTS)


def test_haversine_one_degree_latitude_is_about_111km():
    assert geo.haversine_m(0, 0, 1, 0) == pytest.approx(111195, rel=0.002)


def test_project_point_on_route_start_and_end():
    assert geo.project(PTS, CUM, 13.0, 77.0)[0] == pytest.approx(0, abs=0.5)
    assert geo.project(PTS, CUM, 13.01, 77.01)[0] == pytest.approx(CUM[-1], abs=0.5)


def test_project_reports_offset_from_route():
    # ~111 m north of the first segment's midpoint
    progress, offset = geo.project(PTS, CUM, 13.001, 77.005)
    assert offset == pytest.approx(111, rel=0.05)
    assert progress == pytest.approx(CUM[1] / 2, rel=0.01)


def test_min_progress_prevents_jumping_back():
    # a point near the start, but we already travelled past it
    p, _ = geo.project(PTS, CUM, 13.0, 77.0001, min_progress=CUM[1] + 10)
    assert p >= CUM[1] - 1   # snapped to the later segment, not back near the start


def test_point_at_inverts_project():
    for prog in (0, 300, CUM[1], CUM[1] + 500, CUM[-1]):
        lat, lon = geo.point_at(PTS, CUM, prog)
        assert geo.project(PTS, CUM, lat, lon)[0] == pytest.approx(prog, abs=1.0)
