/* ============================================================
 * 石家庄铁道大学 · 校本部实景三维沙盘
 * Three.js r147（本地 vendor），真实建筑轮廓 + 卫星影像底图
 * ============================================================ */
(function () {
  'use strict';

  const DATA = window.CAMPUS_DATA;
  const canvas = document.getElementById('scene');
  const loadingEl = document.getElementById('loading');

  function showFatal(message) {
    if (loadingEl) {
      loadingEl.innerHTML = '<p style="letter-spacing:0.08em;line-height:1.9;max-width:80vw;text-align:center">' + message + '</p>';
    }
  }
  if (!DATA || !DATA.buildings) {
    showFatal('未找到 campus-data.js，请确认它与 index.html 位于同一目录。');
    return;
  }
  if (!window.THREE || !window.THREE.OrbitControls) {
    showFatal('Three.js 未能载入，请检查 vendor 目录是否完整。');
    return;
  }
  const THREE = window.THREE;

  // ------------------------------------------------------------
  // 基础工具
  // ------------------------------------------------------------
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fmtInt = (n) => Math.round(n).toLocaleString('zh-CN');

  const CAT_EN = {
    '教学': 'TEACHING', '科研': 'RESEARCH', '图书': 'LIBRARY', '行政': 'ADMINISTRATION',
    '文化': 'HERITAGE', '体育': 'SPORTS', '公寓': 'RESIDENCE', '餐饮': 'DINING', '其他': 'SERVICE'
  };
  const CAT_COLOR = {
    '教学': '#c97a5a', '科研': '#7395a5', '图书': '#3f7c80', '行政': '#8d9aa2',
    '文化': '#b86851', '体育': '#5f8f6a', '公寓': '#c7a465', '餐饮': '#d39a4a', '其他': '#8c8a80'
  };
  const CAT_ORDER = ['教学', '科研', '图书', '行政', '文化', '体育', '公寓', '餐饮', '其他'];

  let W = window.innerWidth, H = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  const ui = {
    theme: 'day', mode: 'model', selectedId: null, hoverId: null, labelsVisible: true,
    category: '全部', directoryOpen: window.innerWidth > 720
  };
  const viewMode = { current: 'hero' }; // hero | top | free

  // ------------------------------------------------------------
  // WebGL 初始化
  // ------------------------------------------------------------
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true
    });
  } catch (err) {
    showFatal('当前浏览器未能启用 WebGL，请使用新版 Chrome 或 Edge 打开。');
    return;
  }
  renderer.setPixelRatio(dpr);
  renderer.setSize(W, H, false);
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, W / H, 2, 9000);

  // ------------------------------------------------------------
  // 数据准备
  // ------------------------------------------------------------
  function ringCCW(ring) {
    let a = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    if (a < 0) return ring.slice().reverse().map((p) => [p[0], p[1]]);
    return ring.map((p) => [p[0], p[1]]);
  }
  function polyArea(ring) {
    let a = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return Math.abs(a) / 2;
  }
  function centroid(ring) {
    let a = 0, cx = 0, cz = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const f = p[0] * q[1] - q[0] * p[1];
      a += f; cx += (p[0] + q[0]) * f; cz += (p[1] + q[1]) * f;
    }
    if (Math.abs(a) < 1e-6) {
      return [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
    }
    return [cx / (3 * a), cz / (3 * a)];
  }
  function bboxOfRing(ring) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of ring) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1];
    }
    return { minX, maxX, minZ, maxZ, w: maxX - minX, d: maxZ - minZ };
  }

  const BOUNDARY = ringCCW(DATA.bounds.boundary);
  const SLAB_DEPTH = DATA.bounds.slabDepth || 8;
  const BOUNDS_BOX = bboxOfRing(BOUNDARY);

  const buildings = DATA.buildings.map((raw) => {
    const partsRaw = (raw.parts && raw.parts.length)
      ? raw.parts
      : [{ footprint: raw.footprint, floors: raw.floors, height: raw.height }];
    const parts = partsRaw.map((p) => ({
      footprint: ringCCW(p.footprint),
      floors: Math.max(1, p.floors || raw.floors || 1),
      height: p.height || raw.height || 10,
      style: p.style || raw.style || 'tile'
    }));
    const topPart = parts.reduce((a, b) => (b.height > a.height ? b : a), parts[0]);
    const rise = raw.roof === 'gable' ? (raw.roofRise || 0) : 0;
    const hipRise = (raw.style === 'dorm' && topPart.footprint.length > 6) ? 2.25 : 0;
    const lift = raw.id === 'chunhui' ? 2 : 0;
    const totalRise = rise + hipRise + lift;
    const effectiveHeight = Math.max(Math.max.apply(null, parts.map((p) => p.height)) + totalRise, raw.displayHeight || 0);
    const anchorC = centroid(topPart.footprint);
    // 基础教学楼以整栋中轴线为锚点，避免标签/相机偏移到某一座塔楼
    const axisC = raw.id === 'jichu' ? centroid(raw.footprint) : anchorC;
    const labelAnchor = new THREE.Vector3(axisC[0], effectiveHeight + 2.5, axisC[1]);
    const all = bboxOfRing(raw.footprint);
    const center = axisC;
    return Object.assign({}, raw, {
      parts, effectiveHeight, labelAnchor,
      _center: center,
      _extent: [all.w, all.d],
      _area: polyArea(raw.footprint),
      _outline: null
    });
  });
  const byId = new Map(buildings.map((b) => [b.id, b]));

  const TEXB = DATA.texture;
  const texW = TEXB.maxX - TEXB.minX;
  const texD = TEXB.maxZ - TEXB.minZ;
  const uOf = (x) => (x - TEXB.minX) / texW;
  const vOf = (z) => (TEXB.maxZ - z) / texD;

  // ------------------------------------------------------------
  // 场景光线与背景
  // ------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xe7f2ff, 0x8a8b7d, 0.72);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xe7f1f4, 0.24);
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(0xfff2df, 1.10);
  sun.position.set(-520, 800, 600);
  sun.target.position.set(-70, 0, 20);
  sun.castShadow = true;
  // 校园场景是静态的：阴影贴图只在首帧/昼夜变化时烘焙，运行时几乎零成本。
  sun.shadow.mapSize.set(2048, 2048);
  const sunShadowCam = sun.shadow.camera;
  sunShadowCam.left = -660; sunShadowCam.right = 660;
  sunShadowCam.top = 660; sunShadowCam.bottom = -660;
  sunShadowCam.near = 80; sunShadowCam.far = 2200;
  sunShadowCam.updateProjectionMatrix();
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.45;
  scene.add(sun);
  scene.add(sun.target);

  const fillLight = new THREE.DirectionalLight(0xdbe9ff, 0.34);
  fillLight.position.set(560, 380, -420);
  scene.add(fillLight);

  // 背景天空：t = 0 夜晚 · 0.5 黄昏 · 1 白天，三段颜色插值
  const SKY_STOPS = {
    night: ['#02090e', '#081a21', '#173138'],
    dusk: ['#1b1f3a', '#6b4a5e', '#e0965a'],
    day: ['#3f78ad', '#86b5d4', '#c8dddf'],
  };
  const GLOW_STOPS = {
    night: 'rgba(70,110,150,0.22)',
    dusk: 'rgba(255,170,90,0.34)',
    day: 'rgba(236,196,140,0.18)',
  };
  // 雾色取天际线附近的颜色，让远处建筑/地面自然融进天空，并藏住卫星底图边缘。
  const FOG_STOPS = {
    color: [0x0c1b22, 0x9b705c, 0xa9c6d8],
    near: [140, 160, 190],
    far: [760, 860, 1020],
  };
  scene.fog = new THREE.Fog(0xa9c6d8, 190, 1020);
  // Fog 在色调映射/编码之后才混合（r147），因此雾色要存成显示空间（sRGB）值。
  scene.fog.color.setHex(0xa9c6d8).convertLinearToSRGB();
  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mixRgb(a, b, t) {
    return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
  }
  // 三段插值：t<0.5 在 night→dusk 之间，否则 dusk→day
  function mix3(nightVal, duskVal, dayVal, t, mixFn) {
    const s = t < 0.5 ? [nightVal, duskVal, t * 2] : [duskVal, dayVal, (t - 0.5) * 2];
    return mixFn(s[0], s[1], s[2]);
  }
  function makeBackground(t = 1) {
    t = Math.max(0, Math.min(1, t));
    const c = document.createElement('canvas');
    c.width = 512; c.height = 512;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 512);
    const stops = SKY_STOPS;
    [0, 0.5, 1].forEach((pos, i) => {
      const col = mix3(
        hexToRgb(stops.night[i]), hexToRgb(stops.dusk[i]), hexToRgb(stops.day[i]), t, mixRgb,
      );
      grad.addColorStop(pos, col);
    });
    g.fillStyle = grad; g.fillRect(0, 0, 512, 512);
    const glow = g.createRadialGradient(256, 390, 10, 256, 390, 330);
    glow.addColorStop(0, t < 0.5 ? GLOW_STOPS.night : t < 0.85 ? GLOW_STOPS.dusk : GLOW_STOPS.day);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow; g.fillRect(0, 0, 512, 512);
    // 云层：只在黄昏/白天出现；固定种子，拖动日照滑杆时云形不会闪烁
    if (t > 0.42) {
      const cloudVis = Math.min(1, (t - 0.42) / 0.3);
      const warm = Math.max(0, 1 - Math.abs(t - 0.62) / 0.28);
      let cs = 1337;
      const crnd = () => { cs = (cs * 1664525 + 1013904223) >>> 0; return cs / 4294967296; };
      for (let i = 0; i < 20; i++) {
        const cx = crnd() * 560 - 24, cy = 22 + crnd() * 150;
        const rw = 36 + crnd() * 78, rh = 9 + crnd() * 18;
        const alpha = (0.028 + crnd() * 0.065) * cloudVis;
        const cg = g.createRadialGradient(cx, cy, 2, cx, cy, rw);
        const r = Math.round(255), gg = Math.round(255 - warm * 34), b = Math.round(255 - warm * 58);
        cg.addColorStop(0, `rgba(${r},${gg},${b},${alpha})`);
        cg.addColorStop(1, `rgba(${r},${gg},${b},0)`);
        g.save();
        g.translate(cx, cy); g.scale(1, rh / rw); g.translate(-cx, -cy);
        g.fillStyle = cg;
        g.beginPath(); g.arc(cx, cy, rw, 0, Math.PI * 2); g.fill();
        g.restore();
      }
    }
    const vig = g.createRadialGradient(256, 256, 150, 256, 256, 420);
    vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0,0,0,0.4)');
    g.fillStyle = vig; g.fillRect(0, 0, 512, 512);
    // 细微颗粒（固定种子，避免每次重绘都闪）
    let gs = 7331;
    const grnd = () => { gs = (gs * 1664525 + 1013904223) >>> 0; return gs / 4294967296; };
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(255,255,255,${0.015 + grnd() * 0.02})`;
      g.fillRect(grnd() * 512, grnd() * 512, 1, 1);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  // ------------------------------------------------------------
  // 底图纹理与基础几何
  // ------------------------------------------------------------
  let groundReady = false;
  let groundFailed = false;
  let sceneBuilt = false;

  const texLoader = new THREE.TextureLoader();
  // 为了支持直接双击 index.html（file://），底图以 data URL 形式内嵌在 assets/ground-data.js；
  // 通过 HTTP 部署时同样可用，ground.jpg 作为可替换的源文件保留。
  const groundURL = window.CAMPUS_GROUND_URL || 'assets/ground.jpg';
  const groundTex = texLoader.load(groundURL,
    () => { groundReady = true; liftGroundShadows(); maybeReveal(); },
    undefined,
    () => { groundFailed = true; maybeReveal(true); }
  );
  groundTex.encoding = THREE.sRGBEncoding;
  groundTex.anisotropy = maxAniso;
  groundTex.wrapS = THREE.ClampToEdgeWrapping;
  groundTex.wrapT = THREE.ClampToEdgeWrapping;
  groundTex.minFilter = THREE.LinearMipmapLinearFilter;
  groundTex.magFilter = THREE.LinearFilter;

  function makeBufferGeometry(positions, normals, uvs) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    if (normals) geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    if (uvs) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeBoundingSphere();
    return geo;
  }

  // 由轮廓生成朝上的三角面（返回在 (x,z) 平面中为顺时针的顶点下标，这样叉积朝上）
  function triangulateUp(ring) {
    const contour = ring.map((p) => new THREE.Vector2(p[0], p[1]));
    let faces;
    try { faces = THREE.ShapeUtils.triangulateShape(contour, []); }
    catch (err) { faces = []; }
    const out = [];
    for (const f of faces) {
      let a = ring[f[0]], b = ring[f[1]], c = ring[f[2]];
      const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - a[0], vz = c[1] - a[1];
      if (uz * vx - ux * vz < 0) { const t = b; b = c; c = t; }
      out.push([a, b, c]);
    }
    return out;
  }

  function buildUpFacesGeometry(ringsWithY, uvFn) {
    const pos = [], nor = [], uv = [];
    for (const item of ringsWithY) {
      const tris = triangulateUp(item.ring);
      for (const [a, b, c] of tris) {
        for (const p of [a, b, c]) {
          pos.push(p[0], item.y, p[1]);
          nor.push(0, 1, 0);
          if (uvFn) {
            const uv2 = uvFn(p[0], p[1]);
            uv.push(uv2[0], uv2[1]);
          } else {
            uv.push(0, 0);
          }
        }
      }
    }
    return makeBufferGeometry(pos, nor, uv.length ? uv : null);
  }

  // 由闭合轮廓生成竖向侧面（外法线），可选 UV
  function buildWallGeometry(parts, moduleW) {
    const pos = [], nor = [], uv = [];
    for (const part of parts) {
      const ring = part.footprint;
      const h = part.height;
      const vTop = Math.max(1, part.floors) / 2;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 1e-4) continue;
        const nx = dz / len, nz = -dx / len;
        const uMax = len / (moduleW * 2);
        const BL = [a[0], 0, a[1]], BR = [b[0], 0, b[1]];
        const TL = [a[0], h, a[1]], TR = [b[0], h, b[1]];
        const push = (p, u, v) => {
          pos.push(p[0], p[1], p[2]);
          nor.push(nx, 0, nz);
          uv.push(u, v);
        };
        // 三角形 1：BL, TL, TR
        push(BL, 0, 0); push(TL, 0, vTop); push(TR, uMax, vTop);
        // 三角形 2：BL, TR, BR
        push(BL, 0, 0); push(TR, uMax, vTop); push(BR, uMax, 0);
      }
    }
    return makeBufferGeometry(pos, nor, uv);
  }

  function buildPlinthGeometry(ring, depth) {
    const pos = [], nor = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      const nx = dz / len, nz = -dx / len;
      const A = [a[0], 0, a[1]], B = [b[0], 0, b[1]];
      const C = [b[0], -depth, b[1]], D = [a[0], -depth, a[1]];
      const push = (p) => { pos.push(p[0], p[1], p[2]); nor.push(nx, 0, nz); };
      // 注意：建筑外立面与底座的朝向在 (x,z) 约定下均为 [上A, 上B, 下B] / [上A, 下B, 下A]
      push(A); push(B); push(C);
      push(A); push(C); push(D);
    }
    return makeBufferGeometry(pos, nor, null);
  }

  // ------------------------------------------------------------
  // 立面材质（Canvas 生成：漫反射 + 夜景发光）
  // ------------------------------------------------------------
  const FLOOR_TILE = 2; // 一张立面贴图覆盖 2 层 × 2 开间
  const STYLE = {
    // 参考 2026-12-14 的实景截图与高德俯视图：校园多数教学/宿舍/食堂为白墙，不再使用红砖墙
    brick: { base: '#e5e1d7', plain: '#d8d4ca', moduleW: 4.0, roughness: 0.92, metalness: 0.0,
      win: { x: 0.2, y: 0.24, w: 0.6, h: 0.46 }, glass: ['#a3bdc8', '#3f5762'], frame: '#f2efe8', lit: 0.46, brick: true },
    tile: { base: '#dedad0', plain: '#d1cdc3', moduleW: 4.2, roughness: 0.9, metalness: 0.0,
      win: { x: 0.15, y: 0.24, w: 0.7, h: 0.47 }, glass: ['#aec4ce', '#3d535e'], frame: '#f3f0e8', lit: 0.5, seams: true },
    modern: { base: '#d6d9d5', plain: '#c8cbc7', moduleW: 4.5, roughness: 0.72, metalness: 0.02,
      win: { x: 0.06, y: 0.26, w: 0.88, h: 0.5 }, glass: ['#9cbac6', '#314853'], frame: '#4d5a60', lit: 0.55, panel: true },
    glass: { base: '#5f7b85', plain: '#4e6771', moduleW: 3.2, roughness: 0.38, metalness: 0.28,
      win: { x: 0.04, y: 0.12, w: 0.92, h: 0.74 }, glass: ['#7da7b4', '#2c4754'], frame: '#d7dfe1', lit: 0.48, curtain: true },
    dorm: { base: '#e9e6dd', plain: '#dcd8ce', moduleW: 3.8, roughness: 0.92, metalness: 0.0,
      win: { x: 0.2, y: 0.25, w: 0.6, h: 0.44 }, glass: ['#a9c0c7', '#3b4f58'], frame: '#f6f3ec', lit: 0.5, balcony: true },
    canteen: { base: '#e7e3da', plain: '#d9d5cb', moduleW: 4.4, roughness: 0.88, metalness: 0.0,
      win: { x: 0.12, y: 0.27, w: 0.76, h: 0.5 }, glass: ['#d8c9a8', '#5a5b51'], frame: '#f5efe2', lit: 0.64, warm: true },
    gym: { base: '#aeb3ad', plain: '#9a9f99', moduleW: 5.0, roughness: 0.85, metalness: 0.0,
      win: { x: 0.1, y: 0.18, w: 0.8, h: 0.56 }, glass: ['#92b0bb', '#324853'], frame: '#e4e2d9', lit: 0.5, tall: true }
    ,
    // 基础教学楼专用：白色竖向石材分格 + 细长窗（按参考航拍/效果图整理）
    jichu: { base: '#d6d5cf', plain: '#c9c8c1', moduleW: 4.2, roughness: 0.86, metalness: 0.01,
      win: { x: 0.22, y: 0.13, w: 0.42, h: 0.62 }, glass: ['#93aebd', '#2c414d'], frame: '#ecebe5', lit: 0.46, seams: true }
    ,
    // 西侧新机械楼、科技楼：按高德俯视图的实际外观采用白墙+成排窗
    white: { base: '#e6e3da', plain: '#d8d4ca', moduleW: 4.4, roughness: 0.82, metalness: 0.02,
      win: { x: 0.18, y: 0.25, w: 0.64, h: 0.48 }, glass: ['#a9c2cd', '#324b56'], frame: '#f2efe8', lit: 0.48, seams: true }
    ,
    // 18栋（新建学生公寓）：浅灰白石材/清水混凝土色塔楼 + 每跨中央通高深蓝玻璃带，参考实拍
    apt18: { base: '#d0cfc8', plain: '#c1c0b8', moduleW: 12.5, roughness: 0.84, metalness: 0.02,
      win: { x: 0.42, y: 0.06, w: 0.16, h: 0.88 }, glass: ['#9bb2b9', '#263a42'], frame: '#deddd7', lit: 0.3, strip: true }
    ,
    // 科技楼实拍：米白石材竖向壁柱 + 密集窄长窗带
    kejiLab: { base: '#d8cdb7', plain: '#cbbfa8', moduleW: 3.0, roughness: 0.84, metalness: 0.02,
      win: { x: 0.29, y: 0.07, w: 0.42, h: 0.86 }, glass: ['#92aeb9', '#243b47'], frame: '#e8dfcc', lit: 0.44, seams: true }
    ,
    // 第一教学楼实拍：米白墙面、水平带状大窗，入口在图片正面
    teach1: { base: '#d3c7af', plain: '#c5b9a0', moduleW: 3.3, roughness: 0.86, metalness: 0.01,
      win: { x: 0.05, y: 0.24, w: 0.9, h: 0.48 }, glass: ['#adc3cc', '#607983'], frame: '#ede5d4', lit: 0.5, seams: true, curtain: true }
    ,
    // 春晖楼实拍/视频：淡粉色墙面、水平带形窗，中央为三层高度的拱形镂空中庭
    chunhui: { base: '#ceb9b2', plain: '#bfa8a1', moduleW: 3.6, roughness: 0.87, metalness: 0.01,
      win: { x: 0.09, y: 0.26, w: 0.82, h: 0.45 }, glass: ['#b6c9cf', '#52656c'], frame: '#f4e8e5', lit: 0.5, seams: true, curtain: true }
  };

  function roundRectCanvas(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function makeFacade(styleName) {
    const cfg = STYLE[styleName] || STYLE.tile;
    const S = 256, half = S / 2;
    const RES = 2;
    const c = document.createElement('canvas'); c.width = c.height = S * RES;
    const g = c.getContext('2d');
    g.scale(RES, RES);
    const e = document.createElement('canvas'); e.width = e.height = S * RES;
    const ge = e.getContext('2d');
    ge.scale(RES, RES);
    g.fillStyle = cfg.base; g.fillRect(0, 0, S, S);
    ge.fillStyle = '#000'; ge.fillRect(0, 0, S, S);

    // 墙体细节
    if (cfg.brick) {
      g.strokeStyle = 'rgba(40,20,14,0.16)'; g.lineWidth = 1;
      for (let y = 0; y <= S; y += 12) {
        g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(S, y + 0.5); g.stroke();
        if ((y / 12) % 2 === 0) {
          for (let x = 0; x <= S; x += 34) { g.beginPath(); g.moveTo(x + 0.5, y); g.lineTo(x + 0.5, y + 12); g.stroke(); }
        } else {
          for (let x = 17; x <= S; x += 34) { g.beginPath(); g.moveTo(x + 0.5, y); g.lineTo(x + 0.5, y + 12); g.stroke(); }
        }
      }
    }
    if (cfg.seams) {
      g.strokeStyle = 'rgba(70,62,50,0.085)'; g.lineWidth = 1;
      for (let x = 0; x <= S; x += 32) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, S); g.stroke(); }
      for (let y = 0; y <= S; y += 64) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(S, y + 0.5); g.stroke(); }
    }
    if (cfg.panel) {
      g.strokeStyle = 'rgba(40,48,50,0.16)'; g.lineWidth = 1.5;
      for (let x = 0; x <= S; x += 64) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, S); g.stroke(); }
      for (let y = 0; y <= S; y += 128) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(S, y + 0.5); g.stroke(); }
    }
    // 整体竖向明暗变化
    const shadeG = g.createLinearGradient(0, 0, 0, S);
    shadeG.addColorStop(0, 'rgba(255,255,255,0.05)'); shadeG.addColorStop(0.5, 'rgba(0,0,0,0)'); shadeG.addColorStop(1, 'rgba(0,0,0,0.08)');
    g.fillStyle = shadeG; g.fillRect(0, 0, S, S);

    let seed = 1;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    // 石材/瓷砖颗粒与竖向雨痕，避免整面墙像纯色贴片
    for (let i = 0; i < 1300; i++) {
      const a = 0.018 + rnd() * 0.045;
      g.fillStyle = rnd() < 0.55 ? `rgba(255,255,255,${a})` : `rgba(48,42,34,${a})`;
      g.fillRect(rnd() * S, rnd() * S, 0.8 + rnd() * 1.4, 0.8 + rnd() * 1.8);
    }
    for (let i = 0; i < 22; i++) {
      const x = rnd() * S, y0 = rnd() * S * 0.6;
      const sg = g.createLinearGradient(0, y0, 0, S);
      sg.addColorStop(0, 'rgba(52,46,36,0.0)');
      sg.addColorStop(0.25, `rgba(52,46,36,${0.02 + rnd() * 0.035})`);
      sg.addColorStop(1, 'rgba(52,46,36,0.0)');
      g.fillStyle = sg; g.fillRect(x, y0, 0.8 + rnd() * 2.2, S - y0);
    }

    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 2; col++) {
        const ox = col * half, oy = row * half;
        const wx = ox + cfg.win.x * half, wy = oy + cfg.win.y * half;
        const ww = cfg.win.w * half, wh = cfg.win.h * half;
        // 窗框
        g.fillStyle = cfg.frame; g.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
        const lg = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
        lg.addColorStop(0, cfg.glass[0]); lg.addColorStop(0.55, cfg.glass[1]); lg.addColorStop(1, cfg.glass[0]);
        g.fillStyle = lg; g.fillRect(wx, wy, ww, wh);
        // 反射高光
        g.save(); g.beginPath(); g.rect(wx, wy, ww, wh); g.clip();
        g.strokeStyle = 'rgba(255,255,255,0.20)'; g.lineWidth = 5;
        g.beginPath(); g.moveTo(wx - ww * 0.2, wy + wh * 0.8); g.lineTo(wx + ww * 0.8, wy - wh * 0.25); g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = 2.5;
        g.beginPath(); g.moveTo(wx - ww * 0.1, wy + wh * 1.05); g.lineTo(wx + ww * 0.9, wy + wh * 0.0); g.stroke();
        g.restore();
        // 窗框高光、窗内百叶与窗台厚度
        g.fillStyle = 'rgba(255,255,255,0.20)'; g.fillRect(wx - 2, wy - 2.4, ww + 4, 1.2);
        g.fillStyle = 'rgba(0,0,0,0.20)'; g.fillRect(wx - 2, wy + wh + 1.6, ww + 4, 2.6);
        if (rnd() < 0.34) {
          const shadeH = wh * (0.14 + rnd() * 0.26);
          const bg = g.createLinearGradient(0, wy, 0, wy + shadeH);
          bg.addColorStop(0, 'rgba(231,221,203,0.52)'); bg.addColorStop(1, 'rgba(196,185,165,0.18)');
          g.fillStyle = bg; g.fillRect(wx + 1, wy + 1, ww - 2, shadeH);
        }
        // 窗棂
        g.strokeStyle = cfg.curtain ? 'rgba(226,234,236,0.55)' : cfg.frame;
        g.lineWidth = cfg.curtain ? 2 : 1.6;
        if (cfg.curtain) {
          g.beginPath(); g.moveTo(wx + ww / 2, wy); g.lineTo(wx + ww / 2, wy + wh); g.stroke();
          g.beginPath(); g.moveTo(wx, wy + wh * 0.52); g.lineTo(wx + ww, wy + wh * 0.52); g.stroke();
        } else if (cfg.tall) {
          g.beginPath(); g.moveTo(wx + ww / 2, wy); g.lineTo(wx + ww / 2, wy + wh); g.stroke();
          g.beginPath(); g.moveTo(wx, wy + wh * 0.36); g.lineTo(wx + ww, wy + wh * 0.36); g.stroke();
        } else {
          g.beginPath(); g.moveTo(wx + ww / 2, wy); g.lineTo(wx + ww / 2, wy + wh); g.stroke();
        }
        // 窗台/阴影
        g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(wx - 3, wy + wh + 2, ww + 6, 2);
        // 阳台/楼板线
        if (cfg.balcony) {
          g.fillStyle = 'rgba(245,239,228,0.32)'; g.fillRect(ox + 4, oy + half - 12, half - 8, 5);
          g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(ox + 4, oy + half - 7, half - 8, 2);
        } else {
          g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(ox, oy + half - 3, half, 2);
        }

        // 夜景发光窗
        if (rnd() < cfg.lit) {
          const bright = 0.72 + rnd() * 0.28;
          const eg = ge.createLinearGradient(wx, wy, wx + ww, wy + wh);
          eg.addColorStop(0, `rgba(255,231,183,${bright})`);
          eg.addColorStop(1, `rgba(236,178,98,${bright * 0.92})`);
          ge.fillStyle = eg; ge.fillRect(wx, wy, ww, wh);
          ge.strokeStyle = 'rgba(30,22,12,0.85)'; ge.lineWidth = cfg.curtain ? 2.4 : 1.8;
          if (cfg.curtain) {
            ge.beginPath(); ge.moveTo(wx + ww / 2, wy); ge.lineTo(wx + ww / 2, wy + wh); ge.stroke();
            ge.beginPath(); ge.moveTo(wx, wy + wh * 0.52); ge.lineTo(wx + ww, wy + wh * 0.52); ge.stroke();
          } else {
            ge.beginPath(); ge.moveTo(wx + ww / 2, wy); ge.lineTo(wx + ww / 2, wy + wh); ge.stroke();
          }
          // 室内暗部
          ge.fillStyle = 'rgba(15,10,5,0.25)';
          ge.fillRect(wx, wy + wh * 0.78, ww, wh * 0.22);
        }
      }
      // 层间线
      g.fillStyle = 'rgba(0,0,0,0.10)'; g.fillRect(0, row * half + half - 2, S, 2);
    }

    if (cfg.strip) {
      // 18栋：整跨石材墙面 + 中央通高深色玻璃槽；一个纹理单元对应一个开间
      g.fillStyle = cfg.base; g.fillRect(0, 0, S, S);
      ge.fillStyle = '#000'; ge.fillRect(0, 0, S, S);
      g.strokeStyle = 'rgba(75,76,74,0.22)'; g.lineWidth = 1.2;
      for (let x = 0; x <= S; x += S / 6) {
        g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, S); g.stroke();
      }
      for (let y = 0; y <= S; y += S / 4) {
        g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(S, y + 0.5); g.stroke();
      }
      const sw = S * 0.16, sx = (S - sw) / 2;
      g.fillStyle = cfg.frame; g.fillRect(sx - 3, 0, sw + 6, S);
      const vg = g.createLinearGradient(sx, 0, sx + sw, 0);
      vg.addColorStop(0, '#122731'); vg.addColorStop(0.42, '#557b8d'); vg.addColorStop(0.6, '#274555'); vg.addColorStop(1, '#10242f');
      g.fillStyle = vg; g.fillRect(sx, 0, sw, S);
      g.strokeStyle = 'rgba(214,224,224,0.45)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(sx + sw / 2, 0); g.lineTo(sx + sw / 2, S); g.stroke();
      g.strokeStyle = 'rgba(224,231,229,0.36)'; g.lineWidth = 2;
      for (let y = 0; y <= S; y += S / 4) {
        g.beginPath(); g.moveTo(sx, y + 0.5); g.lineTo(sx + sw, y + 0.5); g.stroke();
      }
      // 夜景：玻璃槽内少量亮窗
      for (let y = 0; y < S; y += S / 4) {
        if (rnd() < cfg.lit) {
          ge.fillStyle = `rgba(255,225,172,${0.45 + rnd() * 0.35})`;
          ge.fillRect(sx + 2, y + 4, sw - 4, S / 4 - 8);
          ge.strokeStyle = 'rgba(24,18,12,0.8)'; ge.lineWidth = 2;
          ge.beginPath(); ge.moveTo(sx + sw / 2, y + 4); ge.lineTo(sx + sw / 2, y + S / 4 - 4); ge.stroke();
        }
      }
    }

    const map = new THREE.CanvasTexture(c);
    map.encoding = THREE.sRGBEncoding;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = maxAniso;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    const emissiveMap = new THREE.CanvasTexture(e);
    emissiveMap.encoding = THREE.sRGBEncoding;
    emissiveMap.wrapS = emissiveMap.wrapT = THREE.RepeatWrapping;
    emissiveMap.anisotropy = maxAniso;
    return { map, emissiveMap };
  }

  // 基础教学楼：白色竖向壁柱、三列细长窗、蓝灰玻璃
  function makeJichuFacade() {
    const S = 256, cell = S / 2;
    const RES = 2;
    const c = document.createElement('canvas'); c.width = c.height = S * RES;
    const g = c.getContext('2d');
    g.scale(RES, RES);
    const e = document.createElement('canvas'); e.width = e.height = S * RES;
    const ge = e.getContext('2d');
    ge.scale(RES, RES);
    g.fillStyle = '#d9d4c7'; g.fillRect(0, 0, S, S);
    ge.fillStyle = '#000'; ge.fillRect(0, 0, S, S);
    // 石材墙面的细微明暗
    const shade = g.createLinearGradient(0, 0, 0, S);
    shade.addColorStop(0, 'rgba(255,255,255,0.12)'); shade.addColorStop(0.5, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,0.10)');
    g.fillStyle = shade; g.fillRect(0, 0, S, S);
    let seed = 11;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    for (let i = 0; i < 1100; i++) {
      const a = 0.02 + rnd() * 0.04;
      g.fillStyle = rnd() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(64,56,44,${a})`;
      g.fillRect(rnd() * S, rnd() * S, 0.8 + rnd() * 1.2, 0.8 + rnd() * 1.6);
    }
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 2; col++) {
        const ox = col * cell, oy = row * cell;
        // 每个开间三列细长窗，窗间为白色壁柱
        const bays = 3, bayW = cell / bays;
        for (let k = 0; k < bays; k++) {
          const bx = ox + k * bayW;
          g.fillStyle = 'rgba(255,255,255,0.26)'; g.fillRect(bx + 1, oy, 3, cell);
          g.fillStyle = 'rgba(60,54,44,0.12)'; g.fillRect(bx + bayW - 4, oy, 3, cell);
          const ww = bayW * 0.30, wx = bx + (bayW - ww) / 2;
          const wh = cell * 0.62, wy = oy + cell * 0.20;
          g.fillStyle = '#f1ede3'; g.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
          const lg = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
          lg.addColorStop(0, '#b7cbd2'); lg.addColorStop(0.52, '#5b737d'); lg.addColorStop(1, '#a6bdc5');
          g.fillStyle = lg; g.fillRect(wx, wy, ww, wh);
          g.save(); g.beginPath(); g.rect(wx, wy, ww, wh); g.clip();
          g.strokeStyle = 'rgba(255,255,255,0.20)'; g.lineWidth = 3;
          g.beginPath(); g.moveTo(wx - ww * 0.3, wy + wh * 0.85); g.lineTo(wx + ww * 0.9, wy - wh * 0.15); g.stroke();
          g.restore();
          // 横向窗棂
          g.strokeStyle = 'rgba(240,237,229,0.62)'; g.lineWidth = 1;
          for (const f of [1 / 3, 2 / 3]) {
            g.beginPath(); g.moveTo(wx, wy + wh * f); g.lineTo(wx + ww, wy + wh * f); g.stroke();
          }
          g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(wx - 2, wy + wh + 2, ww + 4, 2);
          // 夜景：逐窗随机点亮
          if (rnd() < 0.46) {
            const bright = 0.65 + rnd() * 0.3;
            const eg = ge.createLinearGradient(wx, wy, wx, wy + wh);
            eg.addColorStop(0, `rgba(255,233,188,${bright})`);
            eg.addColorStop(1, `rgba(230,172,95,${bright * 0.9})`);
            ge.fillStyle = eg; ge.fillRect(wx, wy, ww, wh);
            ge.strokeStyle = 'rgba(35,24,12,0.8)'; ge.lineWidth = 1.5;
            for (const f of [1 / 3, 2 / 3]) {
              ge.beginPath(); ge.moveTo(wx, wy + wh * f); ge.lineTo(wx + ww, wy + wh * f); ge.stroke();
            }
          }
        }
        // 楼层腰线/窗下墙
        g.fillStyle = 'rgba(80,72,58,0.12)'; g.fillRect(ox, oy + cell - 4, cell, 4);
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(ox, oy, cell, 3);
      }
    }
    // 竖向壁柱整体阴影（每 128 px 一个开间边界）
    g.fillStyle = 'rgba(255,255,255,0.10)';
    for (let x = 0; x <= S; x += 128) g.fillRect(x, 0, 6, S);
    g.fillStyle = 'rgba(50,45,36,0.10)';
    for (let x = 120; x < S; x += 128) g.fillRect(x, 0, 4, S);

    const map = new THREE.CanvasTexture(c);
    map.encoding = THREE.sRGBEncoding;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = maxAniso;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    const emissiveMap = new THREE.CanvasTexture(e);
    emissiveMap.encoding = THREE.sRGBEncoding;
    emissiveMap.wrapS = emissiveMap.wrapT = THREE.RepeatWrapping;
    emissiveMap.anisotropy = maxAniso;
    return { map, emissiveMap };
  }

  function makeRoofTileTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    g.scale(2, 2);
    g.fillStyle = '#495257'; g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 16) {
      g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, y, 128, 2);
      g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(0, y + 2, 128, 2);
      const off = (y / 16) % 2 ? 16 : 0;
      for (let x = off; x < 128; x += 32) {
        g.fillStyle = 'rgba(0,0,0,0.14)'; g.fillRect(x, y + 2, 1.5, 14);
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  }

  function makeFlatRoofTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const g = c.getContext('2d');
    g.scale(2, 2);
    g.fillStyle = '#c9c9c1'; g.fillRect(0, 0, 256, 256);
    // 轻微混凝土颗粒
    for (let i = 0; i < 1800; i++) {
      const a = 0.02 + Math.random() * 0.04;
      g.fillStyle = Math.random() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(70,72,68,${a})`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 1.5, 1.5);
    }
    // 分格缝与屋面分块
    g.strokeStyle = 'rgba(90,94,88,0.28)'; g.lineWidth = 1;
    for (let x = 0; x <= 256; x += 64) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, 256); g.stroke(); }
    for (let y = 0; y <= 256; y += 64) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(256, y + 0.5); g.stroke(); }
    // 排水沟/女儿墙附近较暗的边带
    g.fillStyle = 'rgba(80,84,78,0.12)';
    g.fillRect(0, 0, 256, 8); g.fillRect(0, 248, 256, 8);
    g.fillRect(0, 0, 8, 256); g.fillRect(248, 0, 8, 256);
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  }

  const facadeTextures = {};
  const wallMats = {};
  const plainMats = {};
  for (const styleName of Object.keys(STYLE)) {
    const cfg = STYLE[styleName];
    const tex = styleName === 'jichu' ? makeJichuFacade() : makeFacade(styleName);
    facadeTextures[styleName] = tex;
    wallMats[styleName] = new THREE.MeshStandardMaterial({
      map: tex.map, emissiveMap: tex.emissiveMap, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0,
      bumpMap: tex.map, bumpScale: 0.032,
      roughness: cfg.roughness, metalness: cfg.metalness
    });
    plainMats[styleName] = new THREE.MeshStandardMaterial({
      color: new THREE.Color(cfg.plain), roughness: 0.9, metalness: 0.0, side: THREE.DoubleSide
    });
  }
  // 卫星影像作为“烘焙贴图”直接显示：不做 PBR 光照，保留真实色彩；
  // 建筑/树木的阴影交给地面上的 ShadowMaterial 接收。
  const roofMat = new THREE.MeshBasicMaterial({ map: groundTex, toneMapped: false });
  // 地面单独使用一份可调色的底图材质，提亮整体并避免楼顶一起偏色
  const groundMat = new THREE.MeshBasicMaterial({ map: groundTex, color: 0xf4f2ea, toneMapped: false });
  let groundLiftApplied = false;
  // 卫星底图本身带有建筑日照投影：用 gamma/亮度滤镜把暗部整体抬起，
  // 让地面和屋顶不被“烘焙阴影”压暗，同时保留航拍影像的纹理。
  function liftGroundShadows() {
    if (groundLiftApplied || !groundTex.image) return;
    const img = groundTex.image;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    try {
      const c = document.createElement('canvas'); c.width = iw; c.height = ih;
      const g = c.getContext('2d');
      g.filter = 'brightness(1.14) contrast(0.98) saturate(0.94)';
      g.drawImage(img, 0, 0);
      const lifted = new THREE.CanvasTexture(c);
      lifted.encoding = THREE.sRGBEncoding;
      lifted.anisotropy = maxAniso;
      lifted.wrapS = THREE.ClampToEdgeWrapping;
      lifted.wrapT = THREE.ClampToEdgeWrapping;
      lifted.minFilter = THREE.LinearMipmapLinearFilter;
      lifted.magFilter = THREE.LinearFilter;
      groundMat.map = lifted; groundMat.needsUpdate = true;
      roofMat.map = lifted; roofMat.needsUpdate = true;
      groundLiftApplied = true;
    } catch (err) { /* canvas filters unavailable: keep original texture */ }
  }
  const roofTileMat = new THREE.MeshStandardMaterial({
    map: makeRoofTileTexture(), roughness: 0.86, metalness: 0.05, side: THREE.DoubleSide, color: 0xc9ced2,
    bumpMap: makeRoofTileTexture(), bumpScale: 0.035
  });
  const flatRoofMat = new THREE.MeshStandardMaterial({
    map: makeFlatRoofTexture(), roughness: 0.9, metalness: 0.02,
    bumpMap: makeFlatRoofTexture(), bumpScale: 0.025
  });
  const parapetMat = new THREE.MeshStandardMaterial({ color: 0x9b9d96, roughness: 0.84, metalness: 0.04 });

  // ------------------------------------------------------------
  // 地面、底座、桌面
  // ------------------------------------------------------------
  const groundGeo = buildUpFacesGeometry([{ ring: BOUNDARY, y: 0 }], (x, z) => [uOf(x), vOf(z)]);
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.name = 'campus-ground';
  scene.add(groundMesh);

  // 近景地面微颗粒层：打破卫星底图放大后的模糊和塑料感
  const groundDetailMat = (function () {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const g = c.getContext('2d');
    let seed = 20261215;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    // 中频草丛团块：先铺一层 4–16px 的明暗斑，让草地有近景层次
    for (let i = 0; i < 520; i++) {
      const x = rnd() * 512, y = rnd() * 512, r = 3 + rnd() * 11;
      const light = rnd() < 0.46;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, light ? `rgba(214,230,196,${0.07 + rnd() * 0.07})` : `rgba(16,30,15,${0.07 + rnd() * 0.08})`);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // 高频细碎颗粒：草叶/砂砾质感
    for (let i = 0; i < 22000; i++) {
      const light = rnd() < 0.48;
      const a = 0.045 + rnd() * 0.11;
      g.fillStyle = light ? `rgba(228,236,214,${a})` : `rgba(12,24,12,${a})`;
      const s = 0.6 + rnd() * 1.8;
      g.fillRect(rnd() * 512, rnd() * 512, s, s * (0.6 + rnd()));
    }
    for (let i = 0; i < 90; i++) {
      const x = rnd() * 512, y = rnd() * 512, r = 12 + rnd() * 34;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      const light = rnd() < 0.5;
      rg.addColorStop(0, light ? 'rgba(220,232,204,0.09)' : 'rgba(20,33,19,0.10)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(64, 40);
    t.anisotropy = maxAniso;
    t.encoding = THREE.sRGBEncoding;
    return new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.68, depthWrite: false, toneMapped: false });
  })();
  const groundDetailMesh = new THREE.Mesh(groundGeo, groundDetailMat);
  groundDetailMesh.position.y = 0.022;
  groundDetailMesh.renderOrder = 1;
  groundDetailMesh.name = 'ground-detail';
  scene.add(groundDetailMesh);

  // 建筑周边硬质铺装：每栋楼生成一圈浅色石材散水/铺装，压住地面与墙脚的接缝
  const groundDecor = new THREE.Group();
  groundDecor.name = 'ground-decor';
  scene.add(groundDecor);
  (function buildBuildingAprons() {
    const sc = document.createElement('canvas'); sc.width = sc.height = 256;
    const sg = sc.getContext('2d');
    sg.fillStyle = '#c9c2b2'; sg.fillRect(0, 0, 256, 256);
    let seed = 37;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let row = 0; row < 16; row++) {
      const off = (row % 2) * 16;
      for (let col = -1; col < 9; col++) {
        const v = 187 + Math.floor(rnd() * 23);
        sg.fillStyle = `rgb(${v},${v - 7},${v - 19})`;
        sg.fillRect(col * 32 + off + 1, row * 16 + 1, 30, 14);
      }
    }
    sg.strokeStyle = 'rgba(96,88,72,0.2)'; sg.lineWidth = 1;
    for (let y = 0; y <= 256; y += 16) { sg.beginPath(); sg.moveTo(0, y + 0.5); sg.lineTo(256, y + 0.5); sg.stroke(); }
    const tex = new THREE.CanvasTexture(sc);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = maxAniso;
    const apronRings = [], curbRings = [];
    const expand = (ring, pad) => {
      const e = bboxOfRing(ring);
      const cx = (e.minX + e.maxX) / 2, cz = (e.minZ + e.maxZ) / 2;
      const sx = 1 + (pad * 2) / Math.max(1, e.w), sz = 1 + (pad * 2) / Math.max(1, e.d);
      return ring.map((p) => [cx + (p[0] - cx) * sx, cz + (p[1] - cz) * sz]);
    };
    for (const b of buildings) {
      if (b.id === 'chunhui') continue;
      for (const part of b.parts) {
        apronRings.push({ ring: expand(part.footprint, 2.0), y: 0.038 });
        curbRings.push({ ring: expand(part.footprint, 2.45), y: 0.031 });
      }
    }
    if (!apronRings.length) return;
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x8e918b, roughness: 0.94 });
    const curbMesh = new THREE.Mesh(buildUpFacesGeometry(curbRings, null), curbMat);
    const apronMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0.0 });
    const apronMesh = new THREE.Mesh(
      buildUpFacesGeometry(apronRings, (x, z) => [x / 5.5, z / 5.5]),
      apronMat
    );
    curbMesh.receiveShadow = true; apronMesh.receiveShadow = true;
    groundDecor.add(curbMesh, apronMesh);
  })();

  const groundShadowMat = new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.52, transparent: true, depthWrite: false });
  const groundShadowMesh = new THREE.Mesh(groundGeo, groundShadowMat);
  groundShadowMesh.position.y = 0.08;
  groundShadowMesh.receiveShadow = true;
  groundShadowMesh.renderOrder = 1;
  groundShadowMesh.visible = false;
  groundShadowMesh.name = 'ground-shadow-receiver';
  scene.add(groundShadowMesh);

  const plinthMat = new THREE.MeshStandardMaterial({ color: 0x10191b, roughness: 0.82, metalness: 0.0 });
  const plinthGeo = buildPlinthGeometry(BOUNDARY, SLAB_DEPTH);
  const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
  plinthMesh.receiveShadow = true;
  plinthMesh.castShadow = true;
  scene.add(plinthMesh);

  // 底座边缘细线（提升轮廓可读性）
  const edgePts = BOUNDARY.map((p) => new THREE.Vector3(p[0], 0.25, p[1]));
  const edgeLoop = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(edgePts),
    new THREE.LineBasicMaterial({ color: 0xb7a88d, transparent: true, opacity: 0.32, depthTest: true })
  );
  scene.add(edgeLoop);

  // 卫星实景模式：使用整幅底图（比核心底座范围更大），边缘渐隐，作为“看实景”的平面影像
  function makeAerialFadeTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
    const f = 34;
    let gr = g.createLinearGradient(0, 0, 0, f);
    gr.addColorStop(0, '#000'); gr.addColorStop(1, '#fff'); g.fillStyle = gr; g.fillRect(0, 0, 256, f);
    gr = g.createLinearGradient(0, 256, 0, 256 - f);
    gr.addColorStop(0, '#000'); gr.addColorStop(1, '#fff'); g.fillStyle = gr; g.fillRect(0, 256 - f, 256, f);
    gr = g.createLinearGradient(0, 0, f, 0);
    gr.addColorStop(0, '#000'); gr.addColorStop(1, '#fff'); g.fillStyle = gr; g.fillRect(0, 0, f, 256);
    gr = g.createLinearGradient(256, 0, 256 - f, 0);
    gr.addColorStop(0, '#000'); gr.addColorStop(1, '#fff'); g.fillStyle = gr; g.fillRect(256 - f, 0, f, 256);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  }
  const aerialRing = ringCCW([
    [TEXB.minX, TEXB.minZ], [TEXB.maxX, TEXB.minZ],
    [TEXB.maxX, TEXB.maxZ], [TEXB.minX, TEXB.maxZ]
  ]);
  const aerialGeo = buildUpFacesGeometry([{ ring: aerialRing, y: 0 }], (x, z) => [uOf(x), vOf(z)]);
  const aerialMat = new THREE.MeshBasicMaterial({
    map: groundTex, alphaMap: makeAerialFadeTexture(), transparent: true, alphaTest: 0.01,
    depthWrite: false, toneMapped: false
  });
  const aerialMesh = new THREE.Mesh(aerialGeo, aerialMat);
  aerialMesh.name = 'satellite-aerial';
  aerialMesh.position.y = 0.12;
  aerialMesh.visible = false;
  scene.add(aerialMesh);

  // ------------------------------------------------------------
  // 校园道路：OSM 道路中心线 → 路面带 + 中心线
  // ------------------------------------------------------------
  const roadGroup = new THREE.Group();
  roadGroup.name = 'campus-roads';
  scene.add(roadGroup);
  if (false) (function buildRoadsLegacy() {
    const list = DATA.roads || [];
    if (!list.length) return;
    const widths = {
      motorway: 16, trunk: 14, trunk_link: 7, primary: 12, primary_link: 7,
      secondary: 10, secondary_link: 6, tertiary: 8, tertiary_link: 5,
      residential: 6, unclassified: 6, living_street: 5, service: 4.2,
      pedestrian: 4, footway: 2.2, path: 2, cycleway: 2.4, steps: 1.8
    };
    const isPathType = (h) => ['pedestrian', 'footway', 'path', 'cycleway', 'steps'].includes(h);
    const roadPos = [], roadIdx = [], pathPos = [], pathIdx = [], linePos = [];
    const addRibbon = (points, width, pos, idx, y) => {
      const half = width / 2;
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (len < 0.05) continue;
        const nx = -dz / len * half, nz = dx / len * half;
        const base = pos.length / 3;
        pos.push(
          a[0] + nx, y, a[1] + nz,
          a[0] - nx, y, a[1] - nz,
          b[0] + nx, y, b[1] + nz,
          b[0] - nx, y, b[1] - nz
        );
        idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    };
    for (const r of list) {
      const h = r.highway || '';
      const w = widths[h] || 4.2;
      const path = isPathType(h);
      addRibbon(r.points, w, path ? pathPos : roadPos, path ? pathIdx : roadIdx, path ? 0.16 : 0.19);
      for (let i = 0; i < r.points.length - 1; i++) {
        const a = r.points[i], b = r.points[i + 1];
        linePos.push(a[0], 0.39, a[1], b[0], 0.39, b[1]);
      }
    }
    const makeRibbonMesh = (pos, idx, mat) => {
      if (!pos.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      const normals = new Float32Array(pos.length);
      for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
      geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      roadGroup.add(mesh);
    };
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x7e827d, roughness: 0.96, metalness: 0.0, transparent: true, opacity: 0.82, side: THREE.DoubleSide
    });
    const pathMat = new THREE.MeshStandardMaterial({
      color: 0xb9b3a4, roughness: 0.98, metalness: 0.0, transparent: true, opacity: 0.66, side: THREE.DoubleSide
    });
    makeRibbonMesh(roadPos, roadIdx, roadMat);
    makeRibbonMesh(pathPos, pathIdx, pathMat);
    if (linePos.length) {
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
      const lines = new THREE.LineSegments(
        lineGeo,
        new THREE.LineBasicMaterial({ color: 0xf6f2e6, transparent: true, opacity: 0.4, depthWrite: false })
      );
      lines.renderOrder = 2;
      roadGroup.add(lines);
    }
  })();

  // ------------------------------------------------------------
  // 校园道路 2.0：沥青路面、路缘石、人行道、草带、标线与路灯
  // ------------------------------------------------------------
  (function buildRoads() {
    const list = DATA.roads || [];
    if (!list.length) return;
    const widths = {
      motorway: 16, trunk: 14, trunk_link: 7, primary: 12, primary_link: 7,
      secondary: 10, secondary_link: 6, tertiary: 8, tertiary_link: 5,
      residential: 6, unclassified: 6, living_street: 5, service: 4.2,
      pedestrian: 4, footway: 2.2, path: 2, cycleway: 2.4, steps: 1.8
    };
    const isPathType = (h) => ['pedestrian', 'footway', 'path', 'cycleway', 'steps'].includes(h);
    const pathTypes = new Set(['pedestrian', 'footway', 'path', 'cycleway', 'steps']);
    const laneTypes = new Set(['residential', 'living_street', 'secondary', 'tertiary', 'trunk', 'service']);
    const lampTypes = new Set(['residential', 'living_street', 'secondary', 'tertiary']);

    let seed = 20260815;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const makeTex = (draw, size = 256) => {
      const c = document.createElement('canvas'); c.width = c.height = size;
      const g = c.getContext('2d'); draw(g, size);
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.encoding = THREE.sRGBEncoding;
      t.anisotropy = 8;
      return t;
    };
    const asphaltTex = makeTex((g, s) => {
      g.fillStyle = '#727772'; g.fillRect(0, 0, s, s);
      for (let i = 0; i < 3600; i++) {
        const v = rnd();
        g.fillStyle = v > 0.5
          ? `rgba(210,214,208,${0.025 + rnd() * 0.07})`
          : `rgba(8,12,12,${0.04 + rnd() * 0.09})`;
        const r = 0.4 + rnd() * 1.6;
        g.fillRect(rnd() * s, rnd() * s, r, r);
      }
      g.strokeStyle = 'rgba(22,25,24,0.18)'; g.lineWidth = 0.8;
      for (let k = 0; k < 9; k++) {
        g.beginPath();
        let x = rnd() * s, y = rnd() * s;
        g.moveTo(x, y);
        for (let j = 0; j < 5; j++) { x += (rnd() - 0.5) * 36; y += 8 + rnd() * 22; g.lineTo(x, y); }
        g.stroke();
      }
    });
    const paverTex = makeTex((g, s) => {
      g.fillStyle = '#b9b1a1'; g.fillRect(0, 0, s, s);
      const bw = 32, bh = 16;
      for (let row = 0; row < s / bh; row++) {
        const offset = (row % 2) * (bw / 2);
        for (let col = -1; col < s / bw + 1; col++) {
          const x = col * bw + offset, y = row * bh;
          const shade = 176 + Math.floor(rnd() * 24);
          g.fillStyle = `rgb(${shade},${shade - 7},${shade - 19})`;
          g.fillRect(x + 1, y + 1, bw - 2, bh - 2);
        }
      }
      g.strokeStyle = 'rgba(93,84,70,0.22)'; g.lineWidth = 1;
      for (let y = 0; y < s; y += bh) { g.beginPath(); g.moveTo(0, y); g.lineTo(s, y); g.stroke(); }
    });
    const pathTex = makeTex((g, s) => {
      g.fillStyle = '#c6bca8'; g.fillRect(0, 0, s, s);
      const bs = 24;
      for (let row = 0; row < s / bs; row++) {
        const off = (row % 2) * bs / 2;
        for (let col = -1; col < s / bs + 1; col++) {
          const x = col * bs + off, y = row * bs;
          const v = 196 + Math.floor(rnd() * 20);
          g.fillStyle = `rgb(${v},${v - 8},${v - 22})`;
          g.fillRect(x + 1, y + 1, bs - 2, bs - 2);
        }
      }
      g.strokeStyle = 'rgba(113,102,83,0.18)'; g.lineWidth = 1;
      for (let y = 0; y < s; y += bs) { g.beginPath(); g.moveTo(0, y); g.lineTo(s, y); g.stroke(); }
    });
    const grassTex = makeTex((g, s) => {
      g.fillStyle = '#48583b'; g.fillRect(0, 0, s, s);
      for (let i = 0; i < 2800; i++) {
        const v = rnd();
        g.fillStyle = v > 0.55 ? `rgba(126,147,88,${0.04 + rnd() * 0.09})` : `rgba(20,35,18,${0.05 + rnd() * 0.10})`;
        g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 3, 1 + rnd() * 2);
      }
    });
    const roadMat = new THREE.MeshStandardMaterial({ map: asphaltTex, color: 0xffffff, roughness: 0.96, metalness: 0.0, side: THREE.DoubleSide });
    const sidewalkMat = new THREE.MeshStandardMaterial({ map: paverTex, color: 0xf2ede1, roughness: 0.94, metalness: 0.0, side: THREE.DoubleSide });
    const pathMat = new THREE.MeshStandardMaterial({ map: pathTex, color: 0xfff8e9, roughness: 0.96, metalness: 0.0, side: THREE.DoubleSide });
    const curbMat = new THREE.MeshStandardMaterial({ color: 0xc9c4b6, roughness: 0.9, metalness: 0.0, side: THREE.DoubleSide });
    const edgeMat = new THREE.MeshStandardMaterial({ color: 0x8d887b, roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide });
    const vergeMat = new THREE.MeshStandardMaterial({ map: grassTex, color: 0xbfc7ad, roughness: 1.0, metalness: 0.0, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide });
    const markMat = new THREE.MeshBasicMaterial({ color: 0xf6f0df, transparent: true, opacity: 0.88, depthWrite: false, side: THREE.DoubleSide });
    const makeArr = () => ({ pos: [], uv: [], idx: [] });
    const A = { verge: makeArr(), sidewalk: makeArr(), curb: makeArr(), road: makeArr(), pathEdge: makeArr(), path: makeArr(), marks: makeArr() };
    const quad = (arr, p0, p1, p2, p3, u0, u1, v0, v1) => {
      const base = arr.pos.length / 3;
      arr.pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]);
      arr.uv.push(u0, v0, u1, v0, u0, v1, u1, v1);
      arr.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    };
    const addRibbon = (points, width, arr, y, opts = {}) => {
      const { uvScale = 4, offset = 0 } = opts;
      const half = width / 2;
      let acc = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (len < 0.04) continue;
        const nx = -dz / len, nz = dx / len;
        const ax = a[0] + nx * offset, az = a[1] + nz * offset;
        const bx = b[0] + nx * offset, bz = b[1] + nz * offset;
        quad(arr,
          [ax + nx * half, y, az + nz * half],
          [ax - nx * half, y, az - nz * half],
          [bx + nx * half, y, bz + nz * half],
          [bx - nx * half, y, bz - nz * half],
          0, 1, acc / uvScale, (acc + len) / uvScale);
        acc += len;
      }
    };
    const addCross = (p, dir, w) => {
      const nx = -dir[1], nz = dir[0];
      const halfAcross = Math.max(1.3, w / 2 - 0.55);
      for (let k = 0; k < 4; k++) {
        const d = 0.9 + k * 0.82;
        const cx = p[0] + dir[0] * d, cz = p[1] + dir[1] * d;
        const h = 0.22;
        const corners = [
          [cx - nx * halfAcross - dir[0] * h, 0.158, cz - nz * halfAcross - dir[1] * h],
          [cx + nx * halfAcross - dir[0] * h, 0.158, cz + nz * halfAcross - dir[1] * h],
          [cx + nx * halfAcross + dir[0] * h, 0.158, cz + nz * halfAcross + dir[1] * h],
          [cx - nx * halfAcross + dir[0] * h, 0.158, cz - nz * halfAcross + dir[1] * h]
        ];
        const base = A.marks.pos.length / 3;
        A.marks.pos.push(...corners.flat());
        A.marks.uv.push(0, 0, 1, 0, 0, 1, 1, 1);
        A.marks.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    };
    const crossNodes = [];
    for (const r of list) {
      const h = r.highway || '';
      const w = widths[h] || 4.2;
      const pts = r.points;
      if (!pts || pts.length < 2) continue;
      if (pathTypes.has(h)) {
        addRibbon(pts, w + 0.75, A.pathEdge, 0.085, { uvScale: 2 });
        addRibbon(pts, w, A.path, 0.105, { uvScale: 2.4 });
        continue;
      }
      if (laneTypes.has(h)) {
        addRibbon(pts, w + 6.4, A.verge, 0.045, { uvScale: 6 });
        addRibbon(pts, w + 3.0, A.sidewalk, 0.078, { uvScale: 2.8 });
      }
      addRibbon(pts, w + 0.62, A.curb, 0.098);
      addRibbon(pts, w, A.road, 0.118, { uvScale: 4 });
      const longEnough = pts.reduce((s, p, i) => i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0, 0) > 15;
      if (longEnough && w >= 5.0 && h !== 'trunk_link' && h !== 'service') {
        for (const side of [-1, 1]) addRibbon(pts, 0.1, A.marks, 0.142, { offset: side * (w / 2 - 0.38), uvScale: 1 });
        // 中心虚线
        const dash = 2.5, gap = 3.5, cycle = dash + gap;
        let acc = 0;
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i], b = pts[i + 1];
          const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
          if (len < 0.05) continue;
          const ux = dx / len, uz = dz / len;
          let d = Math.floor(acc / cycle) * cycle;
          while (d < acc + len) {
            const s0 = Math.max(d, acc), s1 = Math.min(d + dash, acc + len);
            if (s1 - s0 > 0.15) {
              const t0 = (s0 - acc) / len, t1 = (s1 - acc) / len;
              const p0 = [a[0] + dx * t0, 0.143, a[1] + dz * t0];
              const p1 = [a[0] + dx * t1, 0.143, a[1] + dz * t1];
              const nx = -uz * 0.075, nz = ux * 0.075;
              quad(A.marks,
                [p0[0] + nx, p0[1], p0[2] + nz], [p0[0] - nx, p0[1], p0[2] - nz],
                [p1[0] + nx, p1[1], p1[2] + nz], [p1[0] - nx, p1[1], p1[2] - nz],
                0, 1, 0, 1);
            }
            d += cycle;
          }
          acc += len;
        }
      }
      if (laneTypes.has(h) && w >= 5.2 && h !== 'service') {
        const rid = list.indexOf(r);
        for (let j = 0; j < pts.length; j++) {
          const prev = pts[Math.max(0, j - 1)], next = pts[Math.min(pts.length - 1, j + 1)];
          const dx = next[0] - prev[0], dz = next[1] - prev[1], len = Math.hypot(dx, dz);
          if (len < 0.2) continue;
          crossNodes.push({ p: pts[j], dir: [dx / len, dz / len], w, rid });
        }
      }
    }
    // 道路节点附近生成斑马线
    const crossSeen = new Set();
    for (let i = 0; i < crossNodes.length; i++) {
      let matched = false;
      for (let j = 0; j < crossNodes.length && !matched; j++) {
        if (i === j) continue;
        if (crossNodes[i].rid === crossNodes[j].rid) continue;
        const d = Math.hypot(crossNodes[i].p[0] - crossNodes[j].p[0], crossNodes[i].p[1] - crossNodes[j].p[1]);
        if (d < 3.4) matched = true;
      }
      if (!matched) continue;
      const e = crossNodes[i];
      const ang = Math.atan2(e.dir[1], e.dir[0]);
      const key = `${Math.round(e.p[0] / 3)}_${Math.round(e.p[1] / 3)}_${Math.round(ang / 0.7)}`;
      if (crossSeen.has(key)) continue;
      crossSeen.add(key);
      addCross(e.p, e.dir, e.w);
    }
    const makeRibbonMesh = (arr, mat, order = 1) => {
      if (!arr.pos.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(arr.pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(arr.uv, 2));
      geo.setIndex(arr.idx);
      const normals = new Float32Array(arr.pos.length);
      for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
      geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      mesh.renderOrder = order;
      roadGroup.add(mesh);
    };
    makeRibbonMesh(A.verge, vergeMat, 0);
    makeRibbonMesh(A.pathEdge, edgeMat, 1);
    makeRibbonMesh(A.sidewalk, sidewalkMat, 2);
    makeRibbonMesh(A.curb, curbMat, 3);
    makeRibbonMesh(A.path, pathMat, 4);
    makeRibbonMesh(A.road, roadMat, 5);
    makeRibbonMesh(A.marks, markMat, 6);
    // 主路路灯
    const lampPts = [];
    for (const r of list) {
      const h = r.highway || '';
      if (!lampTypes.has(h)) continue;
      const w = widths[h] || 6;
      let acc = 0, next = 16, side = 1;
      for (let i = 0; i < r.points.length - 1; i++) {
        const a = r.points[i], b = r.points[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (len < 0.1) continue;
        const nx = -dz / len, nz = dx / len;
        while (next <= acc + len) {
          const t = (next - acc) / len;
          lampPts.push([a[0] + dx * t + nx * side * (w / 2 + 1.2), a[1] + dz * t + nz * side * (w / 2 + 1.2)]);
          side *= -1; next += 34;
        }
        acc += len;
      }
    }
    if (lampPts.length) {
      const poleGeo = new THREE.CylinderGeometry(0.06, 0.095, 4.6, 6);
      poleGeo.translate(0, 2.3, 0);
      const headGeo = new THREE.SphereGeometry(0.2, 8, 6);
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x333b3d, roughness: 0.55, metalness: 0.45 });
      const lampMat = new THREE.MeshStandardMaterial({ color: 0xffe1a7, emissive: 0xffcf7a, emissiveIntensity: 0.9, roughness: 0.4 });
      const poles = new THREE.InstancedMesh(poleGeo, poleMat, lampPts.length);
      const heads = new THREE.InstancedMesh(headGeo, lampMat, lampPts.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
      lampPts.forEach((xy, i) => {
        p.set(xy[0], 0.1, xy[1]); m.compose(p, q, s); poles.setMatrixAt(i, m);
        p.set(xy[0], 4.82, xy[1]); m.compose(p, q, s); heads.setMatrixAt(i, m);
      });
      poles.instanceMatrix.needsUpdate = true; heads.instanceMatrix.needsUpdate = true;
      poles.frustumCulled = false; heads.frustumCulled = false;
      roadGroup.add(poles, heads);
    }
  })();

  // ------------------------------------------------------------
  // 西校门（胜利西街一侧；按照片补充：石质门楼、校名墙、岗亭、车道牌与道闸）
  // ------------------------------------------------------------
  const westGateGroup = new THREE.Group();
  westGateGroup.name = 'west-gate';
  westGateGroup.position.set(-513.9, 0, -22);
  westGateGroup.rotation.y = -Math.PI / 18; // 对齐校园约 10° 网格，负 x 方向朝胜利西街
  scene.add(westGateGroup);
  (function buildWestGate() {
    const stone = new THREE.MeshStandardMaterial({ color: 0x858b8e, roughness: 0.88, metalness: 0.02 });
    const darkStone = new THREE.MeshStandardMaterial({ color: 0x51575a, roughness: 0.86, metalness: 0.03 });
    const beige = new THREE.MeshStandardMaterial({ color: 0xc9c2b2, roughness: 0.9, metalness: 0.0 });
    const concrete = new THREE.MeshStandardMaterial({ color: 0xa9a8a1, roughness: 0.96, metalness: 0.0 });
    const white = new THREE.MeshStandardMaterial({ color: 0xf1f0e9, roughness: 0.78, metalness: 0.02 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x4e575c, roughness: 0.6, metalness: 0.38 });
    const amber = new THREE.MeshStandardMaterial({ color: 0xd29a20, roughness: 0.62, metalness: 0.08 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x24353d, roughness: 0.28, metalness: 0.25 });
    const add = (w, h, d, x, y, z, mat, cast = true, recv = true) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = cast; m.receiveShadow = recv;
      westGateGroup.add(m);
      return m;
    };
    const tex = (canvas) => {
      const t = new THREE.CanvasTexture(canvas);
      t.encoding = THREE.sRGBEncoding;
      t.anisotropy = 8;
      return t;
    };

    // 入口硬化铺装与车道分隔线
    add(15, 0.22, 42, 7.4, 0.11, 5, concrete, false, true);
    add(9.0, 0.018, 0.13, 8.2, 0.235, 0, white, false, false);

    // 石质门楼：两根立柱 + 顶梁
    add(1.85, 7.5, 1.85, 1.65, 3.75, -8.7, stone);
    add(1.85, 7.5, 1.85, 1.65, 3.75, 8.7, stone);
    add(3.5, 1.05, 19.0, 1.65, 7.3, 0, stone);
    add(4.1, 0.3, 19.7, 1.55, 7.98, 0, darkStone);
    add(2.9, 0.26, 17.4, 1.65, 6.7, 0, darkStone);

    // 校名石墙与红色校名
    add(0.82, 2.75, 13.5, 0.62, 1.375, 18.7, beige);
    add(1.05, 0.26, 13.8, 0.62, 2.9, 18.7, stone);
    const sc = document.createElement('canvas'); sc.width = 1280; sc.height = 240;
    const sg = sc.getContext('2d');
    sg.clearRect(0, 0, 1280, 240);
    sg.strokeStyle = '#aa211e'; sg.lineWidth = 11;
    sg.beginPath(); sg.arc(102, 120, 74, 0, Math.PI * 2); sg.stroke();
    sg.fillStyle = '#aa211e'; sg.font = 'bold 44px "Microsoft YaHei", sans-serif';
    sg.textAlign = 'center'; sg.textBaseline = 'middle'; sg.fillText('TD', 102, 120);
    sg.font = 'bold 122px "STKaiti", "KaiTi", "SimSun", serif';
    sg.textAlign = 'left'; sg.textBaseline = 'middle'; sg.fillText('石家庄铁道大学', 205, 124);
    const signPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(12.7, 2.36),
      new THREE.MeshBasicMaterial({ map: tex(sc), transparent: true, side: THREE.DoubleSide })
    );
    signPlane.position.set(1.035, 1.67, 18.7);
    signPlane.rotation.y = Math.PI / 2;
    westGateGroup.add(signPlane);

    // 岗亭
    add(2.9, 2.8, 3.0, 4.8, 1.4, -12.3, stone);
    add(3.3, 0.22, 3.4, 4.8, 2.92, -12.3, darkStone);
    add(0.06, 1.05, 1.9, 6.27, 1.75, -12.3, glass, false, false);
    add(0.06, 1.05, 1.9, 3.33, 1.75, -12.3, glass, false, false);
    add(0.06, 1.0, 1.6, 4.8, 1.8, -13.82, glass, false, false);

    // 白色人行护栏
    const addRail = (z) => {
      add(9.4, 0.07, 0.07, 8.0, 1.08, z, white);
      add(9.4, 0.07, 0.07, 8.0, 0.34, z, white);
      for (let x = 3.4; x <= 12.7; x += 0.72) add(0.05, 0.78, 0.05, x, 0.7, z, white);
    };
    addRail(-7.2);
    addRail(7.2);

    // 两车道道闸
    for (const lane of [-3.65, 3.65]) {
      add(0.23, 1.35, 0.25, 2.25, 0.675, lane < 0 ? -6.35 : 6.35, metal);
      for (let j = 0; j < 5; j++) {
        add(0.16, 0.18, 0.9, 2.25, 1.18, lane + (j - 2) * 0.95, j % 2 ? amber : darkStone);
      }
    }

    // 车道指示牌：注册车道 / 访客车道
    const makeLaneSign = (text, sub) => {
      const c = document.createElement('canvas'); c.width = 256; c.height = 720;
      const g = c.getContext('2d');
      g.fillStyle = '#1d4f9b'; g.fillRect(0, 0, 256, 720);
      g.strokeStyle = '#f5f3e8'; g.lineWidth = 14; g.strokeRect(12, 12, 232, 696);
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = 'bold 104px "Microsoft YaHei", sans-serif';
      [...text].forEach((ch, i) => g.fillText(ch, 128, 122 + i * 132));
      g.font = 'bold 31px "Microsoft YaHei", sans-serif';
      g.fillText(sub, 128, 646);
      return tex(c);
    };
    const addLaneSign = (text, sub, z) => {
      add(0.1, 4.7, 0.1, 4.65, 2.35, z, metal);
      const p = new THREE.Mesh(
        new THREE.PlaneGeometry(0.95, 2.62),
        new THREE.MeshBasicMaterial({ map: makeLaneSign(text, sub), side: THREE.DoubleSide })
      );
      p.position.set(4.72, 3.85, z);
      p.rotation.y = Math.PI / 2;
      westGateGroup.add(p);
    };
    addLaneSign('注册车道', '一车一杆 减速慢行', -4.65);
    addLaneSign('访客车道', '一车一杆 减速慢行', 4.65);

    // 西门标签（与楼名标签同风格，始终面向相机）
    const lc = document.createElement('canvas'); lc.width = 320; lc.height = 104;
    const lg = lc.getContext('2d');
    lg.fillStyle = 'rgba(12,20,24,0.86)';
    lg.beginPath(); lg.roundRect ? lg.roundRect(4, 8, 312, 88, 20) : lg.rect(4, 8, 312, 88); lg.fill();
    lg.fillStyle = '#f08a5d'; lg.beginPath(); lg.arc(45, 52, 10, 0, Math.PI * 2); lg.fill();
    lg.fillStyle = '#fff'; lg.font = '700 44px "Microsoft YaHei", sans-serif';
    lg.textAlign = 'left'; lg.textBaseline = 'middle'; lg.fillText('西门', 76, 54);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex(lc), transparent: true, depthTest: false, depthWrite: false
    }));
    label.scale.set(9.2, 3.0, 1);
    label.position.set(6.0, 10.4, 0);
    label.renderOrder = 20;
    westGateGroup.add(label);
  })();

  // ------------------------------------------------------------
  // 正大门（一教正前方、南边界；参照校门老照片：白墙红字、四柱门廊、绿玻璃侧翼）
  // ------------------------------------------------------------
  const mainGateGroup = new THREE.Group();
  mainGateGroup.name = 'main-gate';
  // 与一教入口中轴/门前道路对齐：一教立面约 9.3°，门中心放在两者轴线之间
  mainGateGroup.position.set(-209.8, 0, 213.0);
  mainGateGroup.rotation.y = -9.3 * Math.PI / 180;
  scene.add(mainGateGroup);
  (function buildMainGate() {
    const toTex = (canvas, repeat = false) => {
      const t = new THREE.CanvasTexture(canvas);
      t.encoding = THREE.sRGBEncoding;
      t.anisotropy = maxAniso;
      if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
      return t;
    };
    let seed = 7;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

    const makeStoneTexture = (base, alt, seam, blocksX, blocksY, speck) => {
      const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
      const g = c.getContext('2d');
      g.fillStyle = base; g.fillRect(0, 0, S, S);
      for (let iy = 0; iy < blocksY; iy++) {
        for (let ix = 0; ix < blocksX; ix++) {
          const x = ix * S / blocksX, y = iy * S / blocksY;
          if ((ix + iy) % 2 === 0) {
            g.fillStyle = alt; g.globalAlpha = 0.55;
            g.fillRect(x, y, S / blocksX, S / blocksY);
            g.globalAlpha = 1;
          }
        }
      }
      for (let i = 0; i < 2200; i++) {
        const x = rnd() * S, y = rnd() * S;
        g.fillStyle = speck; g.globalAlpha = 0.025 + rnd() * 0.075;
        g.fillRect(x, y, 0.6 + rnd() * 2, 0.6 + rnd() * 2);
        g.globalAlpha = 1;
      }
      g.strokeStyle = seam; g.lineWidth = 1.6;
      for (let i = 0; i <= blocksY; i++) {
        const y = i * S / blocksY;
        g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(S, y + 0.5); g.stroke();
      }
      for (let i = 0; i <= blocksX; i++) {
        const x = i * S / blocksX;
        g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, S); g.stroke();
      }
      const t = toTex(c, true);
      return t;
    };
    const whiteStoneTex = makeStoneTexture('#e6e2d7', '#d5d0c3', 'rgba(103,97,85,0.28)', 4, 6, 'rgba(87,82,72,0.65)');
    const columnStoneTex = makeStoneTexture('#b78672', '#aa7864', 'rgba(79,48,38,0.34)', 2, 8, 'rgba(76,43,34,0.85)');
    const roofStoneTex = makeStoneTexture('#cfccc2', '#c1beb3', 'rgba(95,90,80,0.24)', 4, 4, 'rgba(85,80,70,0.5)');
    const baseStoneTex = makeStoneTexture('#77736a', '#6c685f', 'rgba(35,33,29,0.35)', 4, 4, 'rgba(30,29,26,0.8)');

    const makeGlassTexture = () => {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d');
      const gr = g.createLinearGradient(0, 0, 256, 256);
      gr.addColorStop(0, '#2d5149'); gr.addColorStop(0.38, '#4e7a6d'); gr.addColorStop(0.62, '#27463f'); gr.addColorStop(1, '#3d655b');
      g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
      g.save(); g.globalAlpha = 0.16; g.fillStyle = '#d8efe7';
      for (let i = -1; i < 3; i++) {
        g.beginPath(); g.moveTo(i * 74, 256); g.lineTo(i * 74 + 92, 0); g.lineTo(i * 74 + 112, 0); g.lineTo(i * 74 + 20, 256); g.fill();
      }
      g.restore();
      g.strokeStyle = 'rgba(15,24,21,0.9)'; g.lineWidth = 7;
      for (let k = 0; k <= 4; k++) {
        g.beginPath(); g.moveTo(k * 64, 0); g.lineTo(k * 64, 256); g.stroke();
        g.beginPath(); g.moveTo(0, k * 64); g.lineTo(256, k * 64); g.stroke();
      }
      g.strokeStyle = 'rgba(189,218,207,0.34)'; g.lineWidth = 1.2;
      for (let k = 0; k < 4; k++) {
        g.beginPath(); g.moveTo(k * 64 + 7, 0); g.lineTo(k * 64 + 7, 256); g.stroke();
      }
      return toTex(c, true);
    };
    const glassTex = makeGlassTexture();

    const makeAsphaltTexture = (kind) => {
      const c = document.createElement('canvas');
      if (kind === 'apron') { c.width = 1024; c.height = 320; }
      else { c.width = 256; c.height = 512; }
      const g = c.getContext('2d');
      g.fillStyle = '#404344'; g.fillRect(0, 0, c.width, c.height);
      for (let i = 0; i < 5000; i++) {
        const x = rnd() * c.width, y = rnd() * c.height;
        g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.10)';
        g.fillRect(x, y, 1 + rnd() * 2, 1 + rnd() * 2);
      }
      const drawArrow = (x, yTail, yHead, width) => {
        g.strokeStyle = 'rgba(238,238,232,0.88)'; g.fillStyle = 'rgba(238,238,232,0.88)';
        g.lineWidth = width * 0.28; g.beginPath(); g.moveTo(x, yTail); g.lineTo(x, yHead + width * 0.9); g.stroke();
        g.beginPath(); g.moveTo(x, yHead); g.lineTo(x - width, yHead + width * 1.08); g.lineTo(x + width, yHead + width * 1.08); g.closePath(); g.fill();
      };
      if (kind === 'apron') {
        g.strokeStyle = 'rgba(239,239,233,0.82)'; g.lineWidth = 5;
        g.beginPath(); g.moveTo(34, 0); g.lineTo(34, 320); g.stroke();
        g.beginPath(); g.moveTo(990, 0); g.lineTo(990, 320); g.stroke();
        g.setLineDash([18, 22]); g.lineWidth = 3.2; g.strokeStyle = 'rgba(239,239,233,0.7)';
        for (const x of [334, 690]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 320); g.stroke(); }
        g.setLineDash([]);
        g.strokeStyle = 'rgba(216,185,70,0.94)'; g.lineWidth = 7;
        for (const x of [501, 523]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 320); g.stroke(); }
        drawArrow(250, 282, 120, 38); drawArrow(774, 282, 120, 38);
        g.fillStyle = 'rgba(230,230,224,0.8)'; g.fillRect(390, 285, 244, 8);
      } else {
        g.strokeStyle = 'rgba(239,239,233,0.78)'; g.lineWidth = 6;
        g.beginPath(); g.moveTo(16, 0); g.lineTo(16, 512); g.stroke();
        g.beginPath(); g.moveTo(240, 0); g.lineTo(240, 512); g.stroke();
        g.strokeStyle = 'rgba(216,185,70,0.92)'; g.lineWidth = 7;
        for (const x of [121, 135]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 512); g.stroke(); }
        drawArrow(68, 415, 240, 26); drawArrow(188, 415, 240, 26);
        g.fillStyle = 'rgba(238,238,232,0.82)'; g.fillRect(34, 95, 188, 9);
      }
      const t = toTex(c, true);
      return t;
    };

    const whiteStone = new THREE.MeshStandardMaterial({ map: whiteStoneTex, roughness: 0.88, metalness: 0.02 });
    const columnStone = new THREE.MeshStandardMaterial({ map: columnStoneTex, roughness: 0.62, metalness: 0.04 });
    const roofStone = new THREE.MeshStandardMaterial({ map: roofStoneTex, roughness: 0.82, metalness: 0.03 });
    const baseStone = new THREE.MeshStandardMaterial({ map: baseStoneTex, roughness: 0.8, metalness: 0.04 });
    const greenGlass = new THREE.MeshStandardMaterial({
      map: glassTex, roughness: 0.16, metalness: 0.46, emissive: 0x07130f, emissiveIntensity: 0.22
    });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x4c5454, roughness: 0.52, metalness: 0.48 });
    const whiteMetal = new THREE.MeshStandardMaterial({ color: 0xc9cdca, roughness: 0.45, metalness: 0.42 });
    const concrete = new THREE.MeshStandardMaterial({ color: 0xa9a8a0, roughness: 0.94, metalness: 0.0 });
    const red = new THREE.MeshStandardMaterial({ color: 0xb4231f, roughness: 0.68, metalness: 0.02 });
    const lanternRed = new THREE.MeshStandardMaterial({ color: 0xb51d1d, roughness: 0.56, metalness: 0.0, emissive: 0x2a0505, emissiveIntensity: 0.28 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xc7a04a, roughness: 0.42, metalness: 0.55 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xd9a51b, roughness: 0.55, metalness: 0.08 });
    const black = new THREE.MeshStandardMaterial({ color: 0x202323, roughness: 0.72, metalness: 0.1 });
    const bronze = new THREE.MeshStandardMaterial({ color: 0x66503b, roughness: 0.58, metalness: 0.4 });
    const soil = new THREE.MeshStandardMaterial({ color: 0x493a2c, roughness: 0.97, metalness: 0.0 });
    const shrub = new THREE.MeshStandardMaterial({ color: 0x3f5e37, roughness: 0.96, metalness: 0.0 });
    const asphaltApron = new THREE.MeshStandardMaterial({
      map: makeAsphaltTexture('apron'), roughness: 0.96, metalness: 0.0,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    });
    const asphaltDrive = new THREE.MeshStandardMaterial({
      map: makeAsphaltTexture('drive'), roughness: 0.96, metalness: 0.0,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    });

    const addBox = (w, h, d, x, y, z, mat, cast = true, recv = true) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = cast; m.receiveShadow = recv;
      mainGateGroup.add(m);
      return m;
    };
    const addCyl = (r, h, x, y, z, mat, segments = 12) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, segments), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; mainGateGroup.add(m);
      return m;
    };
    const addSphere = (r, x, y, z, mat, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 12), mat);
      m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = true; mainGateGroup.add(m);
      return m;
    };

    // 铺装：门外沥青前广场、门内中轴车道、路缘石
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(44, 15), asphaltApron);
    apron.rotation.x = -Math.PI / 2; apron.position.set(0, 0.062, 7.5); apron.receiveShadow = true;
    mainGateGroup.add(apron);
    const drive = new THREE.Mesh(new THREE.PlaneGeometry(9.0, 17), asphaltDrive);
    drive.rotation.x = -Math.PI / 2; drive.position.set(0, 0.066, -8.5); drive.receiveShadow = true;
    mainGateGroup.add(drive);
    addBox(0.34, 0.2, 14.8, -22.12, 0.1, 7.5, concrete, false, true);
    addBox(0.34, 0.2, 14.8, 22.12, 0.1, 7.5, concrete, false, true);
    addBox(0.28, 0.17, 16.5, -4.65, 0.085, -8.4, concrete, false, true);
    addBox(0.28, 0.17, 16.5, 4.65, 0.085, -8.4, concrete, false, true);

    // 右侧花坛（前广场）
    addBox(5.8, 0.3, 2.25, 14.3, 0.15, 4.35, concrete);
    addBox(5.35, 0.26, 1.82, 14.3, 0.4, 4.35, soil);
    addBox(5.0, 0.38, 1.5, 14.3, 0.68, 4.35, shrub);
    for (const [fx, fz] of [[12.4, 3.9], [13.2, 4.7], [14.3, 4.2], [15.2, 4.6], [16.1, 3.95], [16.6, 4.75], [15.6, 4.9], [13.7, 4.0]]) {
      addSphere(0.24, fx, 0.96, fz, red, 1, 0.72, 1);
    }

    // 外侧白色石翼墙（大体量）
    for (const sx of [-1, 1]) {
      addBox(4.25, 6.35, 2.9, sx * 19.8, 3.175, -2.15, whiteStone);
      addBox(4.65, 0.28, 3.25, sx * 19.8, 6.52, -2.15, whiteStone);
      addBox(4.2, 0.48, 2.95, sx * 19.8, 6.9, -2.15, roofStone);
      addBox(4.45, 0.28, 3.15, sx * 19.8, 0.18, -2.15, baseStone);
      addBox(1.1, 1.45, 1.55, sx * 18.7, 7.82, -2.15, whiteStone);
      addBox(1.35, 0.2, 1.75, sx * 18.7, 8.64, -2.15, whiteStone);
      // 翼墙内侧嵌入式绿色玻璃
      addBox(1.5, 3.7, 0.08, sx * 18.9, 3.45, -0.69, greenGlass, false, true);
      addBox(0.14, 3.95, 0.12, sx * 18.1, 3.45, -0.66, whiteStone);
      addBox(0.14, 3.95, 0.12, sx * 19.7, 3.45, -0.66, whiteStone);
      addBox(1.75, 0.14, 0.12, sx * 18.9, 5.42, -0.66, whiteStone);
      addBox(1.75, 0.14, 0.12, sx * 18.9, 1.48, -0.66, whiteStone);
      // 铜牌
      addBox(0.8, 0.48, 0.07, sx * 20.6, 3.8, -0.67, bronze);
      addBox(0.68, 0.36, 0.08, sx * 20.6, 3.8, -0.62, gold);
    }

    // 四根粉褐色石材立柱（内二、中二）
    for (const x of [-11.8, -4.6, 4.6, 11.8]) {
      addBox(1.74, 6.76, 1.88, x, 3.38, -2.45, columnStone);
      addBox(2.06, 0.24, 2.2, x, 6.86, -2.45, whiteStone);
      addBox(2.06, 0.26, 2.2, x, 0.16, -2.45, baseStone);
    }

    // 中柱到外翼之间的绿色玻璃幕墙（含白色/深色分格）
    for (const sx of [-1, 1]) {
      addBox(4.9, 5.55, 0.16, sx * 15.25, 3.15, -2.98, greenGlass, false, true);
      for (const mx of [12.9, 14.25, 15.6, 16.95, 17.55]) {
        addBox(0.12, 5.65, 0.2, sx * mx, 3.15, -2.86, whiteMetal);
      }
      for (const my of [0.45, 2.3, 4.15, 5.9]) {
        addBox(4.95, 0.12, 0.2, sx * 15.25, my, -2.86, whiteMetal);
      }
    }

    // 两侧通道后墙的深绿玻璃及门洞
    for (const sx of [-1, 1]) {
      addBox(4.95, 5.45, 0.15, sx * 8.2, 3.0, -4.35, greenGlass, false, true);
      for (const mx of [5.8, 7.35, 8.9, 10.1]) addBox(0.12, 5.5, 0.19, sx * mx, 3.0, -4.24, darkMetal);
      for (const my of [0.4, 1.95, 3.55, 5.55]) addBox(4.8, 0.11, 0.19, sx * 8.2, my, -4.24, darkMetal);
    }

    // 门楣、白色校名墙、压顶
    addBox(24.8, 1.88, 1.2, 0, 7.65, -1.85, whiteStone);
    addBox(26.3, 0.4, 0.95, 0, 8.63, -1.22, whiteStone);
    addBox(43.7, 0.38, 3.15, 0, 8.86, -2.15, roofStone);
    addBox(43.2, 0.2, 2.5, 0, 9.08, -2.15, whiteStone);
    for (const sx of [-1, 1]) {
      addBox(5.75, 1.38, 1.0, sx * 15.3, 8.0, -1.75, whiteStone);
      addBox(0.92, 1.65, 1.1, sx * 12.95, 9.45, -1.85, whiteStone);
      addBox(0.74, 0.18, 1.1, sx * 12.95, 10.35, -1.85, whiteStone);
      addBox(0.68, 0.75, 0.72, sx * 19.85, 6.95, -2.15, whiteStone);
    }

    // 深色天花/挑檐底部
    addBox(31.5, 0.16, 2.5, 0, 6.66, -2.05, darkMetal);

    // 红色毛笔校名（不使用圆形校徽，按实拍仅为红色校名）
    const sc = document.createElement('canvas'); sc.width = 2000; sc.height = 230;
    const sg = sc.getContext('2d');
    sg.clearRect(0, 0, 2000, 230);
    const chars = ['石', '家', '庄', '铁', '道', '大', '学'];
    const spacing = 238, total = spacing * (chars.length - 1);
    sg.font = 'bold 178px "STXingkai", "STKaiti", "KaiTi", "SimSun", serif';
    sg.textAlign = 'center'; sg.textBaseline = 'middle'; sg.fillStyle = '#b21d22';
    for (let i = 0; i < chars.length; i++) {
      const x = 1000 - total / 2 + i * spacing;
      sg.fillStyle = 'rgba(60,12,10,0.18)'; sg.fillText(chars[i], x + 7, 125);
      sg.fillStyle = '#b21d22'; sg.fillText(chars[i], x, 118);
    }
    const signMat = new THREE.MeshBasicMaterial({ map: toTex(sc), transparent: true, side: THREE.DoubleSide });
    const frontSign = new THREE.Mesh(new THREE.PlaneGeometry(20.8, 1.65), signMat);
    frontSign.position.set(0, 7.67, -1.18);
    mainGateGroup.add(frontSign);
    const backSign = new THREE.Mesh(new THREE.PlaneGeometry(20.8, 1.65), signMat);
    backSign.position.set(0, 7.67, -2.48);
    backSign.rotation.y = Math.PI;
    mainGateGroup.add(backSign);

    // 顶部彩旗
    const flagColors = [0x2d60bf, 0x2f9b61, 0xe2c02a, 0xd62b2d, 0xe35a9d, 0xd62b2d, 0xe2c02a, 0x2f9b61, 0x2d60bf, 0xe35a9d];
    for (let i = 0; i < 10; i++) {
      const x = -17.2 + i * (34.4 / 9);
      addCyl(0.035, 2.6, x, 10.55, -2.0, darkMetal, 8);
      addSphere(0.08, x, 11.88, -2.0, gold);
      const fg = new THREE.PlaneGeometry(1.4, 0.86, 8, 1);
      const pa = fg.attributes.position;
      for (let k = 0; k < pa.count; k++) {
        const fx = pa.getX(k);
        pa.setZ(k, Math.sin(fx * 4.2) * 0.11 + Math.cos(fx * 2.1) * 0.035);
      }
      fg.computeVertexNormals();
      const flag = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({
        color: flagColors[i], roughness: 0.86, metalness: 0.0, side: THREE.DoubleSide
      }));
      flag.position.set(x + 0.74, 11.25, -1.98);
      flag.castShadow = true;
      mainGateGroup.add(flag);
    }

    // 红灯笼
    const addLantern = (x) => {
      addCyl(0.022, 0.4, x, 6.95, -0.88, black, 6);
      addCyl(0.2, 0.1, x, 6.66, -0.88, gold, 12);
      addSphere(0.46, x, 6.26, -0.88, lanternRed, 1, 0.82, 1);
      addCyl(0.19, 0.1, x, 5.83, -0.88, gold, 12);
      addCyl(0.025, 0.35, x, 5.6, -0.88, gold, 6);
    };
    for (const x of [-16.4, -10.9, -5.5, -1.8, 1.8, 5.5, 10.9, 16.4]) addLantern(x);

    // 蓝色车道指示牌
    const makeBlueSignTexture = () => {
      const c = document.createElement('canvas'); c.width = 256; c.height = 384;
      const g = c.getContext('2d');
      g.fillStyle = '#1c5aa5'; g.fillRect(0, 0, 256, 384);
      g.strokeStyle = '#f1f1e8'; g.lineWidth = 10; g.strokeRect(12, 12, 232, 360);
      g.fillStyle = '#f5f4ec'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '700 38px "Microsoft YaHei", sans-serif';
      g.fillText('机动车道', 128, 78);
      g.font = '600 28px "Microsoft YaHei", sans-serif';
      g.fillText('非机动车道', 128, 124);
      g.strokeStyle = '#f5f4ec'; g.lineWidth = 14; g.beginPath(); g.moveTo(128, 333); g.lineTo(128, 181); g.stroke();
      g.fillStyle = '#f5f4ec'; g.beginPath(); g.moveTo(128, 145); g.lineTo(92, 203); g.lineTo(164, 203); g.closePath(); g.fill();
      return toTex(c);
    };
    const blueSignMat = new THREE.MeshBasicMaterial({ map: makeBlueSignTexture(), side: THREE.DoubleSide });
    for (const sx of [-1, 1]) {
      addBox(0.055, 1.45, 0.055, sx * 10.45, 2.35, -0.86, whiteMetal);
      const s = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 1.17), blueSignMat);
      s.position.set(sx * 10.45, 2.78, -0.78);
      mainGateGroup.add(s);
    }

    // 中央金属栅门（两扇，中间留 4.8m 车道）
    const addGateHalf = (x0, x1, z) => {
      addBox(Math.abs(x1 - x0), 0.09, 0.09, (x0 + x1) / 2, 1.95, z, darkMetal);
      addBox(Math.abs(x1 - x0), 0.09, 0.09, (x0 + x1) / 2, 0.32, z, darkMetal);
      const n = 12;
      for (let i = 0; i <= n; i++) {
        const x = x0 + (x1 - x0) * i / n;
        addBox(0.05, 1.66, 0.05, x, 1.13, z, darkMetal);
      }
      addSphere(0.09, x0, 2.05, z, darkMetal);
      addSphere(0.09, x1, 2.05, z, darkMetal);
    };
    addGateHalf(-6.0, -2.4, -0.85);
    addGateHalf(2.4, 6.0, -0.85);

    // 白色金属栏杆
    const addFence = (x0, x1, z, h, mat, postMat) => {
      const mid = (x0 + x1) / 2, len = Math.abs(x1 - x0);
      addBox(len, 0.055, 0.055, mid, h, z, mat);
      addBox(len, 0.055, 0.055, mid, 0.35, z, mat);
      const n = Math.max(2, Math.round(len / 0.28));
      for (let i = 0; i <= n; i++) {
        const x = x0 + (x1 - x0) * i / n;
        addBox(0.04, h - 0.3, 0.04, x, (h + 0.35) / 2, z, mat);
      }
      addBox(0.1, h + 0.18, 0.1, x0, (h + 0.18) / 2, z, postMat);
      addBox(0.1, h + 0.18, 0.1, x1, (h + 0.18) / 2, z, postMat);
      addSphere(0.075, x0, h + 0.2, z, postMat);
      addSphere(0.075, x1, h + 0.2, z, postMat);
    };
    addFence(-10.95, -6.25, -0.9, 1.2, whiteMetal, darkMetal);
    addFence(6.25, 10.95, -0.9, 1.2, whiteMetal, darkMetal);

    // 黄黑防撞柱
    for (const x of [-3.15, 3.15]) {
      addCyl(0.15, 0.35, x, 0.175, 1.2, black, 12);
      addCyl(0.15, 0.42, x, 0.56, 1.2, yellow, 12);
      addCyl(0.15, 0.30, x, 0.92, 1.2, black, 12);
      addSphere(0.16, x, 1.1, 1.2, yellow, 1, 0.55, 1);
    }

    // 门内一侧的白色小岗亭（平屋顶、玻璃窗）
    addBox(2.75, 2.5, 2.35, 8.25, 1.25, -4.05, whiteStone);
    addBox(3.0, 0.22, 2.6, 8.25, 2.6, -4.05, roofStone);
    addBox(2.85, 0.16, 2.45, 8.25, 0.1, -4.05, baseStone);
    addBox(1.35, 1.0, 0.06, 8.25, 1.62, -2.86, greenGlass, false, true);
    addBox(0.08, 1.15, 0.1, 7.52, 1.65, -2.82, whiteStone);
    addBox(0.08, 1.15, 0.1, 8.98, 1.65, -2.82, whiteStone);
    addBox(1.45, 0.08, 0.1, 8.25, 2.2, -2.82, whiteStone);
    addBox(1.45, 0.08, 0.1, 8.25, 1.1, -2.82, whiteStone);

    // 正大门标签
    const lc = document.createElement('canvas'); lc.width = 360; lc.height = 108;
    const lg = lc.getContext('2d');
    lg.fillStyle = 'rgba(12,20,24,0.86)';
    lg.beginPath(); lg.roundRect ? lg.roundRect(4, 8, 352, 88, 20) : lg.rect(4, 8, 352, 88); lg.fill();
    lg.fillStyle = '#f08a5d'; lg.beginPath(); lg.arc(45, 52, 10, 0, Math.PI * 2); lg.fill();
    lg.fillStyle = '#fff'; lg.font = '700 44px "Microsoft YaHei", sans-serif';
    lg.textAlign = 'left'; lg.textBaseline = 'middle'; lg.fillText('正大门', 76, 54);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({
      map: toTex(lc), transparent: true, depthTest: false, depthWrite: false
    }));
    label.scale.set(10.0, 3.0, 1);
    label.position.set(0, 12.85, -1.8);
    label.renderOrder = 20;
    mainGateGroup.add(label);
  })();

  // ------------------------------------------------------------
  // 建筑
  // ------------------------------------------------------------
  const pickables = [];
  const groupsById = new Map();

  function buildGableRoof(b) {
    const ring = b.parts[0].footprint;
    if (ring.length !== 4) return null;
    const H = b.parts[0].height;
    const R = H + (b.roofRise || 3.5);
    const p = ring.map((q) => new THREE.Vector3(q[0], H, q[1]));
    const mid = (a, c) => [new THREE.Vector3((a.x + c.x) / 2, 0, (a.z + c.z) / 2)];
    const el = [0, 1, 2, 3].map((i) => Math.hypot(ring[(i + 1) % 4][0] - ring[i][0], ring[(i + 1) % 4][1] - ring[i][1]));
    let roofQuads = [], ends = [];
    if (el[0] + el[2] < el[1] + el[3]) {
      const m0 = mid(p[0], p[1]), m1 = mid(p[2], p[3]);
      const r0 = new THREE.Vector3(m0[0].x, R, m0[0].z);
      const r1 = new THREE.Vector3(m1[0].x, R, m1[0].z);
      roofQuads = [[p[1], p[2], r1, r0], [p[3], p[0], r0, r1]];
      ends = [[p[0], p[1], r0], [p[2], p[3], r1]];
    } else {
      const m0 = mid(p[1], p[2]), m1 = mid(p[3], p[0]);
      const r0 = new THREE.Vector3(m0[0].x, R, m0[0].z);
      const r1 = new THREE.Vector3(m1[0].x, R, m1[0].z);
      roofQuads = [[p[0], p[1], r0, r1], [p[2], p[3], r1, r0]];
      ends = [[p[1], p[2], r0], [p[3], p[0], r1]];
    }
    const roofPos = [], roofUv = [], endPos = [];
    const pushTri = (arr, a, c, d) => { arr.push(a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z); };
    for (const q of roofQuads) {
      // q: eaveA, eaveB, ridgeB, ridgeA
      pushTri(roofPos, q[0], q[1], q[2]);
      pushTri(roofPos, q[0], q[2], q[3]);
      for (const v of [q[0], q[1], q[2], q[0], q[2], q[3]]) roofUv.push(v.x / 7, v.z / 7);
    }
    for (const t of ends) pushTri(endPos, t[0], t[1], t[2]);
    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
    roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roofUv, 2));
    roofGeo.computeVertexNormals();
    const roofMesh = new THREE.Mesh(roofGeo, roofTileMat);
    roofMesh.castShadow = true; roofMesh.receiveShadow = true;
    roofMesh.userData.buildingId = b.id;

    const endGeo = new THREE.BufferGeometry();
    endGeo.setAttribute('position', new THREE.Float32BufferAttribute(endPos, 3));
    endGeo.computeVertexNormals();
    const endMesh = new THREE.Mesh(endGeo, plainMats[b.style] || plainMats.tile);
    endMesh.castShadow = true; endMesh.receiveShadow = true;
    endMesh.userData.buildingId = b.id;
    return { roofMesh, endMesh };
  }

  // 基础教学楼的参考特征：主/次塔楼退台、贯通玻璃中庭、石材侧翼、入口门廊
  function makeJichuGlassTexture(floors = 13) {
    const c = document.createElement('canvas'); c.width = 128; c.height = 512;
    const g = c.getContext('2d');
    const lg = g.createLinearGradient(0, 0, 128, 512);
    lg.addColorStop(0, '#5d8190'); lg.addColorStop(0.45, '#263f4d'); lg.addColorStop(1, '#486d7c');
    g.fillStyle = lg; g.fillRect(0, 0, 128, 512);
    // 反射亮带
    g.save(); g.globalAlpha = 0.18;
    for (let i = 0; i < 4; i++) {
      g.fillStyle = '#d7e8ee';
      g.beginPath(); g.moveTo(-30 + i * 50, 512); g.lineTo(50 + i * 50, 0); g.lineTo(70 + i * 50, 0); g.lineTo(-10 + i * 50, 512); g.fill();
    }
    g.restore();
    // 竖向玻璃分格
    g.strokeStyle = 'rgba(226,236,239,0.72)'; g.lineWidth = 2;
    for (const x of [42, 86]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 512); g.stroke(); }
    // 每层横梁
    const n = Math.max(2, floors);
    for (let k = 1; k < n; k++) {
      const y = (k / n) * 512;
      g.strokeStyle = 'rgba(232,238,239,0.70)'; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(0, y); g.lineTo(128, y); g.stroke();
      g.fillStyle = 'rgba(220,230,232,0.55)'; g.fillRect(0, y - 4, 128, 2);
    }
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    t.anisotropy = maxAniso;
    return t;
  }

  function makeJichuStoneTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#ded9cc'; g.fillRect(0, 0, 256, 256);
    const grad = g.createLinearGradient(0, 0, 256, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0.10)'); grad.addColorStop(0.5, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,0.08)');
    g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
    // 竖向石材凹槽
    g.strokeStyle = 'rgba(92,88,78,0.28)'; g.lineWidth = 1.2;
    for (let x = 0; x <= 256; x += 16) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, 256); g.stroke(); }
    // 层间水平缝
    g.strokeStyle = 'rgba(100,95,83,0.18)'; g.lineWidth = 1;
    for (let y = 0; y <= 256; y += 64) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(256, y + 0.5); g.stroke(); }
    // 小方窗
    for (const yy of [38, 166]) {
      for (const xx of [56, 184]) {
        g.fillStyle = '#f1eee5'; g.fillRect(xx - 13, yy - 15, 26, 34);
        g.fillStyle = '#394a54'; g.fillRect(xx - 9, yy - 11, 18, 25);
        g.strokeStyle = 'rgba(230,235,236,0.55)'; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(xx, yy - 11); g.lineTo(xx, yy + 14); g.moveTo(xx - 9, yy + 1); g.lineTo(xx + 9, yy + 1); g.stroke();
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  }

  function addJichuDetails(b, group) {
    // 细节与塔楼一起绕 (25,21) 旋转到校园网格方向；Three 的 rotation.y 正负与 x-z 平面角度相反
    const PX = 25, PZ = 21, GRID_RAD = 10 * Math.PI / 180;
    const detailRot = new THREE.Group();
    detailRot.position.set(PX, 0, PZ);
    detailRot.rotation.y = -GRID_RAD;
    const detailLocal = new THREE.Group();
    detailLocal.position.set(-PX, 0, -PZ);
    detailRot.add(detailLocal);
    group.add(detailRot);
    const white = new THREE.MeshStandardMaterial({ color: 0xece7db, roughness: 0.84, metalness: 0.0 });
    const pale = new THREE.MeshStandardMaterial({ color: 0xd7d6ce, roughness: 0.86, metalness: 0.0 });
    const stoneMat = new THREE.MeshStandardMaterial({
      map: makeJichuStoneTexture(), roughness: 0.9, metalness: 0.0, side: THREE.DoubleSide
    });
    const towerGlass = new THREE.MeshStandardMaterial({
      map: makeJichuGlassTexture(13), roughness: 0.24, metalness: 0.38,
      emissive: 0x102630, emissiveIntensity: 0.35
    });
    const podiumGlass = new THREE.MeshStandardMaterial({
      map: makeJichuGlassTexture(7), roughness: 0.24, metalness: 0.38,
      emissive: 0x102630, emissiveIntensity: 0.35
    });
    const addBox = (w, h, d, x, y, z, mat) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.userData.buildingId = b.id;
      detailLocal.add(mesh);
      pickables.push(mesh);
      return mesh;
    };
    const addCylinder = (r, h, x, y, z, mat) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.08, h, 12), mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.userData.buildingId = b.id;
      detailLocal.add(mesh); pickables.push(mesh);
      return mesh;
    };
    const addStonePanel = (kind, face, a0, a1, y0, y1) => {
      // face: 'x'（东西立面）或 'z'（南北立面）；a0/a1 为另一个水平坐标
      const pos = [], uv = [];
      const push = (p, uCoord, vCoord) => {
        pos.push(p[0], p[1], p[2]);
        uv.push(uCoord / 6, vCoord / 12);
      };
      if (kind === 'x') {
        push([face, y0, a0], a0, 0); push([face, y0, a1], a1, 0);
        push([face, y1, a1], a1, y1 - y0); push([face, y1, a0], a0, y1 - y0);
      } else {
        push([a0, y0, face], a0, 0); push([a1, y0, face], a1, 0);
        push([a1, y1, face], a1, y1 - y0); push([a0, y1, face], a0, y1 - y0);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex([0, 1, 2, 0, 2, 3]);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, stoneMat);
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.userData.buildingId = b.id;
      detailLocal.add(mesh); pickables.push(mesh);
    };

    // 主塔与左次塔之间的竖向中庭玻璃带（从裙楼屋面到左塔顶部）
    addBox(5.8, 56.4, 40, 25, 52.2, 10.8, towerGlass);
    addBox(0.6, 56.4, 0.8, 22.15, 52.2, 31.15, white);
    addBox(0.6, 56.4, 0.8, 27.85, 52.2, 31.15, white);
    for (let y = 27.8; y <= 78.8; y += 3.8) addBox(6.2, 0.32, 0.7, 25, y, 31.05, white);

    // 两塔南北立面的层间白色线脚，增加立面真实凹凸
    for (const faceZ of [30.9, -11.3]) {
      for (const [x0, x1] of [[0.2, 21.8], [28.2, 49.8]]) {
        for (let k = 1; k <= 14; k++) {
          addBox(x1 - x0, 0.16, 0.28, (x0 + x1) / 2, 24 + k * 3.8, faceZ, white);
        }
      }
    }
    // 塔楼四角白色石材收边
    for (const faceZ of [30.95, -11.35]) {
      for (const x of [0.45, 21.55, 28.45, 49.55]) {
        addBox(0.62, 56.6, 0.34, x, 52.2, faceZ, white);
      }
    }

    // 两塔外侧不再覆盖大面积蓝玻璃，让浅灰白竖向窗格立面直接显露；仅保留石材收边

    // 北侧主入口：约 15m 宽、12.6m 高的凹入式玻璃门厅 + 宽石柱（参考图一）
    addBox(15, 12.6, 0.45, 25, 6.3, -11.25, podiumGlass);
    addBox(2.6, 13.4, 2.2, 15.2, 6.7, -11.45, white);
    addBox(2.6, 13.4, 2.2, 34.8, 6.7, -11.45, white);
    addBox(22.2, 1.5, 2.4, 25, 13.2, -11.45, white);
    // 顶部浅弧形雨篷（北侧入口，向外悬挑）
    const shape = new THREE.Shape();
    const orx = 10.4, ory = 2.6, irx = 9.0, iry = 1.5, N = 28;
    shape.moveTo(orx, 0);
    for (let i = 1; i <= N; i++) { const a = i * Math.PI / N; shape.lineTo(Math.cos(a) * orx, Math.sin(a) * ory); }
    for (let i = N; i >= 0; i--) { const a = i * Math.PI / N; shape.lineTo(Math.cos(a) * irx, Math.sin(a) * iry); }
    shape.closePath();
    const archGeo = new THREE.ExtrudeGeometry(shape, { depth: 3.8, bevelEnabled: false, curveSegments: 4 });
    const arch = new THREE.Mesh(archGeo, white);
    arch.position.set(25, 12.0, -15.4);
    arch.castShadow = true; arch.receiveShadow = true;
    arch.userData.buildingId = b.id;
    detailLocal.add(arch); pickables.push(arch);
    // 入口台阶
    addBox(22.5, 0.32, 1.0, 25, 0.16, -14.1, pale);
    addBox(22.5, 0.32, 1.0, 25, 0.48, -13.3, pale);
    addBox(22.5, 0.32, 1.0, 25, 0.80, -12.5, pale);

    // 两座对称塔楼的女儿墙与屋面收口
    const parapet = (x0, x1, z0, z1, top) => {
      const t = 0.7, h = 0.95, y = top + h / 2;
      addBox(x1 - x0, h, t, (x0 + x1) / 2, y, z0 + t / 2, white);
      addBox(x1 - x0, h, t, (x0 + x1) / 2, y, z1 - t / 2, white);
      addBox(t, h, z1 - z0, x0 + t / 2, y, (z0 + z1) / 2, white);
      addBox(t, h, z1 - z0, x1 - t / 2, y, (z0 + z1) / 2, white);
    };
    parapet(28, 50, -11.2, 30.8, 81);
    parapet(0, 22, -11.2, 30.8, 81);
    // 屋面设备与光伏：航拍显示西塔为浅银灰集热/采光阵列，东塔为深蓝光伏阵列
    const roofFrameMat = new THREE.MeshStandardMaterial({ color: 0xaeb8ba, roughness: 0.4, metalness: 0.42 });
    const roofCellMat = new THREE.MeshStandardMaterial({ color: 0x1b3044, roughness: 0.3, metalness: 0.4, emissive: 0x050b12, emissiveIntensity: 0.2 });
    const roofSilverMat = new THREE.MeshStandardMaterial({ color: 0xbfcacb, roughness: 0.32, metalness: 0.5 });
    const roofBeigeMat = new THREE.MeshStandardMaterial({ color: 0xc9c0ad, roughness: 0.9, metalness: 0.0 });
    const addRoofArray = (cx, cz, cols, rows, mat, cw = 1.72, cd = 0.92) => {
      const stepX = cw + 0.34, stepZ = cd + 0.3;
      const w = cols * stepX + 0.1, d = rows * stepZ + 0.1;
      addBox(w, 0.12, d, cx, 81.16, cz, roofFrameMat);
      for (let ix = 0; ix < cols; ix++) {
        for (let iz = 0; iz < rows; iz++) {
          const px = cx - (cols - 1) * stepX / 2 + ix * stepX;
          const pz = cz - (rows - 1) * stepZ / 2 + iz * stepZ;
          addBox(cw, 0.11, cd, px, 81.27, pz, mat);
        }
      }
    };
    addRoofArray(15.0, 7.0, 5, 9, roofSilverMat, 1.9, 1.05);
    addRoofArray(39.0, 7.0, 5, 9, roofCellMat, 1.9, 1.05);
    addBox(4.5, 1.2, 5, 35, 81.7, 19.8, pale);
    addBox(4.5, 1.2, 5, 15, 81.7, 19.8, pale);
    addBox(6, 1.7, 8, 42, 81.9, -1.2, pale);
    addBox(6, 1.7, 8, 8, 81.9, -1.2, pale);

    // 南侧下层玻璃中庭、入口雨篷和台阶（视频中从南侧可见）
    addBox(15.4, 21.6, 0.4, 25, 10.8, 48.85, podiumGlass);
    for (const mx of [17.4, 20.2, 23.0, 25.0, 27.0, 29.8, 32.6]) addBox(0.38, 21.6, 0.62, mx, 10.8, 48.65, white);
    for (const my of [4.2, 8.2, 12.2, 16.2, 20.2]) addBox(15.4, 0.34, 0.62, 25, my, 48.65, white);
    addBox(2.0, 22.0, 1.3, 16.6, 11.0, 48.65, white);
    addBox(2.0, 22.0, 1.3, 33.4, 11.0, 48.65, white);
    addBox(20.0, 0.5, 4.0, 25, 12.9, 51.0, white);
    addBox(22.5, 0.32, 1.0, 25, 0.16, 52.1, pale);
    addBox(22.5, 0.32, 1.0, 25, 0.48, 52.9, pale);
    addBox(22.5, 0.32, 1.0, 25, 0.80, 53.7, pale);

    // 裙楼两翼屋顶：西翼银灰采光/集热阵列，东翼米色屋面与设备
    addBox(8.4, 0.12, 17.4, -7.5, 24.08, 46.2, roofFrameMat);
    for (let ix = 0; ix < 3; ix++) {
      for (let iz = 0; iz < 8; iz++) {
        addBox(1.9, 0.1, 1.9, -10.25 + ix * 2.75, 24.18, 39.0 + iz * 2.1, roofSilverMat);
      }
    }
    addBox(14.2, 0.13, 19.5, 57.3, 24.07, 46.2, roofBeigeMat);
    addBox(3.0, 1.25, 3.6, 55.6, 24.74, 42.2, pale);
    addBox(2.2, 0.8, 2.6, 59.4, 24.52, 49.8, pale);
    addCylinder(0.24, 0.9, 61.0, 24.56, 43.8, roofFrameMat);
    addCylinder(0.24, 0.9, 54.0, 24.56, 52.4, roofFrameMat);
    // 两翼南立面的通高深色玻璃槽
    for (const x of [-2.4, 52.4]) addBox(1.25, 18.0, 0.18, x, 12.0, 58.06, towerGlass);

    // 裙楼两翼屋檐白色压顶
    for (const [x0, x1] of [[-15.0, 0.0], [50.0, 65.0]]) {
      addBox(x1 - x0, 0.38, 0.36, (x0 + x1) / 2, 24.22, 57.82, white);
      addBox(0.36, 0.38, 68.4, x0 + 0.12, 24.22, 23.4, white);
      addBox(0.36, 0.38, 68.4, x1 - 0.12, 24.22, 23.4, white);
      for (const y of [4.1, 8.0, 11.9, 15.8, 19.7]) {
        addBox(x1 - x0, 0.2, 0.3, (x0 + x1) / 2, y, 58.03, white);
      }
      addBox(0.34, 22.2, 0.34, x0 + 0.18, 11.1, 58.05, white);
      addBox(0.34, 22.2, 0.34, x1 - 0.18, 11.1, 58.05, white);
    }
  }

  function addTeaching1Details(b, group) {
    // 一教南立面入口细部：米黄瓷砖立面、横向线脚、深灰石材门廊、LED 屏、金字、台阶、花坛和球形灌木
    const theta = 9.31 * Math.PI / 180;
    const detail = new THREE.Group();
    detail.position.set(-195.665, 0, 141.065);
    detail.rotation.y = -theta;
    group.add(detail);
    const toTex = (canvas, repeat = false) => {
      const t = new THREE.CanvasTexture(canvas);
      t.encoding = THREE.sRGBEncoding;
      t.anisotropy = 8;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      return t;
    };
    const makeTileTexture = () => {
      const c = document.createElement('canvas'); c.width = c.height = 512;
      const g = c.getContext('2d');
      g.fillStyle = '#d3c7af'; g.fillRect(0, 0, 512, 512);
      for (let y = 0; y < 512; y += 16) {
        for (let x = 0; x < 512; x += 16) {
          g.fillStyle = (x / 16 + y / 16) % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(108,96,74,0.035)';
          g.fillRect(x, y, 16, 16);
        }
      }
      g.strokeStyle = 'rgba(111,99,77,0.23)'; g.lineWidth = 1;
      for (let k = 0; k <= 512; k += 16) {
        g.beginPath(); g.moveTo(k + 0.5, 0); g.lineTo(k + 0.5, 512); g.stroke();
        g.beginPath(); g.moveTo(0, k + 0.5); g.lineTo(512, k + 0.5); g.stroke();
      }
      for (let k = 0; k <= 512; k += 128) {
        g.strokeStyle = 'rgba(90,78,58,0.18)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(0, k + 0.5); g.lineTo(512, k + 0.5); g.stroke();
      }
      return toTex(c, true);
    };
    const makeGrayStoneTexture = () => {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d');
      g.fillStyle = '#626a66'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 900; i++) {
        g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)';
        g.fillRect(Math.random() * 256, Math.random() * 256, 1.5, 1.5);
      }
      g.strokeStyle = 'rgba(34,39,36,0.35)'; g.lineWidth = 1.2;
      for (let y = 0; y <= 256; y += 64) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(256, y + 0.5); g.stroke(); }
      for (let x = 0; x <= 256; x += 64) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, 256); g.stroke(); }
      return toTex(c, true);
    };
    const makeEntryGlassTexture = () => {
      const c = document.createElement('canvas'); c.width = 512; c.height = 256;
      const g = c.getContext('2d');
      const gr = g.createLinearGradient(0, 0, 512, 256);
      gr.addColorStop(0, '#233b3d'); gr.addColorStop(0.45, '#7d9ea2'); gr.addColorStop(0.7, '#517277'); gr.addColorStop(1, '#1d3134');
      g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
      g.save(); g.globalAlpha = 0.22; g.fillStyle = '#d5e6e3';
      for (let i = 0; i < 4; i++) {
        g.beginPath(); g.moveTo(-20 + i * 160, 256); g.lineTo(120 + i * 160, 0); g.lineTo(148 + i * 160, 0); g.lineTo(8 + i * 160, 256); g.fill();
      }
      g.restore();
      // 五扇玻璃门及门框
      g.strokeStyle = 'rgba(224,230,224,0.85)'; g.lineWidth = 6;
      for (const x of [0, 102, 205, 307, 410, 512]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 256); g.stroke(); }
      g.beginPath(); g.moveTo(0, 30); g.lineTo(512, 30); g.stroke();
      g.strokeStyle = 'rgba(25,34,34,0.75)'; g.lineWidth = 2.5;
      for (const x of [51, 153, 256, 358, 461]) { g.beginPath(); g.moveTo(x, 36); g.lineTo(x, 256); g.stroke(); }
      g.fillStyle = '#c9b16e';
      for (const x of [154, 357]) { g.fillRect(x - 16, 132, 5, 42); }
      return toTex(c);
    };
    const tileTex = makeTileTexture();
    const grayTex = makeGrayStoneTexture();
    const tileMat = new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.87, metalness: 0.01 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xe2d8c4, roughness: 0.82, metalness: 0.02 });
    const grayStone = new THREE.MeshStandardMaterial({ map: grayTex, roughness: 0.88, metalness: 0.04 });
    const entryGlass = new THREE.MeshStandardMaterial({
      map: makeEntryGlassTexture(), roughness: 0.16, metalness: 0.42, emissive: 0x0c1b1e, emissiveIntensity: 0.25
    });
    const metalWhite = new THREE.MeshStandardMaterial({ color: 0xd9ddd8, roughness: 0.38, metalness: 0.5 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x4d5656, roughness: 0.5, metalness: 0.45 });
    const darkBoard = new THREE.MeshStandardMaterial({ color: 0x101414, roughness: 0.55, metalness: 0.15 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xbf9550, roughness: 0.38, metalness: 0.6 });
    const shrubMat = new THREE.MeshStandardMaterial({ color: 0x2c4b30, roughness: 0.96, metalness: 0.0 });
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x24422e, roughness: 0.96, metalness: 0.0 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x564331, roughness: 0.96, metalness: 0.0 });
    const soilMat = new THREE.MeshStandardMaterial({ color: 0x47362a, roughness: 0.97, metalness: 0.0 });
    const flowerMat = new THREE.MeshStandardMaterial({ color: 0xc93a44, roughness: 0.75, metalness: 0.0 });
    const flowerOrange = new THREE.MeshStandardMaterial({ color: 0xd9832e, roughness: 0.75, metalness: 0.0 });

    const addBox = (w, h, d, x, y, z, mat, cast = true, recv = true) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = cast; m.receiveShadow = recv;
      m.userData.buildingId = b.id;
      detail.add(m); pickables.push(m);
      return m;
    };
    const addCyl = (r, h, x, y, z, mat, seg = 12) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
      m.userData.buildingId = b.id;
      detail.add(m); pickables.push(m);
      return m;
    };
    const addSphere = (r, x, y, z, mat, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), mat);
      m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = true; m.userData.buildingId = b.id;
      detail.add(m); pickables.push(m);
      return m;
    };
    const addCone = (r, h, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 12), mat);
      m.position.set(x, y, z); m.castShadow = true; m.userData.buildingId = b.id;
      detail.add(m); pickables.push(m);
      return m;
    };

    // 南立面基座、横向分层线脚、竖向壁柱
    for (const sx of [-1, 1]) {
      addBox(33.2, 0.88, 0.48, sx * 25.05, 0.44, 0.24, grayStone);
    }
    for (const y of [3.9, 7.58, 11.35, 15.1]) {
      addBox(83.2, 0.25, 0.3, -0.4, y, 0.18, trimMat);
    }
    for (const x of [-39.2, -30.6, -22, -14, 14, 22, 30.6, 39.2]) {
      addBox(0.56, 17.7, 0.3, x, 9.55, 0.16, tileMat);
    }
    // 女儿墙、屋面分段压顶、屋顶机房和天线
    addBox(83.8, 0.72, 0.44, -0.4, 19.35, 0.14, tileMat);
    addBox(84.2, 0.18, 0.58, -0.4, 19.79, 0.1, trimMat);
    for (const x of [-35.5, -27, -18.5, 18.5, 27, 35.5]) {
      addBox(5.1, 0.48, 0.52, x, 19.89, 0.1, tileMat);
    }
    addBox(11.5, 2.2, 5.2, -4.4, 20.2, -2.7, tileMat);
    addBox(12.1, 0.24, 5.8, -4.4, 21.42, -2.7, trimMat);
    addCyl(0.065, 8.2, -4.4, 24.55, -2.7, darkMetal, 8);
    // 屋顶女儿墙转角（南立面两端）
    for (const sx of [-1, 1]) {
      addBox(0.55, 1.0, 0.65, sx * 41.3, 19.3, 0.12, tileMat);
    }

    // 入口：深灰石材门廊、玻璃门组、雨篷、白色檐口
    for (const sx of [-1, 1]) {
      addBox(2.25, 4.85, 2.55, sx * 6.95, 2.425, 1.1, grayStone);
    }
    addBox(16.2, 0.5, 2.9, 0, 4.55, 1.1, grayStone);
    addBox(16.9, 0.45, 3.0, 0, 4.98, 1.1, tileMat);
    addBox(15.1, 1.08, 0.38, 0, 5.72, 2.55, tileMat);
    addBox(15.55, 0.14, 0.52, 0, 6.3, 2.55, trimMat);
    const doorGlass = new THREE.Mesh(new THREE.PlaneGeometry(11.35, 3.78), entryGlass);
    doorGlass.position.set(0, 1.9, 0.23); detail.add(doorGlass);
    for (const x of [-5.68, -2.84, 0, 2.84, 5.68]) addBox(0.16, 3.82, 0.17, x, 1.92, 0.37, metalWhite);
    addBox(11.4, 0.17, 0.17, 0, 3.88, 0.37, metalWhite);
    addBox(11.4, 0.14, 0.17, 0, 0.25, 0.37, metalWhite);
    addBox(0.06, 0.44, 0.09, -0.32, 1.28, 0.52, goldMat);
    addBox(0.06, 0.44, 0.09, 0.32, 1.28, 0.52, goldMat);

    // 台阶
    for (let i = 0; i < 4; i++) {
      const h = 0.16 * (4 - i);
      addBox(16.4 + i * 0.42, h, 0.42, 0, h / 2, 2.42 + i * 0.42, grayStone);
    }

    // LED 屏（黑色底、红色标语）
    addBox(14.6, 1.05, 0.28, 0, 6.92, 2.45, darkBoard);
    const led = document.createElement('canvas'); led.width = 1800; led.height = 150;
    const lg = led.getContext('2d');
    lg.fillStyle = '#080b0b'; lg.fillRect(0, 0, 1800, 150);
    lg.font = '700 92px "Microsoft YaHei", "Noto Sans SC", sans-serif';
    lg.textAlign = 'center'; lg.textBaseline = 'middle';
    lg.shadowColor = 'rgba(255,36,30,0.9)'; lg.shadowBlur = 16;
    lg.fillStyle = '#ff342c'; lg.fillText('严谨治学  勇于创新  精心育人  志在四方', 900, 80);
    const ledMesh = new THREE.Mesh(new THREE.PlaneGeometry(14.15, 0.82),
      new THREE.MeshBasicMaterial({ map: toTex(led) }));
    ledMesh.position.set(0, 6.92, 2.61); detail.add(ledMesh);

    // 金色校名/楼名
    const goldC = document.createElement('canvas'); goldC.width = 1000; goldC.height = 200;
    const gg = goldC.getContext('2d');
    gg.clearRect(0, 0, 1000, 200);
    gg.font = 'bold 130px "STXingkai", "STKaiti", "KaiTi", "SimSun", serif';
    gg.textAlign = 'center'; gg.textBaseline = 'middle';
    gg.fillStyle = 'rgba(45,30,10,0.35)'; gg.fillText('第一教学楼', 505, 108);
    const goldGrad = gg.createLinearGradient(0, 50, 0, 160);
    goldGrad.addColorStop(0, '#efd08d'); goldGrad.addColorStop(0.5, '#b98e43'); goldGrad.addColorStop(1, '#e1bb73');
    gg.fillStyle = goldGrad; gg.fillText('第一教学楼', 500, 102);
    const nameMesh = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 1.24),
      new THREE.MeshBasicMaterial({ map: toTex(goldC), transparent: true, side: THREE.DoubleSide }));
    nameMesh.position.set(0, 5.72, 2.76); detail.add(nameMesh);

    // 入口两侧球形灌木及方形石盆
    for (const sx of [-1, 1]) {
      addBox(2.4, 0.55, 2.4, sx * 12.4, 0.275, 3.5, grayStone);
      addBox(2.0, 0.72, 2.0, sx * 12.4, 0.9, 3.5, grayStone);
      addSphere(1.35, sx * 12.4, 2.35, 3.5, shrubMat, 1, 1.05, 1);
    }
    // 入口花坛
    addBox(7.6, 0.26, 1.9, 0, 0.13, 6.3, grayStone);
    addBox(7.1, 0.25, 1.42, 0, 0.34, 6.3, soilMat);
    addBox(6.75, 0.34, 1.16, 0, 0.58, 6.3, shrubMat);
    for (const [fx, fz, mat] of [
      [-2.6, 6.25, flowerMat], [-1.8, 6.0, flowerOrange], [-1.0, 6.35, flowerMat],
      [0.1, 6.1, flowerOrange], [0.9, 6.4, flowerMat], [1.7, 6.15, flowerOrange],
      [2.6, 6.3, flowerMat], [-2.2, 6.5, flowerOrange], [2.0, 6.55, flowerMat]
    ]) addSphere(0.22, fx, 0.88, fz, mat, 1, 0.72, 1);

    // 低矮绿篱和两棵雪松
    for (const sx of [-1, 1]) {
      addBox(8.5, 0.65, 1.0, sx * 22.5, 0.325, 2.95, shrubMat);
      addCyl(0.2, 4.0, sx * 26.0, 2.0, 7.4, trunkMat, 10);
      addCone(2.5, 4.2, sx * 26.0, 5.5, 7.4, pineMat);
      addCone(2.05, 3.8, sx * 26.0, 7.9, 7.4, pineMat);
      addCone(1.5, 3.2, sx * 26.0, 10.2, 7.4, pineMat);
    }
  }

  // 航拍参考中的屋顶光伏：按建筑主方向成排布置，避开屋顶轮廓外和女儿墙
  const solarFrameGeo = new THREE.BoxGeometry(2.28, 0.065, 1.22);
  const solarCellGeo = new THREE.BoxGeometry(2.1, 0.055, 1.04);
  const solarFrameMat = new THREE.MeshStandardMaterial({ color: 0xb9c4c5, roughness: 0.46, metalness: 0.55, side: THREE.DoubleSide });
  const solarCellMat = new THREE.MeshStandardMaterial({ color: 0x17314c, roughness: 0.3, metalness: 0.42, emissive: 0x050c16, emissiveIntensity: 0.28, side: THREE.DoubleSide });

  function addRoofSolarDetails(b, group) {
    const topPart = b.parts.reduce((a, p) => (p.height > a.height ? p : a), b.parts[0]);
    const ring = topPart.footprint;
    if (!ring || ring.length < 3) return;
    let cx = 0, cz = 0;
    for (const p of ring) { cx += p[0]; cz += p[1]; }
    cx /= ring.length; cz /= ring.length;
    let longest = 0, theta = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
      if (len > longest) { longest = len; theta = Math.atan2(dz, dx); }
    }
    const cosT = Math.cos(theta), sinT = Math.sin(theta);
    const local = ring.map((p) => {
      const dx = p[0] - cx, dz = p[1] - cz;
      return [dx * cosT + dz * sinT, -dx * sinT + dz * cosT];
    });
    let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
    for (const p of local) {
      xMin = Math.min(xMin, p[0]); xMax = Math.max(xMax, p[0]);
      zMin = Math.min(zMin, p[1]); zMax = Math.max(zMax, p[1]);
    }
    const W = xMax - xMin, D = zMax - zMin;
    if (W < 12 || D < 8) return;
    const isDorm = b.style === 'dorm';
    const band = Math.min(isDorm ? 4.0 : 3.0, Math.max(1.0, D * (isDorm ? 0.22 : 0.18)));
    const xStep = isDorm ? 3.05 : 3.25, zStep = isDorm ? 1.82 : 1.92;
    const pw = 2.1, pd = 1.04, margin = 0.18;
    const pointInRoof = (x, z) => {
      let inside = false;
      for (let i = 0, j = local.length - 1; i < local.length; j = i++) {
        const xi = local[i][0], zi = local[i][1], xj = local[j][0], zj = local[j][1];
        if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
      }
      return inside;
    };
    const candidates = [];
    for (let lz = -band; lz <= band + 1e-6; lz += zStep) {
      for (let lx = xMin + 1.4 + pw / 2; lx <= xMax - 1.4 - pw / 2; lx += xStep) {
        const hw = pw / 2 + margin, hd = pd / 2 + margin;
        if (pointInRoof(lx - hw, lz - hd) && pointInRoof(lx + hw, lz - hd) &&
            pointInRoof(lx - hw, lz + hd) && pointInRoof(lx + hw, lz + hd) &&
            pointInRoof(lx, lz)) {
          candidates.push([lx, lz]);
        }
      }
    }
    if (!candidates.length) return;
    const maxPanels = isDorm ? 72 : 44;
    const chosen = candidates.slice(0, maxPanels);
    const count = chosen.length;
    const roofY = topPart.height + 0.08;
    const tilt = 0.3;
    const frameInst = new THREE.InstancedMesh(solarFrameGeo, solarFrameMat, count);
    const cellInst = new THREE.InstancedMesh(solarCellGeo, solarCellMat, count);
    const dummy = new THREE.Object3D();
    dummy.rotation.order = 'YXZ';
    dummy.rotation.x = tilt;
    dummy.rotation.y = -theta;
    for (let i = 0; i < count; i++) {
      const [lx, lz] = chosen[i];
      const wx = cx + lx * cosT - lz * sinT;
      const wz = cz + lx * sinT + lz * cosT;
      dummy.position.set(wx, roofY + 0.34, wz);
      dummy.updateMatrix(); frameInst.setMatrixAt(i, dummy.matrix);
      dummy.position.set(wx, roofY + 0.42, wz);
      dummy.updateMatrix(); cellInst.setMatrixAt(i, dummy.matrix);
    }
    frameInst.instanceMatrix.needsUpdate = true;
    cellInst.instanceMatrix.needsUpdate = true;
    frameInst.castShadow = frameInst.receiveShadow = true;
    cellInst.castShadow = cellInst.receiveShadow = true;
    frameInst.userData.buildingId = b.id;
    cellInst.userData.buildingId = b.id;
    group.add(frameInst, cellInst);
    pickables.push(frameInst, cellInst);
  }

  // 航拍中弧形宿舍/大礼堂的深灰坡屋顶：外檐口 + 内缩平顶的四坡屋顶近似
  function hasAerialHipRoof(b) {
    const top = b.parts.reduce((a, p) => (p.height > a.height ? p : a), b.parts[0]);
    return b.style === 'dorm' && top.footprint.length > 6;
  }

  function addAerialHipRoof(b, group) {
    const topPart = b.parts.reduce((a, p) => (p.height > a.height ? p : a), b.parts[0]);
    const ring = topPart.footprint;
    if (!ring || ring.length < 3) return;
    let cx = 0, cz = 0;
    for (const p of ring) { cx += p[0]; cz += p[1]; }
    cx /= ring.length; cz /= ring.length;
    const H = topPart.height;
    const rise = b.id === 'hall' ? 3.0 : 2.25;
    const outer = ring.map((p) => [cx + (p[0] - cx) * 1.025, cz + (p[1] - cz) * 1.025]);
    const inner = ring.map((p) => [cx + (p[0] - cx) * 0.56, cz + (p[1] - cz) * 0.56]);
    const pos = [];
    const tri = (a, c, d) => pos.push(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      const o0 = [outer[i][0], H + 0.12, outer[i][1]], o1 = [outer[j][0], H + 0.12, outer[j][1]];
      const i0 = [inner[i][0], H + rise, inner[i][1]], i1 = [inner[j][0], H + rise, inner[j][1]];
      tri(o0, o1, i1); tri(o0, i1, i0);
    }
    const topCenter = [cx, H + rise, cz];
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      tri(topCenter, [inner[i][0], H + rise, inner[i][1]], [inner[j][0], H + rise, inner[j][1]]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      color: b.id === 'hall' ? 0x48534f : 0x343b3d,
      roughness: 0.88, metalness: 0.02, side: THREE.DoubleSide
    });
    const roof = new THREE.Mesh(geo, mat);
    roof.castShadow = true; roof.receiveShadow = true; roof.userData.buildingId = b.id;
    group.add(roof); pickables.push(roof);
    // 屋脊中央收口
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.5), mat);
    cap.position.set(cx, H + rise + 0.04, cz); cap.castShadow = true;
    cap.userData.buildingId = b.id; group.add(cap); pickables.push(cap);
  }

  // 春晖楼：淡粉色墙面 + 中央三层高度的拱形镂空中庭（视觉上做成深色玻璃拱洞）
  function addChunhuiDetails(b, group) {
    const ring = b.footprint;
    let best = null;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 50) continue;
      const mid = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
      if (!best || mid[1] > best.mid[1]) {
        const sign = dx >= 0 ? 1 : -1;
        best = { dx: dx * sign, dz: dz * sign, mid, len };
      }
    }
    if (!best) return;
    const theta = Math.atan2(best.dz, best.dx);
    const detail = new THREE.Group();
    detail.position.set(best.mid[0], 0, best.mid[1]);
    detail.rotation.y = -theta;
    group.add(detail);
    // 抬升后保持在地面的柱脚/台阶；父组整体抬高 2m 时用 -2 抵消
    const ground = new THREE.Group();
    ground.position.set(best.mid[0], -2, best.mid[1]);
    ground.rotation.y = -theta;
    group.add(ground);
    const pink = new THREE.MeshStandardMaterial({ color: 0xd2bcb6, roughness: 0.88, metalness: 0.01 });
    const pinkLight = new THREE.MeshStandardMaterial({ color: 0xe3d3cd, roughness: 0.88, metalness: 0.01 });
    const voidMat = new THREE.MeshBasicMaterial({ color: 0x070a0a, side: THREE.DoubleSide });
    const whiteMetal = new THREE.MeshStandardMaterial({ color: 0xd7dbd5, roughness: 0.42, metalness: 0.42 });
    const grayStone = new THREE.MeshStandardMaterial({ color: 0xb9b4ab, roughness: 0.9, metalness: 0.0 });
    const addBox = (w, h, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
      m.userData.buildingId = b.id; detail.add(m); pickables.push(m);
      return m;
    };
    const addGroundBox = (w, h, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
      m.userData.buildingId = b.id; ground.add(m); pickables.push(m);
      return m;
    };
    const addGroundCyl = (r, h, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.04, h, 16), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
      m.userData.buildingId = b.id; ground.add(m); pickables.push(m);
      return m;
    };
    // 按 Blender「中庭 · 通行轮廓」：宽 13m、高 13.4m，直边到 8.1m 后接椭圆拱顶到 12.4m
    const baseY = -2, IW = 6.5, OW = 8.2, springRel = 8.1, innerRise = 4.3, outerRise = 5.2;
    const archShape = (halfW, withHole) => {
      const s = new THREE.Shape();
      s.moveTo(halfW, baseY); s.lineTo(halfW, baseY + springRel);
      s.absellipse(0, baseY + springRel, halfW, halfW === IW ? innerRise : outerRise, 0, Math.PI, false);
      s.lineTo(-halfW, baseY); s.closePath();
      if (withHole) {
        const hole = new THREE.Path();
        hole.moveTo(IW, baseY); hole.lineTo(IW, baseY + springRel);
        hole.absellipse(0, baseY + springRel, IW, innerRise, 0, Math.PI, false);
        hole.lineTo(-IW, baseY); hole.closePath();
        s.holes.push(hole);
      }
      return s;
    };
    const frameGeo = new THREE.ExtrudeGeometry(archShape(OW, true), { depth: 0.7, bevelEnabled: false, curveSegments: 20 });
    const frame = new THREE.Mesh(frameGeo, pink);
    frame.position.set(0, 0.05, 0.0); frame.castShadow = true; frame.receiveShadow = true;
    frame.userData.buildingId = b.id; detail.add(frame); pickables.push(frame);
    // 真实通孔：重建前后墙，在墙体上开出三层高的半圆拱洞
    const depth = -Math.min(...ring.map((p) => {
      const dx = p[0] - best.mid[0], dz = p[1] - best.mid[1];
      return -dx * Math.sin(theta) + dz * Math.cos(theta);
    }));
    const wallMat = wallMats.chunhui;
    const moduleW = STYLE.chunhui.moduleW, floorH = 48 / 13;
    const makeWallGeo = (width, withArchHole) => {
      const s = new THREE.Shape();
      s.moveTo(-width / 2, -2); s.lineTo(width / 2, -2);
      s.lineTo(width / 2, 48); s.lineTo(-width / 2, 48); s.closePath();
      if (withArchHole) {
        const h = new THREE.Path();
        // 洞口一直开到地面，形成真正可以穿行的通拱
        h.moveTo(IW, -2); h.lineTo(IW, baseY + springRel);
        h.absellipse(0, baseY + springRel, IW, innerRise, 0, Math.PI, false);
        h.lineTo(-IW, -2); h.closePath();
        s.holes.push(h);
      }
      const geo = new THREE.ShapeGeometry(s, 24);
      const pos = geo.attributes.position, uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        uv.setXY(i, (pos.getX(i) + width / 2) / (moduleW * 2), (pos.getY(i) + 2) / (2 * floorH));
      }
      uv.needsUpdate = true;
      return geo;
    };
    const addWallMesh = (geo, rotY, px, pz) => {
      const m = new THREE.Mesh(geo, wallMat);
      m.rotation.y = rotY; m.position.set(px, 0, pz);
      m.castShadow = true; m.receiveShadow = true; m.userData.buildingId = b.id;
      detail.add(m); pickables.push(m);
      return m;
    };
    addWallMesh(makeWallGeo(best.len, true), 0, 0, 0);
    addWallMesh(makeWallGeo(best.len, true), Math.PI, 0, -depth);
    addWallMesh(makeWallGeo(depth, false), Math.PI / 2, best.len / 2 - 0.02, -depth / 2);
    addWallMesh(makeWallGeo(depth, false), -Math.PI / 2, -best.len / 2 + 0.02, -depth / 2);
    // Blender「春晖楼 · 穿楼步道」：贯穿通孔的浅灰铺装
    addGroundBox(13.4, 0.06, 24.0, 0, 0.03, -depth / 2, grayStone);
    // 拱脚及顶部粉色线脚
    addBox(20.2, 0.35, 0.9, 0, baseY + springRel + outerRise + 0.2, 0.4, pinkLight);
    for (const sx of [-1, 1]) {
      addBox(2.3, springRel, 1.0, sx * (OW - 1.15), baseY + springRel / 2, 0.36, pinkLight);
    }
    // 两侧墙面的竖向淡粉色壁柱
    for (const x of [-38, -29, -20, 20, 29, 38]) {
      addBox(0.9, 46.2, 0.34, x, 24.0, 0.08, pink);
    }
  }

  // 基础教学楼：按 Blender 合并体块补屋顶帽、屋顶设备、中轴玻璃和竖肋
  function addJichuBlenderDetails(b, group) {
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x4b5658, roughness: 0.84, metalness: 0.04, side: THREE.DoubleSide });
    const boxMat = new THREE.MeshStandardMaterial({ color: 0x8b9491, roughness: 0.8, metalness: 0.06 });
    const stone = new THREE.MeshStandardMaterial({ color: 0xe1ddd2, roughness: 0.86, metalness: 0.02 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x29434a, roughness: 0.22, metalness: 0.35, emissive: 0x071113, emissiveIntensity: 0.25 });
    const frame = new THREE.MeshStandardMaterial({ color: 0xcfd5d1, roughness: 0.45, metalness: 0.35 });
    const addPick = (m) => {
      m.castShadow = true; m.receiveShadow = true; m.userData.buildingId = b.id;
      group.add(m); pickables.push(m); return m;
    };
    // 75.5 → 80.5 m 的屋面帽（四坡收口）
    for (const cap of (b.roofCaps || [])) {
      const ring = cap.footprint;
      let cx = 0, cz = 0;
      for (const p of ring) { cx += p[0]; cz += p[1]; }
      cx /= ring.length; cz /= ring.length;
      const inner = ring.map((p) => [cx + (p[0] - cx) * 0.58, cz + (p[1] - cz) * 0.58]);
      const pos = [];
      const tri = (a, c, d) => pos.push(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]);
      for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length;
        const o0 = [ring[i][0], cap.base, ring[i][1]], o1 = [ring[j][0], cap.base, ring[j][1]];
        const i0 = [inner[i][0], cap.top, inner[i][1]], i1 = [inner[j][0], cap.top, inner[j][1]];
        tri(o0, o1, i1); tri(o0, i1, i0);
      }
      const center = [cx, cap.top, cz];
      for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length;
        tri(center, [inner[i][0], cap.top, inner[i][1]], [inner[j][0], cap.top, inner[j][1]]);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.computeVertexNormals();
      addPick(new THREE.Mesh(geo, roofMat));
    }
    // 屋顶设备块（80.5 → 83.8 / 83.2 m）
    for (const box of (b.roofBoxes || [])) {
      const h = box.top - box.base;
      const wallGeo = buildWallGeometry([{ footprint: box.footprint, height: h, floors: 1 }], 4);
      const walls = new THREE.Mesh(wallGeo, boxMat);
      walls.position.y = box.base; addPick(walls);
      const topGeo = buildUpFacesGeometry([{ ring: box.footprint, y: box.top }], null);
      addPick(new THREE.Mesh(topGeo, boxMat));
    }
    // 主楼南立面的中轴玻璃与石材竖肋
    const main = b.parts.reduce((a, p) => (p.height > a.height ? p : a), b.parts[0]);
    const ring = main.footprint;
    let best = null;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 40) continue;
      const mid = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
      if (!best || mid[1] > best.mid[1]) {
        const sign = dx >= 0 ? 1 : -1;
        best = { dx: dx * sign, dz: dz * sign, mid, len };
      }
    }
    if (!best) return;
    const detail = new THREE.Group();
    detail.position.set(best.mid[0], 0, best.mid[1]);
    detail.rotation.y = -Math.atan2(best.dz, best.dx);
    group.add(detail);
    const H = main.height;
    const gy0 = 24, gy1 = H - 0.5;
    const addBox = (w, h, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
      m.userData.buildingId = b.id; detail.add(m); pickables.push(m); return m;
    };
    addBox(8.0, gy1 - gy0, 0.16, 0, (gy0 + gy1) / 2, 0.06, glass);
    for (const x of [-1.95, 0, 1.95]) addBox(0.12, gy1 - gy0 - 0.2, 0.14, x, (gy0 + gy1) / 2, 0.16, frame);
    for (const y of [gy0, 39, 54, gy1]) addBox(8.8, 0.28, 0.34, 0, y, 0.18, stone);
    for (const x of [-4.3, 4.3]) addBox(0.34, gy1 - gy0 + 0.3, 0.34, x, (gy0 + gy1) / 2, 0.18, stone);
    addBox(best.len * 0.94, 0.22, 0.55, 0, H - 0.12, 0.24, stone);
  }

  // 开元楼：按 Blender 历史建筑细部补入口门廊、檐口和红星
  function addKaiyuanDetails(b, group) {
    const ring = b.footprint;
    let best = null;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 50) continue;
      const mid = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
      if (!best || mid[1] > best.mid[1]) {
        const sign = dx >= 0 ? 1 : -1;
        best = { dx: dx * sign, dz: dz * sign, mid, len };
      }
    }
    if (!best) return;
    const theta = Math.atan2(best.dz, best.dx);
    const detail = new THREE.Group();
    detail.position.set(best.mid[0], 0, best.mid[1]);
    detail.rotation.y = -theta;
    group.add(detail);
    const H = b.parts[0].height;
    const stone = new THREE.MeshStandardMaterial({ color: 0xe1ddd2, roughness: 0.88, metalness: 0.01 });
    const stoneDark = new THREE.MeshStandardMaterial({ color: 0xc9bfb0, roughness: 0.9, metalness: 0.0 });
    const red = new THREE.MeshStandardMaterial({ color: 0xb5211b, roughness: 0.48, metalness: 0.12, emissive: 0x260504, emissiveIntensity: 0.25 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd8b664, roughness: 0.4, metalness: 0.55 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x4a2b18, roughness: 0.72, metalness: 0.02 });
    const addBox = (w, h, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
      m.userData.buildingId = b.id; detail.add(m); pickables.push(m);
      return m;
    };
    const addCyl = (r, h, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.05, h, 16), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
      m.userData.buildingId = b.id; detail.add(m); pickables.push(m);
      return m;
    };
    // 檐口线脚
    addBox(best.len * 0.94, 0.24, 0.6, 0, H - 0.12, 0.28, stone);
    // 入口门廊：台基、四柱、檐部和木门
    for (let i = 0; i < 3; i++) {
      addBox(8.2 + i * 0.6, 0.16, 0.5, 0, 0.08, 2.4 + i * 0.48, stoneDark);
    }
    addBox(8.0, 0.24, 3.1, 0, 0.38, 1.9, stoneDark);
    for (const x of [-3.05, -1.35, 1.35, 3.05]) addCyl(0.27, 3.85, x, 2.45, 2.95, stone);
    addBox(7.5, 0.42, 3.5, 0, 4.55, 2.0, stone);
    addBox(8.1, 0.22, 3.9, 0, 4.86, 2.0, stoneDark);
    addBox(4.2, 0.18, 0.18, 0, 4.82, 3.72, red);
    addBox(4.0, 2.85, 0.1, 0, 2.0, 0.08, wood);
    addBox(4.55, 0.22, 0.24, 0, 3.62, 0.16, stoneDark);
    addBox(0.2, 3.1, 0.24, -2.2, 2.0, 0.16, stoneDark);
    addBox(0.2, 3.1, 0.24, 2.2, 2.0, 0.16, stoneDark);
    addBox(0.16, 2.6, 0.12, 0, 2.0, 0.25, stone);
    // 门廊牌匾（参考校园老照片：深红底金字）
    const sc = document.createElement('canvas'); sc.width = 1024; sc.height = 160;
    const sg = sc.getContext('2d');
    sg.fillStyle = '#761b17'; sg.fillRect(0, 0, 1024, 160);
    sg.strokeStyle = '#d9b565'; sg.lineWidth = 8; sg.strokeRect(10, 10, 1004, 140);
    sg.fillStyle = '#f3dea7'; sg.textAlign = 'center'; sg.textBaseline = 'middle';
    sg.font = 'bold 92px "STKaiti", "KaiTi", "SimSun", serif';
    sg.fillText('石家庄铁道大学', 512, 84);
    const signTex = new THREE.CanvasTexture(sc);
    signTex.encoding = THREE.sRGBEncoding;
    signTex.anisotropy = 8;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 0.62), new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide }));
    sign.position.set(0, 4.82, 3.83);
    detail.add(sign);
    // 门廊上方红星：金色描边 + 红色主体
    const makeStar = (R0, r0) => {
      const s = new THREE.Shape();
      for (let i = 0; i < 10; i++) {
        const rad = i % 2 ? r0 : R0;
        const a = -Math.PI / 2 + i * Math.PI / 5;
        const px = Math.cos(a) * rad, py = Math.sin(a) * rad;
        if (i === 0) s.moveTo(px, py); else s.lineTo(px, py);
      }
      s.closePath();
      return s;
    };
    const goldStar = new THREE.Mesh(new THREE.ExtrudeGeometry(makeStar(0.92, 0.40), { depth: 0.13, bevelEnabled: false }), gold);
    goldStar.position.set(0, H - 0.95, 0.16);
    goldStar.userData.buildingId = b.id; detail.add(goldStar); pickables.push(goldStar);
    const star = new THREE.Mesh(new THREE.ExtrudeGeometry(makeStar(0.78, 0.34), { depth: 0.14, bevelEnabled: false }), red);
    star.position.set(0, H - 0.95, 0.21);
    star.userData.buildingId = b.id; detail.add(star); pickables.push(star);
  }

  for (const b of buildings) {
    const styleName = b.id === 'chunhui' ? 'chunhui' : (STYLE[b.style] ? b.style : 'tile');
    const cfg = STYLE[styleName];
    const group = new THREE.Group();
    group.name = 'building-' + b.id;

    // 同一栋楼可按体块使用不同立面：18栋塔楼为石材 + 玻璃槽，连接体为玻璃幕墙
    const wallGroups = new Map();
    for (const part of b.parts) {
      const partStyle = STYLE[part.style] ? part.style : styleName;
      if (!wallGroups.has(partStyle)) wallGroups.set(partStyle, []);
      wallGroups.get(partStyle).push(part);
    }
    for (const [partStyle, parts] of wallGroups) {
      const wallGeo = buildWallGeometry(parts, STYLE[partStyle].moduleW);
      const wallMesh = new THREE.Mesh(wallGeo, wallMats[partStyle]);
      wallMesh.castShadow = true; wallMesh.receiveShadow = true;
      wallMesh.userData.buildingId = b.id;
      if (b.id === 'chunhui') wallMesh.visible = false;
      group.add(wallMesh);
      pickables.push(wallMesh);
    }

    if (b.roof === 'gable') {
      const gable = buildGableRoof(b);
      if (gable) {
        group.add(gable.roofMesh, gable.endMesh);
        pickables.push(gable.roofMesh, gable.endMesh);
      }
    } else {
      const uvFn = b.roof === 'plain'
        ? (x, z) => [x / 16, z / 16]
        : (x, z) => [uOf(x), vOf(z)];
      const roofGeo = buildUpFacesGeometry(
        b.parts.map((p) => ({ ring: p.footprint, y: p.height })),
        uvFn
      );
      const roofMesh = new THREE.Mesh(roofGeo, b.roof === 'plain' ? flatRoofMat : roofMat);
      roofMesh.castShadow = true; roofMesh.receiveShadow = true;
      roofMesh.userData.buildingId = b.id;
      group.add(roofMesh);
      pickables.push(roofMesh);
    }
    // 平屋顶建筑增加一圈女儿墙压顶，让远景轮廓和第一人称近景都更细腻
    if (b.roof !== 'gable' && !hasAerialHipRoof(b)) {
      for (const part of b.parts) {
        const e = bboxOfRing(part.footprint);
        const cx = (e.minX + e.maxX) / 2, cz = (e.minZ + e.maxZ) / 2;
        const ring = part.footprint.map((p) => [cx + (p[0] - cx) * 1.012, cz + (p[1] - cz) * 1.012]);
        const pgeo = buildWallGeometry([{ footprint: ring, height: 0.34, floors: 1 }], 4);
        const pm = new THREE.Mesh(pgeo, parapetMat);
        pm.position.y = part.height - 0.035;
        pm.receiveShadow = true; pm.userData.buildingId = b.id;
        group.add(pm); pickables.push(pm);
      }
    }
    if (b.id === 'new-dorm') {
      // 18栋三座塔楼的深灰/炭黑压顶（照片中的深色屋顶收边）
      const capMat = new THREE.MeshStandardMaterial({ color: 0x262b2d, roughness: 0.82, metalness: 0.08, side: THREE.DoubleSide });
      const capParts = b.parts;
      const capGeo = buildUpFacesGeometry(
        capParts.map((p) => ({ ring: p.footprint, y: p.height + 0.06 })),
        null
      );
      const capMesh = new THREE.Mesh(capGeo, capMat);
      capMesh.receiveShadow = true;
      capMesh.userData.buildingId = b.id;
      group.add(capMesh);
      pickables.push(capMesh);
    }
    if (b.id === 'keji') {
      // 科技楼主塔西立面的竖排红色校名（图三实拍）
      const tower = b.parts.reduce((a, p) => (p.height > a.height ? p : a), b.parts[0]);
      const ring = tower.footprint;
      let best = null;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], c = ring[(i + 1) % ring.length];
        const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
        if (len < 0.1) continue;
        const nx = dz / len, nz = -dx / len;
        const mid = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
        if (!best || nx < best.nx) best = { nx, nz, mid, len };
      }
      if (best) {
        const tc = document.createElement('canvas'); tc.width = 240; tc.height = 1400;
        const tg = tc.getContext('2d');
        tg.clearRect(0, 0, 240, 1400);
        tg.strokeStyle = '#a91f22'; tg.lineWidth = 13;
        tg.beginPath(); tg.arc(120, 125, 82, 0, Math.PI * 2); tg.stroke();
        tg.fillStyle = '#a91f22'; tg.font = 'bold 46px "Microsoft YaHei", sans-serif';
        tg.textAlign = 'center'; tg.textBaseline = 'middle'; tg.fillText('TD', 120, 124);
        tg.font = 'bold 132px "STKaiti", "KaiTi", "SimSun", serif';
        '石家庄铁道大学'.split('').forEach((ch, i) => tg.fillText(ch, 120, 310 + i * 134));
        const tex = new THREE.CanvasTexture(tc);
        tex.encoding = THREE.sRGBEncoding;
        tex.anisotropy = 8;
        const sign = new THREE.Mesh(
          new THREE.PlaneGeometry(3.6, 23.4),
          new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide })
        );
        sign.position.set(best.mid[0] + best.nx * 0.12, tower.height * 0.69, best.mid[1] + best.nz * 0.12);
        sign.rotation.y = Math.atan2(best.nx, best.nz);
        group.add(sign);
      }
    }
    if (b.id === 'jichu') addJichuBlenderDetails(b, group);
    if (b.id === 'teaching-1') addTeaching1Details(b, group);
    if (b.id === 'chunhui') addChunhuiDetails(b, group);
    if (b.id === 'kaiyuan') addKaiyuanDetails(b, group);
    if (b.id === 'chunhui') group.position.y = 2;
    if (hasAerialHipRoof(b)) addAerialHipRoof(b, group);
    if (['dorm', 'tile', 'brick', 'modern', 'canteen', 'white'].includes(b.style) &&
        !['jichu', 'teaching-1', 'new-dorm', 'keji', 'rongchuang', 'chunhui'].includes(b.id) &&
        b.roof !== 'gable' && b.roof !== 'plain' && !hasAerialHipRoof(b)) addRoofSolarDetails(b, group);
    // 楼板底部（不出现在画面中，但帮助阴影/一致性）
    group.matrixAutoUpdate = false;
    group.updateMatrix();
    scene.add(group);
    groupsById.set(b.id, group);
  }

  // ------------------------------------------------------------
  // 树木（InstancedMesh，两层树冠）
  // ------------------------------------------------------------
  const treeMeshes = [];
  const treeSites = (DATA.trees || []).slice();
  // 对照校园实景照片：在主要道路两侧补行道树，形成林荫路
  (function addAvenueTrees() {
    const widths = { secondary: 10, tertiary: 8, residential: 6, living_street: 5 };
    const insideRing = (ring, x, z) => {
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
        if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi)) inside = !inside;
      }
      return inside;
    };
    const inCampus = (x, z) => insideRing(BOUNDARY, x, z);
    const nearBuilding = (x, z) => buildings.some((b) => {
      const e = b._extent;
      return x > e.minX - 1.2 && x < e.maxX + 1.2 && z > e.minZ - 1.2 && z < e.maxZ + 1.2;
    });
    const tooClose = (x, z, limit) => treeSites.some((t) => Math.hypot(t.x - x, t.z - z) < limit);
    const keepClear = buildings.filter((b) => ['kaiyuan', 'teaching-1'].includes(b.id)).map((b) => b._center);
    let serial = 0;
    for (const r of (DATA.roads || [])) {
      const w = widths[r.highway];
      if (!w || !r.points || r.points.length < 2) continue;
      let acc = 0, next = 14;
      for (let i = 0; i < r.points.length - 1; i++) {
        const a = r.points[i], b = r.points[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (len < 0.1) continue;
        const nx = -dz / len, nz = dx / len;
        while (next <= acc + len) {
          const t = (next - acc) / len;
          for (const side of [-1, 1]) {
            const x = a[0] + dx * t + nx * side * (w / 2 + 2.35);
            const z = a[1] + dz * t + nz * side * (w / 2 + 2.35);
            if (!inCampus(x, z) || nearBuilding(x, z) || tooClose(x, z, 4.3) ||
                keepClear.some((c) => Math.hypot(c[0] - x, c[1] - z) < 10)) continue;
            treeSites.push({ x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, r: 2.05 + (serial % 8) * 0.08 });
            serial++;
          }
          next += 26;
        }
        acc += len;
      }
    }
  })();
  function makeCanopyGeometry() {
    // 低面数 stylized 树冠：二十面体细分 1 级 + 确定性噪声，每个面独立顶点 → 自然平面着色叶团。
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const n = 1
        + 0.17 * Math.sin(x * 3.9 + y * 2.7 + 0.6)
        + 0.13 * Math.cos(z * 4.7 + x * 2.1)
        + 0.10 * Math.sin(y * 6.3 - z * 3.3);
      const taper = y < 0 ? 1 + y * 0.18 : 1 - y * 0.06;
      pos.setXYZ(i, x * n * taper, y * n, z * n * taper);
    }
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }
  function buildTrees() {
    const list = treeSites;
    if (!list.length) return;
    const n = list.length;
    const trunkGeo = new THREE.CylinderGeometry(1, 1.18, 1, 6);
    trunkGeo.translate(0, 0.5, 0);
    const canopyGeo = makeCanopyGeometry();
    const barkCanvas = document.createElement('canvas'); barkCanvas.width = 128; barkCanvas.height = 256;
    const barkCtx = barkCanvas.getContext('2d');
    barkCtx.fillStyle = '#5b4734'; barkCtx.fillRect(0, 0, 128, 256);
    let barkSeed = 73;
    const barkRnd = () => { barkSeed = (barkSeed * 9301 + 49297) % 233280; return barkSeed / 233280; };
    for (let i = 0; i < 240; i++) {
      barkCtx.strokeStyle = barkRnd() < 0.55
        ? `rgba(32,23,15,${0.08 + barkRnd() * 0.2})`
        : `rgba(161,132,96,${0.05 + barkRnd() * 0.13})`;
      barkCtx.lineWidth = 0.7 + barkRnd() * 1.5;
      const x = barkRnd() * 128, y = barkRnd() * 256;
      barkCtx.beginPath(); barkCtx.moveTo(x, y); barkCtx.lineTo(x + (barkRnd() - 0.5) * 8, y + 12 + barkRnd() * 34); barkCtx.stroke();
    }
    const barkTex = new THREE.CanvasTexture(barkCanvas);
    barkTex.wrapS = barkTex.wrapT = THREE.RepeatWrapping;
    barkTex.encoding = THREE.sRGBEncoding;
    barkTex.anisotropy = maxAniso;
    const trunkMat = new THREE.MeshStandardMaterial({ map: barkTex, color: 0xffffff, roughness: 0.95 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x365431, roughness: 0.94, metalness: 0.0 });
    const canopyMat2 = new THREE.MeshStandardMaterial({ color: 0x4c6938, roughness: 0.94, metalness: 0.0 });
    const canopyMat3 = new THREE.MeshStandardMaterial({ color: 0x5d7b43, roughness: 0.94, metalness: 0.0 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, n);
    const canopies2 = new THREE.InstancedMesh(canopyGeo, canopyMat2, n);
    const canopies3 = new THREE.InstancedMesh(canopyGeo, canopyMat3, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    trunks.castShadow = true; trunks.receiveShadow = true;
    canopies.castShadow = true; canopies.receiveShadow = true;
    canopies2.castShadow = true; canopies2.receiveShadow = true;
    canopies3.castShadow = true; canopies3.receiveShadow = true;
    for (let i = 0; i < n; i++) {
      const t = list[i];
      const r = t.r || 2.4;
      const trunkH = 2.0 + r * 0.8;
      const canopyY = trunkH + r * 0.62;
      // 树干
      p.set(t.x, 0, t.z); q.identity(); s.set(r * 0.13, trunkH + r * 0.35, r * 0.13);
      m.compose(p, q, s); trunks.setMatrixAt(i, m);
      // 主树冠
      p.set(t.x, canopyY, t.z); q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (i * 1.618) % TAU);
      s.set(r * 1.06, r * 0.98, r * 1.02);
      m.compose(p, q, s); canopies.setMatrixAt(i, m);
      // 副树冠
      const ang = (i * 2.399) % TAU;
      p.set(t.x + Math.cos(ang) * r * 0.5, canopyY + r * 0.28, t.z + Math.sin(ang) * r * 0.5);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang * 1.7);
      s.set(r * 0.68, r * 0.62, r * 0.68);
      m.compose(p, q, s); canopies2.setMatrixAt(i, m);
      // 顶部亮叶层
      const ang3 = (i * 3.317) % TAU;
      p.set(t.x + Math.cos(ang3) * r * 0.24, canopyY + r * 0.48, t.z + Math.sin(ang3) * r * 0.24);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang3 * 1.9);
      s.set(r * 0.5, r * 0.42, r * 0.5);
      m.compose(p, q, s); canopies3.setMatrixAt(i, m);
    }
    [trunks, canopies, canopies2, canopies3].forEach((mesh) => {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      scene.add(mesh);
      treeMeshes.push(mesh);
    });
  }
  buildTrees();
  // 树池：树根周围的深色种植土与浅色石质收边
  (function buildTreeWells() {
    const list = treeSites;
    if (!list.length) return;
    const pitGeo = new THREE.CircleGeometry(1, 14);
    pitGeo.rotateX(-Math.PI / 2);
    const ringGeo = new THREE.RingGeometry(0.92, 1.06, 16);
    ringGeo.rotateX(-Math.PI / 2);
    const pitMat = new THREE.MeshStandardMaterial({ color: 0x393a2d, roughness: 1.0, transparent: true, opacity: 0.72, depthWrite: false });
    const ringMat = new THREE.MeshStandardMaterial({ color: 0xb8b0a0, roughness: 0.94, side: THREE.DoubleSide });
    const pits = new THREE.InstancedMesh(pitGeo, pitMat, list.length);
    const rings = new THREE.InstancedMesh(ringGeo, ringMat, list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    list.forEach((t, i) => {
      const radius = 0.9 + (i % 4) * 0.08;
      p.set(t.x, 0.052, t.z); s.set(radius, 1, radius);
      m.compose(p, q, s); pits.setMatrixAt(i, m);
      p.y = 0.061; rings.setMatrixAt(i, m);
    });
    pits.instanceMatrix.needsUpdate = true; rings.instanceMatrix.needsUpdate = true;
    pits.frustumCulled = false; rings.frustumCulled = false;
    pits.renderOrder = 1;
    scene.add(pits, rings);
    treeMeshes.push(pits, rings);
  })();

  // 花坛：沿主要道路人行道外侧布置低矮石质花池，给自由探索增加色彩层次
  (function buildFlowerBeds() {
    const widths = { secondary: 10, tertiary: 8, residential: 6, living_street: 5 };
    const insideRing = (ring, x, z) => {
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
        if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi)) inside = !inside;
      }
      return inside;
    };
    const nearBuilding = (x, z) => buildings.some((b) => {
      const e = b._extent;
      return x > e.minX - 1.5 && x < e.maxX + 1.5 && z > e.minZ - 1.5 && z < e.maxZ + 1.5;
    });
    const beds = [];
    let serial = 0;
    for (const r of (DATA.roads || [])) {
      const w = widths[r.highway];
      if (!w || !r.points || r.points.length < 2) continue;
      let acc = 0, next = 30, side = 1;
      for (let i = 0; i < r.points.length - 1; i++) {
        const a = r.points[i], b = r.points[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (len < 0.1) continue;
        const nx = -dz / len, nz = dx / len;
        while (next <= acc + len) {
          const t = (next - acc) / len;
          const x = a[0] + dx * t + nx * side * (w / 2 + 3.65);
          const z = a[1] + dz * t + nz * side * (w / 2 + 3.65);
          if (insideRing(BOUNDARY, x, z) && !nearBuilding(x, z) &&
              !treeSites.some((tr) => Math.hypot(tr.x - x, tr.z - z) < 2.8) &&
              !beds.some((bd) => Math.hypot(bd.x - x, bd.z - z) < 7)) {
            beds.push({ x, z, angle: Math.atan2(dz, dx), variant: serial % 4 });
            serial++;
          }
          side *= -1; next += 58;
        }
        acc += len;
      }
    }
    if (!beds.length) return;
    const n = beds.length;
    const planterGeo = new THREE.BoxGeometry(2.7, 0.36, 1.15);
    planterGeo.translate(0, 0.18, 0);
    const soilGeo = new THREE.BoxGeometry(2.38, 0.06, 0.84);
    soilGeo.translate(0, 0.39, 0);
    const planterMat = new THREE.MeshStandardMaterial({ color: 0xbcb4a5, roughness: 0.92 });
    const soilMat = new THREE.MeshStandardMaterial({ color: 0x3d3528, roughness: 1.0 });
    const planters = new THREE.InstancedMesh(planterGeo, planterMat, n);
    const soils = new THREE.InstancedMesh(soilGeo, soilMat, n);
    const foliageGeo = new THREE.SphereGeometry(1, 8, 4);
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0x506b3f, roughness: 0.95 });
    const foliage = new THREE.InstancedMesh(foliageGeo, foliageMat, n);
    const flowerGeo = new THREE.IcosahedronGeometry(0.13, 1);
    const flowerMats = [0xd94747, 0xe4b63f, 0xe9ddc0, 0xc86b91].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 }));
    const placements = [[], [], [], []];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const Y = new THREE.Vector3(0, 1, 0);
    beds.forEach((bed, i) => {
      q.setFromAxisAngle(Y, -bed.angle);
      p.set(bed.x, 0.045, bed.z); s.set(1, 1, 1);
      m.compose(p, q, s); planters.setMatrixAt(i, m); soils.setMatrixAt(i, m);
      p.set(bed.x, 0.46, bed.z); s.set(1.14, 0.16, 0.43);
      m.compose(p, q, s); foliage.setMatrixAt(i, m);
      for (let k = 0; k < 12; k++) {
        const lx = (k % 6 - 2.5) * 0.38 + ((i + k) % 3 - 1) * 0.05;
        const lz = (k < 6 ? -0.22 : 0.22) + ((i + k) % 2 - 0.5) * 0.08;
        const wx = bed.x + Math.cos(bed.angle) * lx + Math.sin(bed.angle) * lz;
        const wz = bed.z - Math.sin(bed.angle) * lx + Math.cos(bed.angle) * lz;
        const m2 = new THREE.Matrix4();
        m2.compose(new THREE.Vector3(wx, 0.62 + ((i + k) % 3) * 0.035, wz), new THREE.Quaternion(), new THREE.Vector3(0.9 + ((i + k) % 3) * 0.12, 0.9, 0.9));
        placements[(bed.variant + k) % 4].push(m2);
      }
    });
    planters.instanceMatrix.needsUpdate = true; soils.instanceMatrix.needsUpdate = true;
    foliage.instanceMatrix.needsUpdate = true;
    planters.frustumCulled = false; soils.frustumCulled = false; foliage.frustumCulled = false;
    scene.add(planters, soils, foliage);
    treeMeshes.push(planters, soils, foliage);
    placements.forEach((arr, ci) => {
      if (!arr.length) return;
      const mesh = new THREE.InstancedMesh(flowerGeo, flowerMats[ci], arr.length);
      arr.forEach((mat, i) => mesh.setMatrixAt(i, mat));
      mesh.instanceMatrix.needsUpdate = true; mesh.frustumCulled = false;
      scene.add(mesh); treeMeshes.push(mesh);
    });
  })();

  // 长椅：沿主要道路人行道布置，增加可停留、可观赏的街道细节
  (function buildBenches() {
    const widths = { secondary: 10, tertiary: 8, residential: 6, living_street: 5 };
    const insideRing = (ring, x, z) => {
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
        if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi)) inside = !inside;
      }
      return inside;
    };
    const nearBuilding = (x, z) => buildings.some((b) => {
      const e = b._extent;
      return x > e.minX - 1.5 && x < e.maxX + 1.5 && z > e.minZ - 1.5 && z < e.maxZ + 1.5;
    });
    const benches = [];
    for (const r of (DATA.roads || [])) {
      const w = widths[r.highway];
      if (!w || !r.points || r.points.length < 2) continue;
      let acc = 0, next = 44, side = 1;
      for (let i = 0; i < r.points.length - 1; i++) {
        const a = r.points[i], b = r.points[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (len < 0.1) continue;
        const nx = -dz / len, nz = dx / len;
        while (next <= acc + len) {
          const t = (next - acc) / len;
          const x = a[0] + dx * t + nx * side * (w / 2 + 1.15);
          const z = a[1] + dz * t + nz * side * (w / 2 + 1.15);
          if (insideRing(BOUNDARY, x, z) && !nearBuilding(x, z) &&
              !treeSites.some((tr) => Math.hypot(tr.x - x, tr.z - z) < 2.7) &&
              !benches.some((bd) => Math.hypot(bd.x - x, bd.z - z) < 20)) {
            benches.push({ x, z, angle: Math.atan2(dz, dx), side });
          }
          side *= -1; next += 62;
        }
        acc += len;
      }
    }
    if (!benches.length) return;
    const wood = new THREE.MeshStandardMaterial({ color: 0x6c4a2e, roughness: 0.82, metalness: 0.02 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x313a3c, roughness: 0.6, metalness: 0.45 });
    const seatGeo = new THREE.BoxGeometry(1.9, 0.1, 0.55);
    const backGeo = new THREE.BoxGeometry(1.9, 0.5, 0.08);
    const legGeo = new THREE.BoxGeometry(0.08, 0.5, 0.48);
    for (const bench of benches) {
      const g = new THREE.Group();
      g.position.set(bench.x, 0.09, bench.z);
      g.rotation.y = -bench.angle;
      const seat = new THREE.Mesh(seatGeo, wood); seat.position.set(0, 0.52, 0);
      const back = new THREE.Mesh(backGeo, wood); back.position.set(0, 0.83, bench.side * 0.25);
      const legA = new THREE.Mesh(legGeo, metal); legA.position.set(-0.72, 0.26, 0);
      const legB = new THREE.Mesh(legGeo, metal); legB.position.set(0.72, 0.26, 0);
      const armA = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.55), metal); armA.position.set(-0.86, 0.82, 0);
      const armB = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.55), metal); armB.position.set(0.86, 0.82, 0);
      g.add(seat, back, legA, legB, armA, armB);
      g.children.forEach((m) => { m.receiveShadow = true; treeMeshes.push(m); });
      scene.add(g);
    }
  })();

  // ------------------------------------------------------------
  // 相机 / 控制器 / 视角
  // ------------------------------------------------------------
  // 校园网格相对正北偏约 10°；为了默认视图里底座和楼体横平竖直，把相机默认方位回旋 10°
  function yawView(v, deg = -10) {
    const th = deg * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
    return new THREE.Vector3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c).normalize();
  }
  const VIEWS = {
    hero: yawView(new THREE.Vector3(0.46, 0.74, 0.84)),
    // 原 top 向量本身带约 9.5° 的横向偏移；再回旋 10° 需要合计约 -19.5°，才能让底座横平竖直
    top: yawView(new THREE.Vector3(0.02, 1.0, 0.12), -20)
  };
  const HERO_MOBILE = yawView(new THREE.Vector3(-0.8, 0.72, 0.16));
  const heroDir = () => (W < 720 ? HERO_MOBILE : VIEWS.hero);
  const CAMPUS_CENTER = new THREE.Vector3(-70, 16, 23);

  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.8;
  controls.panSpeed = 0.7;
  controls.screenSpacePanning = false;
  controls.minDistance = 55;
  controls.maxDistance = 6000;
  controls.minPolarAngle = 0.02;
  controls.maxPolarAngle = Math.PI * 0.497;
  controls.target.copy(CAMPUS_CENTER);

  const fitSamples = [];
  (function buildFitSamples() {
    for (const [x, z] of BOUNDARY) {
      fitSamples.push(new THREE.Vector3(x, 0, z));
      fitSamples.push(new THREE.Vector3(x, 92, z));
    }
    for (const b of buildings) {
      for (const part of b.parts) {
        for (const [x, z] of part.footprint) fitSamples.push(new THREE.Vector3(x, part.height, z));
      }
    }
  })();

  function getInsets() {
    const mobile = W < 720;
    if (mobile) {
      return { left: 14, right: 14, top: 96, bottom: 86 };
    }
    return {
      left: W >= 1000 && ui.directoryOpen ? 298 : 18,
      right: 18,
      top: W >= 1000 ? 108 : 98,
      bottom: 88
    };
  }

  const viewOffset = { x: 0, y: 0 };
  function updateViewOffset() {
    const ins = getInsets();
    const cx = (ins.left + (W - ins.right)) / 2;
    const cy = (ins.top + (H - ins.bottom)) / 2;
    viewOffset.x = W / 2 - cx;
    viewOffset.y = H / 2 - cy;
    camera.setViewOffset(W, H, viewOffset.x, viewOffset.y, W, H);
    camera.updateProjectionMatrix();
  }

  function computeFit(dir) {
    const target = CAMPUS_CENTER.clone();
    const ins = getInsets();
    const rect = {
      x0: ins.left + 10, x1: W - ins.right - 10,
      y0: ins.top + 4, y1: H - ins.bottom - 6
    };
    const fitCam = camera.clone();
    fitCam.setViewOffset(W, H, viewOffset.x, viewOffset.y, W, H);
    fitCam.aspect = W / H;
    fitCam.updateProjectionMatrix();
    let lo = 60, hi = 5200;
    const v = new THREE.Vector3();
    for (let iter = 0; iter < 26; iter++) {
      const mid = (lo + hi) / 2;
      fitCam.position.copy(target).addScaledVector(dir, mid);
      fitCam.lookAt(target);
      fitCam.updateMatrixWorld();
      let fits = true;
      for (let i = 0; i < fitSamples.length; i++) {
        v.copy(fitSamples[i]).project(fitCam);
        if (v.z < -1 || v.z > 1) { fits = false; break; }
        const px = (v.x * 0.5 + 0.5) * W;
        const py = (-v.y * 0.5 + 0.5) * H;
        if (px < rect.x0 || px > rect.x1 || py < rect.y0 || py > rect.y1) { fits = false; break; }
      }
      if (fits) hi = mid; else lo = mid;
    }
    return { target, distance: hi };
  }

  let camTween = null;
  function cancelCamTween() {
    if (camTween) { cancelAnimationFrame(camTween.raf); camTween = null; }
  }
  function flyCamera(endPos, endTarget, ms) {
    cancelCamTween();
    const tw = {
      startPos: camera.position.clone(), endPos: endPos.clone(),
      startTarget: controls.target.clone(), endTarget: endTarget.clone(),
      start: performance.now(), dur: reducedMotion ? 1 : (ms || 600), raf: 0
    };
    camTween = tw;
    function step(now) {
      if (camTween !== tw) return;
      const t = clamp((now - tw.start) / tw.dur, 0, 1);
      const e = easeInOut(t);
      camera.position.lerpVectors(tw.startPos, tw.endPos, e);
      controls.target.lerpVectors(tw.startTarget, tw.endTarget, e);
      camera.lookAt(controls.target);
      if (t < 1) tw.raf = requestAnimationFrame(step);
      else { camTween = null; controls.update(); }
    }
    tw.raf = requestAnimationFrame(step);
  }

  function frameCamera(viewName, animate) {
    const dir = viewName === 'hero' ? heroDir() : (VIEWS[viewName] || VIEWS.hero);
    const fit = computeFit(dir);
    const endPos = fit.target.clone().addScaledVector(dir, fit.distance);
    viewMode.current = viewName;
    updateTopButton();
    if (animate) flyCamera(endPos, fit.target, 680);
    else {
      cancelCamTween();
      camera.position.copy(endPos);
      controls.target.copy(fit.target);
      camera.lookAt(controls.target);
      controls.update();
    }
  }

  function updateTopButton() {
    const btn = document.getElementById('btn-top');
    if (btn) btn.setAttribute('aria-pressed', String(viewMode.current === 'top'));
  }

  controls.addEventListener('start', () => {
    cancelCamTween();
    viewMode.current = 'free';
    updateTopButton();
    canvas.style.cursor = 'grabbing';
  });
  controls.addEventListener('end', () => {
    canvas.style.cursor = ui.hoverId ? 'pointer' : 'grab';
  });

  // ------------------------------------------------------------
  // 选择 / 高亮 / 信息卡
  // ------------------------------------------------------------
  const hoverMat = new THREE.MeshBasicMaterial({ color: 0xffe9c8, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
  const selectMat = new THREE.MeshBasicMaterial({ color: 0xff7a55, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide });
  const highlightGroup = new THREE.Group();
  scene.add(highlightGroup);

  // 三维模型 / 卫星实景 两种查看模式（对应参考原型的“看模型”切换）
  function setMode(mode, opts) {
    const aerial = mode === 'aerial';
    ui.mode = aerial ? 'aerial' : 'model';
    aerialMesh.visible = aerial;
    groundMesh.visible = !aerial;
    groundDetailMesh.visible = !aerial;
    groundDecor.visible = !aerial;
    groundShadowMesh.visible = !aerial;
    plinthMesh.visible = !aerial;
    edgeLoop.visible = !aerial;
    roadGroup.visible = !aerial;
    westGateGroup.visible = !aerial;
    mainGateGroup.visible = !aerial;
    highlightGroup.visible = !aerial;
    for (const g of groupsById.values()) g.visible = !aerial;
    for (const m of treeMeshes) m.visible = !aerial;
    if (aerial && ui.theme === 'night') applyTheme('day');
    if (aerial) setHover(null);
    const btn = document.getElementById('btn-mode');
    if (btn) {
      btn.setAttribute('aria-pressed', String(aerial));
      btn.title = aerial ? '切换回三维模型（V）' : '切换到卫星实景（V）';
      btn.setAttribute('aria-label', aerial ? '切换到三维模型' : '切换到卫星实景');
    }
    updateLabels();
  }

  function getHighlight(b) {
    if (b._highlight) return b._highlight;
    const group = new THREE.Group();
    const pts = [];
    const ribbon = (ring, y, width) => {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], c = ring[(i + 1) % ring.length];
        const dx = c[0] - a[0], dz = c[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 1e-4) continue;
        const nx = (-dz / len) * width, nz = (dx / len) * width;
        const A = [a[0] + nx, y, a[1] + nz], B = [c[0] + nx, y, c[1] + nz];
        const C = [c[0] - nx, y, c[1] - nz], D = [a[0] - nx, y, a[1] - nz];
        pts.push(A[0], A[1], A[2], B[0], B[1], B[2], C[0], C[1], C[2]);
        pts.push(A[0], A[1], A[2], C[0], C[1], C[2], D[0], D[1], D[2]);
      }
    };
    for (const part of b.parts) {
      ribbon(part.footprint, 0.6, 0.9);
      ribbon(part.footprint, part.height + 0.3, 0.9);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const mesh = new THREE.Mesh(geo, selectMat);
    group.add(mesh);
    b._highlight = group;
    return group;
  }
  function updateHighlight() {
    while (highlightGroup.children.length) highlightGroup.remove(highlightGroup.children[0]);
    const hover = (ui.hoverId && ui.hoverId !== ui.selectedId) ? byId.get(ui.hoverId) : null;
    if (hover) {
      const g = getHighlight(hover);
      g.children[0].material = hoverMat;
      highlightGroup.add(g);
    }
    if (ui.selectedId) {
      const b = byId.get(ui.selectedId);
      if (b) {
        const g = getHighlight(b);
        g.children[0].material = selectMat;
        highlightGroup.add(g);
      }
    }
  }

  const infoEl = document.getElementById('info');
  function fillInfo(b) {
    const en = CAT_EN[b.category] || 'BUILDING';
    document.getElementById('info-code').textContent = 'STDU';
    document.getElementById('info-en').textContent = en;
    document.getElementById('info-cat').textContent = b.category || '建筑';
    document.getElementById('info-name').textContent = b.name;
    document.getElementById('info-desc').textContent = b.desc || '暂无描述。';
    document.getElementById('info-floors').innerHTML = `${b.floors || '—'}<small>F</small>`;
    document.getElementById('info-height').innerHTML = `${Math.round(b.effectiveHeight)}<small>m</small>`;
    document.getElementById('info-area').innerHTML = `${fmtInt(b._area)}<small>㎡</small>`;
    const facts = [];
    if (b.area) facts.push(`建筑面积约 ${b.area >= 10000 ? (b.area / 10000).toFixed(2) + ' 万㎡' : fmtInt(b.area) + ' ㎡'}`);
    if (b.year) facts.push(`${b.year} 年投入使用`);
    if (b.id === 'new-mech' || b.id === 'keji' || b.id === 'rongchuang') facts.push('体量按项目资料/卫星影像近似');
    document.getElementById('info-facts').textContent = facts.length ? facts.join(' · ') : '高度按层数与公开资料估算';
    document.getElementById('info-facts').hidden = false;
    const tagsEl = document.getElementById('info-tags');
    tagsEl.innerHTML = '';
    for (const tag of (b.tags || [])) {
      const s = document.createElement('span');
      s.className = 'tag'; s.textContent = tag; tagsEl.appendChild(s);
    }
    infoEl.scrollTop = 0;
  }

  function setDirectorySelected() {
    for (const [id, btn] of dirButtons) btn.classList.toggle('is-selected', id === ui.selectedId);
  }

  function selectBuilding(id, opts) {
    if (id && ui.mode === 'aerial') setMode('model');
    const b = id ? byId.get(id) : null;
    ui.selectedId = b ? b.id : null;
    if (b) {
      fillInfo(b);
      infoEl.classList.add('is-open');
      infoEl.setAttribute('aria-hidden', 'false');
      if (ui.hoverId) setHover(null);
    } else {
      infoEl.classList.remove('is-open');
      infoEl.setAttribute('aria-hidden', 'true');
    }
    setDirectorySelected();
    updateLabelsSelection();
    updateHighlight();
    if (b && W <= 720 && ui.directoryOpen) setDirectory(false);
    if (b && opts && opts.fly) flyToBuilding(b);
  }

  function flyToBuilding(b) {
    let dir;
    if (b.id === 'jichu') {
      // 图四/图五是北侧箭头方向：从校园北侧低角度看正立面和主入口
      dir = new THREE.Vector3(0, 0.22, -0.98).normalize();
    } else if (b.id === 'teaching-1') {
      // 一教正面入口在南侧：从一教南侧偏低的机位看门廊、LED 屏和立面
      dir = new THREE.Vector3(-0.162, 0.18, 0.987).normalize();
    } else if (b.id === 'keji') {
      // 图二红色箭头方向：从校园东南侧看向科技楼双塔
      dir = new THREE.Vector3(0.55, 0.2, 0.85).normalize();
    } else {
      dir = new THREE.Vector3().subVectors(camera.position, controls.target);
      if (dir.lengthSq() < 1e-6) dir.copy(VIEWS.hero);
      dir.normalize();
      if (dir.y < 0.28 || dir.y > 0.9) dir.copy(VIEWS.hero);
    }
    const span = Math.max(b._extent[0], b._extent[1], b.effectiveHeight * 0.9);
    let distance = clamp(span * 2.7 + 55, 140, 1000);
    if (b.id === 'teaching-1') distance = 128;
    if (W < 720) distance = Math.max(distance, 235) * 1.25;
    const target = new THREE.Vector3(b._center[0], Math.max(7, b.effectiveHeight * 0.38), b._center[1]);
    const pos = target.clone().addScaledVector(dir, distance);
    viewMode.current = 'free';
    updateTopButton();
    flyCamera(pos, target, 680);
  }

  document.getElementById('info-close').addEventListener('click', () => selectBuilding(null));
  document.getElementById('info-locate').addEventListener('click', () => {
    if (ui.selectedId) flyToBuilding(byId.get(ui.selectedId));
  });

  // ------------------------------------------------------------
  // 标签（DOM 投影 + 简单避让）
  // ------------------------------------------------------------
  const labelsEl = document.getElementById('labels');
  const labelEls = new Map();
  const labelItems = [];

  function buildLabels() {
    labelsEl.innerHTML = '';
    for (const b of buildings) {
      if (b.label === false) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'map-label';
      el.dataset.id = b.id;
      el.title = b.name;
      const dot = document.createElement('span');
      dot.className = 'cat-dot';
      dot.style.background = CAT_COLOR[b.category] || '#b9b1a0';
      const name = document.createElement('span');
      name.textContent = b.short || b.name;
      el.append(dot, name);
      el.addEventListener('click', (ev) => { ev.stopPropagation(); selectBuilding(b.id, { fly: true }); });
      el.addEventListener('mouseenter', () => { if (!dragState.moving) setHover(b.id); });
      el.addEventListener('mouseleave', () => { if (ui.hoverId === b.id) setHover(null); });
      labelsEl.appendChild(el);
      labelEls.set(b.id, el);
      labelItems.push({ b, el, w: 0, h: 0, prio: (b.priority || 0) * 1000 + (b._extent[0] * b._extent[1]) / 100 });
    }
  }
  function measureLabels() {
    for (const it of labelItems) {
      it.w = it.el.offsetWidth || 80;
      it.h = it.el.offsetHeight || 22;
    }
  }
  function updateLabelsSelection() {
    for (const it of labelItems) {
      it.el.classList.toggle('is-selected', it.b.id === ui.selectedId);
    }
  }
  function updateHoverLabel() {
    for (const it of labelItems) {
      it.el.classList.toggle('is-hover', it.b.id === ui.hoverId && it.b.id !== ui.selectedId);
    }
  }
  const _v = new THREE.Vector3();
  const _vc = new THREE.Vector3();
  const _aerialAnchor = new THREE.Vector3();
  function updateLabels() {
    if (!ui.labelsVisible) return;
    const placed = [];
    const camDistance = camera.position.distanceTo(controls.target);
    const labelThreshold = camDistance > 1150 ? 3 : camDistance > 760 ? 2 : 0;
    const items = labelItems.slice().sort((a, b) => {
      const pa = (a.b.id === ui.selectedId ? 4e6 : a.b.id === ui.hoverId ? 3e6 : 0) + a.prio;
      const pb = (b.b.id === ui.selectedId ? 4e6 : b.b.id === ui.hoverId ? 3e6 : 0) + b.prio;
      return pb - pa;
    });
    for (const it of items) {
      const b = it.b, el = it.el;
      const isSel = b.id === ui.selectedId;
      const isHov = b.id === ui.hoverId;
      if (!isSel && !isHov && (b.priority || 0) < labelThreshold) {
        if (!el.classList.contains('is-hidden')) el.classList.add('is-hidden');
        continue;
      }
      const anchor = ui.mode === 'aerial'
        ? _aerialAnchor.set(b.labelAnchor.x, 2, b.labelAnchor.z)
        : b.labelAnchor;
      _vc.copy(anchor).applyMatrix4(camera.matrixWorldInverse);
      if (_vc.z > -2) { if (!el.classList.contains('is-hidden')) el.classList.add('is-hidden'); continue; }
      _v.copy(anchor).project(camera);
      if (_v.z < -1 || _v.z > 1) { if (!el.classList.contains('is-hidden')) el.classList.add('is-hidden'); continue; }
      let px = (_v.x * 0.5 + 0.5) * W;
      let py = (-_v.y * 0.5 + 0.5) * H;
      // 视口边缘轻微收拢
      px = clamp(px, it.w / 2 + 6, W - it.w / 2 - 6);
      py = clamp(py, it.h + 12, H - 10);
      const top = py - 9 - it.h;
      const rect = { x: px - it.w / 2 - 3, y: top - 3, w: it.w + 6, h: it.h + 6 };
      let show = true;
      if (!isSel && !isHov) {
        if (top < 4 || py > H - 4) show = false;
        if (show) {
          for (const r of placed) {
            if (!(rect.x + rect.w < r.x || rect.x > r.x + r.w || rect.y + rect.h < r.y || rect.y > r.y + r.h)) { show = false; break; }
          }
        }
      }
      if (show) {
        el.style.left = px.toFixed(1) + 'px';
        el.style.top = (py - 9).toFixed(1) + 'px';
        el.classList.remove('is-hidden');
        if (!isSel && !isHov) placed.push(rect);
        if (isSel || isHov) placed.push(rect);
      } else {
        el.classList.add('is-hidden');
      }
      el.classList.toggle('is-selected', isSel);
      el.classList.toggle('is-hover', isHov && !isSel);
    }
  }
  function setHover(id) {
    if (ui.hoverId === id) return;
    ui.hoverId = id;
    updateHoverLabel();
    updateHighlight();
    if (!dragState.moving) canvas.style.cursor = id ? 'pointer' : 'grab';
  }

  function setLabelsVisible(on) {
    ui.labelsVisible = on;
    labelsEl.classList.toggle('is-off', !on);
    document.getElementById('btn-labels').setAttribute('aria-pressed', String(on));
  }

  // ------------------------------------------------------------
  // 拾取与指针操作
  // ------------------------------------------------------------
  const raycaster = new THREE.Raycaster();
  const pointerNDC = new THREE.Vector2();
  const dragState = { downX: 0, downY: 0, downT: 0, moved: false, pointerId: null, pointerType: '' };

  function pickAt(clientX, clientY) {
    if (document.body.classList.contains('exploring')) return null;
    if (ui.mode === 'aerial') return null;
    const rect = canvas.getBoundingClientRect();
    pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNDC, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    for (const hit of hits) {
      const id = hit.object.userData && hit.object.userData.buildingId;
      if (id && byId.has(id)) return id;
    }
    return null;
  }

  let lastHoverCheck = 0;
  canvas.addEventListener('pointerdown', (ev) => {
    if (document.body.classList.contains('exploring')) return;
    if (camTween) cancelCamTween();
    if (ev.button === 0 || ev.pointerType === 'touch') {
      dragState.downX = ev.clientX; dragState.downY = ev.clientY; dragState.downT = performance.now();
      dragState.moved = false; dragState.pointerId = ev.pointerId; dragState.pointerType = ev.pointerType;
    }
  }, true);
  canvas.addEventListener('pointermove', (ev) => {
    if (document.body.classList.contains('exploring')) return;
    if (dragState.pointerId === ev.pointerId && (ev.buttons !== 0 || ev.pointerType === 'touch')) {
      if (Math.abs(ev.clientX - dragState.downX) + Math.abs(ev.clientY - dragState.downY) > 6) dragState.moved = true;
      if (dragState.moved) { dragState.moving = true; setHover(null); }
      return;
    }
    if (ev.buttons !== 0) return;
    const now = performance.now();
    if (now - lastHoverCheck < 65) return;
    lastHoverCheck = now;
    const id = pickAt(ev.clientX, ev.clientY);
    setHover(id);
    canvas.style.cursor = id ? 'pointer' : 'grab';
  });
  function endPointer(ev) {
    if (document.body.classList.contains('exploring')) return;
    if (dragState.pointerId !== ev.pointerId) return;
    const wasTap = !dragState.moved && (ev.type === 'pointerup') && (performance.now() - dragState.downT < 700);
    dragState.pointerId = null; dragState.moving = false;
    if (ev.type === 'pointerup' && wasTap) {
      const id = pickAt(ev.clientX, ev.clientY);
      if (id) selectBuilding(id, { fly: false });
      else if (ui.selectedId) selectBuilding(null);
    }
    canvas.style.cursor = (ui.hoverId ? 'pointer' : 'grab');
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => { if (!dragState.pointerId) { setHover(null); canvas.style.cursor = 'grab'; } });
  canvas.addEventListener('wheel', () => { if (!document.body.classList.contains('exploring')) cancelCamTween(); }, { passive: true });

  // ------------------------------------------------------------
  // 建筑检索 / 目录 / 筛选
  // ------------------------------------------------------------
  const directoryEl = document.getElementById('directory');
  const dirListEl = document.getElementById('dir-list');
  const dirEmptyEl = document.getElementById('dir-empty');
  const searchInput = document.getElementById('search-input');
  const chipsEl = document.getElementById('chips');
  const dirButtons = new Map();

  function setDirectory(open) {
    ui.directoryOpen = open;
    directoryEl.classList.toggle('is-collapsed', !open);
    document.getElementById('dir-toggle').setAttribute('aria-expanded', String(open));
  }

  function buildDirectory() {
    dirButtons.clear();
    dirListEl.innerHTML = '';
    const cats = CAT_ORDER.filter((c) => buildings.some((b) => b.category === c));
    for (const b of buildings) if (!cats.includes(b.category)) cats.push(b.category);
    chipsEl.innerHTML = '';
    const addChip = (label, value) => {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'chip'; btn.textContent = label;
      btn.dataset.cat = value;
      btn.setAttribute('aria-pressed', String(value === ui.category));
      btn.addEventListener('click', () => {
        ui.category = value;
        for (const ch of chipsEl.children) ch.setAttribute('aria-pressed', String(ch.dataset.cat === ui.category));
        applyFilter();
      });
      chipsEl.appendChild(btn);
    };
    addChip('全部', '全部');
    for (const c of cats) addChip(c, c);

    const sorted = buildings.slice().sort((a, b) => {
      const ca = CAT_ORDER.indexOf(a.category), cb = CAT_ORDER.indexOf(b.category);
      if (ca !== cb) return (ca < 0 ? 99 : ca) - (cb < 0 ? 99 : cb);
      return -(a.priority || 0) + (b.priority || 0) || a.name.localeCompare(b.name, 'zh-Hans-CN');
    });
    for (const b of sorted) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'dir-item'; btn.dataset.id = b.id;
      const dot = document.createElement('span'); dot.className = 'dot';
      dot.style.background = CAT_COLOR[b.category] || '#b9b1a0';
      const name = document.createElement('span'); name.className = 'name'; name.textContent = b.name;
      const cat = document.createElement('span'); cat.className = 'cat'; cat.textContent = b.category || '';
      btn.append(dot, name, cat);
      btn.addEventListener('click', () => selectBuilding(b.id, { fly: true }));
      btn.addEventListener('mouseenter', () => { if (!dragState.moved) setHover(b.id); });
      btn.addEventListener('mouseleave', () => { if (ui.hoverId === b.id) setHover(null); });
      btn.addEventListener('focus', () => setHover(b.id));
      btn.addEventListener('blur', () => { if (ui.hoverId === b.id) setHover(null); });
      li.appendChild(btn);
      dirListEl.appendChild(li);
      dirButtons.set(b.id, btn);
    }
    document.getElementById('dir-count').textContent = `${buildings.length} 栋`;
    applyFilter();
  }

  function applyFilter() {
    const q = (searchInput.value || '').trim().toLowerCase();
    let shown = 0;
    for (const b of buildings) {
      const btn = dirButtons.get(b.id);
      if (!btn) continue;
      const hay = [b.name, b.short, b.category, b.desc, ...(b.tags || [])].filter(Boolean).join(' ').toLowerCase();
      const okCat = ui.category === '全部' || b.category === ui.category;
      const okQ = !q || hay.includes(q);
      const visible = okCat && okQ;
      btn.parentElement.hidden = !visible;
      if (visible) shown++;
    }
    dirEmptyEl.hidden = shown > 0;
    document.getElementById('dir-count').textContent = shown === buildings.length ? `${buildings.length} 栋` : `${shown} / ${buildings.length} 栋`;
  }

  document.getElementById('dir-toggle').addEventListener('click', () => {
    setDirectory(!ui.directoryOpen);
    if (viewMode.current === 'hero' || viewMode.current === 'top') {
      // 视角适配面板变化（仅桌面/大屏）
      if (W >= 900) {
        updateViewOffset();
        frameCamera(viewMode.current, true);
      }
    }
  });
  searchInput.addEventListener('input', applyFilter);

  // ------------------------------------------------------------
  // 昼夜主题：applyDaylight(t) 连续插值，t = 0 夜晚 · 0.5 黄昏 · 1 白天
  // ------------------------------------------------------------
  const LIGHT_STOPS = {
    sunColor: [0x93aee0, 0xffb070, 0xfff0dc],
    // 提高太阳/环境光比：阴影才拉得开层次（原值太平均，阴影几乎看不出来）
    sunIntensity: [0.50, 1.15, 1.48],
    sunY: [800, 240, 800],            // 黄昏时太阳压低，拉出暖色侧光
    hemiSky: [0x3a5675, 0x9aa5c8, 0xdfeeff],
    hemiGround: [0x11181c, 0x4a3f33, 0x8a8b7d],
    hemiIntensity: [0.36, 0.44, 0.48],
    fillColor: [0x38557a, 0x6a7fa8, 0xd6e5ff],
    fillIntensity: [0.16, 0.22, 0.24],
    ambColor: [0x52697d, 0x8c8590, 0xe7f1f4],
    ambIntensity: [0.12, 0.16, 0.18],
    exposure: [0.98, 1.02, 1.06],
    windowEmissive: [1.35, 0.9, 0],
    roofColor: [0x27323a, 0x5c5a55, 0xffffff],
    groundColor: [0x303d46, 0x8a8470, 0xf4f2ea],
    groundDetailOpacity: [0.34, 0.5, 0.62],
  };
  const _cA = new THREE.Color(), _cB = new THREE.Color();
  function mixColor(stops, t, out) {
    const s = t < 0.5 ? [stops[0], stops[1], t * 2] : [stops[1], stops[2], (t - 0.5) * 2];
    _cA.setHex(s[0]); _cB.setHex(s[1]);
    return out.copy(_cA).lerp(_cB, s[2]);
  }
  function mixNum(stops, t) {
    const s = t < 0.5 ? [stops[0], stops[1], t * 2] : [stops[1], stops[2], (t - 0.5) * 2];
    return s[0] + (s[1] - s[0]) * s[2];
  }
  let bgCurrent = makeBackground(1);
  let bgCurrentT = 1;
  let lastAppliedT = -1;
  let shadowBakeTimer = 0;
  scene.background = bgCurrent;

  function applyDaylight(value) {
    const t = Math.max(0, Math.min(1, Number(value) || 0));
    if (Math.abs(t - lastAppliedT) < 0.004) return;
    lastAppliedT = t;
    if (t < 0.5 && ui.mode === 'aerial') setMode('model');
    ui.theme = t < 0.5 ? 'night' : 'day';
    const night = ui.theme === 'night';
    document.getElementById('theme-day').setAttribute('aria-pressed', String(!night));
    document.getElementById('theme-night').setAttribute('aria-pressed', String(night));

    // 天空：变化超过 0.02 才重新绘制 512² 画布，滑杆拖动时不至于每帧重绘
    if (Math.abs(t - bgCurrentT) >= 0.02 || (t === 0 || t === 1) && bgCurrentT !== t) {
      const next = makeBackground(t);
      const old = bgCurrent;
      bgCurrent = next; bgCurrentT = t;
      scene.background = next;
      if (old && old.dispose) old.dispose();
    }

    const L = LIGHT_STOPS;
    mixColor(L.sunColor, t, sun.color);
    sun.intensity = mixNum(L.sunIntensity, t);
    sun.position.set(-520, mixNum(L.sunY, t), 600);
    // optimizeCampusScene 会冻结静态矩阵（含灯光与 target）；手动刷新一次，昼夜高度变化才会生效
    if (sun.matrixAutoUpdate === false) { sun.updateMatrix(); sun.target.updateMatrix(); }
    mixColor(L.hemiSky, t, hemi.color);
    mixColor(L.hemiGround, t, hemi.groundColor);
    hemi.intensity = mixNum(L.hemiIntensity, t);
    mixColor(L.fillColor, t, fillLight.color);
    fillLight.intensity = mixNum(L.fillIntensity, t);
    mixColor(L.ambColor, t, ambient.color);
    ambient.intensity = mixNum(L.ambIntensity, t);
    renderer.toneMappingExposure = mixNum(L.exposure, t);
    const windowEmissive = mixNum(L.windowEmissive, t);
    for (const k of Object.keys(wallMats)) wallMats[k].emissiveIntensity = windowEmissive;
    mixColor(L.roofColor, t, roofMat.color);
    mixColor(L.groundColor, t, groundMat.color);
    groundDetailMat.opacity = mixNum(L.groundDetailOpacity, t);

    // 雾：颜色对齐天际线；Fog 混合发生在输出编码之后，所以存显示空间色值
    mixColor(FOG_STOPS.color, t, scene.fog.color).convertLinearToSRGB();
    scene.fog.near = mixNum(FOG_STOPS.near, t);
    scene.fog.far = mixNum(FOG_STOPS.far, t);

    // 太阳高度随昼夜变化：防抖后重新烘焙一次静态阴影（拖滑杆时不会每帧重算）
    clearTimeout(shadowBakeTimer);
    shadowBakeTimer = setTimeout(() => { renderer.shadowMap.needsUpdate = true; }, 160);
  }
  function applyTheme(name) {
    applyDaylight(name === 'night' ? 0 : 1);
  }
  document.getElementById('theme-day').addEventListener('click', () => applyTheme('day'));
  document.getElementById('theme-night').addEventListener('click', () => applyTheme('night'));

  // ------------------------------------------------------------
  // 自由探索：第一人称步行、碰撞、小地图、探索进度
  // ------------------------------------------------------------
  const explore = {
    active: false, yaw: 0, pitch: 0, keys: new Set(), bob: 0, mapTimer: 0,
    discovered: new Set(), saved: null, location: '', lastToast: 0, wasLocked: false
  };
  const exploreHud = document.getElementById('explore-hud');
  const exploreLocationEl = document.getElementById('explore-location');
  const exploreProgressEl = document.getElementById('explore-progress');
  const exploreMap = document.getElementById('explore-map');
  const exploreMapCtx = exploreMap ? exploreMap.getContext('2d') : null;
  const exploreSolids = [];
  for (const b of buildings) {
    for (const part of b.parts) {
      const e = bboxOfRing(part.footprint);
      exploreSolids.push({ id: b.id, ring: part.footprint, minX: e.minX, maxX: e.maxX, minZ: e.minZ, maxZ: e.maxZ });
    }
  }
  const exploreBounds = bboxOfRing(BOUNDARY);
  const requestLookLock = () => {
    try {
      const p = canvas.requestPointerLock && canvas.requestPointerLock();
      if (p && p.catch) p.catch(() => {});
    } catch (err) { /* pointer lock unavailable; drag look remains available */ }
  };
  const inRing = (ring, x, z) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
      if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi)) inside = !inside;
    }
    return inside;
  };
  const blockedAt = (x, z) => {
    const probes = [[0, 0], [0.52, 0], [-0.52, 0], [0, 0.52], [0, -0.52]];
    for (const [ox, oz] of probes) {
      const px = x + ox, pz = z + oz;
      if (!inRing(BOUNDARY, px, pz)) return true;
      for (const s of exploreSolids) {
        if (px > s.minX - 0.05 && px < s.maxX + 0.05 && pz > s.minZ - 0.05 && pz < s.maxZ + 0.05 && inRing(s.ring, px, pz)) return true;
      }
    }
    return false;
  };
  const exploreStart = () => {
    const candidates = [[-200, 195], [-192, 184], [-180, 178], [-125, 155], [-70, 110], [-70, 23]];
    for (const [x, z] of candidates) if (!blockedAt(x, z)) return { x, z };
    return { x: CAMPUS_CENTER.x, z: CAMPUS_CENTER.z };
  };
  function updateExploreHud() {
    if (exploreProgressEl) exploreProgressEl.textContent = `已发现 ${explore.discovered.size} / ${buildings.length}`;
  }
  function drawExploreMap() {
    if (!exploreMapCtx) return;
    const g = exploreMapCtx, Wc = exploreMap.width, Hc = exploreMap.height;
    g.clearRect(0, 0, Wc, Hc);
    g.fillStyle = '#0a2226'; g.fillRect(0, 0, Wc, Hc);
    const pad = 14;
    const bw = exploreBounds.w, bd = exploreBounds.d;
    const scale = Math.min((Wc - pad * 2) / bw, (Hc - pad * 2) / bd);
    const ox = (Wc - bw * scale) / 2, oy = (Hc - bd * scale) / 2;
    const mx = (x) => ox + (x - exploreBounds.minX) * scale;
    const my = (z) => oy + (z - exploreBounds.minZ) * scale;
    g.beginPath();
    BOUNDARY.forEach((p, i) => i ? g.lineTo(mx(p[0]), my(p[1])) : g.moveTo(mx(p[0]), my(p[1])));
    g.closePath(); g.fillStyle = '#15383a'; g.fill();
    g.strokeStyle = 'rgba(224, 213, 191, 0.55)'; g.lineWidth = 1.2; g.stroke();
    g.strokeStyle = 'rgba(160, 172, 165, 0.28)'; g.lineWidth = 1;
    for (const r of (DATA.roads || [])) {
      const pts = r.points || [];
      if (pts.length < 2) continue;
      g.beginPath();
      pts.forEach((p, i) => i ? g.lineTo(mx(p[0]), my(p[1])) : g.moveTo(mx(p[0]), my(p[1])));
      g.stroke();
    }
    for (const b of buildings) {
      g.fillStyle = explore.discovered.has(b.id) ? 'rgba(221, 138, 93, 0.9)' : 'rgba(215, 204, 182, 0.72)';
      for (const part of b.parts) {
        g.beginPath();
        part.footprint.forEach((p, i) => i ? g.lineTo(mx(p[0]), my(p[1])) : g.moveTo(mx(p[0]), my(p[1])));
        g.closePath(); g.fill();
      }
    }
    // 玩家视锥与位置
    const px = mx(camera.position.x), py = my(camera.position.z);
    const dx = -Math.sin(explore.yaw), dz = -Math.cos(explore.yaw);
    const ang = Math.atan2(dx, -dz);
    g.save();
    g.translate(px, py); g.rotate(ang);
    g.fillStyle = 'rgba(255, 224, 177, 0.16)';
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 28, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); g.closePath(); g.fill();
    g.fillStyle = '#ffe4b7';
    g.beginPath(); g.moveTo(0, -8); g.lineTo(5.5, 5); g.lineTo(0, 2.8); g.lineTo(-5.5, 5); g.closePath(); g.fill();
    g.restore();
  }
  function nearestExploreBuilding() {
    let best = null, bestD = Infinity, bestReach = 0;
    for (const b of buildings) {
      const d = Math.hypot(b._center[0] - camera.position.x, b._center[1] - camera.position.z);
      const reach = Math.max(16, Math.min(40, Math.max(b._extent[0], b._extent[1]) * 0.34));
      if (d < reach && d < bestD) { best = b; bestD = d; bestReach = reach; }
    }
    return { best, bestD, bestReach };
  }
  function updateExplore(dt) {
    if (!explore.active) return;
    const k = explore.keys;
    let moveF = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    let moveR = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    const fx = -Math.sin(explore.yaw), fz = -Math.cos(explore.yaw);
    const rx = Math.cos(explore.yaw), rz = -Math.sin(explore.yaw);
    let vx = fx * moveF + rx * moveR, vz = fz * moveF + rz * moveR;
    const len = Math.hypot(vx, vz);
    if (len > 1) { vx /= len; vz /= len; }
    const sprint = k.has('shift');
    const speed = sprint ? 9.5 : 4.6;
    if (len > 0) {
      const step = speed * dt;
      const nx = camera.position.x + vx * step, nz = camera.position.z + vz * step;
      if (!blockedAt(nx, camera.position.z)) camera.position.x = nx;
      if (!blockedAt(camera.position.x, nz)) camera.position.z = nz;
      explore.bob += dt * (sprint ? 12 : 8);
    } else {
      explore.bob += dt * 2;
    }
    camera.position.y = 1.72 + (len > 0 ? Math.sin(explore.bob) * 0.035 : 0);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(explore.pitch, explore.yaw, 0);
    const near = nearestExploreBuilding();
    const label = near.best ? near.best.name : '校园道路';
    if (label !== explore.location) {
      explore.location = label;
      if (exploreLocationEl) exploreLocationEl.textContent = label;
    }
    if (near.best && !explore.discovered.has(near.best.id)) {
      explore.discovered.add(near.best.id);
      updateExploreHud();
      const now = performance.now();
      if (now - explore.lastToast > 1200) {
        explore.lastToast = now;
        toast(`发现新地标：${near.best.name} · ${explore.discovered.size}/${buildings.length}`);
      }
    }
    explore.mapTimer += dt;
    if (explore.mapTimer > 0.12) { explore.mapTimer = 0; drawExploreMap(); }
  }
  function enterExplore() {
    if (explore.active) return;
    requestLookLock();
    if (ui.mode === 'aerial') setMode('model');
    if (camTween) cancelCamTween();
    selectBuilding(null);
    explore.saved = {
      pos: camera.position.clone(), target: controls.target.clone(),
      quat: camera.quaternion.clone(), order: camera.rotation.order
    };
    explore.active = true;
    explore.wasLocked = false;
    explore.keys.clear();
    explore.pitch = 0;
    const start = exploreStart();
    camera.position.set(start.x, 1.72, start.z);
    explore.yaw = Math.atan2(-(CAMPUS_CENTER.x - start.x), -(CAMPUS_CENTER.z - start.z));
    controls.enabled = false;
    document.body.classList.add('exploring');
    if (exploreHud) exploreHud.hidden = false;
    const btn = document.getElementById('btn-explore');
    if (btn) btn.setAttribute('aria-pressed', 'true');
    explore.location = '';
    updateExploreHud();
    drawExploreMap();
    camera.rotation.order = 'YXZ';
    camera.rotation.set(0, explore.yaw, 0);
  }
  function exitExplore() {
    if (!explore.active) return;
    explore.active = false;
    explore.keys.clear();
    document.body.classList.remove('exploring');
    if (exploreHud) exploreHud.hidden = true;
    const btn = document.getElementById('btn-explore');
    if (btn) btn.setAttribute('aria-pressed', 'false');
    if (document.pointerLockElement === canvas) document.exitPointerLock && document.exitPointerLock();
    const s = explore.saved;
    if (s) {
      camera.position.copy(s.pos);
      controls.target.copy(s.target);
      camera.rotation.order = s.order || 'XYZ';
      camera.quaternion.copy(s.quat);
    }
    controls.enabled = true;
    controls.update();
    canvas.style.cursor = 'grab';
  }
  document.getElementById('btn-explore').addEventListener('click', enterExplore);
  document.getElementById('explore-exit').addEventListener('click', exitExplore);
  let exploreLockedLook = false;
  canvas.addEventListener('mousedown', () => { if (explore.active) exploreLockedLook = true; });
  window.addEventListener('mouseup', () => { exploreLockedLook = false; });
  document.addEventListener('mousemove', (ev) => {
    if (!explore.active) return;
    if (document.pointerLockElement !== canvas && !exploreLockedLook) return;
    explore.yaw -= ev.movementX * 0.0022;
    explore.pitch = clamp(explore.pitch - ev.movementY * 0.0022, -1.25, 1.25);
  });
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) {
      explore.wasLocked = true;
    } else if (explore.active && explore.wasLocked) {
      explore.wasLocked = false;
      exitExplore();
    }
  });
  canvas.addEventListener('click', () => {
    if (explore.active && document.pointerLockElement !== canvas) requestLookLock();
  });

  // ------------------------------------------------------------
  // 视图控制按钮
  // ------------------------------------------------------------
  function zoomStep(factor) {
    const offset = new THREE.Vector3().subVectors(camera.position, controls.target);
    const dist = clamp(offset.length() * factor, controls.minDistance, controls.maxDistance);
    offset.setLength(dist);
    viewMode.current = 'free'; updateTopButton();
    flyCamera(controls.target.clone().add(offset), controls.target.clone(), 260);
  }
  function rotateStep(angle) {
    const offset = new THREE.Vector3().subVectors(camera.position, controls.target);
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
    viewMode.current = 'free'; updateTopButton();
    flyCamera(controls.target.clone().add(offset), controls.target.clone(), 320);
  }
  document.getElementById('btn-zoom-in').addEventListener('click', () => zoomStep(0.8));
  document.getElementById('btn-zoom-out').addEventListener('click', () => zoomStep(1.25));
  document.getElementById('btn-rot-left').addEventListener('click', () => rotateStep(-15 * Math.PI / 180));
  document.getElementById('btn-rot-right').addEventListener('click', () => rotateStep(15 * Math.PI / 180));
  document.getElementById('btn-fit').addEventListener('click', () => frameCamera('hero', true));
  document.getElementById('btn-top').addEventListener('click', () => frameCamera('top', true));
  document.getElementById('btn-labels').addEventListener('click', () => setLabelsVisible(!ui.labelsVisible));
  document.getElementById('btn-mode').addEventListener('click', () => setMode(ui.mode === 'aerial' ? 'model' : 'aerial'));

  window.addEventListener('keydown', (ev) => {
    if (window.__CAMPUS_EXTERNAL_GAME__) return;
    const tag = (ev.target && ev.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const k = ev.key.toLowerCase();
    if (explore.active) {
      if (ev.key === 'Escape') { exitExplore(); return; }
      if (['w', 'a', 's', 'd', 'shift', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
        ev.preventDefault();
        explore.keys.add(k);
      }
      return;
    }
    if (k === 'f') { enterExplore(); return; }
    if (k === 'r') { frameCamera('hero', true); }
    else if (k === 't') { frameCamera('top', true); }
    else if (k === 'q') rotateStep(-15 * Math.PI / 180);
    else if (k === 'e') rotateStep(15 * Math.PI / 180);
    else if (k === 'v') setMode(ui.mode === 'aerial' ? 'model' : 'aerial');
    else if (k === 'l') setLabelsVisible(!ui.labelsVisible);
    else if (k === 'escape') selectBuilding(null);
    else if (k === '+' || k === '=') zoomStep(0.8);
    else if (k === '-' || k === '_') zoomStep(1.25);
  });
  window.addEventListener('keyup', (ev) => {
    if (!explore.active) return;
    explore.keys.delete(ev.key.toLowerCase());
  });
  window.addEventListener('blur', () => explore.keys.clear());

  // ------------------------------------------------------------
  // 提示
  // ------------------------------------------------------------
  const toastEl = document.getElementById('toast');
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => toastEl.classList.remove('is-show'), 2800);
  }

  // ------------------------------------------------------------
  // 导出 PNG（2× 分辨率 + 当前可见标签 + 署名）
  // ------------------------------------------------------------
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  function dateStamp() {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  }
  function roundRect2D(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function exportPNG() {
    try {
      // 纯画布导出：临时把投影中心归中，避免面板留下的左侧空隙
      const savedView = { x: viewOffset.x, y: viewOffset.y };
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
      updateLabels();
      // DOM 标签快照
      const labelRects = [];
      if (ui.labelsVisible) {
        for (const it of labelItems) {
          if (it.el.classList.contains('is-hidden')) continue;
          const r = it.el.getBoundingClientRect();
          if (r.width < 1) continue;
          labelRects.push({
            x: r.left, y: r.top, w: r.width, h: r.height,
            text: it.el.innerText.trim(),
            selected: it.el.classList.contains('is-selected'),
            color: CAT_COLOR[it.b.category] || '#b9b1a0'
          });
        }
      }
      const prevRatio = renderer.getPixelRatio();
      const ratio = 2;
      renderer.setPixelRatio(ratio);
      renderer.setSize(W, H, false);
      camera.aspect = W / H; camera.updateProjectionMatrix();
      renderer.render(scene, camera);
      const out = document.createElement('canvas');
      out.width = Math.round(W * ratio); out.height = Math.round(H * ratio);
      const g = out.getContext('2d');
      g.drawImage(renderer.domElement, 0, 0, out.width, out.height);
      // 恢复主画布
      renderer.setPixelRatio(prevRatio);
      renderer.setSize(W, H, false);

      // 标签
      for (const l of labelRects) {
        const x = l.x * ratio, y = l.y * ratio, w = l.w * ratio, h = l.h * ratio;
        roundRect2D(g, x, y, w, h, 5 * ratio);
        g.fillStyle = l.selected ? '#dd5a3f' : 'rgba(8,22,25,0.88)';
        g.fill();
        g.lineWidth = 1 * ratio;
        g.strokeStyle = l.selected ? '#dd5a3f' : 'rgba(238,228,208,0.45)';
        g.stroke();
        g.beginPath();
        g.arc(x + 12 * ratio, y + h / 2, 3 * ratio, 0, TAU);
        g.fillStyle = l.selected ? '#fff7ea' : l.color;
        g.fill();
        g.font = `600 ${11.5 * ratio}px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif`;
        g.textAlign = 'left'; g.textBaseline = 'middle';
        g.fillStyle = l.selected ? '#fff7ea' : '#f1ead9';
        g.fillText(l.text, x + 20 * ratio, y + h / 2 + 0.5 * ratio);
      }
      // 署名
      g.font = `${10 * ratio}px "PingFang SC","Microsoft YaHei",sans-serif`;
      g.textAlign = 'right'; g.textBaseline = 'bottom';
      g.fillStyle = 'rgba(241,234,217,0.55)';
        g.fillText('石家庄铁道大学 · 校本部实景三维沙盘  |  建筑轮廓 © OpenStreetMap contributors · 影像 © Esri', out.width - 18 * ratio, out.height - 14 * ratio);

      camera.setViewOffset(W, H, savedView.x, savedView.y, W, H);
      camera.updateProjectionMatrix();
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      updateLabels();
      renderer.render(scene, camera);

      out.toBlob((blob) => {
        if (!blob) { toast('图片导出未完成，请重试'); return; }
        downloadBlob(blob, `石家庄铁道大学-校园实景-${dateStamp()}.png`);
        toast(`PNG 已导出（${out.width} × ${out.height}，含当前可见标签）`);
      }, 'image/png');
    } catch (err) {
      console.error(err);
      toast('图片导出未完成，请重试');
    }
  }
  document.getElementById('btn-png').addEventListener('click', exportPNG);

  // ------------------------------------------------------------
  // 导出 STL（1:2500，简化体块：底座 + 建筑）
  // ------------------------------------------------------------
  function buildSTL(denominator) {
    const k = 1000 / denominator;
    const tris = [];
    const V = (x, z, h) => [x * k, z * k, h * k];
    const add = (a, b, c) => tris.push([a, b, c]);

    function topTriangles(ring) {
      const faces = [];
      const contour = ring.map((p) => new THREE.Vector2(p[0], p[1]));
      let raw;
      try { raw = THREE.ShapeUtils.triangulateShape(contour, []); } catch (err) { raw = []; }
      for (const f of raw) {
        let a = ring[f[0]], b = ring[f[1]], c = ring[f[2]];
        // STL 顶面：XY 平面逆时针
        const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (cr < 0) { const t = b; b = c; c = t; }
        faces.push([a, b, c]);
      }
      return faces;
    }
    function topFaces(ring, h) {
      for (const [a, b, c] of topTriangles(ring)) add(V(a[0], a[1], h), V(b[0], b[1], h), V(c[0], c[1], h));
    }
    function bottomFaces(ring, h) {
      // 底面：反向绕序
      for (const [a, b, c] of topTriangles(ring)) add(V(a[0], a[1], h), V(c[0], c[1], h), V(b[0], b[1], h));
    }
    function sideFaces(ring, hTop, hBottom) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const A = V(a[0], a[1], hTop), B = V(b[0], b[1], hTop);
        const C = V(b[0], b[1], hBottom), D = V(a[0], a[1], hBottom);
        add(A, B, C); add(A, C, D);
      }
    }
    function solid(ring, hTop, hBottom) {
      topFaces(ring, hTop);
      bottomFaces(ring, hBottom);
      sideFaces(ring, hTop, hBottom);
    }

    // 底座
    solid(BOUNDARY, 0, -SLAB_DEPTH);
    // 建筑（坡屋顶简化为平顶，取檐口+屋脊高度）
    for (const b of buildings) {
      if (b.roof === 'gable') {
        const h = b.effectiveHeight;
        solid(b.parts[0].footprint, h, 0);
      } else {
        for (const part of b.parts) solid(part.footprint, part.height, 0);
      }
    }
    return tris;
  }

  function exportSTL() {
    try {
      const denominator = 2500;
      const tris = buildSTL(denominator);
      const lines = ['solid shijiazhuang-tiedao-university-campus'];
      const f = (n) => (Math.abs(n) < 1e-9 ? '0.0000' : n.toFixed(4));
      for (const [a, b, c] of tris) {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
        lines.push(`facet normal ${f(nx)} ${f(ny)} ${f(nz)}`);
        lines.push('  outer loop');
        lines.push(`    vertex ${f(a[0])} ${f(a[1])} ${f(a[2])}`);
        lines.push(`    vertex ${f(b[0])} ${f(b[1])} ${f(b[2])}`);
        lines.push(`    vertex ${f(c[0])} ${f(c[1])} ${f(c[2])}`);
        lines.push('  endloop');
        lines.push('endfacet');
      }
      lines.push('endsolid shijiazhuang-tiedao-university-campus');
      const blob = new Blob([lines.join('\n') + '\n'], { type: 'model/stl' });
      downloadBlob(blob, 'shijiazhuang-tiedao-university-campus-1-2500.stl');
      toast(`STL 已导出：1:${denominator} · ${tris.length} 个三角面（底座 + 建筑）`);
    } catch (err) {
      console.error(err);
      toast('STL 导出未完成，请重试');
    }
  }
  document.getElementById('btn-stl').addEventListener('click', exportSTL);

  // ------------------------------------------------------------
  // 动画循环 / 叠加层更新 / 窗口尺寸
  // ------------------------------------------------------------
  const compassNeedle = document.getElementById('compass-needle');
  let lastCompassAngle = 999;

  function updateCompass() {
    if (!compassNeedle) return;
    // 北方 = -Z；把北方方向投影到屏幕
    const p0 = new THREE.Vector3(controls.target.x, 0, controls.target.z).project(camera);
    const p1 = new THREE.Vector3(controls.target.x, 0, controls.target.z - 1).project(camera);
    const dx = (p1.x - p0.x) * W / 2;
    const dyUp = (p1.y - p0.y) * H / 2;
    let ang = Math.atan2(dx, dyUp) * 180 / Math.PI;
    ang = Math.round(ang * 10) / 10;
    if (ang !== lastCompassAngle) {
      compassNeedle.style.transform = `rotate(${ang - 0}deg)`;
      lastCompassAngle = ang;
    }
  }

  let lastFrameTime = performance.now();
  function animate() {
    // 外部游戏驱动（铁大铁骑）时，由游戏主循环负责渲染与相机，沙盘自身不再运行。
    if (window.__CAMPUS_EXTERNAL_GAME__) return;
    requestAnimationFrame(animate);
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
    lastFrameTime = now;
    if (explore.active) {
      updateExplore(dt);
    } else {
      if (!camTween) controls.update();
      // 防止把视点平移到太远的地方
      controls.target.x = clamp(controls.target.x, -650, 510);
      controls.target.z = clamp(controls.target.z, -420, 360);
    }
    renderer.render(scene, camera);
    if (!explore.active) updateLabels();
    updateCompass();
  }

  function onResize() {
    if (window.__CAMPUS_EXTERNAL_GAME__) return;
    W = window.innerWidth; H = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    measureLabels();
    updateViewOffset();
    if (viewMode.current === 'hero' || viewMode.current === 'top') {
      frameCamera(viewMode.current, false);
    }
  }
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(onResize, 90);
  });

  function maybeReveal(failed) {
    if (failed) groundFailed = true;
    if (sceneBuilt && (groundReady || groundFailed)) {
      if (groundFailed) toast('卫星底图未能载入，请检查 assets/ground.jpg 是否完整');
      loadingEl.classList.add('is-done');
    }
  }

  // ------------------------------------------------------------
  // 初始化
  // ------------------------------------------------------------
  function init() {
    const meta = DATA.meta || {};
    const setText = (id, text) => { const el = document.getElementById(id); if (el && text) el.textContent = text; };
    setText('school-name', meta.school);
    setText('meta-title', meta.title);
    setText('meta-en', meta.english);
    setText('meta-updated', meta.updated);
    setText('meta-version', meta.version ? 'v' + meta.version : null);
    document.title = `${meta.school || '校园'} · ${meta.title || '实景三维沙盘'}`;

    buildLabels();
    buildDirectory();
    setDirectory(window.innerWidth > 720);
    setLabelsVisible(true);
    measureLabels();
    updateTopButton();
    applyTheme('day');

    camera.position.copy(CAMPUS_CENTER).addScaledVector(VIEWS.hero, 1400);
    camera.lookAt(CAMPUS_CENTER);
    controls.target.copy(CAMPUS_CENTER);
    controls.update();
    updateViewOffset();
    frameCamera('hero', false);

    sceneBuilt = true;
    // 场景静态、太阳不动：阴影贴图只在首帧计算一次
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    canvas.style.cursor = 'grab';
    maybeReveal();
    animate();

    // 字体/布局稳定后再量一次标签
    setTimeout(measureLabels, 300);
    setTimeout(() => { if (!loadingEl.classList.contains('is-done')) loadingEl.classList.add('is-done'); }, 7000);
  }
  init();
  // 铁大铁骑集成接口：场景构建完成后暴露给游戏主循环。
  window.__CAMPUS_APP__ = {
    scene, camera, renderer, controls, applyTheme, applyDaylight,
    getGroundTexture: () => groundTex,
    isSceneBuilt: () => sceneBuilt,
  };
  if (window.__CAMPUS_EXTERNAL_GAME__) {
    try { controls.enabled = false; controls.dispose(); } catch (err) { /* 忽略 */ }
  }
  window.dispatchEvent(new Event('campus-app-ready'));
})();
