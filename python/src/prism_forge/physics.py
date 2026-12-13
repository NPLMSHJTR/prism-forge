"""Independent analytical optics reference implementation (zero dependencies).

Used to verify the browser/Node.js physics engine (`docs/js/optics-engine.js`) against
closed-form optical theorems and cross-language differential parity (< 1e-12).
"""

from __future__ import annotations

import math
from dataclasses import dataclass

AIR_IOR = 1.000293

MATERIALS: dict[str, tuple[float, float, float]] = {
    "bk7": (1.5046, 0.0042, 0.0),
    "silica": (1.448, 0.00354, 0.0),
    "sf11": (1.7376, 0.01318, 0.00031),
    "diamond": (2.378, 0.0118, 0.00055),
    "water": (1.324, 0.00305, 0.0),
    "superflint": (1.82, 0.029, 0.0014),
}


def cauchy_ior(material_id: str, wavelength_nm: float) -> float:
    """3-term Cauchy dispersion n(lambda) with wavelength in nanometers."""
    a, b, c = MATERIALS[material_id]
    um = wavelength_nm * 0.001
    inv2 = 1.0 / (um * um)
    return a + b * inv2 + c * inv2 * inv2


def critical_angle_rad(n_dense: float, n_rare: float = AIR_IOR) -> float:
    """Critical angle for total internal reflection: arcsin(n_rare / n_dense)."""
    return math.asin(n_rare / n_dense)


def minimum_deviation_rad(n_glass: float, apex_rad: float, n_env: float = AIR_IOR) -> float:
    """Exact prism minimum deviation: delta_min = 2*arcsin((n/n_env)*sin(alpha/2)) - alpha."""
    rel = n_glass / n_env
    return 2.0 * math.asin(rel * math.sin(apex_rad * 0.5)) - apex_rad


@dataclass(frozen=True)
class FresnelResult:
    tir: bool
    R: float
    T: float
    Rs: float
    Rp: float
    reflect: tuple[float, float]
    refract: tuple[float, float] | None
    cos_i: float
    cos_t: float


def fresnel_snell(
    dx: float,
    dy: float,
    nx: float,
    ny: float,
    n1: float,
    n2: float,
) -> FresnelResult:
    """Exact vector Snell refraction + unpolarized Fresnel equations."""
    dot = dx * nx + dy * ny
    fnx, fny = (nx, ny) if dot <= 0.0 else (-nx, -ny)
    cos_i = min(1.0, max(0.0, -(dx * fnx + dy * fny)))
    rx = dx + 2.0 * cos_i * fnx
    ry = dy + 2.0 * cos_i * fny

    eta = n1 / n2
    sin2_t = eta * eta * max(0.0, 1.0 - cos_i * cos_i)
    if sin2_t > 1.0 - 1e-12:
        return FresnelResult(
            tir=True,
            R=1.0,
            T=0.0,
            Rs=1.0,
            Rp=1.0,
            reflect=(rx, ry),
            refract=None,
            cos_i=cos_i,
            cos_t=0.0,
        )

    cos_t = math.sqrt(max(0.0, 1.0 - sin2_t))
    tx = eta * dx + (eta * cos_i - cos_t) * fnx
    ty = eta * dy + (eta * cos_i - cos_t) * fny
    t_len = math.hypot(tx, ty) or 1.0

    rs = (n1 * cos_i - n2 * cos_t) / (n1 * cos_i + n2 * cos_t)
    rp = (n2 * cos_i - n1 * cos_t) / (n2 * cos_i + n1 * cos_t)
    Rs = rs * rs
    Rp = rp * rp
    R = 0.5 * (Rs + Rp)
    T = 1.0 - R

    return FresnelResult(
        tir=False,
        R=R,
        T=T,
        Rs=Rs,
        Rp=Rp,
        reflect=(rx, ry),
        refract=(tx / t_len, ty / t_len),
        cos_i=cos_i,
        cos_t=cos_t,
    )


def trace_equilateral_prism(
    material_id: str,
    wavelength_nm: float,
    incident_angle_rad: float,
    apex_rad: float = math.pi / 3.0,
) -> tuple[float, float, tuple[float, float]]:
    """Analytically trace a ray through two faces of a prism (air -> glass -> air).

    Returns (deviation_rad, transmitted_energy, exit_dir).
    """
    n_glass = cauchy_ior(material_id, wavelength_nm)
    # Left face outward normal tilts left-and-up by half apex angle: (-cos(a/2), -sin(a/2))
    half = apex_rad * 0.5
    n_left = (-math.cos(half), -math.sin(half))
    n_right = (math.cos(half), -math.sin(half))

    # Incoming ray making angle `incident_angle_rad` below the left inward normal (+cos(half), +sin(half))
    in_normal_angle = math.atan2(math.sin(half), math.cos(half))
    ray_angle = in_normal_angle - incident_angle_rad
    d0 = (math.cos(ray_angle), math.sin(ray_angle))

    hit1 = fresnel_snell(d0[0], d0[1], n_left[0], n_left[1], AIR_IOR, n_glass)
    assert not hit1.tir and hit1.refract is not None
    d1 = hit1.refract

    hit2 = fresnel_snell(d1[0], d1[1], n_right[0], n_right[1], n_glass, AIR_IOR)
    assert not hit2.tir and hit2.refract is not None
    d2 = hit2.refract

    # Signed deflection angle between d0 and d2
    dot = max(-1.0, min(1.0, d0[0] * d2[0] + d0[1] * d2[1]))
    deviation = math.acos(dot)
    return deviation, hit1.T * hit2.T, d2
