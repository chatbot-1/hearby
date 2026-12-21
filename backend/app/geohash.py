"""Minimal geohash helpers. Hearby only ever stores the cell, never coordinates."""

_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz"
_DECODE = {c: i for i, c in enumerate(_BASE32)}
PRECISION = 6  # about 1.2 km x 0.6 km: finding rooms nearby
RADAR_PRECISION = 7  # about 150 m x 150 m: the radar, so "here" means the same block or venue


def is_valid(cell: str) -> bool:
    return isinstance(cell, str) and 4 <= len(cell) <= 12 and all(c in _DECODE for c in cell.lower())


def bbox(cell: str) -> tuple[float, float, float, float]:
    lat = [-90.0, 90.0]
    lon = [-180.0, 180.0]
    even = True
    for c in cell.lower():
        bits = _DECODE[c]
        for mask in (16, 8, 4, 2, 1):
            rng = lon if even else lat
            mid = (rng[0] + rng[1]) / 2
            if bits & mask:
                rng[0] = mid
            else:
                rng[1] = mid
            even = not even
    return lat[0], lat[1], lon[0], lon[1]


def encode(lat: float, lon: float, precision: int = PRECISION) -> str:
    lat_r = [-90.0, 90.0]
    lon_r = [-180.0, 180.0]
    out = []
    bit = ch = 0
    even = True
    while len(out) < precision:
        rng, val = (lon_r, lon) if even else (lat_r, lat)
        mid = (rng[0] + rng[1]) / 2
        if val >= mid:
            ch = (ch << 1) | 1
            rng[0] = mid
        else:
            ch <<= 1
            rng[1] = mid
        even = not even
        bit += 1
        if bit == 5:
            out.append(_BASE32[ch])
            bit = ch = 0
    return "".join(out)


def neighbours(cell: str) -> set[str]:
    """The 8 cells around this one."""
    lat0, lat1, lon0, lon1 = bbox(cell)
    h, w = lat1 - lat0, lon1 - lon0
    clat, clon = (lat0 + lat1) / 2, (lon0 + lon1) / 2
    out = set()
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dx == dy == 0:
                continue
            lat = clat + dy * h
            if not -90 < lat < 90:
                continue
            lon = (clon + dx * w + 540) % 360 - 180
            out.add(encode(lat, lon, len(cell)))
    out.discard(cell)
    return out
