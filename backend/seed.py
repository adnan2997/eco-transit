"""Load a route (polyline + stops + bus) from data/route.json into the database.

    python -m backend.seed --reset            # wipe everything and reload data/route.json
    python -m backend.seed --file my.json --reset
"""
import argparse
import json

from . import config, db, geo


def seed(conn, route_json, reset=False):
    if reset:
        for t in db.ALL_TABLES:
            conn.execute(f"DELETE FROM {t}")
    if conn.execute("SELECT COUNT(*) FROM routes").fetchone()[0] and not reset:
        return False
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
        conn.execute("INSERT INTO stops(route_id,seq,name,lat,lon,dist_m,sched_offset_min) VALUES(?,?,?,?,?,?,?)",
                     (rid, seq, s["name"], s["lat"], s["lon"], s["dist_m"], s["sched_offset_min"]))
    for b in data["buses"]:
        conn.execute("INSERT INTO buses(id,route_id,name,trip_start_ts) VALUES(?,?,?,NULL)",
                     (b["id"], rid, b["name"]))
    conn.commit()
    return True


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", default=str(config.ROUTE_JSON))
    ap.add_argument("--reset", action="store_true")
    a = ap.parse_args()
    c = db.connect(config.DB_PATH)
    db.init_db(c)
    print("seeded" if seed(c, a.file, a.reset) else "database already has a route (use --reset)")
