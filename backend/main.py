"""FastAPI application: REST API + serves the commuter web app.

Run:  uvicorn backend.main:app --host 0.0.0.0 --port 8000
Docs: http://localhost:8000/docs  (auto-generated, great for the viva demo)
"""
import datetime
import time
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import config, db, eco, seed, service


class LocationIn(BaseModel):
    bus_id: str
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    speed_kmph: float = Field(ge=0, le=150)
    occupancy: Optional[int] = Field(default=None, ge=0, le=2)   # 0 seats, 1 standing, 2 full


class TripStartIn(BaseModel):
    bus_id: str
    started_ago_s: float = Field(default=0, ge=0, le=86400)   # lets demos start a trip "in the past"


class EcoTripIn(BaseModel):
    from_stop_id: int
    to_stop_id: int
    alt_mode: str


def require_key(x_api_key: Optional[str] = Header(default=None)):
    if x_api_key != config.API_KEY:
        raise HTTPException(status_code=401, detail="invalid or missing X-API-Key")


def create_app(db_path=None):
    path = db_path or config.DB_PATH
    app = FastAPI(title="Smart Public Transport Tracking and Awareness System", version="1.0")

    boot = db.connect(path)
    db.init_db(boot)
    # Seed all route*.json files in the data directory on first boot
    if boot.execute("SELECT COUNT(*) FROM routes").fetchone()[0] == 0:
        import glob, os
        data_dir = str(config.ROUTE_JSON.parent)
        files = sorted(glob.glob(os.path.join(data_dir, "route*.json")))
        for f in files:
            try:
                seed.seed_one(boot, f)
            except Exception:
                pass
        boot.commit()
    boot.close()

    def get_conn():
        conn = db.connect(path)
        try:
            yield conn
        finally:
            conn.close()

    @app.get("/api/health")
    def health():
        return {"status": "ok", "time": time.time()}

    # ---- bus unit -> server -------------------------------------------------
    @app.post("/api/location", dependencies=[Depends(require_key)])
    def post_location(body: LocationIn, conn=Depends(get_conn)):
        try:
            return service.ingest_location(conn, body.bus_id, body.lat, body.lon,
                                           body.speed_kmph, body.occupancy)
        except KeyError:
            raise HTTPException(404, f"unknown bus_id {body.bus_id!r}")

    @app.post("/api/trip/start", dependencies=[Depends(require_key)])
    def trip_start(body: TripStartIn, conn=Depends(get_conn)):
        try:
            return {"trip_start_ts": service.start_trip(conn, body.bus_id, time.time() - body.started_ago_s)}
        except KeyError:
            raise HTTPException(404, f"unknown bus_id {body.bus_id!r}")

    # ---- commuter app -> server --------------------------------------------
    @app.get("/api/routes")
    def routes(conn=Depends(get_conn)):
        out = []
        for r in conn.execute("SELECT * FROM routes").fetchall():
            data = service.load_route(conn, r["id"])
            out.append({"id": r["id"], "name": r["name"],
                        "points": [list(p) for p in data["points"]],
                        "length_m": data["cum"][-1],
                        "stops": [{k: s[k] for k in ("id", "seq", "name", "lat", "lon", "dist_m")}
                                  for s in data["stops"]]})
        return out

    @app.get("/api/buses/live")
    def buses_live(conn=Depends(get_conn)):
        return service.live_buses(conn)

    @app.get("/api/stops/{stop_id}/eta")
    def stop_eta(stop_id: int, conn=Depends(get_conn)):
        res = service.stop_eta(conn, stop_id)
        if res is None:
            raise HTTPException(404, "unknown stop")
        return res

    @app.get("/api/alerts")
    def get_alerts(conn=Depends(get_conn)):
        return service.alerts(conn)

    # ---- awareness module --------------------------------------------------
    @app.get("/api/eco/modes")
    def eco_modes():
        return [{"id": k, "label": v["label"]} for k, v in eco.FACTORS.items()]

    @app.post("/api/eco/trip")
    def eco_trip(body: EcoTripIn, conn=Depends(get_conn)):
        if body.alt_mode not in eco.FACTORS:
            raise HTTPException(422, "unknown alt_mode")
        a = conn.execute("SELECT * FROM stops WHERE id=?", (body.from_stop_id,)).fetchone()
        b = conn.execute("SELECT * FROM stops WHERE id=?", (body.to_stop_id,)).fetchone()
        if a is None or b is None:
            raise HTTPException(404, "unknown stop")
        if a["route_id"] != b["route_id"] or a["id"] == b["id"]:
            raise HTTPException(422, "choose two different stops on the same route")
        km = abs(b["dist_m"] - a["dist_m"]) / 1000
        res = eco.trip_savings(km, body.alt_mode)
        conn.execute("INSERT INTO eco_trips(ts,from_stop_id,to_stop_id,distance_km,alt_mode,co2_saved_g,fuel_saved_l) "
                     "VALUES(?,?,?,?,?,?,?)", (time.time(), a["id"], b["id"], km, body.alt_mode,
                                              res["co2_saved_g"], res["fuel_saved_l"]))
        conn.commit()
        return {"distance_km": round(km, 2), "alt_mode": body.alt_mode, **res}

    @app.get("/api/eco/summary")
    def eco_summary(conn=Depends(get_conn)):
        tot = conn.execute("SELECT COUNT(*) n, COALESCE(SUM(distance_km),0) km, COALESCE(SUM(co2_saved_g),0) co2, "
                           "COALESCE(SUM(fuel_saved_l),0) fuel, COALESCE(SUM(is_demo),0) demo FROM eco_trips").fetchone()
        by_mode = [dict(r) for r in conn.execute(
            "SELECT alt_mode, COUNT(*) trips, ROUND(SUM(co2_saved_g),1) co2_saved_g "
            "FROM eco_trips GROUP BY alt_mode ORDER BY co2_saved_g DESC")]
        car_g_per_km = eco.FACTORS["car_petrol"]["co2_kg_per_km"] * 1000
        return {"trips": tot["n"], "demo_trips": tot["demo"], "distance_km": round(tot["km"], 2),
                "co2_saved_g": round(tot["co2"], 1), "fuel_saved_l": round(tot["fuel"], 3),
                "car_km_equivalent": round(tot["co2"] / car_g_per_km, 1), "by_mode": by_mode}

    @app.get("/api/eco/daily")
    def eco_daily(days: int = 7, conn=Depends(get_conn)):
        days = max(1, min(days, 60))
        since = time.time() - (days + 1) * 86400
        rows = {r["d"]: r for r in conn.execute(
            "SELECT date(ts,'unixepoch','localtime') d, COUNT(*) n, SUM(co2_saved_g) co2 "
            "FROM eco_trips WHERE ts >= ? GROUP BY d", (since,))}
        today = datetime.date.today()
        out = []
        for i in range(days - 1, -1, -1):
            d = (today - datetime.timedelta(days=i)).isoformat()
            r = rows.get(d)
            out.append({"date": d, "trips": r["n"] if r else 0, "co2_saved_g": round(r["co2"], 1) if r else 0})
        return out

    if config.FRONTEND_DIR.exists():
        app.mount("/", StaticFiles(directory=str(config.FRONTEND_DIR), html=True), name="web")
    return app


app = create_app()
