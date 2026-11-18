H = {"X-API-Key": "demo-key"}


def post_loc(client, **kw):
    body = {"bus_id": "KA-01-DEMO", "lat": 13.1344, "lon": 77.5686, "speed_kmph": 25, "occupancy": 1}
    body.update(kw)
    return client.post("/api/location", json=body, headers=H)


def test_health(client):
    assert client.get("/api/health").json()["status"] == "ok"


def test_routes_endpoint_returns_geometry_and_stops(client):
    r = client.get("/api/routes").json()[0]
    assert len(r["points"]) > 5 and len(r["stops"]) == 5
    assert r["stops"] == sorted(r["stops"], key=lambda s: s["dist_m"])


def test_location_requires_api_key(client):
    body = {"bus_id": "KA-01-DEMO", "lat": 13.13, "lon": 77.56, "speed_kmph": 20}
    assert client.post("/api/location", json=body).status_code == 401
    assert client.post("/api/location", json=body, headers={"X-API-Key": "wrong"}).status_code == 401


def test_location_validation_and_unknown_bus(client):
    assert post_loc(client, lat=123).status_code == 422
    assert post_loc(client, speed_kmph=-5).status_code == 422
    assert post_loc(client, occupancy=7).status_code == 422
    assert post_loc(client, bus_id="NOPE").status_code == 404


def test_end_to_end_location_to_eta(client):
    assert post_loc(client).status_code == 200
    live = client.get("/api/buses/live").json()
    assert live[0]["bus_id"] == "KA-01-DEMO" and live[0]["occupancy_label"] == "Standing room"
    last_stop = client.get("/api/routes").json()[0]["stops"][-1]
    eta = client.get(f"/api/stops/{last_stop['id']}/eta").json()
    assert eta["arrivals"][0]["eta_s"] > 60
    assert client.get("/api/stops/9999/eta").status_code == 404


def test_eco_trip_and_summary(client):
    stops = client.get("/api/routes").json()[0]["stops"]
    body = {"from_stop_id": stops[0]["id"], "to_stop_id": stops[-1]["id"], "alt_mode": "car_petrol"}
    r = client.post("/api/eco/trip", json=body).json()
    assert r["distance_km"] > 3 and r["co2_saved_g"] > 300
    s = client.get("/api/eco/summary").json()
    assert s["trips"] == 1 and s["co2_saved_g"] == r["co2_saved_g"]


def test_eco_trip_rejects_bad_input(client):
    stops = client.get("/api/routes").json()[0]["stops"]
    same = {"from_stop_id": stops[0]["id"], "to_stop_id": stops[0]["id"], "alt_mode": "car_petrol"}
    assert client.post("/api/eco/trip", json=same).status_code == 422
    bad = {"from_stop_id": stops[0]["id"], "to_stop_id": stops[1]["id"], "alt_mode": "rocket"}
    assert client.post("/api/eco/trip", json=bad).status_code == 422


def test_frontend_is_served(client):
    r = client.get("/")
    assert r.status_code == 200 and "Smart Public Transport" in r.text
