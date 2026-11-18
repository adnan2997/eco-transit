"""Business logic: ingest GPS fixes, compute ETAs, delays and alerts.

Every function takes an explicit `now` so tests and the evaluation tool can use a fake clock.
"""
import time

from . import config, eta as etamod, geo

OCC_LABELS = {0: "Seats available", 1: "Standing room", 2: "Full"}


def load_route(conn, route_id):
    pts = conn.execute("SELECT lat, lon, cum_m FROM route_points WHERE route_id=? ORDER BY seq",
                       (route_id,)).fetchall()
    stops = [dict(r) for r in conn.execute("SELECT * FROM stops WHERE route_id=? ORDER BY seq", (route_id,))]
    return {"points": [(r["lat"], r["lon"]) for r in pts],
            "cum": [r["cum_m"] for r in pts], "stops": stops}


def _get_bus(conn, bus_id):
    return conn.execute("SELECT * FROM buses WHERE id=?", (bus_id,)).fetchone()


def _recent_speeds(conn, bus_id, trip_start):
    rows = conn.execute("SELECT speed_kmph FROM location_log WHERE bus_id=? AND trip_start_ts IS ? "
                        "ORDER BY ts DESC LIMIT ?", (bus_id, trip_start, config.SPEED_HISTORY)).fetchall()
    return [r["speed_kmph"] for r in reversed(rows)]


def _stops_between(stops, progress, stop):
    return sum(1 for s in stops if progress < s["dist_m"] < stop["dist_m"])


def start_trip(conn, bus_id, now=None):
    now = time.time() if now is None else now
    if _get_bus(conn, bus_id) is None:
        raise KeyError(bus_id)
    conn.execute("UPDATE buses SET trip_start_ts=? WHERE id=?", (now, bus_id))
    conn.commit()
    return now


def ingest_location(conn, bus_id, lat, lon, speed_kmph, occupancy=None, now=None):
    now = time.time() if now is None else now
    bus = _get_bus(conn, bus_id)
    if bus is None:
        raise KeyError(bus_id)
    route = load_route(conn, bus["route_id"])
    total = route["cum"][-1]
    last = conn.execute("SELECT progress_m FROM location_log WHERE bus_id=? ORDER BY ts DESC LIMIT 1",
                        (bus_id,)).fetchone()
    last_progress = last["progress_m"] if last else 0.0
    trip_start = bus["trip_start_ts"]

    # A bus that finished the route and reappears near the start has begun a new trip.
    if last and last_progress > 0.9 * total:
        p0, _ = geo.project(route["points"], route["cum"], lat, lon, 0.0)
        if p0 < 0.1 * total:
            last_progress, trip_start = 0.0, None
    if trip_start is None:
        trip_start = now
        conn.execute("UPDATE buses SET trip_start_ts=? WHERE id=?", (trip_start, bus_id))

    progress, offset = geo.project(route["points"], route["cum"], lat, lon,
                                   max(0.0, last_progress - config.BACKTRACK_TOLERANCE_M))
    conn.execute("INSERT INTO location_log(bus_id,trip_start_ts,ts,lat,lon,speed_kmph,progress_m,offset_m) "
                 "VALUES(?,?,?,?,?,?,?,?)", (bus_id, trip_start, now, lat, lon, speed_kmph, progress, offset))
    if occupancy is not None:
        prev = conn.execute("SELECT level FROM occupancy_log WHERE bus_id=? ORDER BY ts DESC LIMIT 1",
                            (bus_id,)).fetchone()
        if prev is None or prev["level"] != occupancy:
            conn.execute("INSERT INTO occupancy_log(bus_id,ts,level) VALUES(?,?,?)", (bus_id, now, occupancy))

    # Record what we predict for every upcoming stop (used later to measure ETA accuracy).
    speed = etamod.estimate_speed_kmph(_recent_speeds(conn, bus_id, trip_start))
    rows = []
    for s in route["stops"]:
        e = etamod.eta_seconds(progress, s["dist_m"], speed, _stops_between(route["stops"], progress, s))
        if e is not None:
            rows.append((bus_id, trip_start, now, s["id"], now + e))
    conn.executemany("INSERT INTO eta_log(bus_id,trip_start_ts,ts,stop_id,pred_arrival_ts) VALUES(?,?,?,?,?)", rows)
    conn.commit()
    return {"progress_m": round(progress, 1), "offset_m": round(offset, 1), "speed_est_kmph": round(speed, 1)}


def _delay_min(trip_start, stop, now, eta_s):
    if trip_start is None or eta_s is None:
        return None
    return round((now + eta_s - (trip_start + stop["sched_offset_min"] * 60)) / 60, 1)


def bus_state(conn, bus, now=None):
    now = time.time() if now is None else now
    last = conn.execute("SELECT * FROM location_log WHERE bus_id=? ORDER BY ts DESC LIMIT 1",
                        (bus["id"],)).fetchone()
    if last is None:
        return None
    route = load_route(conn, bus["route_id"])
    speed = etamod.estimate_speed_kmph(_recent_speeds(conn, bus["id"], bus["trip_start_ts"]))
    occ = conn.execute("SELECT level FROM occupancy_log WHERE bus_id=? ORDER BY ts DESC LIMIT 1",
                       (bus["id"],)).fetchone()
    level = occ["level"] if occ else None
    progress = last["progress_m"]
    nxt = next((s for s in route["stops"] if s["dist_m"] > progress + config.ARRIVED_TOLERANCE_M), None)
    eta_s = delay = None
    if nxt:
        eta_s = etamod.eta_seconds(progress, nxt["dist_m"], speed, 0)
        delay = _delay_min(bus["trip_start_ts"], nxt, now, eta_s)
    return {
        "bus_id": bus["id"], "name": bus["name"], "route_id": bus["route_id"],
        "lat": last["lat"], "lon": last["lon"], "speed_kmph": last["speed_kmph"],
        "speed_est_kmph": round(speed, 1), "progress_m": round(progress, 1),
        "offset_m": round(last["offset_m"], 1), "last_seen_s": round(now - last["ts"], 1),
        "stale": now - last["ts"] > config.STALE_S,
        "finished": progress >= route["cum"][-1] - config.ARRIVED_TOLERANCE_M,
        "occupancy": level, "occupancy_label": OCC_LABELS.get(level),
        "next_stop": nxt["name"] if nxt else None,
        "next_stop_eta_s": None if eta_s is None else round(eta_s),
        "delay_min": delay,
    }


def live_buses(conn, now=None):
    out = []
    for bus in conn.execute("SELECT * FROM buses").fetchall():
        st = bus_state(conn, bus, now)
        if st:
            out.append(st)
    return out


def stop_eta(conn, stop_id, now=None):
    now = time.time() if now is None else now
    stop = conn.execute("SELECT * FROM stops WHERE id=?", (stop_id,)).fetchone()
    if stop is None:
        return None
    route = load_route(conn, stop["route_id"])
    arrivals = []
    for bus in conn.execute("SELECT * FROM buses WHERE route_id=?", (stop["route_id"],)).fetchall():
        st = bus_state(conn, bus, now)
        if st is None:
            continue
        e = etamod.eta_seconds(st["progress_m"], stop["dist_m"], st["speed_est_kmph"],
                               _stops_between(route["stops"], st["progress_m"], stop))
        if e is None:
            continue  # bus has already passed this stop
        arrivals.append({"bus_id": st["bus_id"], "bus_name": st["name"], "eta_s": round(e),
                         "eta_min": round(e / 60, 1), "occupancy": st["occupancy"],
                         "occupancy_label": st["occupancy_label"], "stale": st["stale"],
                         "delay_min": _delay_min(bus["trip_start_ts"], stop, now, e)})
    arrivals.sort(key=lambda a: a["eta_s"])
    return {"stop": {"id": stop["id"], "name": stop["name"], "dist_m": stop["dist_m"]}, "arrivals": arrivals}


def alerts(conn, now=None):
    out = []
    for st in live_buses(conn, now):
        if st["finished"]:
            continue
        b = st["name"]
        if st["stale"]:
            out.append({"type": "signal_lost", "severity": "warning", "bus_id": st["bus_id"],
                        "message": f"{b}: no GPS update for {int(st['last_seen_s'])} s"})
            continue
        if st["offset_m"] > config.OFF_ROUTE_M:
            out.append({"type": "off_route", "severity": "warning", "bus_id": st["bus_id"],
                        "message": f"{b} is {int(st['offset_m'])} m off its route"})
        if st["delay_min"] is not None and st["delay_min"] >= config.DELAY_ALERT_MIN:
            out.append({"type": "delay", "severity": "warning", "bus_id": st["bus_id"],
                        "message": f"{b} is running about {round(st['delay_min'])} min late for {st['next_stop']}"})
        if st["occupancy"] == 2:
            out.append({"type": "crowding", "severity": "info", "bus_id": st["bus_id"],
                        "message": f"{b} is full - the next bus may have seats"})
    return out
