import datetime

from backend import db, service
from tools import demo_data

H = {"X-API-Key": "demo-key"}


def test_demo_data_is_flagged_and_removable(conn):
    n = demo_data.seed_demo(conn, days=5)
    assert n > 50
    assert conn.execute("SELECT COUNT(*) FROM eco_trips WHERE is_demo=1").fetchone()[0] == n
    conn.execute("DELETE FROM eco_trips WHERE is_demo=1")
    assert conn.execute("SELECT COUNT(*) FROM eco_trips").fetchone()[0] == 0


def test_demo_data_is_repeatable_not_duplicated(conn):
    a = demo_data.seed_demo(conn, days=3, seed=1)
    demo_data.seed_demo(conn, days=3, seed=1)
    assert conn.execute("SELECT COUNT(*) FROM eco_trips").fetchone()[0] == a


def test_old_database_is_migrated(tmp_path):
    c = db.connect(str(tmp_path / "old.db"))
    c.execute("CREATE TABLE eco_trips(id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, from_stop_id INTEGER, "
              "to_stop_id INTEGER, distance_km REAL, alt_mode TEXT, co2_saved_g REAL, fuel_saved_l REAL)")
    db.init_db(c)
    assert "is_demo" in [r["name"] for r in c.execute("PRAGMA table_info(eco_trips)")]


def test_summary_and_daily_endpoints(client):
    stops = client.get("/api/routes").json()[0]["stops"]
    client.post("/api/eco/trip", json={"from_stop_id": stops[0]["id"], "to_stop_id": stops[-1]["id"], "alt_mode": "car_petrol"})
    s = client.get("/api/eco/summary").json()
    assert s["trips"] == 1 and s["demo_trips"] == 0 and s["car_km_equivalent"] > 3
    d = client.get("/api/eco/daily?days=7").json()
    assert len(d) == 7 and d[-1]["date"] == datetime.date.today().isoformat()
    assert d[-1]["trips"] == 1 and sum(x["trips"] for x in d[:-1]) == 0


def test_trip_can_start_in_the_past(client, conn):
    r = client.post("/api/trip/start", json={"bus_id": "KA-01-DEMO", "started_ago_s": 300}, headers=H)
    assert r.status_code == 200
    import time
    assert abs((time.time() - r.json()["trip_start_ts"]) - 300) < 5
    bad = client.post("/api/trip/start", json={"bus_id": "KA-01-DEMO", "started_ago_s": -1}, headers=H)
    assert bad.status_code == 422


def test_three_demo_buses_exist(conn):
    assert conn.execute("SELECT COUNT(*) FROM buses").fetchone()[0] == 3
