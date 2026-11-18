"""SQLite schema and connection helper (stdlib only; no ORM, so every query is visible)."""
import sqlite3

SCHEMA = """
CREATE TABLE IF NOT EXISTS routes(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS route_points(
    route_id INTEGER, seq INTEGER, lat REAL, lon REAL, cum_m REAL,
    PRIMARY KEY(route_id, seq));
CREATE TABLE IF NOT EXISTS stops(
    id INTEGER PRIMARY KEY, route_id INTEGER, seq INTEGER, name TEXT,
    lat REAL, lon REAL, dist_m REAL, sched_offset_min REAL);
CREATE TABLE IF NOT EXISTS buses(
    id TEXT PRIMARY KEY, route_id INTEGER, name TEXT, trip_start_ts REAL);
CREATE TABLE IF NOT EXISTS location_log(
    id INTEGER PRIMARY KEY AUTOINCREMENT, bus_id TEXT, trip_start_ts REAL, ts REAL,
    lat REAL, lon REAL, speed_kmph REAL, progress_m REAL, offset_m REAL);
CREATE INDEX IF NOT EXISTS idx_loc_bus_ts ON location_log(bus_id, ts);
CREATE TABLE IF NOT EXISTS occupancy_log(
    id INTEGER PRIMARY KEY AUTOINCREMENT, bus_id TEXT, ts REAL, level INTEGER);
CREATE TABLE IF NOT EXISTS eta_log(
    id INTEGER PRIMARY KEY AUTOINCREMENT, bus_id TEXT, trip_start_ts REAL, ts REAL,
    stop_id INTEGER, pred_arrival_ts REAL);
CREATE TABLE IF NOT EXISTS eco_trips(
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, from_stop_id INTEGER, to_stop_id INTEGER,
    distance_km REAL, alt_mode TEXT, co2_saved_g REAL, fuel_saved_l REAL,
    is_demo INTEGER DEFAULT 0);
"""

ALL_TABLES = ["routes", "route_points", "stops", "buses", "location_log",
              "occupancy_log", "eta_log", "eco_trips"]


def connect(path):
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    if str(path) != ":memory:":
        conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_db(conn):
    conn.executescript(SCHEMA)
    # databases created by an older version lack the is_demo column
    cols = [r["name"] for r in conn.execute("PRAGMA table_info(eco_trips)")]
    if "is_demo" not in cols:
        conn.execute("ALTER TABLE eco_trips ADD COLUMN is_demo INTEGER DEFAULT 0")
    conn.commit()
