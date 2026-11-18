"""Turn a GPS track recorded on your phone into data/route.json.

1. Record the bus/shuttle route with any GPX logger app (e.g. OsmAnd, GPSLogger, Strava export).
2. Mark a waypoint at every stop and give it a name (these become the bus stops).
3. python -m tools.gpx_to_route track.gpx --name "My route" --out data/route.json
4. python -m backend.seed --reset
"""
import argparse
import json
import re

from backend import geo

TAG = re.compile(r"<(trkpt|wpt)\s+([^>]*?)/?>(.*?)(?=<(?:trkpt|wpt)\s|</gpx>|$)", re.S)
ATTR = re.compile(r'(lat|lon)\s*=\s*"([-0-9.]+)"')
NAME = re.compile(r"<name>(.*?)</name>", re.S)


def parse(text):
    track, waypoints = [], []
    for kind, attrs, body in TAG.findall(text):
        a = dict(ATTR.findall(attrs))
        p = (float(a["lat"]), float(a["lon"]))
        if kind == "trkpt":
            track.append(p)
        else:
            m = NAME.search(body)
            waypoints.append((m.group(1).strip() if m else f"Stop {len(waypoints) + 1}", p))
    return track, waypoints


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("gpx")
    ap.add_argument("--name", default="My route")
    ap.add_argument("--out", default="data/route.json")
    ap.add_argument("--min-spacing", type=float, default=10.0, help="drop track points closer than this (m)")
    ap.add_argument("--min-per-km", type=float, default=3.0, help="timetable assumption: minutes per km")
    ap.add_argument("--buses", default="KA-01-DEMO:Bus 1", help="id:name,id:name")
    a = ap.parse_args()
    track, wpts = parse(open(a.gpx, encoding="utf-8").read())
    if len(track) < 2 or len(wpts) < 2:
        raise SystemExit("need a track with >=2 points and >=2 named waypoints (the stops)")
    pts = [track[0]]
    for p in track[1:]:
        if geo.haversine_m(*pts[-1], *p) >= a.min_spacing:
            pts.append(p)
    cum = geo.cumulative(pts)
    stops = []
    for name, (lat, lon) in wpts:
        d, _ = geo.project(pts, cum, lat, lon)
        stops.append({"name": name, "lat": lat, "lon": lon, "sched_offset_min": round(d / 1000 * a.min_per_km, 1)})
    buses = [{"id": b.split(":")[0], "name": b.split(":")[1]} for b in a.buses.split(",")]
    json.dump({"route_name": a.name, "points": [list(p) for p in pts], "stops": stops, "buses": buses},
              open(a.out, "w"), indent=2)
    print(f"{len(pts)} points, {len(stops)} stops, {cum[-1] / 1000:.2f} km -> {a.out}")


if __name__ == "__main__":
    main()
