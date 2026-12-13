# prism-forge

**实时物理光谱光学与 HDR 焦散实验室** — 在浏览器中以 60fps 实时追踪 **380–700nm 连续 31 波长真实光谱**，采用真实光学玻璃 **Cauchy 色散公式**、精确 **Snell 折射 / 全内反射（TIR）**、**Fresnel 能量守恒（R+T=1）**、**CIE 1931 光谱色度匹配** 以及 **Float32 HDR 渐进焦散累积 + ACES 电影级色调映射**；所有物理规律由独立 Python 解析定理与 JS↔Python 逐光线 $<10^{-11}$ 跨语言校验持续验证。

**Real-Time Spectral Optics & HDR Caustics Optical Bench** — A zero-dependency interactive optical laboratory running 31-wavelength spectral ray tracing (380–700 nm) with real Schott glass Cauchy dispersion, exact Snell/Fresnel energy conservation, Float32 HDR progressive caustic accumulation, ACES filmic tone mapping, and an independent Python analytical verification + JS↔Python cross-language parity suite.

👉 **在线立即体验（GitHub Pages）**：https://nplmshjtr.github.io/prism-forge/

---

## 6 大内置光学奇观（点击即玩，所有元件可自由拖拽与旋转）

| 场景 | 展示物理现象 | 核心解析公式 |
| :--- | :--- | :--- |
| **牛顿金刚石分光** | 连续 380–700nm Cauchy 色散彩虹 + 表面 Fresnel 反射 | $\delta_{\min} = 2\arcsin(n(\lambda)\sin(\alpha/2)) - \alpha$ |
| **咖啡杯肾形焦散** | 平行光射入圆弧镜面形成的精确 Nephroid 焦散包络与尖点 | $x(\theta) = \frac{R}{4}(3\cos\theta - \cos 3\theta)$ |
| **明亮式切工钻石火彩** | Tolkowsky 40.75° 亭角双重全内反射与极高色散火彩 | $\theta_c = \arcsin(1/2.417) \approx 24.4^\circ$ |
| **透镜色差与抛物面聚焦** | 高色散双凸透镜纵向色差对比精确抛物面镜零像差聚焦 | $1/f(\lambda) = (n(\lambda)-1)(1/R_1 - 1/R_2)$ |
| **光纤弯曲全内反射光陷阱** | SF11 弯曲玻璃波导内 100% 连续全内反射传光 | $\sin\theta_i > n_{\text{air}}/n_{\text{core}} \Rightarrow R = 100\%$ |
| **引力透镜与爱因斯坦光环** | 史瓦西光学等效度规 + 四阶龙格-库塔（RK4）测地线偏折 | $n(r) = 1 + r_s/r,\ \frac{d}{ds}(n\mathbf{T}) = \nabla n$ |

---

## 物理真实性与独立验证（CI 自动执行）

1. **Python 解析定理验证**（`python/tests/test_physics.py`）：
   - Snell 折射定律精度验证（$< 10^{-13}$）
   - Fresnel 能量守恒 $R + T = 1$（$< 10^{-14}$）与 Brewster 偏振角 $R_p = 0$（$< 10^{-14}$）
   - 金刚石全内反射临界角（$24.4^\circ$）跳变验证
   - 60° 等边棱镜最小偏向角定理精确验证（$< 10^{-12}\text{ rad}$）
2. **Node.js 引擎单测**（`tests/optics.test.mjs`）：直接加载浏览器运行的同一份 `docs/js/optics-engine.js`，验证 CIE 1931 D65 白平衡、真实双面棱镜追踪最小偏向角、抛物面镜零像差焦点、双凸透镜纵向色差（蓝光焦距短于红光）、引力透镜偏折与视界吸收，以及全部 6 个预设场景无 NaN 且守恒误差 $< 10^{-12}$。
3. **JS ↔ Python 跨语言逐光线一致性校验**（`scripts/verify_parity.py`）：对比浏览器引擎与独立 Python 实现的 Cauchy 折射率、Fresnel 分量与双面棱镜出射向量，最大误差 $< 10^{-11}$。

---

## 本地运行（零依赖）

```bash
# 运行独立 Python 定理证明
PYTHONPATH=python/src python -m unittest discover -s python/tests -v

# 运行 Node.js 浏览器引擎测试
node --test tests/optics.test.mjs

# 运行 JS <-> Python 跨语言一致性校验
python scripts/verify_parity.py

# 启动本地网页预览
python -m http.server 8000 -d docs
```
