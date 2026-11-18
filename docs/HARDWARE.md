# Bus unit: hardware guide (optional but recommended for your pilot run)

## Components (approximate prices in India; check current listings)
| Part | Spec | Approx. |
|---|---|---|
| ESP32 DevKit (30-pin) | Wi-Fi 2.4 GHz, 3.3 V logic | ₹450-700 |
| u-blox NEO-6M GPS module + ceramic antenna | UART 9600 baud, 3.3-5 V board | ₹350-550 |
| 3 push buttons (tactile) | any | ₹10 |
| Breadboard + jumper wires | | ₹150 |
| Power bank + micro-USB/USB-C cable | 5 V | have one |
| Optional: 3 LEDs + 220 Ω resistors | status | ₹20 |

Total ≈ ₹1,000-1,500.

## Wiring
| From | To |
|---|---|
| NEO-6M VCC | ESP32 5V (VIN) *(use 3V3 if your breakout has no regulator)* |
| NEO-6M GND | ESP32 GND |
| NEO-6M TX | ESP32 GPIO16 (RX2) |
| NEO-6M RX | ESP32 GPIO17 (TX2) |
| Button "seats available" | GPIO25 and GND |
| Button "standing room" | GPIO26 and GND |
| Button "full" | GPIO27 and GND |

Buttons use the ESP32's internal pull-ups, so no resistors are needed. The on-board LED (GPIO2) blinks while waiting for a GPS fix and stays on after a successful upload.

```
 NEO-6M TX --------> GPIO16            [btn] GPIO25 --+
 NEO-6M RX <-------- GPIO17            [btn] GPIO26 --+-- GND
 VCC / GND --------- 5V / GND          [btn] GPIO27 --+
```

## Working mechanism
The GPS module streams NMEA text sentences over UART. TinyGPSPlus decodes latitude, longitude and speed. Every 5 s, if the fix is fresh (< 3 s old), the ESP32 sends them with the current crowding level to the server as JSON over Wi-Fi.

## Implementation steps
1. Arduino IDE → Boards Manager → install **esp32 by Espressif**; Library Manager → install **TinyGPSPlus**.
2. Wire as above. Select board **ESP32 Dev Module**.
3. Start the server on your laptop with `--host 0.0.0.0`. Find the laptop IP (`ipconfig` / `ifconfig`). Allow port 8000 through the laptop firewall.
4. Turn on your phone hotspot (**2.4 GHz**; ESP32 does not support 5 GHz). Connect the laptop to it as well.
5. Edit the five constants at the top of `bus_unit.ino` (SSID, password, server URL with the laptop IP, API key, bus ID) and upload. `BUS_ID` must exist in `data/route.json`.
6. Open Serial Monitor at 115200. Take the unit **outdoors with sky view**; a first GPS fix can take a few minutes. You should see `POST {...} -> HTTP 200`.
7. Open the web app: the bus should appear. Press the crowding buttons and watch the badge change.

## Field test (your promised pilot)
1. Record the route with a GPX app, build `data/route.json` (README section 4), run `python -m backend.seed --reset`.
2. Start the server, run `curl -X POST localhost:8000/api/trip/start -H "X-API-Key: demo-key" -H "Content-Type: application/json" -d '{"bus_id":"KA-01-DEMO"}'`.
3. Travel the route with the unit (shuttle or car) and press the crowding buttons as people board.
4. Afterwards: `python -m tools.evaluate_eta --csv field_run.csv`. Plot predicted vs actual error from the CSV for your report. Repeat on 3-5 trips.

## Troubleshooting
| Symptom | Fix |
|---|---|
| Always "Waiting for GPS fix" | Go outdoors; check TX/RX are crossed correctly (GPS TX → ESP32 RX); GPS module LED should blink once it has a fix |
| HTTP -1 | Wrong server IP, laptop firewall, or laptop not on the same hotspot |
| HTTP 401 / 404 / 422 | API key mismatch / unknown bus ID / bad values |
| Bus shows "off route" | Your `route.json` doesn't match where you drove |
