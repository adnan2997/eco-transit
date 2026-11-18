"""Presentation mode: three virtual buses with different "personalities" at once.

    python -m simulator.demo

  Bus 1  on time, seats available
  Bus 2  mid-route, crowded  -> shows the "bus is full" alert
  Bus 3  slow and running ~7 min late -> shows the delay alert

Real-time speeds (about 25 km/h), so a full trip takes ~12 minutes; buses keep looping.
Needs the server running and the three demo buses in the database (data/route.json).
"""
import argparse
import json
import threading
import time
import urllib.error

from backend import config, geo
from simulator.bus_model import SimBus
from simulator.simulate import post

PROFILES = [
    {"bus": "KA-01-DEMO", "start": 0.12, "late_min": 0, "kwargs": {"base_kmph": 26}},
    {"bus": "KA-01-DEMO2", "start": 0.50, "late_min": 0, "kwargs": {"base_kmph": 24, "crowded": True}},
    {"bus": "KA-01-DEMO3", "start": 0.03, "late_min": 7, "kwargs": {"base_kmph": 13, "kmph_range": (9, 16)}},
]


def scheduled_minutes(progress, stops):
    """Timetable time (minutes after departure) at a given distance, by interpolating between stops."""
    if progress <= stops[0][0]:
        return stops[0][1]
    for (d0, m0), (d1, m1) in zip(stops, stops[1:]):
        if progress <= d1:
            return m0 + (m1 - m0) * (progress - d0) / (d1 - d0)
    return stops[-1][1]


def run_bus(profile, a, pts, cum, stop_dists, stops_sched, stop_event):
    first = True
    while not stop_event.is_set():
        start_progress = profile["start"] * cum[-1] if first else 0.0
        late = profile["late_min"] if first else 0
        ago = (scheduled_minutes(start_progress, stops_sched) + late) * 60
        try:
            post(f"{a.server}/api/trip/start", {"bus_id": profile["bus"], "started_ago_s": ago}, a.key)
        except urllib.error.HTTPError as e:
            print(f"[{profile['bus']}] cannot start ({e.code}). Delete data/transit.db and restart the server.")
            return
        except OSError as e:
            print(f"[{profile['bus']}] server not reachable: {e}")
            return
        bus = SimBus(pts, cum, stop_dists, a.speed_scale, a.dwell, start_progress=start_progress, **profile["kwargs"])
        print(f"[{profile['bus']}] trip started at {start_progress / 1000:.1f} km")
        n = 0
        while not stop_event.is_set():
            r = bus.step(a.tick)
            try:
                post(f"{a.server}/api/location", {"bus_id": profile["bus"], "lat": r["lat"], "lon": r["lon"],
                                                  "speed_kmph": r["speed_kmph"], "occupancy": r["occupancy"]}, a.key)
            except OSError:
                pass
            n += 1
            if n % 15 == 0:
                print(f"[{profile['bus']}] {bus.progress / 1000:.2f} km  {r['speed_kmph']:4.1f} km/h  occupancy {r['occupancy']}")
            if r["finished"]:
                break
            stop_event.wait(a.tick)
        first = False
        stop_event.wait(5)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--server", default="http://localhost:8000")
    ap.add_argument("--key", default=config.API_KEY)
    ap.add_argument("--tick", type=float, default=1.0)
    ap.add_argument("--speed-scale", type=float, default=1.0)
    ap.add_argument("--dwell", type=float, default=12.0)
    a = ap.parse_args()
    if not 0 < a.speed_scale <= 4:
        ap.error("--speed-scale must be between 0 and 4")

    data = json.load(open(config.ROUTE_JSON, encoding="utf-8"))
    pts = [tuple(p) for p in data["points"]]
    cum = geo.cumulative(pts)
    stops = sorted((geo.project(pts, cum, s["lat"], s["lon"])[0], s["sched_offset_min"]) for s in data["stops"])
    stop_dists = [d for d, _ in stops]

    stop_event = threading.Event()
    threads = [threading.Thread(target=run_bus, args=(p, a, pts, cum, stop_dists, stops, stop_event), daemon=True)
               for p in PROFILES]
    for t in threads:
        t.start()
        time.sleep(0.3)
    print("Demo running. Press Ctrl+C to stop.")
    try:
        while any(t.is_alive() for t in threads):
            time.sleep(0.5)
    except KeyboardInterrupt:
        stop_event.set()
        print("Stopping...")


if __name__ == "__main__":
    main()
