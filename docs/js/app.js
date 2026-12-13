/**
 * prism-forge Interactive Optical Bench Controller
 * Handles real-time progressive HDR accumulation, hit-testing, direct drag/rotate,
 * dynamic property inspector, element spawning, and high-res PNG export.
 */

import {
  AIR_IOR,
  MATERIALS,
  cauchyIor,
  emitBatch,
  getWorldPolygon,
  traceRay,
  transformPoint,
} from "./optics-engine.js";
import { PRESET_SCENES, cloneScene } from "./scenes.js";
import { HdrOpticalRenderer } from "./hdr-renderer.js";

const WORLD_W = 1040;
const WORLD_H = 680;
const MAX_ACCUM_SAMPLES = 420; // ~55,000+ spectral rays converged cleanly

const hdrCanvas = document.getElementById("hdr-canvas");
const overlayCanvas = document.getElementById("overlay-canvas");
const benchFrame = document.getElementById("bench-frame");
const presetBar = document.getElementById("preset-bar");
const elementProps = document.getElementById("element-props");
const elementList = document.getElementById("element-list");
const deleteBtn = document.getElementById("delete-el-btn");

const teleRays = document.getElementById("tele-rays");
const teleTir = document.getElementById("tele-tir");
const teleEnergy = document.getElementById("tele-energy");

const ctrlExposure = document.getElementById("ctrl-exposure");
const valExposure = document.getElementById("val-exposure");
const ctrlDepth = document.getElementById("ctrl-depth");
const valDepth = document.getElementById("val-depth");
const ctrlGrid = document.getElementById("ctrl-grid");

const togglePauseBtn = document.getElementById("toggle-pause-btn");
const resetSceneBtn = document.getElementById("reset-scene-btn");
const exportPngBtn = document.getElementById("export-png-btn");

const renderer = new HdrOpticalRenderer(hdrCanvas, overlayCanvas, WORLD_W, WORLD_H);

const state = {
  presetIdx: 0,
  scene: cloneScene(PRESET_SCENES[0]),
  selectedId: null,
  exposure: 1.55,
  maxDepth: 14,
  showGrid: true,
  paused: false,
  seed: 1337,
  tirTotal: 0,
  maxEnergyDrift: 0,
  drag: null, // { mode: 'move' | 'rotate', el, offsetX, offsetY }
  nextIdCounter: 1,
};

function resetAccumulation() {
  renderer.clearAccumulation();
  state.tirTotal = 0;
  state.maxEnergyDrift = 0;
  state.seed = 1337;
}

function loadPreset(index) {
  state.presetIdx = index;
  state.scene = cloneScene(PRESET_SCENES[index]);
  state.exposure = state.scene.exposure ?? 1.45;
  ctrlExposure.value = String(state.exposure);
  valExposure.textContent = state.exposure.toFixed(2);
  state.selectedId = state.scene.elements.find((e) => e.type !== "light")?.id ?? state.scene.elements[0]?.id ?? null;

  document.getElementById("scene-title").textContent = state.scene.title;
  document.getElementById("scene-formula").textContent = state.scene.formula;
  document.getElementById("scene-desc").textContent = state.scene.description;

  presetBar.querySelectorAll(".preset-btn").forEach((btn, i) => {
    btn.classList.toggle("active", i === index);
  });

  resetAccumulation();
  renderInspector();
  renderElementList();
  renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
}

/* --------------------- Build Preset Buttons --------------------- */
PRESET_SCENES.forEach((sc, idx) => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "preset-btn";
  btn.textContent = sc.title;
  btn.title = sc.subtitle;
  btn.addEventListener("click", () => loadPreset(idx));
  presetBar.appendChild(btn);
});

/* --------------------- Element List & Inspector --------------------- */
function getSelected() {
  return state.scene.elements.find((e) => e.id === state.selectedId) || null;
}

function renderElementList() {
  elementList.innerHTML = "";
  for (const el of state.scene.elements) {
    const row = document.createElement("div");
    row.className = `el-row${el.id === state.selectedId ? " selected" : ""}`;
    row.innerHTML = `<span>${el.label || el.type}</span><span style="font-size:10.5px;color:var(--muted);">${el.type}</span>`;
    row.addEventListener("click", () => {
      state.selectedId = el.id;
      renderElementList();
      renderInspector();
      renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
    });
    elementList.appendChild(row);
  }
}

function addSlider(container, label, min, max, step, value, unit, onChange) {
  const field = document.createElement("div");
  field.className = "field";
  const head = document.createElement("div");
  head.className = "field-head";
  const lbl = document.createElement("span");
  lbl.textContent = label;
  const valSpan = document.createElement("span");
  valSpan.textContent = `${value}${unit}`;
  head.append(lbl, valSpan);

  const input = document.createElement("input");
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  if (unit === " nm") input.className = "wavelength-slider";

  input.addEventListener("input", () => {
    const num = Number(input.value);
    valSpan.textContent = `${num}${unit}`;
    onChange(num);
    resetAccumulation();
    renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
  });

  field.append(head, input);
  container.appendChild(field);
}

function renderInspector() {
  const el = getSelected();
  elementProps.innerHTML = "";
  if (!el) {
    deleteBtn.style.display = "none";
    elementProps.innerHTML = `<div style="font-size:12px;color:var(--muted);">点击画布上的任意元件以编辑参数。</div>`;
    return;
  }
  deleteBtn.style.display = "inline-flex";

  const title = document.createElement("div");
  title.style.cssText = "font-weight:700;font-size:13px;margin-bottom:10px;color:#fff;";
  title.textContent = el.label || el.type;
  elementProps.appendChild(title);

  // Rotation angle for orientable elements
  if (el.type !== "circle_glass" && el.type !== "grin_lens") {
    const deg = Math.round((((el.angle || 0) * 180) / Math.PI) % 360);
    addSlider(elementProps, "旋转角度", -180, 180, 1, deg > 180 ? deg - 360 : deg, "°", (v) => {
      el.angle = (v * Math.PI) / 180;
    });
  }

  // Material selector for refractive glass elements
  if (["prism", "polygon", "slab", "lens", "circle_glass"].includes(el.type)) {
    const field = document.createElement("div");
    field.className = "field";
    field.innerHTML = `<div class="field-head"><span>光学玻璃材质</span><span>Cauchy 色散</span></div>`;
    const sel = document.createElement("select");
    sel.className = "ctrl-select";
    Object.values(MATERIALS).forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.name;
      if ((el.material || "bk7") === m.id) opt.selected = true;
      sel.appendChild(opt);
    });
    const statsBox = document.createElement("div");
    statsBox.className = "mat-stats";
    const updateMatStats = (matId) => {
      const nd = cauchyIor(matId, 587.6);
      const nBlue = cauchyIor(matId, 486.1);
      const nRed = cauchyIor(matId, 656.3);
      const abbe = (nd - 1) / Math.max(1e-6, nBlue - nRed);
      const critDeg = (Math.asin(Math.min(1, AIR_IOR / nd)) * 180) / Math.PI;
      statsBox.innerHTML = `
        <div class="mat-stat">折射率 n(588nm)<strong>${nd.toFixed(4)}</strong></div>
        <div class="mat-stat">全反射临界角<strong>${critDeg.toFixed(1)}°</strong></div>
        <div class="mat-stat">阿贝数 Vd<strong>${abbe.toFixed(1)}</strong></div>
        <div class="mat-stat">蓝红折射差 Δn<strong>${(nBlue - nRed).toFixed(4)}</strong></div>
      `;
    };
    updateMatStats(el.material || "bk7");
    sel.addEventListener("change", () => {
      el.material = sel.value;
      updateMatStats(sel.value);
      resetAccumulation();
      renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
    });
    field.append(sel, statsBox);
    elementProps.appendChild(field);
  }

  // Type-specific parameters
  if (el.type === "prism") {
    addSlider(elementProps, "棱镜尺寸", 70, 260, 5, el.size || 160, " px", (v) => (el.size = v));
    addSlider(elementProps, "顶角 α", 30, 100, 1, el.apexAngle || 60, "°", (v) => (el.apexAngle = v));
  } else if (el.type === "lens") {
    addSlider(elementProps, "口径高度", 80, 260, 5, el.height || 170, " px", (v) => (el.height = v));
    addSlider(elementProps, "中心厚度", 18, 90, 2, el.thickness || 44, " px", (v) => (el.thickness = v));
    addSlider(elementProps, "前曲率半径 R₁", -350, 350, 5, el.r1 ?? 160, " px", (v) => (el.r1 = Math.abs(v) < 75 ? 0 : v));
    addSlider(elementProps, "后曲率半径 R₂", -350, 350, 5, el.r2 ?? 160, " px", (v) => (el.r2 = Math.abs(v) < 75 ? 0 : v));
  } else if (el.type === "circle_glass") {
    addSlider(elementProps, "半径 R", 24, 150, 2, el.radius || 75, " px", (v) => (el.radius = v));
  } else if (el.type === "mirror" || el.type === "blocker" || el.type === "splitter") {
    addSlider(elementProps, "长度", 60, 360, 5, el.length || 180, " px", (v) => (el.length = v));
    if (el.type === "splitter") {
      addSlider(elementProps, "反射分光比", 10, 90, 5, Math.round((el.splitRatio ?? 0.5) * 100), "%", (v) => (el.splitRatio = v / 100));
    }
  } else if (el.type === "arc_mirror") {
    addSlider(elementProps, "曲率半径 R", 90, 290, 5, el.radius || 200, " px", (v) => (el.radius = v));
  } else if (el.type === "parabolic_mirror") {
    addSlider(elementProps, "精确焦距 f", 60, 260, 5, el.focalLength || 135, " px", (v) => (el.focalLength = v));
    addSlider(elementProps, "开口口径", 100, 340, 5, el.aperture || 210, " px", (v) => (el.aperture = v));
  } else if (el.type === "grin_lens") {
    addSlider(elementProps, "引力强度 r_s", 10, 90, 1, el.strength || 45, "", (v) => (el.strength = v));
    addSlider(elementProps, "影响半径", 100, 310, 5, el.radius || 220, " px", (v) => (el.radius = v));
    addSlider(elementProps, "事件视界半径", 14, 70, 2, el.horizon || 36, " px", (v) => (el.horizon = v));
    addSlider(elementProps, "量子色散扰动", 0, 0.4, 0.02, el.chromatic ?? 0.14, "", (v) => (el.chromatic = v));
  } else if (el.type === "light") {
    const field = document.createElement("div");
    field.className = "field";
    field.innerHTML = `<div class="field-head"><span>光谱模式</span><span>380–700nm</span></div>`;
    const sel = document.createElement("select");
    sel.className = "ctrl-select";
    [
      ["white", "连续太阳白光 (31 波长)"],
      ["laser", "可调单色激光"],
      ["rgb", "RGB 三原色激光"],
    ].forEach(([val, text]) => {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = text;
      if ((el.spectrum || "white") === val) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener("change", () => {
      el.spectrum = sel.value;
      resetAccumulation();
      renderInspector();
    });
    field.appendChild(sel);
    elementProps.appendChild(field);

    if (el.spectrum === "laser") {
      addSlider(elementProps, "激光波长 λ", 390, 690, 2, el.wavelengthNm ?? 532, " nm", (v) => (el.wavelengthNm = v));
    }
    if (el.mode === "point") {
      addSlider(elementProps, "发散张角", 15, 360, 5, el.spreadDeg ?? 90, "°", (v) => (el.spreadDeg = v));
    } else {
      addSlider(elementProps, "光束宽度", 4, 380, 4, el.width ?? 24, " px", (v) => (el.width = v));
    }
    addSlider(elementProps, "光强倍率", 0.3, 2.5, 0.1, el.intensity ?? 1.0, "×", (v) => (el.intensity = v));
  }
}

/* --------------------- Hit Testing & Direct Manipulation --------------------- */
function eventToWorld(evt) {
  const rect = overlayCanvas.getBoundingClientRect();
  return [
    ((evt.clientX - rect.left) / rect.width) * WORLD_W,
    ((evt.clientY - rect.top) / rect.height) * WORLD_H,
  ];
}

function pointInPolygon(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const l2 = vx * vx + vy * vy || 1;
  const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / l2));
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

function hitTest(wx, wy) {
  // 1. Check selected element's rotation handle first
  const sel = getSelected();
  if (sel && sel.type !== "circle_glass" && sel.type !== "grin_lens") {
    const hx = sel.x + Math.cos(sel.angle || 0) * 66;
    const hy = sel.y + Math.sin(sel.angle || 0) * 66;
    if (Math.hypot(wx - hx, wy - hy) <= 16) {
      return { mode: "rotate", el: sel };
    }
  }

  // 2. Check elements top-to-bottom (lights prioritized for easy aiming)
  const ordered = [...state.scene.elements].reverse();
  for (const el of ordered) {
    if (el.enabled === false) continue;
    if (el.type === "light") {
      const hitR = el.mode === "point" ? 20 : Math.max(24, (el.width || 24) * 0.52);
      if (Math.hypot(wx - el.x, wy - el.y) <= hitR) return { mode: "move", el };
    } else if (el.type === "prism" || el.type === "polygon" || el.type === "slab") {
      if (pointInPolygon(wx, wy, getWorldPolygon(el))) return { mode: "move", el };
    } else if (el.type === "circle_glass") {
      if (Math.hypot(wx - el.x, wy - el.y) <= (el.radius || 90)) return { mode: "move", el };
    } else if (el.type === "grin_lens") {
      if (Math.hypot(wx - el.x, wy - el.y) <= Math.max(52, (el.horizon || 36) + 28)) return { mode: "move", el };
    } else if (el.type === "lens") {
      if (Math.hypot(wx - el.x, wy - el.y) <= (el.height || 170) * 0.52) return { mode: "move", el };
    } else if (el.type === "mirror" || el.type === "blocker" || el.type === "splitter") {
      const halfLen = (el.length || 180) * 0.5;
      const [x1, y1] = transformPoint(0, -halfLen, el);
      const [x2, y2] = transformPoint(0, halfLen, el);
      if (distToSegment(wx, wy, x1, y1, x2, y2) <= 16) return { mode: "move", el };
    } else if (el.type === "arc_mirror") {
      const d = Math.abs(Math.hypot(wx - el.x, wy - el.y) - (el.radius || 170));
      if (d <= 22) return { mode: "move", el };
    } else if (el.type === "parabolic_mirror") {
      if (Math.hypot(wx - el.x, wy - el.y) <= (el.aperture || 220) * 0.55) return { mode: "move", el };
    }
  }
  return null;
}

overlayCanvas.addEventListener("pointerdown", (e) => {
  const [wx, wy] = eventToWorld(e);
  const hit = hitTest(wx, wy);
  if (hit) {
    state.selectedId = hit.el.id;
    state.drag = {
      mode: hit.mode,
      el: hit.el,
      offsetX: wx - hit.el.x,
      offsetY: wy - hit.el.y,
    };
    benchFrame.classList.add("dragging");
    overlayCanvas.setPointerCapture(e.pointerId);
    renderElementList();
    renderInspector();
    renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
  } else {
    state.selectedId = null;
    renderElementList();
    renderInspector();
    renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
  }
});

overlayCanvas.addEventListener("pointermove", (e) => {
  if (!state.drag) return;
  const [wx, wy] = eventToWorld(e);
  const { mode, el, offsetX, offsetY } = state.drag;
  if (mode === "move") {
    el.x = Math.max(20, Math.min(WORLD_W - 20, wx - offsetX));
    el.y = Math.max(20, Math.min(WORLD_H - 20, wy - offsetY));
  } else if (mode === "rotate") {
    el.angle = Math.atan2(wy - el.y, wx - el.x);
  }
  resetAccumulation();
  renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
});

const endDrag = () => {
  if (!state.drag) return;
  state.drag = null;
  benchFrame.classList.remove("dragging");
  renderInspector();
};
overlayCanvas.addEventListener("pointerup", endDrag);
overlayCanvas.addEventListener("pointercancel", endDrag);

// Mouse wheel rotates hovered/selected element smoothly
overlayCanvas.addEventListener(
  "wheel",
  (e) => {
    const sel = getSelected();
    if (!sel || sel.type === "circle_glass" || sel.type === "grin_lens") return;
    e.preventDefault();
    sel.angle = (sel.angle || 0) + Math.sign(e.deltaY) * 0.04;
    resetAccumulation();
    renderInspector();
    renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
  },
  { passive: false },
);

window.addEventListener("keydown", (e) => {
  if (e.target && ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) return;
  if (e.key === "Delete" || e.key === "Backspace") {
    deleteSelected();
  } else if (e.key === "q" || e.key === "Q" || e.key === "e" || e.key === "E") {
    const sel = getSelected();
    if (sel && sel.type !== "circle_glass" && sel.type !== "grin_lens") {
      sel.angle = (sel.angle || 0) + (e.key.toLowerCase() === "q" ? -0.05 : 0.05);
      resetAccumulation();
      renderInspector();
      renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
    }
  }
});

function deleteSelected() {
  if (!state.selectedId) return;
  state.scene.elements = state.scene.elements.filter((e) => e.id !== state.selectedId);
  state.selectedId = null;
  resetAccumulation();
  renderElementList();
  renderInspector();
  renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
}

deleteBtn.addEventListener("click", deleteSelected);

/* --------------------- Spawn New Optical Elements --------------------- */
document.querySelectorAll("[data-add]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const kind = btn.getAttribute("data-add");
    const id = `el-${Date.now()}-${state.nextIdCounter++}`;
    const cx = WORLD_W * 0.5 + (Math.random() - 0.5) * 90;
    const cy = WORLD_H * 0.5 + (Math.random() - 0.5) * 90;

    const factories = {
      prism: () => ({ id, type: "prism", label: "60° 玻璃棱镜", x: cx, y: cy, angle: 0, size: 155, apexAngle: 60, material: "sf11" }),
      lens: () => ({ id, type: "lens", label: "双凸透镜", x: cx, y: cy, angle: 0, height: 165, thickness: 46, r1: 160, r2: 160, material: "bk7" }),
      circle_glass: () => ({ id, type: "circle_glass", label: "折射玻璃球", x: cx, y: cy, radius: 68, material: "diamond" }),
      mirror: () => ({ id, type: "mirror", label: "平面反射镜", x: cx, y: cy, angle: 0.4, length: 185, reflectivity: 0.985 }),
      parabolic_mirror: () => ({ id, type: "parabolic_mirror", label: "精确抛物面镜", x: cx + 100, y: cy, angle: Math.PI, focalLength: 135, aperture: 210, reflectivity: 0.99 }),
      splitter: () => ({ id, type: "splitter", label: "50/50 分束镜", x: cx, y: cy, angle: Math.PI * 0.25, length: 165, splitRatio: 0.5 }),
      grin_lens: () => ({ id, type: "grin_lens", label: "史瓦西引力透镜", x: cx, y: cy, radius: 190, horizon: 30, strength: 42, chromatic: 0.1 }),
      blocker: () => ({ id, type: "blocker", label: "遮光挡板", x: cx, y: cy, angle: 0, length: 160 }),
      beam: () => ({ id, type: "light", label: "平行白光束", mode: "beam", spectrum: "white", x: 110, y: cy, angle: 0, width: 22, intensity: 1.25 }),
      point: () => ({ id, type: "light", label: "全向点光源", mode: "point", spectrum: "white", x: 200, y: cy, angle: 0, spreadDeg: 110, intensity: 0.95 }),
    };

    const el = factories[kind]?.();
    if (!el) return;
    state.scene.elements.push(el);
    state.selectedId = el.id;
    resetAccumulation();
    renderElementList();
    renderInspector();
    renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
  });
});

/* --------------------- Global Controls & Export --------------------- */
ctrlExposure.addEventListener("input", () => {
  state.exposure = Number(ctrlExposure.value);
  valExposure.textContent = state.exposure.toFixed(2);
  renderer.presentHdr(state.exposure);
});

ctrlDepth.addEventListener("input", () => {
  state.maxDepth = Number(ctrlDepth.value);
  valDepth.textContent = String(state.maxDepth);
  resetAccumulation();
});

ctrlGrid.addEventListener("change", () => {
  state.showGrid = ctrlGrid.checked;
  renderer.drawOverlay(state.scene.elements, state.selectedId, state.showGrid);
});

togglePauseBtn.addEventListener("click", () => {
  state.paused = !state.paused;
  togglePauseBtn.textContent = state.paused ? "▶ 继续累积" : "⏸ 暂停累积";
});

resetSceneBtn.addEventListener("click", () => loadPreset(state.presetIdx));

exportPngBtn.addEventListener("click", () => {
  const composite = document.createElement("canvas");
  composite.width = WORLD_W;
  composite.height = WORLD_H;
  const ctx = composite.getContext("2d");
  ctx.drawImage(hdrCanvas, 0, 0);
  ctx.drawImage(overlayCanvas, 0, 0);
  const a = document.createElement("a");
  a.href = composite.toDataURL("image/png");
  a.download = `prism-forge-${state.scene.id}.png`;
  a.click();
});

/* --------------------- Main 60fps Progressive HDR Loop --------------------- */
function tick() {
  if (!state.paused && renderer.totalSamples < MAX_ACCUM_SAMPLES) {
    // Fast low-latency preview batch during active dragging, higher throughput when stationary
    const raysPerLight = state.drag ? 72 : 135;
    const rays = emitBatch(state.scene.elements, raysPerLight, state.seed++);
    const segments = [];
    const stats = { bounces: 0, tirEvents: 0, maxEnergyDrift: 0 };

    for (let i = 0; i < rays.length; i++) {
      traceRay(rays[i], state.scene.elements, {
        maxDepth: state.maxDepth,
        outSegments: segments,
        stats,
      });
    }

    const weight = 1 / Math.max(1, raysPerLight);
    renderer.depositSegments(segments, weight);
    renderer.totalRays += rays.length;
    renderer.totalSamples += 1;
    renderer.presentHdr(state.exposure);

    state.tirTotal += stats.tirEvents;
    if (stats.maxEnergyDrift > state.maxEnergyDrift) {
      state.maxEnergyDrift = stats.maxEnergyDrift;
    }

    teleRays.textContent = renderer.totalRays.toLocaleString();
    teleTir.textContent = state.tirTotal.toLocaleString();
    teleEnergy.textContent = state.maxEnergyDrift.toExponential(2);
  }

  requestAnimationFrame(tick);
}

loadPreset(0);
requestAnimationFrame(tick);
