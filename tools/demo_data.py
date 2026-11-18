"""Fill the database with SIMULATED community eco-trips so the dashboard looks lived-in.

    python -m tools.demo_data            # add ~2 weeks of random sample trips
    python -m tools.demo_data --clear    # remove them again (real logged trips are kept)

Every row is flagged is_demo=1 and the web app shows a "simulated demo trips" note, so you
can present it honestly: "this chart uses simulated data; the CO2 maths is the real model".
"""
import argparse
import datetime
import random
import time

from backend import config, db, eco

MODE_WEIGHTS = {"car_petrol": 0.35, "two_wheeler": 0.40, "auto_rickshaw": 0.25}


def seed_demo(conn, days=14, seed=7):
    rng = random.Random(seed)
    stops = conn.execute("SELECT id, dist_m FROM stops ORDER BY seq").fetchall()
    if len(stops) < 2:
        raise SystemExit("No stops in the database. Start the server once (or run: python -m backend.seed).")
    conn.execute("DELETE FROM eco_trips WHERE is_demo=1")
    modes, weights = list(MODE_WEIGHTS), list(MODE_WEIGHTS.values())
    n = 0
    for back in range(days, -1, -1):
        day = datetime.datetime.combine(datetime.date.today() - datetime.timedelta(days=back), datetime.time(0))
        if back == 0:
            count = rng.randint(6, 14)                                   # today: partial day
        else:
            count = rng.randint(28, 46) if day.weekday() < 5 else rng.randint(10, 20)
        for _ in range(count):
            a, b = rng.sample(list(stops), 2)
            km = abs(a["dist_m"] - b["dist_m"]) / 1000
            mode = rng.choices(modes, weights)[0]
            res = eco.trip_savings(km, mode)
            ts = day.timestamp() + rng.choice([7, 8, 8, 9, 13, 17, 17, 18, 19]) * 3600 + rng.randint(0, 3599)
            if back == 0:
                ts = max(day.timestamp(), time.time() - rng.randint(60, 6 * 3600))
            conn.execute("INSERT INTO eco_trips(ts,from_stop_id,to_stop_id,distance_km,alt_mode,co2_saved_g,fuel_saved_l,is_demo) "
                         "VALUES(?,?,?,?,?,?,?,1)", (ts, a["id"], b["id"], km, mode, res["co2_saved_g"], res["fuel_saved_l"]))
            n += 1
    conn.commit()
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=config.DB_PATH)
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--clear", action="store_true")
    a = ap.parse_args()
    conn = db.connect(a.db)
    db.init_db(conn)
    if a.clear:
        conn.execute("DELETE FROM eco_trips WHERE is_demo=1")
        conn.commit()
        print("Removed simulated demo trips.")
        return
    n = seed_demo(conn, a.days, a.seed)
    t = conn.execute("SELECT SUM(co2_saved_g) c, SUM(fuel_saved_l) f FROM eco_trips WHERE is_demo=1").fetchone()
    print(f"Added {n} simulated trips: {t['c'] / 1000:.1f} kg CO2 and {t['f']:.1f} L fuel saved (demo data).")


if __name__ == "__main__":
    main()
