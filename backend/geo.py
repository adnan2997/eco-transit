"""Geometry helpers: distances and snapping a GPS point onto the route polyline."""
import math
from bisect import bisect_right

R = 6371000.0  # Earth radius (m)


def haversine_m(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(a))


def cumulative(points):
    """Distance (m) from the route start to each vertex."""
    cum = [0.0]
    for a, b in zip(points, points[1:]):
        cum.append(cum[-1] + haversine_m(a[0], a[1], b[0], b[1]))
    return cum


def _xy(lat, lon, lat0, lon0):
    """Local flat-earth metres of (lat, lon) relative to (lat0, lon0). Fine at city scale."""
    k = math.pi / 180 * R
    return (lon - lon0) * math.cos(math.radians(lat0)) * k, (lat - lat0) * k


def project(points, cum, lat, lon, min_progress=0.0):
    """Snap a GPS fix to the route.

    Returns (progress_m, offset_m): distance travelled along the route and how far the
    fix is from the route line. Segments that end before `min_progress` are ignored so the
    bus can't "jump back" on routes that pass near themselves.
    """
    best = None
    for i in range(len(points) - 1):
        if cum[i + 1] < min_progress:
            continue
        ax, ay = _xy(points[i][0], points[i][1], lat, lon)
        bx, by = _xy(points[i + 1][0], points[i + 1][1], lat, lon)
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy
        t = 0.0 if seg2 == 0 else max(0.0, min(1.0, (-ax * dx - ay * dy) / seg2))
        d = math.hypot(ax + t * dx, ay + t * dy)
        if best is None or d < best[0]:
            best = (d, cum[i] + t * (cum[i + 1] - cum[i]))
    if best is None:
        return project(points, cum, lat, lon, 0.0)
    return best[1], best[0]


def point_at(points, cum, progress):
    """Inverse of project(): the (lat, lon) located `progress` metres along the route."""
    progress = max(0.0, min(progress, cum[-1]))
    i = min(bisect_right(cum, progress) - 1, len(points) - 2)
    seg = cum[i + 1] - cum[i]
    t = 0.0 if seg == 0 else (progress - cum[i]) / seg
    return (points[i][0] + t * (points[i + 1][0] - points[i][0]),
            points[i][1] + t * (points[i + 1][1] - points[i][1]))
