import pytest

from backend import config, geo, service
from simulator.bus_model import SimBus
from tools import evaluate_eta

BUS = "KA-01-DEMO"
T0 = 1_700_000_000.0


def drive_to(conn, route, progress_m, speed, now, occupancy=None):
    lat, lon = geo.point_at(route["points"], route["cum"], progress_m)
    return service.ingest_location(conn, BUS, lat, lon, speed, occupancy, now=now)


def test_ingest_snaps_to_route_progress(conn, route):
    res = drive_to(conn, route, 1500, 30, T0)
    assert res["progress_m"] == pytest.approx(1500, abs=2)
    assert res["offset_m"] < 1


def test_unknown_bus_raises(conn):
    with pytest.raises(KeyError):
        service.ingest_location(conn, "NOPE", 13.1, 77.5, 10, now=T0)


def test_eta_for_constant_speed_bus_is_accurate(conn, route):
    # bus at 1 km, 36 km/h, heading for the last stop: ETA ~ distance/speed + dwell for stops between
    for i in range(10):
        drive_to(conn, route, 1000 + i * 10 * 5, 36, T0 + i * 5)
    now = T0 + 45
    last_stop = route["stops"][-1]
    res = service.stop_eta(conn, last_stop["id"], now=now)
    a = res["arrivals"][0]
    progress = 1000 + 9 * 50
    between = sum(1 for s in route["stops"] if progress < s["dist_m"] < last_stop["dist_m"])
    expected = (last_stop["dist_m"] - progress) / 10 + between * config.DWELL_S
    assert a["eta_s"] == pytest.approx(expected, rel=0.03)


def test_bus_that_passed_a_stop_is_not_listed_for_it(conn, route):
    drive_to(conn, route, route["stops"][2]["dist_m"] + 200, 30, T0)
    res = service.stop_eta(conn, route["stops"][1]["id"], now=T0)
    assert res["arrivals"] == []


def test_full_bus_raises_crowding_alert(conn, route):
    drive_to(conn, route, 500, 30, T0, occupancy=2)
    kinds = {a["type"] for a in service.alerts(conn, now=T0 + 1)}
    assert "crowding" in kinds


def test_stale_gps_raises_signal_lost_alert(conn, route):
    drive_to(conn, route, 500, 30, T0)
    kinds = {a["type"] for a in service.alerts(conn, now=T0 + config.STALE_S + 5)}
    assert kinds == {"signal_lost"}


def test_slow_bus_raises_delay_alert(conn, route):
    service.start_trip(conn, BUS, now=T0)
    # 20 minutes into the trip the bus has barely left the start (schedule says it should be ~2 km along)
    drive_to(conn, route, 100, 8, T0 + 1200)
    kinds = {a["type"] for a in service.alerts(conn, now=T0 + 1200)}
    assert "delay" in kinds


def test_off_route_alert(conn, route):
    lat, lon = geo.point_at(route["points"], route["cum"], 1000)
    service.ingest_location(conn, BUS, lat + 0.005, lon, 20, now=T0)   # ~550 m off
    assert "off_route" in {a["type"] for a in service.alerts(conn, now=T0)}


def test_new_trip_detected_after_finishing_route(conn, route):
    total = route["cum"][-1]
    drive_to(conn, route, total - 5, 20, T0)
    first_trip = conn.execute("SELECT trip_start_ts FROM buses WHERE id=?", (BUS,)).fetchone()[0]
    drive_to(conn, route, 10, 0, T0 + 900)
    assert conn.execute("SELECT trip_start_ts FROM buses WHERE id=?", (BUS,)).fetchone()[0] != first_trip


def test_simulated_trips_give_reasonable_eta_accuracy(conn):
    evaluate_eta.simulate(conn, 5)
    rows = evaluate_eta.evaluate(conn)
    assert len(rows) > 1000
    near = [abs(r["error_s"]) for r in rows if r["seconds_before_arrival"] <= 60]
    assert sum(near) / len(near) < 30            # last minute: accurate to well under 30 s
