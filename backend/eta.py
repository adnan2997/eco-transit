"""ETA model. Pure functions (no database) so they are easy to test and explain.

ETA = remaining_distance / recent_average_speed + dwell_time * intermediate_stops
"""
from . import config


def estimate_speed_kmph(speeds):
    """Blend of "what the bus is doing now" and "what it has been doing lately" (km/h).

    speeds: recent GPS speed samples, oldest first.
    * Samples near 0 (halted at a stop or signal) are skipped, so a halt does not make every
      ETA explode and the estimate does not collapse while the bus stands at a stop.
    * recent  = recency-weighted mean of the last few moving samples (reacts to traffic).
    * typical = plain mean of all moving samples in the history window (ignores short dips).
    * estimate = BLEND * recent + (1 - BLEND) * typical.
    """
    moving = [s for s in speeds if s >= config.MIN_MOVING_KMPH]
    if not moving:
        return config.DEFAULT_SPEED_KMPH
    last = moving[-config.SPEED_WINDOW:]
    recent = sum(w * s for w, s in enumerate(last, start=1)) / sum(range(1, len(last) + 1))
    typical = sum(moving) / len(moving)
    est = config.RECENT_BLEND * recent + (1 - config.RECENT_BLEND) * typical
    return max(est, config.SPEED_FLOOR_KMPH)


def eta_seconds(progress_m, stop_dist_m, speed_kmph, stops_between=0):
    """Seconds until the bus reaches a stop, or None if it has already passed it."""
    remaining = stop_dist_m - progress_m
    if remaining < -config.ARRIVED_TOLERANCE_M:
        return None
    remaining = max(remaining, 0.0)
    speed_ms = max(speed_kmph, config.SPEED_FLOOR_KMPH) / 3.6
    return remaining / speed_ms + config.DWELL_S * stops_between
