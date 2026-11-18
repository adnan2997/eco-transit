"""A simple virtual bus used for demos and for measuring ETA accuracy.

It drives along the route at a randomly varying speed, halts at every stop, adds GPS noise
and changes crowding at stops. It does not know anything about the ETA model.
"""
import math
import random

from backend import geo


class SimBus:
    def __init__(self, points, cum, stop_dists, speed_scale=1.0, dwell_s=20.0, seed=None, gps_noise_m=3.0,
                 start_progress=0.0, base_kmph=None, kmph_range=(12, 40), crowded=False):
        self.points, self.cum, self.stop_dists = points, cum, stop_dists
        self.total = cum[-1]
        self.scale, self.dwell_s, self.noise = speed_scale, dwell_s, gps_noise_m
        self.rng = random.Random(seed)
        self.progress = start_progress
        self.base_kmph = self.rng.uniform(20, 32)   # free-flow speed for this trip
        if base_kmph is not None:
            self.base_kmph = base_kmph
        self.kmph_range, self.crowded = kmph_range, crowded
        self.slow_left = 0.0
        self.dwell_left = 0.0
        self.visited = {i for i, d in enumerate(stop_dists) if d <= start_progress}   # stops already passed
        self.occupancy = self.rng.choice([0, 1])
        self.finished = False

    def step(self, dt):
        """Advance the bus by `dt` seconds; return the GPS reading the tracker would send."""
        moved = 0.0
        if self.dwell_left > 0:
            self.dwell_left -= dt
        else:
            if self.slow_left <= 0 and self.rng.random() < 0.01:   # random traffic jam
                self.slow_left = self.rng.uniform(15, 40)
            self.base_kmph = min(self.kmph_range[1], max(self.kmph_range[0], self.base_kmph + self.rng.gauss(0, 1.5)))
            kmph = (6.0 if self.slow_left > 0 else self.base_kmph) * self.scale
            self.slow_left -= dt
            moved = kmph / 3.6 * dt
            for i, d in enumerate(self.stop_dists):
                if i not in self.visited and self.progress < d <= self.progress + moved:
                    moved = d - self.progress
                    self.visited.add(i)
                    self.dwell_left = self.dwell_s
                    self.occupancy = min(2, max(0, self.occupancy + self.rng.choice([0, 1, 1, 1] if self.crowded else [-1, 0, 1, 1])))
                    break
            self.progress = min(self.total, self.progress + moved)
            if self.progress >= self.total:
                self.finished = True
        lat, lon = geo.point_at(self.points, self.cum, self.progress)
        lat += self.rng.gauss(0, self.noise) / 111195.0
        lon += self.rng.gauss(0, self.noise) / (111195.0 * math.cos(math.radians(lat)))
        speed = max(0.0, moved / dt * 3.6 + self.rng.gauss(0, 0.4)) if moved > 0 else 0.0
        return {"lat": round(lat, 6), "lon": round(lon, 6), "speed_kmph": round(speed, 1),
                "occupancy": self.occupancy, "finished": self.finished}
