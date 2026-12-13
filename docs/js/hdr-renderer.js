/**
 * Progressive Float32 HDR Caustic Accumulation Renderer + ACES Filmic Tone Mapper
 * + Crisp Vector Optical Element Overlay.
 */

import {
  MATERIALS,
  computeLensGeometry,
  getWorldPolygon,
  transformPoint,
  wavelengthToLinearRgb,
} from "./optics-engine.js";

// Precompute spectral RGB lookup table (380..700 nm, 1nm step) for ultra-fast inner loop
const RGB_LUT = new Float32Array(321 * 3);
(() => {
  let sr = 0;
  let sg = 0;
  let sb = 0;
  const tmp = [];
  for (let i = 0; i <= 320; i++) {
    const rgb = wavelengthToLinearRgb(380 + i);
    tmp.push(rgb);
    sr += rgb[0];
    sg += rgb[1];
    sb += rgb[2];
  }
  const avg = (sr + sg + sb) / 3;
  for (let i = 0; i <= 320; i++) {
    RGB_LUT[i * 3] = (tmp[i][0] * avg) / sr;
    RGB_LUT[i * 3 + 1] = (tmp[i][1] * avg) / sg;
    RGB_LUT[i * 3 + 2] = (tmp[i][2] * avg) / sb;
  }
})();

export class HdrOpticalRenderer {
  constructor(hdrCanvas, overlayCanvas, worldWidth = 1040, worldHeight = 680) {
    this.hdrCanvas = hdrCanvas;
    this.overlayCanvas = overlayCanvas;
    this.hdrCtx = hdrCanvas.getContext("2d", { alpha: false });
    this.ovCtx = overlayCanvas.getContext("2d");

    this.worldWidth = worldWidth;
    this.worldHeight = worldHeight;
    this.hdrCanvas.width = worldWidth;
    this.hdrCanvas.height = worldHeight;
    this.overlayCanvas.width = worldWidth;
    this.overlayCanvas.height = worldHeight;

    this.hdr = new Float32Array(worldWidth * worldHeight * 3);
    this.imgData = this.hdrCtx.createImageData(worldWidth, worldHeight);
    this.totalRays = 0;
    this.totalSamples = 0;
  }

  clearAccumulation() {
    this.hdr.fill(0);
    this.totalRays = 0;
    this.totalSamples = 0;
  }

  /**
   * Deposit anti-aliased linear-RGB ray segments into Float32 HDR buffer.
   * Uses Wu-style 2-tap fractional blending across minor axis for velvet-smooth caustics.
   */
  depositSegments(segments, weight = 1.0) {
    const W = this.worldWidth;
    const H = this.worldHeight;
    const buf = this.hdr;

    for (let s = 0; s < segments.length; s++) {
      const seg = segments[s];
      const idx = Math.max(0, Math.min(320, Math.round(seg.wavelengthNm - 380))) * 3;
      const e = seg.energy * weight;
      const cr = RGB_LUT[idx] * e;
      const cg = RGB_LUT[idx + 1] * e;
      const cb = RGB_LUT[idx + 2] * e;

      let x1 = seg.x1;
      let y1 = seg.y1;
      let x2 = seg.x2;
      let y2 = seg.y2;

      // Liang-Barsky clip to [0, W-1] x [0, H-1]
      const dx = x2 - x1;
      const dy = y2 - y1;
      let t0 = 0;
      let t1 = 1;
      const clip = (p, q) => {
        if (Math.abs(p) < 1e-12) return q >= 0;
        const r = q / p;
        if (p < 0) {
          if (r > t1) return false;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return false;
          if (r < t1) t1 = r;
        }
        return true;
      };
      if (
        !clip(-dx, x1) ||
        !clip(dx, W - 1 - x1) ||
        !clip(-dy, y1) ||
        !clip(dy, H - 1 - y1)
      ) {
        continue;
      }
      x2 = x1 + t1 * dx;
      y2 = y1 + t1 * dy;
      x1 = x1 + t0 * dx;
      y1 = y1 + t0 * dy;

      const adx = Math.abs(x2 - x1);
      const ady = Math.abs(y2 - y1);
      const steps = Math.max(1, Math.ceil(Math.max(adx, ady)));
      const ix = (x2 - x1) / steps;
      const iy = (y2 - y1) / steps;
      const lenComp = Math.hypot(ix, iy);
      const wr = cr * lenComp;
      const wg = cg * lenComp;
      const wb = cb * lenComp;

      let px = x1;
      let py = y1;
      if (adx >= ady) {
        for (let k = 0; k <= steps; k++) {
          const xi = Math.round(px);
          const yi = Math.floor(py);
          const f = py - yi;
          if (xi >= 0 && xi < W) {
            if (yi >= 0 && yi < H) {
              const o = (yi * W + xi) * 3;
              const w0 = 1 - f;
              buf[o] += wr * w0;
              buf[o + 1] += wg * w0;
              buf[o + 2] += wb * w0;
            }
            if (yi + 1 >= 0 && yi + 1 < H) {
              const o = ((yi + 1) * W + xi) * 3;
              buf[o] += wr * f;
              buf[o + 1] += wg * f;
              buf[o + 2] += wb * f;
            }
          }
          px += ix;
          py += iy;
        }
      } else {
        for (let k = 0; k <= steps; k++) {
          const yi = Math.round(py);
          const xi = Math.floor(px);
          const f = px - xi;
          if (yi >= 0 && yi < H) {
            if (xi >= 0 && xi < W) {
              const o = (yi * W + xi) * 3;
              const w0 = 1 - f;
              buf[o] += wr * w0;
              buf[o + 1] += wg * w0;
              buf[o + 2] += wb * w0;
            }
            if (xi + 1 >= 0 && xi + 1 < W) {
              const o = (yi * W + xi + 1) * 3;
              buf[o] += wr * f;
              buf[o + 1] += wg * f;
              buf[o + 2] += wb * f;
            }
          }
          px += ix;
          py += iy;
        }
      }
    }
  }

  /** ACES Filmic Tone Mapping + dark obsidian bench background into 2D canvas. */
  presentHdr(exposure = 1.45) {
    const buf = this.hdr;
    const out = this.imgData.data;
    const norm = (exposure * 24.0) / Math.max(1, this.totalSamples);
    const totalPixels = this.worldWidth * this.worldHeight;

    for (let p = 0, o = 0, i = 0; p < totalPixels; p++, o += 3, i += 4) {
      let r = buf[o] * norm;
      let g = buf[o + 1] * norm;
      let b = buf[o + 2] * norm;

      // Deep velvet darkroom ambient floor (#05070e)
      r += 0.0018;
      g += 0.0026;
      b += 0.0052;

      // ACES Filmic curve (Narkowicz 2015)
      const mr = (r * (2.51 * r + 0.03)) / (r * (2.43 * r + 0.59) + 0.14);
      const mg = (g * (2.51 * g + 0.03)) / (g * (2.43 * g + 0.59) + 0.14);
      const mb = (b * (2.51 * b + 0.03)) / (b * (2.43 * b + 0.59) + 0.14);

      // Fast sRGB gamma (~1/2.2)
      out[i] = Math.min(255, Math.max(0, Math.pow(Math.max(0, mr), 0.4545) * 255));
      out[i + 1] = Math.min(255, Math.max(0, Math.pow(Math.max(0, mg), 0.4545) * 255));
      out[i + 2] = Math.min(255, Math.max(0, Math.pow(Math.max(0, mb), 0.4545) * 255));
      out[i + 3] = 255;
    }

    this.hdrCtx.putImageData(this.imgData, 0, 0);
  }

  /** Draw crisp optical bench grid, glass elements, mirrors, lasers, and manipulation handles. */
  drawOverlay(elements, selectedId, showGrid = true) {
    const ctx = this.ovCtx;
    const W = this.worldWidth;
    const H = this.worldHeight;
    ctx.clearRect(0, 0, W, H);

    // Subtle precision optical-breadboard dot grid
    if (showGrid) {
      ctx.fillStyle = "rgba(148, 174, 224, 0.12)";
      for (let y = 40; y < H; y += 40) {
        for (let x = 40; x < W; x += 40) {
          ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
        }
      }
    }

    for (const el of elements) {
      if (el.enabled === false) continue;
      const selected = el.id === selectedId;
      ctx.save();

      if (el.type === "prism" || el.type === "polygon" || el.type === "slab") {
        const pts = getWorldPolygon(el);
        const mat = MATERIALS[el.material] || MATERIALS.bk7;
        const [tr, tg, tb] = mat.tint;
        ctx.beginPath();
        pts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        ctx.closePath();
        ctx.fillStyle = `rgba(${Math.round(tr * 165)}, ${Math.round(tg * 210)}, ${Math.round(tb * 255)}, 0.11)`;
        ctx.fill();
        ctx.lineWidth = selected ? 2.4 : 1.5;
        ctx.strokeStyle = selected
          ? "#38f5e6"
          : `rgba(${Math.round(tr * 200)}, ${Math.round(tg * 230)}, ${Math.round(tb * 255)}, 0.65)`;
        ctx.stroke();
      } else if (el.type === "circle_glass") {
        const mat = MATERIALS[el.material] || MATERIALS.bk7;
        const [tr, tg, tb] = mat.tint;
        ctx.beginPath();
        ctx.arc(el.x, el.y, el.radius || 90, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${Math.round(tr * 165)}, ${Math.round(tg * 210)}, ${Math.round(tb * 255)}, 0.11)`;
        ctx.fill();
        ctx.lineWidth = selected ? 2.4 : 1.5;
        ctx.strokeStyle = selected ? "#38f5e6" : "rgba(180, 225, 255, 0.65)";
        ctx.stroke();
      } else if (el.type === "lens") {
        const geom = computeLensGeometry(el);
        const { halfH, left, right } = geom;
        const mat = MATERIALS[el.material] || MATERIALS.bk7;
        const [tr, tg, tb] = mat.tint;
        ctx.translate(el.x, el.y);
        ctx.rotate(el.angle || 0);
        ctx.beginPath();
        const steps = 28;
        // Trace left curve top -> bottom
        for (let i = 0; i <= steps; i++) {
          const y = -halfH + (2 * halfH * i) / steps;
          const x = left.flat
            ? left.vx
            : left.cx + left.side * Math.sign(left.r) * Math.sqrt(Math.max(0, left.R * left.R - y * y));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        // Trace right curve bottom -> top
        for (let i = steps; i >= 0; i--) {
          const y = -halfH + (2 * halfH * i) / steps;
          const x = right.flat
            ? right.vx
            : right.cx + right.side * Math.sign(right.r) * Math.sqrt(Math.max(0, right.R * right.R - y * y));
          ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = `rgba(${Math.round(tr * 165)}, ${Math.round(tg * 210)}, ${Math.round(tb * 255)}, 0.12)`;
        ctx.fill();
        ctx.lineWidth = selected ? 2.4 : 1.5;
        ctx.strokeStyle = selected ? "#38f5e6" : "rgba(190, 232, 255, 0.72)";
        ctx.stroke();
      } else if (el.type === "mirror" || el.type === "blocker" || el.type === "splitter") {
        const halfLen = (el.length || 180) * 0.5;
        const [x1, y1] = transformPoint(0, -halfLen, el);
        const [x2, y2] = transformPoint(0, halfLen, el);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.lineCap = "round";
        ctx.lineWidth = selected ? 5 : 4;
        ctx.strokeStyle =
          el.type === "blocker"
            ? "#475569"
            : el.type === "splitter"
              ? "rgba(125, 211, 252, 0.85)"
              : "#e2e8f0";
        ctx.stroke();
        if (selected) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = "#38f5e6";
          ctx.stroke();
        }
      } else if (el.type === "arc_mirror") {
        ctx.translate(el.x, el.y);
        ctx.rotate(el.angle || 0);
        ctx.beginPath();
        ctx.arc(0, 0, el.radius || 170, el.arcStart ?? -1.6, el.arcEnd ?? 1.6);
        ctx.lineCap = "round";
        ctx.lineWidth = selected ? 4.5 : 3.2;
        ctx.strokeStyle = selected ? "#38f5e6" : "rgba(226, 236, 255, 0.85)";
        ctx.stroke();
      } else if (el.type === "parabolic_mirror") {
        const f = el.focalLength || 140;
        const halfA = (el.aperture || 240) * 0.5;
        ctx.translate(el.x, el.y);
        ctx.rotate(el.angle || 0);
        ctx.beginPath();
        for (let i = 0; i <= 40; i++) {
          const y = -halfA + (2 * halfA * i) / 40;
          const x = (y * y) / (4 * f);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineCap = "round";
        ctx.lineWidth = selected ? 4.5 : 3.2;
        ctx.strokeStyle = selected ? "#38f5e6" : "rgba(226, 236, 255, 0.88)";
        ctx.stroke();
        // Subtle focal-point crosshair
        ctx.strokeStyle = "rgba(56, 245, 230, 0.45)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(f - 6, 0);
        ctx.lineTo(f + 6, 0);
        ctx.moveTo(f, -6);
        ctx.lineTo(f, 6);
        ctx.stroke();
      } else if (el.type === "grin_lens") {
        const R = el.radius || 180;
        const horizon = el.horizon || 26;
        // Gravitational distortion field rings
        const grad = ctx.createRadialGradient(el.x, el.y, horizon, el.x, el.y, R);
        grad.addColorStop(0, "rgba(0, 0, 0, 0.98)");
        grad.addColorStop(0.18, "rgba(255, 165, 70, 0.14)");
        grad.addColorStop(0.55, "rgba(99, 102, 241, 0.06)");
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.beginPath();
        ctx.arc(el.x, el.y, R, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.setLineDash([5, 6]);
        ctx.strokeStyle = selected ? "#38f5e6" : "rgba(165, 180, 252, 0.35)";
        ctx.lineWidth = selected ? 1.8 : 1;
        ctx.stroke();
        ctx.setLineDash([]);

        // Event horizon disk + glowing photon ring rim
        ctx.beginPath();
        ctx.arc(el.x, el.y, horizon, 0, Math.PI * 2);
        ctx.fillStyle = "#020308";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "rgba(255, 190, 110, 0.85)";
        ctx.stroke();
      } else if (el.type === "light") {
        ctx.translate(el.x, el.y);
        ctx.rotate(el.angle || 0);
        // Sleek emitter housing
        ctx.fillStyle = selected ? "#16293d" : "#111827";
        ctx.strokeStyle = selected ? "#38f5e6" : "rgba(248, 250, 252, 0.72)";
        ctx.lineWidth = selected ? 2.2 : 1.5;
        if (el.mode === "point") {
          ctx.beginPath();
          ctx.arc(0, 0, 12, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = "#ffffff";
          ctx.fill();
        } else {
          const halfW = Math.max(12, (el.width || 24) * 0.5);
          ctx.beginPath();
          ctx.roundRect(-18, -halfW - 4, 22, halfW * 2 + 8, 6);
          ctx.fill();
          ctx.stroke();
          // Glowing aperture slit
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(4, -halfW);
          ctx.lineTo(4, halfW);
          ctx.stroke();
        }
      }

      // Draw rotation handle for selected element (except symmetric circle/black hole)
      if (selected && el.type !== "circle_glass" && el.type !== "grin_lens") {
        const handleDist = 66;
        const hx = el.x + Math.cos(el.angle || 0) * handleDist;
        const hy = el.y + Math.sin(el.angle || 0) * handleDist;
        ctx.beginPath();
        ctx.setLineDash([3, 3]);
        ctx.moveTo(el.x, el.y);
        ctx.lineTo(hx, hy);
        ctx.strokeStyle = "rgba(56, 245, 230, 0.75)";
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(hx, hy, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = "#08121f";
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = "#38f5e6";
        ctx.stroke();
      }

      ctx.restore();
    }
  }
}
