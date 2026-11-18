"""Environmental awareness engine: CO2 and fuel saved by taking the bus.

Method (deliberately simple and transparent):
    CO2 saved = (emission of the vehicle you would have used - your share of the bus) x distance
It only counts as a saving if the commuter genuinely WOULD have used that private vehicle,
so the app asks "what would you have used instead?".

All factors are assumptions taken from the sources below. Replace them with the newest
values you can cite, and state the values you used in your report.
  [A] TERI, "Per passenger emission in Delhi - Different Modes": petrol 2.27 kg CO2/L,
      diesel 2.64 kg CO2/L, petrol car 15.79 km/L (=> 0.1439 kg CO2/km),
      petrol motorcycle 57.85 km/L.
  [B] India GHG Program, "Road Transport Emission Factors v1.0" (2015): intracity bus
      0.015161 kg CO2 per passenger-km; petrol three-wheeler 0.1135 kg CO2/km.
  [C] Down To Earth article (CNG bus, Delhi): about 0.053 kg CO2 per passenger-km.
      Used in the README sensitivity analysis (a worse-loaded / dirtier bus).
"""

PETROL_KG_CO2_PER_L = 2.27   # [A]
DIESEL_KG_CO2_PER_L = 2.64   # [A] (expresses the bus share as litres-equivalent)

# kg CO2 per vehicle-km of the private alternative, and petrol litres per km.
FACTORS = {
    "car_petrol": {"label": "Petrol car", "co2_kg_per_km": 0.1439, "fuel_l_per_km": 1 / 15.79},
    "two_wheeler": {"label": "Two-wheeler (petrol)", "co2_kg_per_km": PETROL_KG_CO2_PER_L / 57.85,
                    "fuel_l_per_km": 1 / 57.85},
    "auto_rickshaw": {"label": "Auto-rickshaw (petrol)", "co2_kg_per_km": 0.1135,
                      "fuel_l_per_km": 0.1135 / PETROL_KG_CO2_PER_L},
}

BUS_CO2_KG_PER_PAX_KM = 0.015161  # [B]
ALT_OCCUPANCY = 1.0               # people sharing the private vehicle (1 = you would have gone alone)


def trip_savings(distance_km, mode, bus_factor=BUS_CO2_KG_PER_PAX_KM, alt_occupancy=ALT_OCCUPANCY):
    """Return CO2 (grams) and fuel (litres, fuel-equivalent) saved for one bus trip."""
    if mode not in FACTORS:
        raise ValueError(f"unknown mode {mode!r}")
    if distance_km < 0:
        raise ValueError("distance must be >= 0")
    f = FACTORS[mode]
    alt_co2_pp = f["co2_kg_per_km"] / alt_occupancy            # per person per km
    saved_kg = max(0.0, (alt_co2_pp - bus_factor) * distance_km)
    alt_fuel = f["fuel_l_per_km"] / alt_occupancy * distance_km
    bus_fuel = bus_factor / DIESEL_KG_CO2_PER_L * distance_km
    return {
        "co2_saved_g": round(saved_kg * 1000, 1),
        "fuel_saved_l": round(max(0.0, alt_fuel - bus_fuel), 4),
    }
