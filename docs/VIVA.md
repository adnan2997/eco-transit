# Viva preparation: questions you should expect

**1. What problem does it solve?** Commuters avoid buses because of unreliable timings and unknown crowding, so they use cars/two-wheelers, which emit more CO₂, NOₓ and PM per passenger. We give reliable information and show the saving, to encourage the shift (SDG 11, 13, 3).

**2. What is new compared with your 5 papers?** They stop at tracking/ETA. We combine live location + ETA + crowding + an environmental awareness module in one commuter app.

**3. Does the app actually reduce emissions?** Not by itself. It removes one barrier (uncertainty) and builds awareness. The kg of CO₂ shown are *potential* savings per trip, computed from published factors. Measuring real mode shift would need a before/after commuter survey. Say this plainly.

**4. How is the ETA computed?** Remaining distance along the route ÷ estimated speed + 20 s per intermediate stop. Speed = blend of recent moving speed and typical moving speed over the last minutes.

**5. Why blend recent and typical speed?** Recent-only reacted too strongly to short jams (simulation MAE 154 s); blending 50/50 gave 108 s on 20 trips (and 97 s on 30 trips in the final run). Test it yourself with `RECENT_BLEND` in `config.py`.

**6. Why skip samples under 2 km/h?** A bus halted at a stop would otherwise drag the estimate towards zero and make every ETA huge.

**7. What is map-matching and why?** Raw GPS has noise (a few metres). Snapping to the route polyline gives a clean "metres travelled", which makes distance-to-stop and ETA simple and robust. It also detects off-route buses.

**8. How accurate is it?** On simulated trips: median error 51 s, ≤ 7 s in the last minute. Real-world accuracy must be measured with the pilot run; do not quote simulated numbers as real.

**9. How do you get occupancy?** The conductor presses one of 3 buttons (seats / standing / full). Cheap and reliable; IR door counters would automate it but add error sources.

**10. Why Wi-Fi/HTTP, not GSM/MQTT as in the slides?** Wi-Fi hotspot is free and reliable for a prototype; common SIM800L GSM modules are 2G, which is largely phased out in India. MQTT is better at scale; HTTP is simpler to test and demo. A deployment would use a 4G modem.

**11. How are the CO₂ numbers calculated and are they reliable?** (Alternative vehicle CO₂/km − bus CO₂/passenger-km) × distance, from TERI and India GHG Program factors. They're averages. Sensitivity: with a dirtier/emptier bus (0.053 kg/pax-km) the saving falls ~30 % for car users and to zero for two-wheeler riders. That's why the user chooses the alternative mode.

**12. Why SQLite / FastAPI / Leaflet?** Free, zero-config, easy to demonstrate. SQLite handles one route and a few buses; PostgreSQL would replace it at city scale (only `db.py` changes). Leaflet + OpenStreetMap need no API keys.

**13. How do you stop someone from sending fake locations?** An API key on the ingest endpoint and input validation. In production: per-bus keys, HTTPS, rate limiting.

**14. What if GPS signal is lost (tunnel/flyover)?** After 60 s the app greys the bus and raises "signal lost". The ETA resumes when fixes return.

**15. What would you improve next?** Real-route pilot data, historical learning of travel times by time-of-day, automatic passenger counting, multi-route support.

**16. Which parts did you build and which are libraries?** Own: map-matching, ETA model, alerts, eco engine, evaluation tool, firmware logic. Libraries: FastAPI, Leaflet, TinyGPSPlus, SQLite.

**17. Is the community data on the dashboard real?** No. In the demo it is simulated sample data (flagged `is_demo` in the database and labelled in the app) so the chart is not empty. Trips logged by a person through the app are real inputs. The calculation applied to both is identical.
