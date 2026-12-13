import assert from "node:assert/strict";
import test from "node:test";

import {
  AIR_IOR,
  MATERIALS,
  SPECTRUM_SAMPLES,
  cauchyIor,
  emitBatch,
  fresnelSnell,
  traceRay,
} from "../docs/js/optics-engine.js";
import { PRESET_SCENES } from "../docs/js/scenes.js";

test("CIE 1931 spectrum samples sum to balanced D65 neutral white", () => {
  let sr = 0;
  let sg = 0;
  let sb = 0;
  for (const s of SPECTRUM_SAMPLES) {
    sr += s.rgb[0];
    sg += s.rgb[1];
    sb += s.rgb[2];
  }
  assert.ok(Math.abs(sr - sg) < 1e-9);
  assert.ok(Math.abs(sg - sb) < 1e-9);
});

test("Fresnel equations satisfy R+T=1 and Brewster zero Rp to 1e-13", () => {
  const n1 = AIR_IOR;
  const n2 = cauchyIor("sf11", 589);
  const brewster = Math.atan(n2 / n1);
  const res = fresnelSnell(Math.sin(brewster), -Math.cos(brewster), 0, 1, n1, n2);
  assert.equal(res.tir, false);
  assert.ok(Math.abs(res.R + res.T - 1) < 1e-14);
  assert.ok(res.Rp < 1e-13);
});

test("traced 60-deg equilateral prism matches analytic minimum deviation theorem", () => {
  const apexDeg = 60;
  const apex = (apexDeg * Math.PI) / 180;
  const nm = 550;
  const n = cauchyIor("bk7", nm);
  const expectedMinDev = 2 * Math.asin((n / AIR_IOR) * Math.sin(apex * 0.5)) - apex;
  const thetaSym = Math.asin((n / AIR_IOR) * Math.sin(apex * 0.5));

  // Left face of upright 60° prism has outward normal (-cos(30°), -sin(30°))
  // Inward normal is (+cos(30°), +sin(30°)); symmetric ray enters tilted by (30° - thetaSym)
  const rayAngle = Math.PI / 6 - thetaSym;
  const dx = Math.cos(rayAngle);
  const dy = Math.sin(rayAngle);

  const prism = { id: "p", type: "prism", x: 400, y: 340, angle: 0, size: 220, apexAngle: 60, material: "bk7" };
  // Aim directly at prism centroid so ray traverses both faces cleanly
  const { segments } = traceRay(
    { ox: 400 - dx * 260, oy: 340 - dy * 260, dx, dy, wavelengthNm: nm, energy: 1.0 },
    [prism],
    { maxDepth: 6, minEnergy: 0.2 },
  );

  // Brightest exit segment (transmitted twice: T1*T2 > 0.8) leaves prism to the right
  const exitSeg = segments.find((s) => s.x2 > 800 && s.energy > 0.7);
  assert.ok(exitSeg, "expected high-energy transmitted exit ray");
  const edx = exitSeg.x2 - exitSeg.x1;
  const edy = exitSeg.y2 - exitSeg.y1;
  const elen = Math.hypot(edx, edy);
  const actualDev = Math.acos(Math.max(-1, Math.min(1, (dx * edx + dy * edy) / elen)));
  assert.ok(Math.abs(actualDev - expectedMinDev) < 1e-9, `expected ${expectedMinDev}, got ${actualDev}`);
});

test("parabolic mirror focuses all parallel rays to exact analytic focus (x - f, y)", () => {
  const f = 140;
  const mirror = {
    id: "pm",
    type: "parabolic_mirror",
    x: 800,
    y: 340,
    angle: Math.PI, // opens left -> focus at (800 - 140, 340) = (660, 340)
    focalLength: f,
    aperture: 240,
    reflectivity: 1.0,
  };
  const fx = 800 - f;
  const fy = 340;

  for (const offsetY of [-90, -45, 30, 85]) {
    const { segments } = traceRay(
      { ox: 100, oy: fy + offsetY, dx: 1, dy: 0, wavelengthNm: 532, energy: 1 },
      [mirror],
      { maxDepth: 3 },
    );
    assert.ok(segments.length >= 2);
    const refl = segments[1];
    // Compute perpendicular distance from exact focus (fx, fy) to reflected ray line
    const rx = refl.x2 - refl.x1;
    const ry = refl.y2 - refl.y1;
    const dist = Math.abs((fx - refl.x1) * ry - (fy - refl.y1) * rx) / Math.hypot(rx, ry);
    assert.ok(dist < 1e-8, `offsetY=${offsetY} missed focus by ${dist}`);
  }
});

test("convex flint lens shows real chromatic aberration (blue focuses closer than red)", () => {
  const lens = {
    id: "l1",
    type: "lens",
    x: 360,
    y: 340,
    angle: 0,
    height: 180,
    thickness: 48,
    r1: 150,
    r2: 150,
    material: "superflint",
  };

  const focusXFor = (nm) => {
    const { segments } = traceRay(
      { ox: 80, oy: 340 - 40, dx: 1, dy: 0, wavelengthNm: nm, energy: 1 },
      [lens],
      { maxDepth: 4, minEnergy: 0.25 },
    );
    const exit = segments.find((s) => s.x2 > 500 && s.energy > 0.5);
    assert.ok(exit, `missing exit ray for ${nm}nm`);
    // Intersect exit ray with optical axis y = 340
    const t = (340 - exit.y1) / (exit.y2 - exit.y1);
    return exit.x1 + t * (exit.x2 - exit.x1);
  };

  const fBlue = focusXFor(430);
  const fRed = focusXFor(660);
  assert.ok(fBlue > 400 && fRed > fBlue + 8, `expected blue focus (${fBlue}) closer than red (${fRed})`);
});

test("Schwarzschild GRIN lens deflects grazing rays and absorbs event-horizon rays", () => {
  const bh = { id: "bh", type: "grin_lens", x: 500, y: 340, radius: 220, horizon: 36, strength: 46, chromatic: 0 };

  // Direct hit on center -> absorbed at horizon (final x < 500)
  const absorbed = traceRay({ ox: 100, oy: 340, dx: 1, dy: 0, wavelengthNm: 550, energy: 1 }, [bh], { maxDepth: 4 });
  const lastAbs = absorbed.segments[absorbed.segments.length - 1];
  assert.ok(lastAbs.x2 < 500, "center ray must be absorbed before passing singularity");

  // Grazing ray -> curves downward (positive dy) toward the mass
  const grazed = traceRay({ ox: 100, oy: 340 - 110, dx: 1, dy: 0, wavelengthNm: 550, energy: 1 }, [bh], { maxDepth: 4 });
  const lastGrz = grazed.segments[grazed.segments.length - 1];
  assert.ok(lastGrz.y2 > lastGrz.y1 + 20, "grazing ray must bend toward gravitational lens");
});

test("all 6 preset scenes trace cleanly without NaN and preserve Fresnel energy conservation", () => {
  for (const scene of PRESET_SCENES) {
    const rays = emitBatch(scene.elements, 16, 42);
    assert.ok(rays.length >= 16, `${scene.id} emitted too few rays`);
    const stats = { bounces: 0, tirEvents: 0, maxEnergyDrift: 0 };
    const segments = [];
    for (const ray of rays) {
      traceRay(ray, scene.elements, { maxDepth: 10, outSegments: segments, stats });
    }
    assert.ok(segments.length > rays.length, `${scene.id} produced no optical interactions`);
    assert.ok(stats.maxEnergyDrift < 1e-12, `${scene.id} Fresnel drift ${stats.maxEnergyDrift}`);
    for (const seg of segments) {
      assert.ok(
        Number.isFinite(seg.x1) && Number.isFinite(seg.y1) && Number.isFinite(seg.x2) && Number.isFinite(seg.y2),
        `${scene.id} produced non-finite segment`,
      );
    }
  }
  assert.ok(Object.keys(MATERIALS).length >= 6);
});
