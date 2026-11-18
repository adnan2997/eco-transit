"""Load one or more routes from data/route*.json into the database.

    python -m backend.seed --reset            # wipe and reload ALL data/route*.json files
    python -m backend.seed --file my.json --reset
"""
import argparse
import json
import glob
import os

from . import config, db, geo


def seed_one(conn, route_json):
    """Seed a single route JSON file. Returns route_id."""
    with open(route_json, encoding="utf-8") as f:
        data = json.load(f)
    pts = [(p[0], p[1]) for p in data["points"]]
    cum = geo.cumulative(pts)
    rid = conn.execute("INSERT INTO routes(name) VALUES(?)", (data["route_name"],)).lastrowid
    conn.executemany("INSERT INTO route_points VALUES(?,?,?,?,?)",
                     [(rid, i, p[0], p[1], cum[i]) for i, p in enumerate(pts)])
    stops = []
    for s in data["stops"]:
        dist, _ = geo.project(pts, cum, s["lat"], s["lon"])
        stops.append({**s, "dist_m": dist})
    stops.sort(key=lambda s: s["dist_m"])
    for seq, s in enumerate(stops):
        conn.execute(
            "INSERT INTO stops(route_id,seq,name,lat,lon,dist_m,sched_offset_min) VALUES(?,?,?,?,?,?,?)",
            (rid, seq, s["name"], s["lat"], s["lon"], s["dist_m"], s["sched_offset_min"])
        )
    for b in data["buses"]:
        conn.execute(
            "INSERT INTO buses(id,route_id,name,trip_start_ts) VALUES(?,?,?,NULL)",
            (b["id"], rid, b["name"])
        )
    return rid


def seed(conn, route_json, reset=False):
    """Backward-compatible single-file seed (used by main.py on startup)."""
    if reset:
        for t in db.ALL_TABLES:
            conn.execute(f"DELETE FROM {t}")
    if conn.execute("SELECT COUNT(*) FROM routes").fetchone()[0] and not reset:
        return False
    seed_one(conn, route_json)
    conn.commit()
    return True


def seed_all(conn, data_dir, reset=False):
    """Seed all route*.json files found in data_dir."""
    if reset:
        for t in db.ALL_TABLES:
            conn.execute(f"DELETE FROM {t}")
    pattern = os.path.join(data_dir, "route*.json")
    files = sorted(glob.glob(pattern))
    if not files:
        print(f"No route*.json files found in {data_dir}")
        return 0
    count = 0
    for f in files:
        try:
            rid = seed_one(conn, f)
            print(f"  ✓ Seeded: {os.path.basename(f)}  (route_id={rid})")
            count += 1
        except Exception as e:
            print(f"  ✗ Failed: {os.path.basename(f)} — {e}")
    conn.commit()
    return count


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", default=None, help="Single route JSON (default: all data/route*.json)")
    ap.add_argument("--reset", action="store_true", help="Wipe DB before seeding")
    a = ap.parse_args()
    c = db.connect(config.DB_PATH)
    db.init_db(c)
    if a.file:
        ok = seed(c, a.file, a.reset)
        print("seeded" if ok else "database already has a route (use --reset)")
    else:
        data_dir = str(config.ROUTE_JSON.parent)
        n = seed_all(c, data_dir, a.reset)
        print(f"seeded {n} route(s)")
    c.close()
