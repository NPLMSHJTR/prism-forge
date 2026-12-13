/**
 * prism-forge — Universal 2D Spectral Optics & Dispersion Physics Kernel
 *
 * Zero dependencies. Runs identically in browser ES Modules and Node.js tests.
 * Physics modeled:
 *   - Real Schott / optical material Cauchy dispersion n(lambda)
 *   - CIE 1931 2-deg analytic spectral-to-linear-sRGB matching (Wyman-Sloan-Shirley 2013)
 *   - Exact vector Snell refraction & Total Internal Reflection (TIR)
 *   - Exact unpolarized Fresnel reflectance/transmittance (R + T = 1)
 *   - Exact analytic intersections: polygons/prisms, bi-spherical/meniscus lenses,
 *     circular glass cylinders, flat/circular-arc/parabolic mirrors, blockers,
 *     and RK4 geodesic stepping for Schwarzschild gravitational / GRIN lenses.
 */

export const EPS = 1e-6;
export const AIR_IOR = 1.000293;

/** Real optical materials parameterized by Cauchy coefficients (lambda in micrometers). */
export const MATERIALS = Object.freeze({
  bk7: {
    id: "bk7",
    name: "N-BK7 冕牌玻璃",
    enName: "N-BK7 Crown",
    A: 1.5046,
    B: 0.0042,
    C: 0.0,
    tint: [0.85, 0.96, 1.0],
    absorption: 0.00005,
  },
  silica: {
    id: "silica",
    name: "熔融石英 SiO₂",
    enName: "Fused Silica",
    A: 1.448,
    B: 0.00354,
    C: 0.0,
    tint: [0.9, 0.97, 1.0],
    absorption: 0.00003,
  },
  sf11: {
    id: "sf11",
    name: "SF11 重火石玻璃",
    enName: "SF11 Dense Flint",
    A: 1.7376,
    B: 0.01318,
    C: 0.00031,
    tint: [0.98, 0.95, 0.85],
    absorption: 0.00009,
  },
  diamond: {
    id: "diamond",
    name: "金刚石 Diamond",
    enName: "Diamond",
    A: 2.378,
    B: 0.0118,
    C: 0.00055,
    tint: [0.92, 0.98, 1.0],
    absorption: 0.00006,
  },
  water: {
    id: "water",
    name: "纯净水 H₂O",
    enName: "Water (20°C)",
    A: 1.324,
    B: 0.00305,
    C: 0.0,
    tint: [0.72, 0.92, 1.0],
    absorption: 0.00012,
  },
  superflint: {
    id: "superflint",
    name: "超色散钛火石",
    enName: "Ultra-Dispersion Flint",
    A: 1.82,
    B: 0.029,
    C: 0.0014,
    tint: [1.0, 0.92, 0.96],
    absorption: 0.00008,
  },
});

/** Compute refractive index n(lambda) via 3-term Cauchy equation (lambda in nm). */
export function cauchyIor(materialId, wavelengthNm) {
  const mat = MATERIALS[materialId] || MATERIALS.bk7;
  const um = wavelengthNm * 0.001;
  const inv2 = 1 / (um * um);
  return mat.A + mat.B * inv2 + mat.C * inv2 * inv2;
}

/**
 * CIE 1931 2-deg analytic multi-lobe fit (Wyman, Sloan & Shirley, JCGT 2013)
 * mapped to positive linear sRGB.
 */
export function wavelengthToLinearRgb(nm) {
  const x1 = (nm - 442.0) * (nm < 442.0 ? 0.0624 : 0.0374);
  const x2 = (nm - 599.8) * (nm < 599.8 ? 0.0264 : 0.0323);
  const x3 = (nm - 501.1) * (nm < 501.1 ? 0.049 : 0.0382);
  const X = 0.362 * Math.exp(-0.5 * x1 * x1) + 1.056 * Math.exp(-0.5 * x2 * x2) - 0.065 * Math.exp(-0.5 * x3 * x3);

  const y1 = (nm - 568.8) * (nm < 568.8 ? 0.0213 : 0.0247);
  const y2 = (nm - 530.9) * (nm < 530.9 ? 0.0613 : 0.0322);
  const Y = 0.821 * Math.exp(-0.5 * y1 * y1) + 0.286 * Math.exp(-0.5 * y2 * y2);

  const z1 = (nm - 437.0) * (nm < 437.0 ? 0.0845 : 0.0278);
  const z2 = (nm - 459.0) * (nm < 459.0 ? 0.0385 : 0.0725);
  const Z = 1.217 * Math.exp(-0.5 * z1 * z1) + 0.681 * Math.exp(-0.5 * z2 * z2);

  // CIE XYZ (D65) -> linear sRGB
  const r = Math.max(0, 3.2406 * X - 1.5372 * Y - 0.4986 * Z);
  const g = Math.max(0, -0.9689 * X + 1.8758 * Y + 0.0415 * Z);
  const b = Math.max(0, 0.0557 * X - 0.204 * Y + 1.057 * Z);
  return [r, g, b];
}

/** Precompute D65 white-balanced spectral table across 31 wavelengths (390..690 nm). */
export const SPECTRUM_SAMPLES = (() => {
  const count = 31;
  const raw = [];
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < count; i++) {
    const nm = 390 + i * 10;
    const rgb = wavelengthToLinearRgb(nm);
    raw.push({ nm, rgb });
    sumR += rgb[0];
    sumG += rgb[1];
    sumB += rgb[2];
  }
  const avg = (sumR + sumG + sumB) / 3;
  const scaleR = avg / sumR;
  const scaleG = avg / sumG;
  const scaleB = avg / sumB;
  return raw.map(({ nm, rgb }) => ({
    nm,
    rgb: [rgb[0] * scaleR, rgb[1] * scaleG, rgb[2] * scaleB],
  }));
})();

/** Exact Snell refraction + unpolarized Fresnel reflectance/transmittance. */
export function fresnelSnell(dx, dy, nx, ny, n1, n2) {
  // Orient normal against incoming ray so cosI >= 0
  let dot = dx * nx + dy * ny;
  let fnx = nx;
  let fny = ny;
  if (dot > 0) {
    fnx = -nx;
    fny = -ny;
    dot = -dot;
  }
  const cosI = Math.min(1, Math.max(0, -dot));
  const rx = dx + 2 * cosI * fnx;
  const ry = dy + 2 * cosI * fny;

  const eta = n1 / n2;
  const sin2T = eta * eta * Math.max(0, 1 - cosI * cosI);

  if (sin2T > 1.0 - 1e-12) {
    return {
      tir: true,
      R: 1.0,
      T: 0.0,
      Rs: 1.0,
      Rp: 1.0,
      reflect: [rx, ry],
      refract: null,
      cosI,
      cosT: 0.0,
    };
  }

  const cosT = Math.sqrt(Math.max(0, 1 - sin2T));
  const tx = eta * dx + (eta * cosI - cosT) * fnx;
  const ty = eta * dy + (eta * cosI - cosT) * fny;
  const tLen = Math.hypot(tx, ty) || 1;

  const rsNum = n1 * cosI - n2 * cosT;
  const rsDen = n1 * cosI + n2 * cosT;
  const rpNum = n2 * cosI - n1 * cosT;
  const rpDen = n2 * cosI + n1 * cosT;
  const Rs = rsDen === 0 ? 1 : (rsNum / rsDen) ** 2;
  const Rp = rpDen === 0 ? 1 : (rpNum / rpDen) ** 2;
  const R = 0.5 * (Rs + Rp);
  const T = 1.0 - R;

  return {
    tir: false,
    R,
    T,
    Rs,
    Rp,
    reflect: [rx, ry],
    refract: [tx / tLen, ty / tLen],
    cosI,
    cosT,
  };
}

/* --------------------- Analytic Geometry & Primitives --------------------- */

export function transformPoint(lx, ly, el) {
  const c = Math.cos(el.angle || 0);
  const s = Math.sin(el.angle || 0);
  return [el.x + lx * c - ly * s, el.y + lx * s + ly * c];
}

export function inverseTransformPoint(wx, wy, el) {
  const dx = wx - el.x;
  const dy = wy - el.y;
  const c = Math.cos(-(el.angle || 0));
  const s = Math.sin(-(el.angle || 0));
  return [dx * c - dy * s, dx * s + dy * c];
}

export function inverseTransformDir(dx, dy, el) {
  const c = Math.cos(-(el.angle || 0));
  const s = Math.sin(-(el.angle || 0));
  return [dx * c - dy * s, dx * s + dy * c];
}

export function rotateVec(vx, vy, angle) {
  const c = Math.cos(angle || 0);
  const s = Math.sin(angle || 0);
  return [vx * c - vy * s, vx * s + vy * c];
}

/** Build world-space CCW vertices for polygon-based elements (prisms, diamonds, waveguides). */
export function getWorldPolygon(el) {
  let local = el.vertices;
  if (!local) {
    if (el.type === "prism") {
      const size = el.size || 130;
      const apexRad = ((el.apexAngle || 60) * Math.PI) / 180;
      const h = size * Math.cos(apexRad * 0.5);
      const halfBase = size * Math.sin(apexRad * 0.5);
      // Centered around centroid, CCW in standard math coords (y-down canvas => we compute area sign dynamically)
      local = [
        [0, -h * (2 / 3)],
        [halfBase, h / 3],
        [-halfBase, h / 3],
      ];
    } else if (el.type === "slab") {
      const hw = (el.width || 160) * 0.5;
      const hh = (el.height || 60) * 0.5;
      local = [
        [-hw, -hh],
        [hw, -hh],
        [hw, hh],
        [-hw, hh],
      ];
    } else {
      local = [];
    }
  }
  return local.map(([lx, ly]) => transformPoint(lx, ly, el));
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a * 0.5;
}

/** Intersect ray (ox, oy) + t*(dx, dy) with line segment (x1,y1)-(x2,y2). */
export function intersectSegment(ox, oy, dx, dy, x1, y1, x2, y2) {
  const sx = x2 - x1;
  const sy = y2 - y1;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-11) return null;
  const qx = x1 - ox;
  const qy = y1 - oy;
  const t = (qx * sy - qy * sx) / denom;
  const u = (qx * dy - qy * dx) / denom;
  if (t > EPS && u >= -1e-9 && u <= 1 + 1e-9) {
    const len = Math.hypot(sx, sy) || 1;
    // Left normal (-sy, sx) / len
    return { t, u, nx: -sy / len, ny: sx / len };
  }
  return null;
}

/** Ray-circle intersection returning up to 2 positive hits sorted ascending. */
function intersectCircleRoots(ox, oy, dx, dy, cx, cy, r) {
  const fx = ox - cx;
  const fy = oy - cy;
  const b = fx * dx + fy * dy;
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - c;
  if (disc < 0) return [];
  const sq = Math.sqrt(disc);
  const hits = [];
  const t1 = -b - sq;
  const t2 = -b + sq;
  if (t1 > EPS) hits.push(t1);
  if (t2 > EPS) hits.push(t2);
  return hits;
}

/**
 * Exact spherical bi-surface lens intersection in local coordinates:
 * Optical axis along local X; aperture height = h along local Y in [-h/2, +h/2].
 * Surface 1 (left, x <= 0): vertex at x = -halfThick; radius r1 (>0 convex left, <0 concave, 0 flat).
 * Surface 2 (right, x >= 0): vertex at x = +halfThick; radius r2 (>0 convex right, <0 concave, 0 flat).
 */
export function computeLensGeometry(el) {
  const h = el.height || 170;
  const halfH = h * 0.5;
  const thickness = el.thickness || 44;
  const halfT = thickness * 0.5;
  const r1 = el.r1 ?? 190;
  const r2 = el.r2 ?? 190;

  const surfaceInfo = (r, side) => {
    // side = -1 for left face (vertex at -halfT), +1 for right face (vertex at +halfT)
    if (!r || Math.abs(r) < halfH + 1) {
      if (!r) return { flat: true, vx: side * halfT, edgeX: side * halfT };
      r = Math.sign(r) * (halfH + 1);
    }
    const R = Math.abs(r);
    // For convex (r > 0): center is inside lens on opposite side of vertex
    // Left convex (side=-1, r>0): vertex = -halfT, center = -halfT + R, arc is left half (x <= cx)
    // Right convex (side=+1, r>0): vertex = +halfT, center = +halfT - R, arc is right half (x >= cx)
    // Concave (r < 0): center is outside lens on same side of vertex
    const cx = side * halfT - side * r;
    const sag = R - Math.sqrt(Math.max(0, R * R - halfH * halfH));
    const edgeX = side * halfT - side * Math.sign(r) * sag;
    return { flat: false, R, r, cx, cy: 0, side, vx: side * halfT, edgeX };
  };

  return {
    halfH,
    left: surfaceInfo(r1, -1),
    right: surfaceInfo(r2, +1),
  };
}

function intersectLensLocal(ox, oy, dx, dy, el) {
  const geom = computeLensGeometry(el);
  const { halfH, left, right } = geom;
  let best = null;

  const consider = (t, nx, ny) => {
    if (t > EPS && (!best || t < best.t)) {
      best = { t, nx, ny };
    }
  };

  // Left and right optical faces
  for (const face of [left, right]) {
    if (face.flat) {
      if (Math.abs(dx) > 1e-11) {
        const t = (face.vx - ox) / dx;
        if (t > EPS) {
          const hy = oy + t * dy;
          if (Math.abs(hy) <= halfH + 1e-6) {
            consider(t, face.side, 0);
          }
        }
      }
    } else {
      const roots = intersectCircleRoots(ox, oy, dx, dy, face.cx, 0, face.R);
      for (const t of roots) {
        const hx = ox + t * dx;
        const hy = oy + t * dy;
        if (Math.abs(hy) > halfH + 1e-6) continue;
        // Select the half-circle belonging to this lens face
        const expectedSign = face.side * Math.sign(face.r);
        if ((hx - face.cx) * expectedSign < -1e-6) continue;
        // Outward normal points away from lens interior
        const outSign = Math.sign(face.r);
        const nx = ((hx - face.cx) / face.R) * outSign;
        const ny = (hy / face.R) * outSign;
        consider(t, nx, ny);
      }
    }
  }

  // Top & bottom rim edges connecting left.edgeX to right.edgeX
  if (right.edgeX > left.edgeX + 1e-4) {
    for (const yEdge of [-halfH, halfH]) {
      if (Math.abs(dy) > 1e-11) {
        const t = (yEdge - oy) / dy;
        if (t > EPS) {
          const hx = ox + t * dx;
          if (hx >= left.edgeX - 1e-5 && hx <= right.edgeX + 1e-5) {
            consider(t, 0, Math.sign(yEdge));
          }
        }
      }
    }
  }

  return best;
}

/**
 * Exact parabolic mirror in local coords: x = y^2 / (4 * f), for y in [-aperture/2, +aperture/2].
 * Focus sits at local (+f, 0). Parallel rays coming from +X reflect cleanly to (+f, 0).
 */
function intersectParabolaLocal(ox, oy, dx, dy, el) {
  const f = el.focalLength || 140;
  const halfA = (el.aperture || 240) * 0.5;
  const inv4f = 1 / (4 * f);
  // Solve (oy + t*dy)^2 * inv4f = ox + t*dx
  const A = inv4f * dy * dy;
  const B = 2 * inv4f * oy * dy - dx;
  const C = inv4f * oy * oy - ox;

  const roots = [];
  if (Math.abs(A) < 1e-12) {
    if (Math.abs(B) > 1e-12) roots.push(-C / B);
  } else {
    const disc = B * B - 4 * A * C;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      roots.push((-B - sq) / (2 * A), (-B + sq) / (2 * A));
    }
  }

  let best = null;
  for (const t of roots) {
    if (t <= EPS) continue;
    const hy = oy + t * dy;
    if (Math.abs(hy) > halfA + 1e-6) continue;
    // Surface g(x, y) = x - y^2/(4f) = 0 -> grad g = (1, -y/(2f)) points toward +X (focus side)
    let nx = 1;
    let ny = -hy / (2 * f);
    const len = Math.hypot(nx, ny) || 1;
    nx /= len;
    ny /= len;
    if (!best || t < best.t) best = { t, nx, ny };
  }
  return best;
}

/** Circular arc mirror in local coords: centered at (0,0), radius R, angle in [startAngle, endAngle]. */
function intersectArcMirrorLocal(ox, oy, dx, dy, el) {
  const R = el.radius || 170;
  const startA = el.arcStart ?? -Math.PI * 0.55;
  const endA = el.arcEnd ?? Math.PI * 0.55;
  const roots = intersectCircleRoots(ox, oy, dx, dy, 0, 0, R);
  let best = null;
  for (const t of roots) {
    const hx = ox + t * dx;
    const hy = oy + t * dy;
    let ang = Math.atan2(hy, hx);
    // Normalize ang into [startA, startA + 2*PI)
    while (ang < startA - 1e-7) ang += Math.PI * 2;
    while (ang > startA + Math.PI * 2 - 1e-7) ang -= Math.PI * 2;
    if (ang <= endA + 1e-7) {
      // Inward normal points toward center
      const nx = -hx / R;
      const ny = -hy / R;
      if (!best || t < best.t) best = { t, nx, ny };
    }
  }
  return best;
}

/** Find nearest intersection across all elements in scene. */
export function intersectScene(ox, oy, dx, dy, elements) {
  let closest = null;

  for (const el of elements) {
    if (el.enabled === false || el.type === "light") continue;

    if (el.type === "prism" || el.type === "polygon" || el.type === "slab") {
      const pts = getWorldPolygon(el);
      if (pts.length < 3) continue;
      // Compute orientation so outward normal always points OUTSIDE the glass polygon
      const ccw = signedArea(pts) > 0;
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        const hit = intersectSegment(ox, oy, dx, dy, x1, y1, x2, y2);
        if (hit && (!closest || hit.t < closest.t)) {
          // If polygon is CCW in standard coords (area > 0), right-hand normal (sy, -sx) points outward
          const nx = ccw ? -hit.nx : hit.nx;
          const ny = ccw ? -hit.ny : hit.ny;
          closest = { t: hit.t, nx, ny, element: el, surface: "dielectric" };
        }
      }
    } else if (el.type === "circle_glass") {
      const R = el.radius || 90;
      const roots = intersectCircleRoots(ox, oy, dx, dy, el.x, el.y, R);
      for (const t of roots) {
        if (!closest || t < closest.t) {
          const hx = ox + t * dx;
          const hy = oy + t * dy;
          closest = {
            t,
            nx: (hx - el.x) / R,
            ny: (hy - el.y) / R,
            element: el,
            surface: "dielectric",
          };
        }
      }
    } else if (el.type === "lens") {
      const [lox, loy] = inverseTransformPoint(ox, oy, el);
      const [ldx, ldy] = inverseTransformDir(dx, dy, el);
      const hit = intersectLensLocal(lox, loy, ldx, ldy, el);
      if (hit && (!closest || hit.t < closest.t)) {
        const [wnx, wny] = rotateVec(hit.nx, hit.ny, el.angle || 0);
        closest = { t: hit.t, nx: wnx, ny: wny, element: el, surface: "dielectric" };
      }
    } else if (el.type === "mirror" || el.type === "blocker" || el.type === "splitter") {
      const halfLen = (el.length || 180) * 0.5;
      const [x1, y1] = transformPoint(0, -halfLen, el);
      const [x2, y2] = transformPoint(0, halfLen, el);
      const hit = intersectSegment(ox, oy, dx, dy, x1, y1, x2, y2);
      if (hit && (!closest || hit.t < closest.t)) {
        closest = {
          t: hit.t,
          nx: hit.nx,
          ny: hit.ny,
          element: el,
          surface: el.type,
        };
      }
    } else if (el.type === "arc_mirror") {
      const [lox, loy] = inverseTransformPoint(ox, oy, el);
      const [ldx, ldy] = inverseTransformDir(dx, dy, el);
      const hit = intersectArcMirrorLocal(lox, loy, ldx, ldy, el);
      if (hit && (!closest || hit.t < closest.t)) {
        const [wnx, wny] = rotateVec(hit.nx, hit.ny, el.angle || 0);
        closest = { t: hit.t, nx: wnx, ny: wny, element: el, surface: "mirror" };
      }
    } else if (el.type === "parabolic_mirror") {
      const [lox, loy] = inverseTransformPoint(ox, oy, el);
      const [ldx, ldy] = inverseTransformDir(dx, dy, el);
      const hit = intersectParabolaLocal(lox, loy, ldx, ldy, el);
      if (hit && (!closest || hit.t < closest.t)) {
        const [wnx, wny] = rotateVec(hit.nx, hit.ny, el.angle || 0);
        closest = { t: hit.t, nx: wnx, ny: wny, element: el, surface: "mirror" };
      }
    } else if (el.type === "grin_lens") {
      // Intersect outer gravitational/GRIN influence boundary if outside, or event horizon
      const R = el.radius || 180;
      const dist = Math.hypot(ox - el.x, oy - el.y);
      if (dist >= R - 1e-4) {
        const roots = intersectCircleRoots(ox, oy, dx, dy, el.x, el.y, R);
        for (const t of roots) {
          if (!closest || t < closest.t) {
            const hx = ox + t * dx;
            const hy = oy + t * dy;
            closest = {
              t,
              nx: (hx - el.x) / R,
              ny: (hy - el.y) / R,
              element: el,
              surface: "grin_enter",
            };
          }
        }
      }
    }
  }

  return closest;
}

/**
 * Trace a ray through a Schwarzschild optical analog GRIN lens using RK4 geodesic integration:
 *   n(r) = 1 + strength / r  (with smooth falloff at boundary R)
 *   d(n * T)/ds = grad(n)  =>  dT/ds = (grad(n) - (T . grad(n)) * T) / n
 */
function traceThroughGrin(ox, oy, dx, dy, el, wavelengthNm, energy, outSegments) {
  const R = el.radius || 180;
  const horizon = el.horizon || 26;
  // Subtle chromatic dispersion option on GRIN if enabled, pure achromatic GR when chromatic=0
  const chromaticFactor = el.chromatic ? 1 + el.chromatic * ((550 - wavelengthNm) / 300) : 1.0;
  const strength = (el.strength || 36) * chromaticFactor;
  const stepSize = 3.5;
  const maxSteps = 220;

  let x = ox + dx * 0.5;
  let y = oy + dy * 0.5;
  let vx = dx;
  let vy = dy;

  const accel = (px, py, tx, ty) => {
    const rx = px - el.x;
    const ry = py - el.y;
    const r = Math.hypot(rx, ry);
    if (r < 1e-3 || r >= R) return [0, 0];
    // Smooth window w(r) = (1 - (r/R)^2)^2 so n(R)=1 and grad n(R)=0
    const u = r / R;
    const oneMinusU2 = 1 - u * u;
    const w = oneMinusU2 * oneMinusU2;
    const n = 1 + (strength / r) * w;
    // dn/dr = -strength * (w / r^2 + 4 * u * (1 - u^2) / (r * R))
    const dndr = -strength * (w / (r * r) + (4 * u * oneMinusU2) / (r * R));
    const gx = (dndr * rx) / r;
    const gy = (dndr * ry) / r;
    const tdotg = tx * gx + ty * gy;
    return [(gx - tdotg * tx) / n, (gy - tdotg * ty) / n];
  };

  for (let step = 0; step < maxSteps; step++) {
    const r = Math.hypot(x - el.x, y - el.y);
    if (r <= horizon) {
      return null; // Absorbed by event horizon
    }
    if (r > R + 0.5 && step > 1) {
      return { x, y, dx: vx, dy: vy, energy };
    }

    const [k1x, k1y] = accel(x, y, vx, vy);
    const vx2 = vx + 0.5 * stepSize * k1x;
    const vy2 = vy + 0.5 * stepSize * k1y;
    const [k2x, k2y] = accel(x + 0.5 * stepSize * vx, y + 0.5 * stepSize * vy, vx2, vy2);

    const vx3 = vx + 0.5 * stepSize * k2x;
    const vy3 = vy + 0.5 * stepSize * k2y;
    const [k3x, k3y] = accel(x + 0.5 * stepSize * vx2, y + 0.5 * stepSize * vy2, vx3, vy3);

    const vx4 = vx + stepSize * k3x;
    const vy4 = vy + stepSize * k3y;
    const [k4x, k4y] = accel(x + stepSize * vx3, y + stepSize * vy3, vx4, vy4);

    const nx = x + (stepSize / 6) * (vx + 2 * vx2 + 2 * vx3 + vx4);
    const ny = y + (stepSize / 6) * (vy + 2 * vy2 + 2 * vy3 + vy4);
    let nvx = vx + (stepSize / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
    let nvy = vy + (stepSize / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
    const vLen = Math.hypot(nvx, nvy) || 1;
    nvx /= vLen;
    nvy /= vLen;

    outSegments.push({ x1: x, y1: y, x2: nx, y2: ny, wavelengthNm, energy });
    x = nx;
    y = ny;
    vx = nvx;
    vy = nvy;
  }

  return { x, y, dx: vx, dy: vy, energy };
}

/**
 * Trace a single spectral ray through the scene with exact Fresnel branching.
 * Returns array of segments `{ x1, y1, x2, y2, wavelengthNm, energy }` and telemetry.
 */
export function traceRay(ray, elements, options = {}) {
  const maxDepth = options.maxDepth ?? 14;
  const maxRayLength = options.maxRayLength ?? 2200;
  const minEnergy = options.minEnergy ?? 0.012;
  const outSegments = options.outSegments || [];
  const stats = options.stats || {
    bounces: 0,
    tirEvents: 0,
    maxEnergyDrift: 0,
  };

  const stack = [
    {
      ox: ray.ox,
      oy: ray.oy,
      dx: ray.dx,
      dy: ray.dy,
      wavelengthNm: ray.wavelengthNm,
      energy: ray.energy ?? 1.0,
      depth: 0,
      iorStack: [AIR_IOR],
    },
  ];

  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur.depth > maxDepth || cur.energy < minEnergy) continue;

    const hit = intersectScene(cur.ox, cur.oy, cur.dx, cur.dy, elements);
    if (!hit) {
      outSegments.push({
        x1: cur.ox,
        y1: cur.oy,
        x2: cur.ox + cur.dx * maxRayLength,
        y2: cur.oy + cur.dy * maxRayLength,
        wavelengthNm: cur.wavelengthNm,
        energy: cur.energy,
      });
      continue;
    }

    const hx = cur.ox + cur.dx * hit.t;
    const hy = cur.oy + cur.dy * hit.t;

    // Beer-Lambert subtle internal absorption inside glass
    let segEnergy = cur.energy;
    if (cur.iorStack.length > 1) {
      const mat = MATERIALS[hit.element.material] || MATERIALS.bk7;
      segEnergy *= Math.exp(-(mat.absorption || 0) * hit.t);
    }

    outSegments.push({
      x1: cur.ox,
      y1: cur.oy,
      x2: hx,
      y2: hy,
      wavelengthNm: cur.wavelengthNm,
      energy: cur.energy,
    });

    stats.bounces += 1;
    if (cur.depth >= maxDepth) continue;

    if (hit.surface === "blocker") {
      continue;
    }

    if (hit.surface === "mirror") {
      let dot = cur.dx * hit.nx + cur.dy * hit.ny;
      let fnx = hit.nx;
      let fny = hit.ny;
      if (dot > 0) {
        fnx = -hit.nx;
        fny = -hit.ny;
        dot = -dot;
      }
      const rx = cur.dx - 2 * dot * fnx;
      const ry = cur.dy - 2 * dot * fny;
      const refl = hit.element.reflectivity ?? 0.985;
      stack.push({
        ox: hx + fnx * 1e-3,
        oy: hy + fny * 1e-3,
        dx: rx,
        dy: ry,
        wavelengthNm: cur.wavelengthNm,
        energy: segEnergy * refl,
        depth: cur.depth + 1,
        iorStack: cur.iorStack,
      });
      continue;
    }

    if (hit.surface === "splitter") {
      let dot = cur.dx * hit.nx + cur.dy * hit.ny;
      let fnx = hit.nx;
      let fny = hit.ny;
      if (dot > 0) {
        fnx = -hit.nx;
        fny = -hit.ny;
        dot = -dot;
      }
      const ratio = hit.element.splitRatio ?? 0.5;
      const rx = cur.dx - 2 * dot * fnx;
      const ry = cur.dy - 2 * dot * fny;
      stack.push({
        ox: hx + fnx * 1e-3,
        oy: hy + fny * 1e-3,
        dx: rx,
        dy: ry,
        wavelengthNm: cur.wavelengthNm,
        energy: segEnergy * ratio,
        depth: cur.depth + 1,
        iorStack: cur.iorStack,
      });
      stack.push({
        ox: hx + cur.dx * 1e-3,
        oy: hy + cur.dy * 1e-3,
        dx: cur.dx,
        dy: cur.dy,
        wavelengthNm: cur.wavelengthNm,
        energy: segEnergy * (1 - ratio),
        depth: cur.depth + 1,
        iorStack: cur.iorStack,
      });
      continue;
    }

    if (hit.surface === "grin_enter") {
      const exited = traceThroughGrin(
        hx,
        hy,
        cur.dx,
        cur.dy,
        hit.element,
        cur.wavelengthNm,
        segEnergy,
        outSegments,
      );
      if (exited) {
        stack.push({
          ox: exited.x + exited.dx * 1e-2,
          oy: exited.y + exited.dy * 1e-2,
          dx: exited.dx,
          dy: exited.dy,
          wavelengthNm: cur.wavelengthNm,
          energy: exited.energy,
          depth: cur.depth + 1,
          iorStack: cur.iorStack,
        });
      }
      continue;
    }

    if (hit.surface === "dielectric") {
      const entering = cur.dx * hit.nx + cur.dy * hit.ny < 0;
      const glassIor = cauchyIor(hit.element.material || "bk7", cur.wavelengthNm);
      const n1 = entering ? cur.iorStack[cur.iorStack.length - 1] : glassIor;
      const n2 = entering ? glassIor : (cur.iorStack.length > 1 ? cur.iorStack[cur.iorStack.length - 2] : AIR_IOR);

      const fs = fresnelSnell(cur.dx, cur.dy, hit.nx, hit.ny, n1, n2);
      const drift = Math.abs(fs.R + fs.T - 1.0);
      if (drift > stats.maxEnergyDrift) stats.maxEnergyDrift = drift;

      const offsetN = entering ? 1e-3 : -1e-3;
      const reflectEnergy = segEnergy * fs.R;
      const transmitEnergy = segEnergy * fs.T;

      if (fs.tir) {
        stats.tirEvents += 1;
      }

      if (reflectEnergy >= minEnergy) {
        stack.push({
          ox: hx + hit.nx * offsetN,
          oy: hy + hit.ny * offsetN,
          dx: fs.reflect[0],
          dy: fs.reflect[1],
          wavelengthNm: cur.wavelengthNm,
          energy: reflectEnergy,
          depth: cur.depth + 1,
          iorStack: cur.iorStack,
        });
      }

      if (!fs.tir && fs.refract && transmitEnergy >= minEnergy) {
        const nextStack = entering
          ? [...cur.iorStack, glassIor]
          : (cur.iorStack.length > 1 ? cur.iorStack.slice(0, -1) : [AIR_IOR]);
        stack.push({
          ox: hx - hit.nx * offsetN,
          oy: hy - hit.ny * offsetN,
          dx: fs.refract[0],
          dy: fs.refract[1],
          wavelengthNm: cur.wavelengthNm,
          energy: transmitEnergy,
          depth: cur.depth + 1,
          iorStack: nextStack,
        });
      }
    }
  }

  return { segments: outSegments, stats };
}

/** Deterministic PRNG (Mulberry32) for reproducible stratified sampling and parity checks. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Generate a stratified spectral batch of rays from all enabled light sources. */
export function emitBatch(elements, batchRaysPerLight, seed) {
  const rng = mulberry32(seed);
  const rays = [];

  for (const el of elements) {
    if (el.enabled === false || el.type !== "light") continue;
    const count = Math.max(1, batchRaysPerLight);
    const power = el.intensity ?? 1.0;

    for (let i = 0; i < count; i++) {
      const u = (i + rng()) / count;
      let wavelengthNm;
      if (el.spectrum === "laser") {
        wavelengthNm = el.wavelengthNm ?? 532;
      } else if (el.spectrum === "rgb") {
        const bands = [455, 535, 635];
        wavelengthNm = bands[Math.floor(rng() * 3)];
      } else {
        // Continuous 390..690 nm stratified sampling
        const idx = Math.floor(rng() * SPECTRUM_SAMPLES.length);
        wavelengthNm = SPECTRUM_SAMPLES[idx].nm;
      }

      if (el.mode === "point") {
        const spread = ((el.spreadDeg ?? 90) * Math.PI) / 180;
        const ang = (el.angle || 0) + (u - 0.5) * spread;
        rays.push({
          ox: el.x,
          oy: el.y,
          dx: Math.cos(ang),
          dy: Math.sin(ang),
          wavelengthNm,
          energy: power,
        });
      } else {
        // Collimated beam
        const width = el.width ?? 28;
        const offset = (u - 0.5) * width;
        const ang = el.angle || 0;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const div = ((el.divergenceDeg ?? 0) * Math.PI) / 180;
        const rayAng = ang + (rng() - 0.5) * div;
        rays.push({
          ox: el.x - sinA * offset,
          oy: el.y + cosA * offset,
          dx: Math.cos(rayAng),
          dy: Math.sin(rayAng),
          wavelengthNm,
          energy: power,
        });
      }
    }
  }
  return rays;
}
