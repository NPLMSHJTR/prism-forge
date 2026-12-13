"""Independent Python analytical optics verification library for prism-forge."""

from .physics import (
    AIR_IOR,
    MATERIALS,
    cauchy_ior,
    critical_angle_rad,
    fresnel_snell,
    minimum_deviation_rad,
    trace_equilateral_prism,
)

__all__ = [
    "AIR_IOR",
    "MATERIALS",
    "cauchy_ior",
    "critical_angle_rad",
    "fresnel_snell",
    "minimum_deviation_rad",
    "trace_equilateral_prism",
]
