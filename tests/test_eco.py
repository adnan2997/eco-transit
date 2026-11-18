import pytest

from backend import eco


def test_car_trip_matches_hand_calculation():
    # (0.1439 - 0.015161) kg/km * 5 km = 0.643695 kg
    r = eco.trip_savings(5, "car_petrol")
    assert r["co2_saved_g"] == pytest.approx(643.7, abs=0.2)
    # fuel: 5/15.79 L - 0.015161/2.64*5 L
    assert r["fuel_saved_l"] == pytest.approx(5 / 15.79 - 0.015161 / 2.64 * 5, abs=1e-3)


def test_zero_distance_saves_nothing():
    assert eco.trip_savings(0, "car_petrol") == {"co2_saved_g": 0.0, "fuel_saved_l": 0.0}


def test_two_wheeler_saves_less_than_car():
    assert 0 < eco.trip_savings(5, "two_wheeler")["co2_saved_g"] < eco.trip_savings(5, "car_petrol")["co2_saved_g"]


def test_saving_is_never_negative_when_bus_is_dirtier():
    # CNG-bus figure (~0.053 kg/pax-km) is worse than a lone two-wheeler rider: clamp at 0
    assert eco.trip_savings(5, "two_wheeler", bus_factor=0.053)["co2_saved_g"] == 0


def test_carpooling_reduces_saving():
    alone = eco.trip_savings(5, "car_petrol", alt_occupancy=1)["co2_saved_g"]
    shared = eco.trip_savings(5, "car_petrol", alt_occupancy=3)["co2_saved_g"]
    assert shared < alone


def test_invalid_inputs():
    with pytest.raises(ValueError):
        eco.trip_savings(5, "helicopter")
    with pytest.raises(ValueError):
        eco.trip_savings(-1, "car_petrol")
