/**
 * 6 Iconic Optical Physics Presets for prism-forge
 * Every scene is mathematically tuned to reveal a real optical phenomenon.
 */

function makeDiamondVertices(scale = 1.0) {
  // Ideal Tolkowsky brilliant-cut cross-section (crown 34.5°, pavilion 40.75° => double TIR fire)
  const s = scale;
  return [
    [-52 * s, -48 * s], // table left
    [52 * s, -48 * s],  // table right
    [98 * s, -16 * s],  // girdle right
    [0, 68.5 * s],      // culet bottom (40.75° pavilion angle)
    [-98 * s, -16 * s], // girdle left
  ];
}

function makeFiberWall(x, y, radius, thickness, startDeg, endDeg, segments = 14) {
  // Curved closed glass waveguide polygon (outer arc forward, inner arc backward)
  const s = (startDeg * Math.PI) / 180;
  const e = (endDeg * Math.PI) / 180;
  const outerR = radius + thickness * 0.5;
  const innerR = radius - thickness * 0.5;
  const verts = [];
  for (let i = 0; i <= segments; i++) {
    const a = s + ((e - s) * i) / segments;
    verts.push([Math.cos(a) * outerR, Math.sin(a) * outerR]);
  }
  for (let i = segments; i >= 0; i--) {
    const a = s + ((e - s) * i) / segments;
    verts.push([Math.cos(a) * innerR, Math.sin(a) * innerR]);
  }
  return {
    id: "fiber-waveguide",
    type: "polygon",
    label: "弯曲光纤波导 (SF11)",
    x,
    y,
    angle: 0,
    material: "sf11",
    vertices: verts,
  };
}

export const PRESET_SCENES = [
  {
    id: "newton-prism",
    title: "牛顿金刚石分光",
    subtitle: "380–700nm 真实 Cauchy 色散 + 内部全反射",
    formula: "δ_min = 2·arcsin(n(λ)·sin(α/2)) − α",
    description: "白光窄束射入 60° 超色散棱镜，31 个物理波长按真实色散曲线分离为连续彩虹光谱，同时呈现微弱的 Fresnel 表面反射与内部二次折返。",
    exposure: 1.55,
    elements: [
      {
        id: "sun-beam",
        type: "light",
        label: "太阳白光束",
        mode: "beam",
        spectrum: "white",
        x: 115,
        y: 455,
        angle: -0.5,
        width: 15,
        intensity: 1.55,
      },
      {
        id: "main-prism",
        type: "prism",
        label: "52° 超色散火石棱镜",
        x: 410,
        y: 315,
        angle: 0.0,
        size: 205,
        apexAngle: 52,
        material: "superflint",
      },
      {
        id: "mirror-catcher",
        type: "mirror",
        label: "光谱折返平面镜",
        x: 840,
        y: 485,
        angle: 0.34,
        length: 230,
        reflectivity: 0.985,
      },
    ],
  },
  {
    id: "coffee-caustic",
    title: "咖啡杯肾形焦散",
    subtitle: "平行光射入圆弧镜面形成的精确 Nephroid 包络线",
    formula: "x(θ) = R(3cosθ − cos3θ)/4 , cusp at R/2",
    description: "现实生活中早晨阳光照进咖啡杯底的经典「心形/肾形焦散」：大量平行光线经球面反射后在焦散包络处密度趋于无穷，HDR 累积出炽白高光尖点。",
    exposure: 1.35,
    elements: [
      {
        id: "parallel-sun",
        type: "light",
        label: "宽平行白光",
        mode: "beam",
        spectrum: "white",
        x: 100,
        y: 340,
        angle: 0,
        width: 350,
        intensity: 0.9,
      },
      {
        id: "cup-mirror",
        type: "arc_mirror",
        label: "圆弧咖啡杯壁镜",
        x: 560,
        y: 340,
        angle: 0,
        radius: 225,
        arcStart: -Math.PI * 0.52,
        arcEnd: Math.PI * 0.52,
        reflectivity: 0.99,
      },
    ],
  },
  {
    id: "diamond-fire",
    title: "明亮式切工钻石火彩",
    subtitle: "Tolkowsky 黄金切角 · 内部双重全反射与霓虹色散",
    formula: "θ_c = arcsin(1 / 2.417) ≈ 24.4°",
    description: "金刚石极高折射率（n ≈ 2.42）使全内反射临界角低至 24.4°。垂直射入冠部的白光在亭部经历两次全内反射后重回桌面并强烈色散，展现标志性「火彩」。",
    exposure: 1.5,
    elements: [
      {
        id: "top-beam",
        type: "light",
        label: "顶入射白光",
        mode: "beam",
        spectrum: "white",
        x: 495,
        y: 78,
        angle: Math.PI * 0.5 + 0.08,
        width: 118,
        intensity: 1.15,
      },
      {
        id: "side-lamp",
        type: "light",
        label: "斜侧点光源",
        mode: "point",
        spectrum: "white",
        x: 245,
        y: 155,
        angle: 0.55,
        spreadDeg: 38,
        intensity: 0.75,
      },
      {
        id: "brilliant-diamond",
        type: "polygon",
        label: "明亮式切工金刚石",
        x: 520,
        y: 340,
        angle: 0,
        material: "diamond",
        vertices: makeDiamondVertices(1.55),
      },
    ],
  },
  {
    id: "achromatic-lens",
    title: "双凸透镜色差与抛物面聚焦",
    subtitle: "球差与色散对比 · 抛物面镜零像差精确焦点",
    formula: "1/f(λ) = (n(λ) − 1)·(1/R₁ − 1/R₂)",
    description: "上方高色散透镜将蓝紫光与红光聚焦在不同位置（明显纵向色差）；下方精确抛物面镜将任意波长平行光完美汇聚于唯一几何焦点 f = 140px。",
    exposure: 1.4,
    elements: [
      {
        id: "beam-top",
        type: "light",
        label: "上路平行白光",
        mode: "beam",
        spectrum: "white",
        x: 90,
        y: 215,
        angle: 0,
        width: 145,
        intensity: 1.0,
      },
      {
        id: "convex-lens",
        type: "lens",
        label: "高色散双凸透镜",
        x: 345,
        y: 215,
        angle: 0,
        height: 175,
        thickness: 52,
        r1: 145,
        r2: 145,
        material: "superflint",
      },
      {
        id: "beam-bottom",
        type: "light",
        label: "下路平行白光",
        mode: "beam",
        spectrum: "white",
        x: 90,
        y: 475,
        angle: 0,
        width: 165,
        intensity: 0.95,
      },
      {
        id: "parabola-mirror",
        type: "parabolic_mirror",
        label: "精确抛物面镜 (f=135)",
        x: 840,
        y: 475,
        angle: Math.PI,
        focalLength: 135,
        aperture: 210,
        reflectivity: 0.99,
      },
    ],
  },
  {
    id: "fiber-trap",
    title: "光纤弯曲全内反射光陷阱",
    subtitle: "弯曲 SF11 玻璃波导中的连续全内反射传光",
    formula: "sin(θ_i) > n_air / n_core ⇒ R = 100%",
    description: "青绿色激光与白光沿切线注入弯曲高折射率波导，光束在内外壁之间连续发生 100% 全内反射（TIR），绕过 135° 弯道后从另一端射出并色散。",
    exposure: 1.6,
    elements: [
      {
        id: "fiber-laser",
        type: "light",
        label: "注入白光束",
        mode: "beam",
        spectrum: "white",
        x: 204,
        y: 417,
        angle: -1.134,
        width: 16,
        intensity: 1.55,
      },
      makeFiberWall(490, 490, 290, 48, -155, -22, 20),
      {
        id: "exit-prism",
        type: "prism",
        label: "出射端分光棱镜",
        x: 800,
        y: 505,
        angle: 0.28,
        size: 135,
        apexAngle: 54,
        material: "diamond",
      },
    ],
  },
  {
    id: "black-hole-lens",
    title: "引力透镜与爱因斯坦光环",
    subtitle: "Schwarzschild 光学等效度规 · RK4 测地线积分",
    formula: "n(r) = 1 + r_s / r  ,  d(n·T)/ds = ∇n",
    description: "利用广义相对论的光学等效折射率场 n(r) = 1 + r_s/r，通过四阶龙格-库塔（RK4）追踪光线弯曲轨迹：掠过事件视界的光线强烈偏折并交汇出引力焦散环。",
    exposure: 1.35,
    elements: [
      {
        id: "starfield-beam",
        type: "light",
        label: "遥远星系平行光",
        mode: "beam",
        spectrum: "white",
        x: 85,
        y: 340,
        angle: 0,
        width: 390,
        intensity: 0.95,
      },
      {
        id: "black-hole",
        type: "grin_lens",
        label: "史瓦西引力透镜",
        x: 505,
        y: 340,
        radius: 235,
        horizon: 36,
        strength: 46,
        chromatic: 0.14,
      },
    ],
  },
];

export function cloneScene(scene) {
  return JSON.parse(JSON.stringify(scene));
}
