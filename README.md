# Smart Public Transport Tracking and Awareness System
**EVS project, BCSP508, Dept. of CSE, BMSIT&M** · Live bus tracking + arrival times + crowding alerts + a CO₂/fuel-saved dashboard.

## 1. The environmental problem
Road transport is a major urban source of CO₂, NOₓ and particulate matter, and most of it comes from private cars and two-wheelers. Buses move far more people per litre of fuel, but commuters avoid them because arrival times are uncertain and crowding is unknown. This project attacks the *information gap* that pushes people to private vehicles: it tells commuters exactly when a bus will arrive and how full it is, and shows them the CO₂ and fuel they save by choosing it.

| Your Review-1 objective | Where it lives in the code |
|---|---|
| 1. Low-cost GPS tracker + live location + ETA | `firmware/bus_unit/bus_unit.ino`, `backend/service.py`, `backend/eta.py` |
| 2. Commuter app: live map, stops, delay + crowding alerts | `frontend/`, `GET /api/buses/live`, `/api/stops/{id}/eta`, `/api/alerts` |
| 3. Awareness module: fuel and CO₂ saved per trip | `backend/eco.py`, `POST /api/eco/trip`, eco panel in the app |

Your comparison table claims five features. All five are implemented: live GPS, commuter interface, ETA, seat occupancy (conductor presses a 3-level button), environmental awareness.

## 2. Architecture
```
 BUS UNIT: ESP32 + NEO-6M GPS + 3 buttons          VIRTUAL BUS: simulator/simulate.py
        | HTTP POST JSON every 5 s (X-API-Key)             | same API, for demos/testing
        v                                                  v
 +--------------------- FastAPI backend (backend/) ----------------------+
 |  geo.py     snap GPS fix onto the route -> "metres travelled"          |
 |  eta.py     speed estimate -> ETA to every stop                        |
 |  service.py delay detection, alerts, prediction logging                |
 |  eco.py     CO2 + fuel saved                                           |
 |  SQLite (data/transit.db): routes, stops, buses, location_log, ...     |
 +-------------------------------+----------------------------------------+
                                 | REST (JSON), polled every 3 s
                                 v
 COMMUTER WEB APP (frontend/): Leaflet + OpenStreetMap map, ETA cards, alerts, eco dashboard
```

## 3. Folder structure
```
eco-transit/
  backend/    config.py db.py geo.py eta.py eco.py service.py seed.py main.py
  frontend/   index.html style.css app.js
  simulator/  bus_model.py simulate.py demo.py  # virtual bus; demo.py = 3 buses for the presentation
  tools/      evaluate_eta.py gpx_to_route.py demo_data.py  # accuracy, real-route import, sample data
  firmware/bus_unit/bus_unit.ino                # ESP32 code
  data/route.json                               # SAMPLE route (replace with your own)
  tests/      test_geo / eta / eco / service / api
  docs/       HARDWARE.md  VIVA.md
```

## 4. Install and run (Windows / macOS / Linux, Python 3.10+)
```bash
cd eco-transit
python -m venv .venv
# Windows: .venv\Scripts\activate        macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt

uvicorn backend.main:app --host 0.0.0.0 --port 8000
```
Open **http://localhost:8000** (app) and **http://localhost:8000/docs** (interactive API docs, good for the demo).
The first start creates `data/transit.db` and loads `data/route.json` automatically. The map needs internet (OpenStreetMap tiles, Leaflet CDN).

**Demo without hardware.** Open two more terminals (venv active):
```bash
python -m simulator.simulate --bus KA-01-DEMO  --speed-scale 3 --dwell 5
python -m simulator.simulate --bus KA-01-DEMO2 --speed-scale 2 --dwell 5
```
Buses appear on the map, ETAs count down, crowding badges change at stops. (`--speed-scale` above 4 is rejected.) A phone on the same Wi-Fi can open `http://<laptop-ip>:8000`.

**With real hardware**, see `docs/HARDWARE.md`.

**Use your own route.** Record the route in a phone GPX app, add a named waypoint at each stop, then:
```bash
python -m tools.gpx_to_route track.gpx --name "BMSIT shuttle" --out data/route.json
python -m backend.seed --reset
```
`data/route.json` ships with an approximate **sample** route (straight-ish line, placeholder stop names). Don't present its coordinates as real road geometry.

## 4b. Presentation mode (recommended for the faculty demo)
After starting the server (step 4), open two more terminals (venv active) and run:
```
python -m tools.demo_data          # adds ~470 SIMULATED community trips over 2 weeks (labelled "demo data" in the app)
python -m simulator.demo           # 3 buses with different behaviour, running in real time
```
| Bus | Behaviour | What it lets you show |
|---|---|---|
| Demo Bus 1 | on time, seats available | live ETA countdown, "On time" badge |
| Demo Bus 2 | mid-route, crowded | "Bus is full" alert, red crowding indicator |
| Demo Bus 3 | slow, about 7 min late | "Running late" alert, Late badge |

The dashboard shows KPI cards, a route progress strip, the live map, a fleet panel and the eco panel with a 7-day chart. Remove the sample data any time with `python -m tools.demo_data --clear`. Real trips you log in the app are kept.

> **Say this on the slide:** the community totals and the 7-day chart in the demo are *simulated sample data*; the CO₂ calculation behind them is the real model in `backend/eco.py`. The app also labels it "includes simulated demo data".

If you used an older copy of the project, delete `data\transit.db` once and restart the server so the third demo bus is created.

## 5. How it works, step by step (know this for the viva)
1. **Acquire.** The ESP32 reads NMEA sentences from the GPS (TinyGPSPlus) and every 5 s POSTs `{bus_id, lat, lon, speed_kmph, occupancy}`.
2. **Authenticate/validate.** `X-API-Key` must match; Pydantic rejects impossible values (lat > 90, negative speed, occupancy not 0-2).
3. **Map-match** (`geo.project`). The raw latitude/longitude is snapped to the nearest point on the route polyline, giving `progress_m` (metres travelled) and `offset_m` (distance from the route). Segments behind the bus are ignored so GPS jitter cannot make it "jump back".
4. **Speed estimate** (`eta.estimate_speed_kmph`). Halted samples (< 2 km/h) are skipped; the result is 50 % recency-weighted mean of the last 10 moving samples (reacts to traffic) + 50 % mean of all moving samples in the last 60 readings (ignores short dips). Floor: 5 km/h.
5. **ETA** = remaining distance ÷ speed + 20 s × number of intermediate stops (dwell time).
6. **Delay** = predicted arrival − scheduled arrival (trip start + the stop's `sched_offset_min`). A delay ≥ 5 min raises an alert.
7. **Alerts**: delay, bus full, GPS signal lost (> 60 s), off route (> 150 m).
8. **Prediction logging.** Each ingest stores the predicted arrival for every upcoming stop (`eta_log`). After the trip, `tools/evaluate_eta.py` compares them with the real arrival times. This works identically for the simulator and the real device.
9. **Awareness** (`eco.py`). `CO₂ saved = (CO₂/km of the vehicle you'd have used − bus CO₂ per passenger-km) × distance`, clamped at 0. Fuel saved is the petrol-equivalent litres. The commuter picks the alternative vehicle, so we never count savings for people who wouldn't have driven.

## 6. API
| Method + path | Purpose |
|---|---|
| `POST /api/location` (key) | Bus unit sends a GPS fix |
| `POST /api/trip/start` (key) | Mark the start of a trip (sets the schedule baseline) |
| `GET /api/routes` | Route polyline + stops |
| `GET /api/buses/live` | Position, speed, next stop, crowding, delay for every bus |
| `GET /api/stops/{id}/eta` | Buses heading to a stop, sorted by arrival |
| `GET /api/alerts` | Active alerts |
| `GET /api/eco/modes` · `POST /api/eco/trip` · `GET /api/eco/summary` | Awareness module |

## 7. Database (SQLite)
`routes` · `route_points` (polyline + cumulative metres) · `stops` (distance along route, schedule offset) · `buses` · `location_log` (every GPS fix + snapped progress) · `occupancy_log` · `eta_log` (every prediction made) · `eco_trips` (logged commuter trips).

## 8. Testing and expected outcomes
Run: `python -m pytest -q` → **43 tests should pass** (geometry, ETA maths, eco maths vs hand calculation, alerts, new-trip detection, API auth/validation, end-to-end location → ETA).

| Test | Procedure | Expected outcome |
|---|---|---|
| Unit tests | `pytest -q` | All pass |
| ETA accuracy (simulated) | `python -m tools.evaluate_eta --simulate 30` | Error shrinks as the bus nears the stop (see below) |
| ETA accuracy (**real pilot**) | Carry the ESP32 along your route, then `python -m tools.evaluate_eta` | Report your own table |
| GPS latency | Compare `last_seen_s` in `/api/buses/live` while moving | Typically a few seconds |
| Crowding alert | Press "full" button (or `occupancy: 2` in the simulator) | Alert appears within one poll (3 s) |
| Signal-lost alert | Unplug the unit / stop the simulator for > 60 s | "No recent GPS" badge + alert |
| Eco calculation | Log a 5 km petrol-car trip | ≈ 644 g CO₂, ≈ 0.29 L fuel |

**ETA accuracy from my run of 30 simulated trips** (`--simulate 30`, 31,067 predictions; the simulator includes random speed variation, GPS noise and traffic jams):

| When the prediction was made | Mean absolute error |
|---|---|
| ≤ 1 min before arrival | 7 s |
| 1-3 min before | 35 s |
| 3-5 min before | 71 s |
| > 5 min before | 155 s |
| **All predictions** | **97 s** (median 51 s; 54 % within ±60 s; bias +35 s, i.e. slightly pessimistic) |

> **Be honest in the viva:** these numbers measure the algorithm against a *simulated* bus. They are not real-traffic accuracy. Your promised "pilot run" must use the real device on a real route; the same tool produces that table.

## 9. Environmental benefit and how to quantify it
The model output for one 5 km trip, depending on what the person would otherwise have used:

| Alternative | CO₂ saved (bus = 0.0152 kg/pax-km) | CO₂ saved (bus = 0.053 kg/pax-km) |
|---|---|---|
| Petrol car | 644 g | 455 g |
| Auto-rickshaw (petrol) | 492 g | 303 g |
| Two-wheeler (petrol) | 120 g | 0 g |

Illustration (model arithmetic, not a measurement): 1,000 commuters who switch from a petrol car for one 5 km trip each day would avoid about 644 kg CO₂ per day using the first column.

**Emission factors** (all in `backend/eco.py`, with sources in its docstring): TERI "Per passenger emission in Delhi - Different Modes" (petrol 2.27 kg CO₂/L, car 15.79 km/L, motorcycle 57.85 km/L); India GHG Program, *Road Transport Emission Factors v1.0* (2015) (bus 0.015161 kg CO₂/pax-km, petrol auto 0.1135 kg CO₂/km); a Down To Earth article for the higher CNG-bus figure (~0.053). **Check these against the original documents and cite them in your report.**

## 10. Limitations (say these before the faculty do)
- Savings are *estimates* from published average factors; they depend on bus load, bus fuel type (diesel/CNG/electric) and the assumption that the user would otherwise have driven. For two-wheeler riders the saving is small and can be zero.
- The ~4.9 km sample route is synthetic; occupancy is conductor-reported; Wi-Fi hotspot replaces a cellular modem (2G GSM is largely phased out; a deployment would use a 4G module such as SIM7600).
- Single-route, single-server prototype; no user accounts, HTTPS or rate limiting.
- The firmware was written to standard ESP32/TinyGPSPlus usage but I could not test it on physical hardware. Test it early.

## 11. Possible extensions
IR door counters for automatic occupancy · WebSocket push instead of polling · learning ETA from historical trips · multiple routes · HTTPS + per-bus keys.

## 12. Suggested team split (4 members)
Hardware + firmware · Backend (geo/ETA/API) · Frontend + map · Eco module + testing + report. Each person should be able to explain their folder using section 5.
