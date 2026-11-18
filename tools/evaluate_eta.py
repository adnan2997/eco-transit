"""Measure ETA accuracy: predicted arrival time vs. the time the bus actually arrived.

The server logs every prediction it makes (eta_log) and every GPS fix (location_log), so the
SAME script evaluates a simulated run and a real field test with the ESP32 unit.

    python -m tools.evaluate_eta                       # evaluate the live database
    python -m tools.evaluate_eta --simulate 20         # run 20 fast simulated trips, then evaluate
    python -m tools.evaluate_eta --csv errors.csv      # also dump every prediction for graphs
"""
import argparse
import csv
import os
import statistics
import tempfile

from backend import config, db, geo, seed, service
from simulator.bus_model import SimBus

BUCKETS = [("<= 1 min before arrival", 0, 60), ("1-3 min before", 60, 180),
           ("3-5 min before", 180, 300), ("> 5 min before", 300, 10 ** 9)]


def evaluate(conn, tol_m=config.ARRIVED_TOLERANCE_M):
    """Return a list of dicts, one per (trip, stop, prediction)."""
    stops = {r["id"]: r for r in conn.execute("SELECT * FROM stops")}
    trips = conn.execute("SELECT DISTINCT bus_id, trip_start_ts FROM location_log").fetchall()
    rows = []
    for t in trips:
        locs = conn.execute("SELECT ts, progress_m FROM location_log WHERE bus_id=? AND trip_start_ts=? ORDER BY ts",
                            (t["bus_id"], t["trip_start_ts"])).fetchall()
        for sid, stop in stops.items():
            actual = next((l["ts"] for l in locs if l["progress_m"] >= stop["dist_m"] - tol_m), None)
            if actual is None or actual <= locs[0]["ts"]:
                continue   # bus never reached it, or started there: nothing to predict
            for p in conn.execute("SELECT ts, pred_arrival_ts FROM eta_log WHERE bus_id=? AND trip_start_ts=? "
                                  "AND stop_id=? AND ts<?", (t["bus_id"], t["trip_start_ts"], sid, actual)):
                rows.append({"bus_id": t["bus_id"], "trip_start": t["trip_start_ts"], "stop": stop["name"],
                             "seconds_before_arrival": round(actual - p["ts"], 1),
                             "error_s": round(p["pred_arrival_ts"] - actual, 1)})
    return rows


def summarize(rows):
    if not rows:
        return "No completed trips found. Run a full trip first."
    errs = [r["error_s"] for r in rows]
    lines = [f"Predictions evaluated : {len(rows)}",
             f"Trips                 : {len({(r['bus_id'], r['trip_start']) for r in rows})}",
             f"Mean absolute error   : {statistics.mean(abs(e) for e in errs):.1f} s",
             f"Median absolute error : {statistics.median(abs(e) for e in errs):.1f} s",
             f"Mean error (bias)     : {statistics.mean(errs):+.1f} s  (+ = predicted too late)",
             f"Within +/-60 s        : {100 * sum(abs(e) <= 60 for e in errs) / len(errs):.0f} %", "",
             f"{'When the prediction was made':28s} {'n':>6s} {'MAE (s)':>9s}"]
    for name, lo, hi in BUCKETS:
        b = [abs(r["error_s"]) for r in rows if lo <= r["seconds_before_arrival"] < hi]
        if b:
            lines.append(f"{name:28s} {len(b):6d} {statistics.mean(b):9.1f}")
    return "\n".join(lines)


def simulate(conn, n_trips, dt=2.0, seed_base=1):
    """Fast, in-process simulation using a fake clock (no sleeping, no HTTP)."""
    bus_id = conn.execute("SELECT id, route_id FROM buses LIMIT 1").fetchone()
    route = service.load_route(conn, bus_id["route_id"])
    stop_dists = [s["dist_m"] for s in route["stops"]]
    clock = 1_700_000_000.0
    for i in range(n_trips):
        sim = SimBus(route["points"], route["cum"], stop_dists, dwell_s=20, seed=seed_base + i)
        service.start_trip(conn, bus_id["id"], clock)
        while True:
            clock += dt
            r = sim.step(dt)
            service.ingest_location(conn, bus_id["id"], r["lat"], r["lon"], r["speed_kmph"], r["occupancy"], now=clock)
            if r["finished"]:
                break
        clock += 600


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=config.DB_PATH)
    ap.add_argument("--simulate", type=int, default=0, metavar="N")
    ap.add_argument("--csv")
    a = ap.parse_args()
    path, tmp = a.db, None
    if a.simulate:
        tmp = tempfile.mkdtemp()
        path = os.path.join(tmp, "eval.db")
    conn = db.connect(path)
    db.init_db(conn)
    if a.simulate:
        seed.seed(conn, config.ROUTE_JSON)
        simulate(conn, a.simulate)
    rows = evaluate(conn)
    print(summarize(rows))
    if a.csv and rows:
        with open(a.csv, "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0]))
            w.writeheader()
            w.writerows(rows)
        print(f"\nWrote {a.csv}")


if __name__ == "__main__":
    main()
