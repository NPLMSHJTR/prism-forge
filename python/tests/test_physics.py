"""Analytic theorem verification suite for prism-forge."""

from __future__ import annotations

import math
import unittest

from prism_forge.physics import (
    AIR_IOR,
    MATERIALS,
    cauchy_ior,
    critical_angle_rad,
    fresnel_snell,
    minimum_deviation_rad,
    trace_equilateral_prism,
)


class OpticalTheoremTests(unittest.TestCase):
    def test_cauchy_dispersion_monotonic_and_physical(self) -> None:
        for mat_id in MATERIALS:
            n_violet = cauchy_ior(mat_id, 400.0)
            n_green = cauchy_ior(mat_id, 550.0)
            n_red = cauchy_ior(mat_id, 680.0)
            self.assertGreater(n_violet, n_green)
            self.assertGreater(n_green, n_red)
            self.assertGreater(n_red, 1.3)

        # Known physical reference indices at Fraunhofer d-line (587.6 nm)
        self.assertAlmostEqual(cauchy_ior("bk7", 587.6), 1.5168, places=3)
        self.assertAlmostEqual(cauchy_ior("diamond", 587.6), 2.417, places=2)
        self.assertAlmostEqual(cauchy_ior("water", 587.6), 1.333, places=3)

    def test_snell_law_and_energy_conservation(self) -> None:
        n1 = AIR_IOR
        for mat_id in ("bk7", "sf11", "diamond"):
            n2 = cauchy_ior(mat_id, 532.0)
            for deg in (0.0, 15.0, 30.0, 45.0, 60.0, 82.0):
                theta = math.radians(deg)
                dx, dy = math.sin(theta), -math.cos(theta)
                res = fresnel_snell(dx, dy, 0.0, 1.0, n1, n2)
                self.assertFalse(res.tir)
                assert res.refract is not None

                # Exact Snell's Law: n1 * sin(theta_i) == n2 * sin(theta_t)
                sin_i = math.sqrt(max(0.0, 1.0 - res.cos_i * res.cos_i))
                sin_t = math.sqrt(max(0.0, 1.0 - res.cos_t * res.cos_t))
                self.assertAlmostEqual(n1 * sin_i, n2 * sin_t, places=13)

                # Exact Fresnel energy conservation: R + T = 1
                self.assertAlmostEqual(res.R + res.T, 1.0, places=14)

    def test_brewster_angle_zero_p_polarization_reflection(self) -> None:
        for mat_id in ("bk7", "sf11", "diamond"):
            n1 = AIR_IOR
            n2 = cauchy_ior(mat_id, 589.0)
            theta_b = math.atan(n2 / n1)
            dx, dy = math.sin(theta_b), -math.cos(theta_b)
            res = fresnel_snell(dx, dy, 0.0, 1.0, n1, n2)
            self.assertFalse(res.tir)
            self.assertLess(res.Rp, 1e-14)
            self.assertGreater(res.Rs, 0.05)

    def test_total_internal_reflection_critical_angle(self) -> None:
        n_diamond = cauchy_ior("diamond", 550.0)
        theta_c = critical_angle_rad(n_diamond, AIR_IOR)
        self.assertAlmostEqual(math.degrees(theta_c), 24.4, delta=0.3)

        # Just below critical angle -> transmits
        t_below = theta_c - 1e-4
        r_below = fresnel_snell(math.sin(t_below), -math.cos(t_below), 0.0, 1.0, n_diamond, AIR_IOR)
        self.assertFalse(r_below.tir)
        self.assertGreater(r_below.T, 0.0)

        # Just above critical angle -> 100% TIR
        t_above = theta_c + 1e-4
        r_above = fresnel_snell(math.sin(t_above), -math.cos(t_above), 0.0, 1.0, n_diamond, AIR_IOR)
        self.assertTrue(r_above.tir)
        self.assertEqual(r_above.R, 1.0)
        self.assertEqual(r_above.T, 0.0)

    def test_prism_minimum_deviation_theorem(self) -> None:
        apex = math.pi / 3.0  # 60 deg
        for mat_id in ("bk7", "sf11"):
            for nm in (420.0, 550.0, 660.0):
                n = cauchy_ior(mat_id, nm)
                expected_min = minimum_deviation_rad(n, apex)
                # Symmetric incidence angle achieving minimum deviation: sin(theta_1) = (n/n_air) * sin(alpha/2)
                theta_sym = math.asin((n / AIR_IOR) * math.sin(apex * 0.5))
                actual_dev, transmitted, _ = trace_equilateral_prism(mat_id, nm, theta_sym, apex)
                self.assertAlmostEqual(actual_dev, expected_min, places=12)
                self.assertGreater(transmitted, 0.5)

                # Perturbing incidence angle either way MUST strictly increase deviation
                dev_plus, _, _ = trace_equilateral_prism(mat_id, nm, theta_sym + 0.06, apex)
                dev_minus, _, _ = trace_equilateral_prism(mat_id, nm, theta_sym - 0.06, apex)
                self.assertGreater(dev_plus, expected_min)
                self.assertGreater(dev_minus, expected_min)


if __name__ == "__main__":
    unittest.main()
