"""Virtual bus that posts GPS data to the running server (stands in for the ESP32 unit).

    python -m simulator.simulate                       # one trip, real time
    python -m simulator.simulate --speed-scale 3       # drive 3x faster so a demo takes ~4 min
    python -m simulator.simulate --bus KA-01-DEMO2 --loop
"""
import argparse
import json
import time
import urllib.error
import urllib.request

from backend import config, geo
from simulator.bus_model import SimBus


def post(url, payload, key):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "X-API-Key": key})
    with urllib.request.urlopen(req, timeout=5) as r:
        return json.loads(r.read())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--server", default="http://localhost:8000")
    ap.add_argument("--key", default=config.API_KEY)
    ap.add_argument("--bus", default="KA-01-DEMO")
    ap.add_argument("--tick", type=float, default=1.0, help="seconds between GPS posts")
    ap.add_argument("--speed-scale", type=float, default=1.0, help="multiply bus speed (demo only)")
    ap.add_argument("--dwell", type=float, default=10.0, help="seconds halted at each stop")
    ap.add_argument("--loop", action="store_true", help="restart when the trip ends")
    ap.add_argument("--seed", type=int, default=None)
    a = ap.parse_args()
    if not 0 < a.speed_scale <= 4:
        ap.error("--speed-scale must be between 0 and 4 (the server rejects speeds above 150 km/h)")

    data = json.load(open(config.ROUTE_JSON, encoding="utf-8"))
    pts = [tuple(p) for p in data["points"]]
    cum = geo.cumulative(pts)
    stop_dists = sorted(geo.project(pts, cum, s["lat"], s["lon"])[0] for s in data["stops"])

    while True:
        post(f"{a.server}/api/trip/start", {"bus_id": a.bus}, a.key)
        bus = SimBus(pts, cum, stop_dists, a.speed_scale, a.dwell, a.seed)
        print(f"Trip started for {a.bus} ({cum[-1] / 1000:.1f} km route). Ctrl+C to stop.")
        while True:
            r = bus.step(a.tick)
            try:
                res = post(f"{a.server}/api/location", {"bus_id": a.bus, "lat": r["lat"], "lon": r["lon"],
                                                        "speed_kmph": r["speed_kmph"], "occupancy": r["occupancy"]}, a.key)
                print(f"progress {res['progress_m']:7.0f} m | speed {r['speed_kmph']:5.1f} km/h | occupancy {r['occupancy']}")
            except urllib.error.HTTPError as e:
                print("server rejected the reading:", e.code, e.read().decode()[:120])
            except (urllib.error.URLError, OSError) as e:
                print("server not reachable:", e)
            if r["finished"]:
                break
            time.sleep(a.tick)
        print("Trip finished.")
        if not a.loop:
            return
        time.sleep(5)


if __name__ == "__main__":
    main()
