"""All tunable settings in one place (easy to explain in the viva)."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = os.environ.get("EVT_DB", str(ROOT / "data" / "transit.db"))
ROUTE_JSON = ROOT / "data" / "route.json"
FRONTEND_DIR = ROOT / "frontend"

# Shared secret the bus unit sends in the X-API-Key header (change for real use).
API_KEY = os.environ.get("EVT_API_KEY", "demo-key")

# ETA model
SPEED_WINDOW = 10           # the last N *moving* GPS samples are averaged for the speed estimate
SPEED_HISTORY = 60          # recent GPS rows fetched; the older ones give the 'typical' speed
RECENT_BLEND = 0.5          # 1.0 = only recent speed, 0.0 = only long-run average
MIN_MOVING_KMPH = 2.0       # samples slower than this are treated as "halted at a stop/signal"
SPEED_FLOOR_KMPH = 5.0      # never divide by ~0 speed
DEFAULT_SPEED_KMPH = 20.0   # used before the bus has moved
DWELL_S = 20                # assumed halt at every intermediate stop

# Alerts
DELAY_ALERT_MIN = 5         # alert if predicted arrival is this late vs. schedule
STALE_S = 60                # no GPS fix for this long => "signal lost"
OFF_ROUTE_M = 150           # farther than this from the route line => off route
BACKTRACK_TOLERANCE_M = 100 # GPS jitter allowed when snapping to the route
ARRIVED_TOLERANCE_M = 15    # within this distance of a stop = "arrived"
