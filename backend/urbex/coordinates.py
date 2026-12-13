# SPDX-License-Identifier: AGPL-3.0-only
from math import asin, cos, radians, sin, sqrt

from coordTransform import gcj02_to_wgs84, wgs84_to_gcj02

from .models import CoordinateInput, Gcj02, Wgs84


def to_wgs84(coordinate: CoordinateInput | Gcj02 | Wgs84) -> Wgs84:
    lng, lat = coordinate.lng, coordinate.lat
    if coordinate.coordinate_system == "GCJ02":
        lng, lat = gcj02_to_wgs84(lng, lat)
        # Refine the library's approximate inverse by measuring the forward error.
        for _ in range(3):
            projected_lng, projected_lat = wgs84_to_gcj02(lng, lat)
            lng += coordinate.lng - projected_lng
            lat += coordinate.lat - projected_lat
    return Wgs84(lng=lng, lat=lat, coordinate_system="WGS84")


def to_amap(coordinate: CoordinateInput | Wgs84) -> Gcj02:
    lng, lat = coordinate.lng, coordinate.lat
    if coordinate.coordinate_system == "WGS84":
        lng, lat = wgs84_to_gcj02(lng, lat)
    return Gcj02(lng=lng, lat=lat, coordinate_system="GCJ02")


def distance_meters(a: Wgs84, b: Wgs84) -> float:
    lat_a, lat_b = radians(a.lat), radians(b.lat)
    lat_difference = lat_b - lat_a
    lng_difference = radians(b.lng - a.lng)
    haversine = (
        sin(lat_difference / 2) ** 2 + cos(lat_a) * cos(lat_b) * sin(lng_difference / 2) ** 2
    )
    return 2 * 6_371_008.8 * asin(sqrt(min(1.0, haversine)))
