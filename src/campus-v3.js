// STDU V3 写实校园场景运行时
// 加载 assets/v3 下的预合并网格（tools/v3-import.mjs 生成）与三张图集贴图，
// 提供天空 / 雾 / 光照 / 静态烘焙阴影 / 连续日照插值，替代旧版程序化校园场景。
// 坐标：x 向东、z 向南、y 向上，单位米，与 campus-data.js / map.js 一致。

import { buildBuildingBeauty, buildV3HeightField } from './building-beauty.js';
import { createProceduralFacadeMaterial, createCleanRoofMaterial, assignFacadeAttribute, updateFacadeNight } from './facade-material.js';
import { CAMPUS } from './map.js';
import { pointInPolygon, polygonEdgeDistance } from './geom.js';

const V3_BASE = 'assets/v3/';
const TREE_CLIP_MARGIN = 0.6;

function linearChannel(v) {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearColor(hex) {
  return [linearChannel((hex >> 16) & 255), linearChannel((hex >> 8) & 255), linearChannel(hex & 255)];
}

// 树干不止一根光杆：主干 + 根颈外扩 + 中央梢 + 4 根伸进树冠的主枝，合并成一个 InstancedMesh 模板。
function makeTreeTrunkGeometry() {
  const positions = [], normals = [], colors = [];
  const addPart = (source, matrix, lowHex, highHex) => {
    const geo = source.index ? source.toNonIndexed() : source;
    const pos = geo.attributes.position, nor = geo.attributes.normal;
    const low = linearColor(lowHex), high = linearColor(highHex);
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
    const v = new THREE.Vector3(), n = new THREE.Vector3();
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const span = Math.max(1e-4, maxY - minY);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const t = Math.max(0, Math.min(1, (y - minY) / span));
      const bark = 0.9 + 0.12 * Math.sin(Math.atan2(z, x) * 7 + y * 4.2) * Math.sin(y * 8.5 + 0.7);
      v.set(x, y, z).applyMatrix4(matrix);
      n.set(nor.getX(i), nor.getY(i), nor.getZ(i)).applyMatrix3(normalMatrix).normalize();
      positions.push(v.x, v.y, v.z);
      normals.push(n.x, n.y, n.z);
      colors.push(
        Math.min(1, (low[0] + (high[0] - low[0]) * t) * bark),
        Math.min(1, (low[1] + (high[1] - low[1]) * t) * bark),
        Math.min(1, (low[2] + (high[2] - low[2]) * t) * bark),
      );
    }
    if (geo !== source) geo.dispose();
    source.dispose();
  };
  const addCylinder = (rTop, rBottom, height, radial, heightSeg, lowHex, highHex, at, baseQuat = null) => {
    const geo = new THREE.CylinderGeometry(rTop, rBottom, height, radial, heightSeg, false);
    geo.translate(0, height / 2, 0);
    const matrix = new THREE.Matrix4();
    if (baseQuat) matrix.compose(at, baseQuat, new THREE.Vector3(1, 1, 1));
    else matrix.makeTranslation(at.x, at.y, at.z);
    addPart(geo, matrix, lowHex, highHex);
  };
  const zero = new THREE.Vector3(0, 0, 0);
  // 主干与根颈
  addCylinder(0.19, 0.36, 3.6, 8, 4, 0x3d2b1e, 0x6a4b34, zero);
  addCylinder(0.36, 0.62, 0.6, 8, 2, 0x32231a, 0x46301f, zero);
  // 中央梢
  addCylinder(0.065, 0.15, 2.25, 6, 2, 0x4b3322, 0x6b4c35, new THREE.Vector3(0, 3.05, 0));
  // 主枝
  const yAxis = new THREE.Vector3(0, 1, 0);
  const limbs = [
    [0, 2.55, 0, 1.9, 4.55, 0.55],
    [0, 2.9, 0, -1.7, 4.95, -0.7],
    [0, 2.25, 0, 0.55, 4.1, -1.75],
    [0, 3.1, 0, -0.55, 5.3, 1.45],
  ];
  for (const [bx, by, bz, tx, ty, tz] of limbs) {
    const base = new THREE.Vector3(bx, by, bz);
    const delta = new THREE.Vector3(tx - bx, ty - by, tz - bz);
    const len = delta.length();
    const quat = new THREE.Quaternion().setFromUnitVectors(yAxis, delta.normalize());
    addCylinder(0.045, 0.11, len, 6, 2, 0x4a3222, 0x6d4d35, base, quat);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

function collectTreeClipVolumes() {
  const volumes = [];
  for (const part of (CAMPUS.parts || [])) {
    if (!part || !part.ring || part.ring.length < 3) continue;
    volumes.push({
      ring: part.ring,
      height: part.height || 0,
      minX: part.minX, maxX: part.maxX, minZ: part.minZ, maxZ: part.maxZ,
    });
  }
  return volumes;
}

// 逐顶点检查叶冠是否进入建筑轮廓（含 0.35m 安全边距，兼容贴墙阳台/雨棚）
function treeTouchesVolumes(inst, tpl, tPos, volumes) {
  const tx = inst[1], ty = inst[2], tz = inst[3];
  const qx = inst[4], qy = inst[5], qz = inst[6], qw = inst[7];
  const sx = inst[8], sy = inst[9], sz = inst[10];
  for (let v = tpl.vStart; v < tpl.vStart + tpl.vCount; v++) {
    const lx = tPos[v * 3] * sx, ly = tPos[v * 3 + 1] * sy, lz = tPos[v * 3 + 2] * sz;
    const ix = qw * lx + qy * lz - qz * ly;
    const iy = qw * ly + qz * lx - qx * lz;
    const iz = qw * lz + qx * ly - qy * lx;
    const iw = -qx * lx - qy * ly - qz * lz;
    const x = tx + ix * qw + iw * (-qx) + iy * (-qz) - iz * (-qy);
    const y = ty + iy * qw + iw * (-qy) + iz * (-qx) - ix * (-qz);
    const z = tz + iz * qw + iw * (-qz) + ix * (-qy) - iy * (-qx);
    if (y < 1) continue;
    for (const vol of volumes) {
      if (y > vol.height + 0.15) continue;
      if (x < vol.minX - TREE_CLIP_MARGIN || x > vol.maxX + TREE_CLIP_MARGIN) continue;
      if (z < vol.minZ - TREE_CLIP_MARGIN || z > vol.maxZ + TREE_CLIP_MARGIN) continue;
      if (pointInPolygon(vol.ring, x, z) || polygonEdgeDistance(vol.ring, x, z) < TREE_CLIP_MARGIN) return true;
    }
  }
  return false;
}

// V3 树木只有叶冠。对贴墙的树做水平收冠，保留原位/树高，避免树叶穿进建筑或贴墙构件。
function trimTreeCanopies(treeMeta, tPos) {
  const volumes = collectTreeClipVolumes();
  if (!volumes.length) return 0;
  const templateInfo = treeMeta.templates.map((tpl) => {
    let radius = 0, minY = Infinity;
    for (let v = tpl.vStart; v < tpl.vStart + tpl.vCount; v++) {
      radius = Math.max(radius, Math.hypot(tPos[v * 3], tPos[v * 3 + 2]));
      minY = Math.min(minY, tPos[v * 3 + 1]);
    }
    return { radius, minY };
  });
  let trimmed = 0;
  for (const inst of treeMeta.instances) {
    const tpl = treeMeta.templates[inst[0]];
    const info = templateInfo[inst[0]];
    const rad = info.radius * Math.max(inst[8], inst[10]) + TREE_CLIP_MARGIN;
    const canopyBottom = inst[2] + info.minY * inst[9];
    const candidates = volumes.filter((v) => (
      inst[1] + rad >= v.minX - TREE_CLIP_MARGIN && inst[1] - rad <= v.maxX + TREE_CLIP_MARGIN &&
      inst[3] + rad >= v.minZ - TREE_CLIP_MARGIN && inst[3] - rad <= v.maxZ + TREE_CLIP_MARGIN &&
      canopyBottom <= v.height + 0.2
    ));
    if (!candidates.length) continue;
    let guard = 0, changed = false;
    while (treeTouchesVolumes(inst, tpl, tPos, candidates) && guard++ < 8) {
      inst[8] *= 0.94;
      inst[10] *= 0.94;
      changed = true;
    }
    if (changed) {
      // 脱离后额外收 3%，给树冠与立面留一条干净缝隙
      if (!treeTouchesVolumes(inst, tpl, tPos, candidates)) {
        inst[8] *= 0.97;
        inst[10] *= 0.97;
      }
      trimmed++;
    }
  }
  return trimmed;
}

// V3 部分绿篱（一教前的矮篱等）没有进入离线 obstacles；根据绿篱三角面补一层地面碰撞，
// 只补现有障碍未覆盖的栅格，避免摩托/玩家直接穿进灌木。
function addMissingHedgeObstacles(staticMeta, positions, indices) {
  const data = CAMPUS.data;
  const existing = data.obstacles || (data.obstacles = []);
  const MINX = -490, MINZ = -280, GRID = 0.45, NX = Math.ceil(950 / GRID), NZ = Math.ceil(540 / GRID);
  const hedgeMats = staticMeta.materials.filter((m) => m.name === '绿篱' && m.iCount);
  if (!hedgeMats.length) return 0;
  const cells = new Set();
  const covered = (x, z) => existing.some((o) => x >= o[0] && x <= o[2] && z >= o[1] && z <= o[3]);
  for (const m of hedgeMats) {
    for (let t = m.iStart; t < m.iStart + m.iCount; t += 3) {
      const ia = (m.vStart + indices[t]) * 3, ib = (m.vStart + indices[t + 1]) * 3, ic = (m.vStart + indices[t + 2]) * 3;
      const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
      const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
      const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];
      const minY = Math.min(ay, by, cy), maxY = Math.max(ay, by, cy);
      if (maxY < 0.34 || minY > 2.1) continue;
      const minX = Math.min(ax, bx, cx), maxX = Math.max(ax, bx, cx);
      const minZ = Math.min(az, bz, cz), maxZ = Math.max(az, bz, cz);
      if (maxX - minX > 14 || maxZ - minZ > 14) continue;
      const x0 = Math.max(0, Math.floor((minX - MINX) / GRID)), x1 = Math.min(NX - 1, Math.floor((maxX - MINX) / GRID));
      const z0 = Math.max(0, Math.floor((minZ - MINZ) / GRID)), z1 = Math.min(NZ - 1, Math.floor((maxZ - MINZ) / GRID));
      for (let iz = z0; iz <= z1; iz++) {
        for (let ix = x0; ix <= x1; ix++) {
          const px = MINX + (ix + 0.5) * GRID, pz = MINZ + (iz + 0.5) * GRID;
          if (!covered(px, pz)) cells.add(iz * NX + ix);
        }
      }
    }
  }
  if (!cells.size) return 0;
  const boxes = [];
  let active = new Map();
  for (let iz = 0; iz < NZ; iz++) {
    const runs = [];
    let ix = 0;
    while (ix < NX) {
      if (!cells.has(iz * NX + ix)) { ix++; continue; }
      const x0 = ix;
      while (ix < NX && cells.has(iz * NX + ix)) ix++;
      runs.push([x0, ix - 1]);
    }
    const next = new Map();
    for (const [x0, x1] of runs) {
      const key = `${x0},${x1}`;
      const prev = active.get(key);
      if (prev) { prev.z1 = iz; next.set(key, prev); }
      else next.set(key, { x0, x1, z0: iz, z1: iz });
    }
    for (const [key, r] of active) if (!next.has(key)) boxes.push(r);
    active = next;
  }
  for (const r of active.values()) boxes.push(r);
  for (const r of boxes) {
    existing.push([
      Math.round((MINX + r.x0 * GRID) * 100) / 100,
      Math.round((MINZ + r.z0 * GRID) * 100) / 100,
      Math.round((MINX + (r.x1 + 1) * GRID) * 100) / 100,
      Math.round((MINZ + (r.z1 + 1) * GRID) * 100) / 100,
    ]);
  }
  return boxes.length;
}

function makeSkyStops() {
  return {
    SKY: {
      night: ['#02090e', '#081a21', '#173138'],
      dusk: ['#1b1f3a', '#6b4a5e', '#e0965a'],
      day: ['#3f78ad', '#86b5d4', '#c8dddf'],
    },
    GLOW: {
      night: 'rgba(70,110,150,0.22)',
      dusk: 'rgba(255,170,90,0.34)',
      day: 'rgba(236,196,140,0.18)',
    },
    FOG_COLOR: [0x0c1b22, 0x9b705c, 0xa9c6d8],
    FOG_NEAR: [140, 160, 190],
    FOG_FAR: [760, 860, 1020],
  };
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixRgb(a, b, t) {
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
}
function mix3(n, d, day, t, fn) {
  const s = t < 0.5 ? [n, d, t * 2] : [d, day, (t - 0.5) * 2];
  return fn(s[0], s[1], s[2]);
}

function makeBackground(t = 1) {
  t = Math.max(0, Math.min(1, t));
  const stops = makeSkyStops();
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 512);
  [0, 0.5, 1].forEach((pos, i) => {
    const col = mix3(hexToRgb(stops.SKY.night[i]), hexToRgb(stops.SKY.dusk[i]), hexToRgb(stops.SKY.day[i]), t, mixRgb);
    grad.addColorStop(pos, col);
  });
  g.fillStyle = grad; g.fillRect(0, 0, 512, 512);
  const glow = g.createRadialGradient(256, 390, 10, 256, 390, 330);
  glow.addColorStop(0, t < 0.5 ? stops.GLOW.night : t < 0.85 ? stops.GLOW.dusk : stops.GLOW.day);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = glow; g.fillRect(0, 0, 512, 512);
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
      const r = 255, gg = Math.round(255 - warm * 34), b = Math.round(255 - warm * 58);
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

function loadTexture(loader, url, maxAniso) {
  return new Promise((resolve, reject) => {
    loader.load(url, (tex) => {
      tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = Math.min(8, maxAniso);
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      resolve(tex);
    }, undefined, () => reject(new Error(`贴图加载失败：${url}`)));
  });
}

async function fetchJSON(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`资源加载失败：${url} (${res.status})`);
  return res.json();
}
async function fetchBuffer(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`资源加载失败：${url} (${res.status})`);
  return res.arrayBuffer();
}

export async function createCampusV3({ canvas, onProgress = () => {}, transparent = false, onBackground = null }) {
  onProgress(0.04, '正在初始化渲染器…');
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());

  const scene = new THREE.Scene();
  const skyStops = makeSkyStops();
  scene.fog = new THREE.Fog(0xa9c6d8, 190, 1020);
  scene.fog.color.setHex(0xa9c6d8).convertLinearToSRGB();

  // ---- 光照 ----
  const hemi = new THREE.HemisphereLight(0xdfeeff, 0x8a8b7d, 0.5);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xe7f1f4, 0.2);
  scene.add(ambient);
  const sun = new THREE.DirectionalLight(0xfff0dc, 1.3);
  sun.position.set(-520, 800, 600);
  sun.target.position.set(-20, 0, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  {
    const sc = sun.shadow.camera;
    sc.left = -660; sc.right = 660; sc.top = 660; sc.bottom = -660;
    sc.near = 80; sc.far = 2200;
    sc.updateProjectionMatrix();
    sun.shadow.bias = -0.00035;
    sun.shadow.normalBias = 0.45;
  }
  scene.add(sun);
  scene.add(sun.target);
  const fillLight = new THREE.DirectionalLight(0xd6e5ff, 0.24);
  fillLight.position.set(560, 380, -420);
  scene.add(fillLight);

  const LIGHT = {
    sunColor: [0x93aee0, 0xffb070, 0xfff0dc],
    sunIntensity: [0.45, 1.05, 1.30],
    sunY: [800, 240, 800],
    hemiSky: [0x3a5675, 0x9aa5c8, 0xdfeeff],
    hemiGround: [0x11181c, 0x4a3f33, 0x8a8b7d],
    hemiIntensity: [0.30, 0.36, 0.38],
    fillColor: [0x38557a, 0x6a7fa8, 0xd6e5ff],
    fillIntensity: [0.14, 0.18, 0.18],
    ambColor: [0x52697d, 0x8c8590, 0xe7f1f4],
    ambIntensity: [0.10, 0.13, 0.13],
    exposure: [0.95, 1.0, 0.96],
  };
  const _cA = new THREE.Color(), _cB = new THREE.Color();
  function mixStops(stops, t, out) {
    const s = t < 0.5 ? [stops[0], stops[1], t * 2] : [stops[1], stops[2], (t - 0.5) * 2];
    _cA.setHex(s[0]); _cB.setHex(s[1]);
    return out.copy(_cA).lerp(_cB, s[2]);
  }
  function mixNum(stops, t) {
    const s = t < 0.5 ? [stops[0], stops[1], t * 2] : [stops[1], stops[2], (t - 0.5) * 2];
    return s[0] + (s[1] - s[0]) * s[2];
  }

  // ---- 资源加载 ----
  onProgress(0.10, '正在载入 V3 校园贴图…');
  const texLoader = new THREE.TextureLoader();
  const [staticMeta, staticAB, treeMeta, treeAB, texFacades, texCampus, texSite] = await Promise.all([
    fetchJSON(V3_BASE + 'static.json'),
    fetchBuffer(V3_BASE + 'static.bin'),
    fetchJSON(V3_BASE + 'trees.json'),
    fetchBuffer(V3_BASE + 'trees.bin'),
    loadTexture(texLoader, V3_BASE + 'textures/facades.png', maxAniso),
    loadTexture(texLoader, V3_BASE + 'textures/campus.png', maxAniso),
    loadTexture(texLoader, V3_BASE + 'textures/site.png', maxAniso),
  ]);
  const texMap = { facades: texFacades, campus: texCampus, site: texSite };

  onProgress(0.55, '正在组装 V3 校园网格…');
  await new Promise((r) => setTimeout(r, 0));

  // ---- 静态合并网格 ----
  // 材质校色（V1.7 质感）：V3 源贴图/纯色整体偏亮偏灰，压暗路面与广场、加深草地与绿篱，
  // 让白墙、道路、绿化拉开层次，避免白天一片惨白。
  const TEX_TINT = {
    facades: [0.95, 0.94, 0.92],
    campus: [0.86, 0.88, 0.86],
    site: [0.82, 0.87, 0.80],
  };
  const COLOR_TINT = {
    '沥青 · 暖灰': [0.74, 0.74, 0.78],
    '浅灰方砖': [0.80, 0.80, 0.78],
    '花岗石': [0.80, 0.80, 0.77],
    '米白石材': [0.86, 0.86, 0.83],
    '暖白窗框': [0.92, 0.92, 0.90],
    '园路砂岩': [0.82, 0.80, 0.74],
    '西操场 · 灰色面层': [0.80, 0.78, 0.78],
    '绿篱': [0.74, 0.92, 0.62],
    '麦冬草坪': [0.76, 0.90, 0.62],
    '人造草 · 浅条': [0.78, 0.95, 0.68],
    '人造草 · 深条': [0.72, 0.90, 0.62],
    '底座 · 石灰岩': [0.75, 0.75, 0.72],
    '朱红漆': [0.94, 0.86, 0.82],
    '一教 · 米色面砖': [0.90, 0.88, 0.82],
  };
  const vc = staticMeta.vertexCount;
  const positions = new Float32Array(staticAB, 0, vc * 3);
  const normals = new Float32Array(staticAB, vc * 12, vc * 3);
  const uvs = new Float32Array(staticAB, vc * 24, vc * 2);
  const indices = new Uint32Array(staticAB, vc * 32, staticMeta.indexCount);
  const hedgeBoxes = addMissingHedgeObstacles(staticMeta, positions, indices);
  if (hedgeBoxes) console.info(`[campus] hedge collision fill · +${hedgeBoxes} boxes`);
  const emissiveMats = [];
  const facadeMats = [];
  const staticMeshes = [];
  for (const m of staticMeta.materials) {
    if (!m.vCount || !m.iCount) continue;
    let geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions.subarray(m.vStart * 3, (m.vStart + m.vCount) * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals.subarray(m.vStart * 3, (m.vStart + m.vCount) * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs.subarray(m.vStart * 2, (m.vStart + m.vCount) * 2), 2));
    geo.setIndex(new THREE.BufferAttribute(indices.subarray(m.iStart, m.iStart + m.iCount), 1));
    geo.computeBoundingSphere();
    const side = m.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
    let mat;
    if (m.name === '实景 · 立面采样') {
      // V1.22：源模型里这组立面贴图被大幅拉伸/拼贴失真，改用世界坐标程序化窗格立面。
      // 转为非索引几何，逐三角面写入统一建筑色调（墙面大三角可能跨建筑边界，逐顶点插值会让种子跳变）。
      geo = geo.toNonIndexed();
      geo.computeBoundingSphere();
      assignFacadeAttribute(geo);
      mat = createProceduralFacadeMaterial();
      facadeMats.push(mat);
    } else if (m.name === '实景 · 屋顶与地面') {
      mat = createCleanRoofMaterial();
    } else if (m.tex && texMap[m.tex]) {
      const tint = TEX_TINT[m.tex] || [1, 1, 1];
      const tc = new THREE.Color();
      tc.setRGB(tint[0], tint[1], tint[2]);
      mat = new THREE.MeshStandardMaterial({
        map: texMap[m.tex], emissive: 0xffffff, emissiveMap: texMap[m.tex], emissiveIntensity: 0.12,
        roughness: m.rough ?? 0.86, metalness: m.metal ?? 0, side, color: tc,
      });
      if (m.emissive > 0) emissiveMats.push({ mat, base: m.emissive });
    } else {
      const c = m.color || [0.55, 0.52, 0.46];
      const tint = COLOR_TINT[m.name] || [1, 1, 1];
      const col = new THREE.Color();
      col.setRGB(c[0] * tint[0], c[1] * tint[1], c[2] * tint[2]);
      mat = new THREE.MeshStandardMaterial({
        color: col, roughness: m.rough ?? 0.86, metalness: m.metal ?? 0, side,
      });
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `v3-${m.name}`;
    mesh.castShadow = !!m.cast;
    mesh.receiveShadow = m.receive !== false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    scene.add(mesh);
    staticMeshes.push(mesh);
  }

  // ---- 树木（4 套简化模板 + InstancedMesh） ----
  const tvc = treeMeta.templates.reduce((s, t) => s + t.vCount, 0);
  const tic = treeMeta.templates.reduce((s, t) => s + t.iCount, 0);
  const tPos = new Float32Array(treeAB, 0, tvc * 3);
  const tNor = new Float32Array(treeAB, tvc * 12, tvc * 3);
  const tCol = new Float32Array(treeAB, tvc * 24, tvc * 3);
  const tIdx = new Uint32Array(treeAB, tvc * 36, tic);
  const trimmedTrees = trimTreeCanopies(treeMeta, tPos);
  if (trimmedTrees) console.info(`[campus] tree canopy clearance · ${trimmedTrees} trees trimmed`);
  const treeMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.88, metalness: 0, side: THREE.DoubleSide,
  });
  const treeColliders = [];
  const treeCounts = new Array(treeMeta.templates.length).fill(0);
  for (const inst of treeMeta.instances) treeCounts[inst[0]]++;
  const treeMeshes = [];
  const matrices = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
  const tintColor = new THREE.Color();
  treeMeta.templates.forEach((tpl, ti) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(tPos.subarray(tpl.vStart * 3, (tpl.vStart + tpl.vCount) * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(tNor.subarray(tpl.vStart * 3, (tpl.vStart + tpl.vCount) * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(tCol.subarray(tpl.vStart * 3, (tpl.vStart + tpl.vCount) * 3), 3));
    geo.setIndex(new THREE.BufferAttribute(tIdx.subarray(tpl.iStart, tpl.iStart + tpl.iCount), 1));
    geo.computeBoundingSphere();
    const im = new THREE.InstancedMesh(geo, treeMat, treeCounts[ti]);
    im.name = `v3-trees-${ti}`;
    im.castShadow = true;
    im.receiveShadow = true;
    im.frustumCulled = false;
    let k = 0;
    for (const inst of treeMeta.instances) {
      if (inst[0] !== ti) continue;
      pos.set(inst[1], inst[2], inst[3]);
      quat.set(inst[4], inst[5], inst[6], inst[7]);
      scl.set(inst[8], inst[9], inst[10]);
      matrices.compose(pos, quat, scl);
      im.setMatrixAt(k, matrices);
      // 每棵树极轻微的冷暖/明度差，避免整排树像复制粘贴
      const tint = 0.88 + 0.16 * (((Math.sin(inst[1] * 12.9898 + inst[3] * 78.233) * 43758.5453) % 1 + 1) % 1);
      tintColor.setRGB(tint * 1.02, tint, tint * 0.93);
      im.setColorAt(k++, tintColor);
      treeColliders.push([inst[1], inst[3]]);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    scene.add(im);
    treeMeshes.push(im);
  });

  // V3 树模板只有叶冠，补一层带根颈/主枝的实例化树干；树冠与树干共用同一实例矩阵。
  const trunkGeo = makeTreeTrunkGeometry();
  const trunkMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.94, metalness: 0, flatShading: true,
  });
  const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treeMeta.instances.length);
  trunkMesh.name = 'v3-tree-trunks';
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  trunkMesh.frustumCulled = false;
  let trunkK = 0;
  for (const inst of treeMeta.instances) {
    pos.set(inst[1], inst[2], inst[3]);
    quat.set(inst[4], inst[5], inst[6], inst[7]);
    scl.set(inst[8], inst[9], inst[10]);
    matrices.compose(pos, quat, scl);
    trunkMesh.setMatrixAt(trunkK++, matrices);
  }
  trunkMesh.instanceMatrix.needsUpdate = true;
  scene.add(trunkMesh);
  treeMeshes.push(trunkMesh);

  // ---- 建筑美化细节层（女儿墙/阳台/屋顶设备/入口雨棚等） ----
  let beauty = null;
  try {
    const heightField = buildV3HeightField(positions, indices, staticMeta);
    beauty = buildBuildingBeauty(scene, heightField);
    beauty.heightField = heightField;
    console.info('[campus] building beauty ready · boxes', beauty.boxCount);
  } catch (err) {
    console.warn('[campus] 建筑美化层生成失败', err);
  }

  // ---- 天空背景 ----
  let bgCurrent = makeBackground(1);
  let bgCurrentT = 1;
  let lastAppliedT = -1;
  let activePreset = null;
  let shadowBakeTimer = 0;
  // V1.15：3DGS 实景模式下 Three 画布需要透明（天空由独立背景层/高斯画布提供），
  // 非实景模式保持原有不透明天空背景。
  let transparentMode = !!transparent;
  scene.background = transparentMode ? null : bgCurrent;
  if (transparentMode) renderer.setClearColor(0x000000, 0);

  function scheduleShadowBake() {
    // 静态烘焙阴影：太阳高度变化后防抖重烘一次
    clearTimeout(shadowBakeTimer);
    shadowBakeTimer = setTimeout(() => { renderer.shadowMap.needsUpdate = true; }, 150);
  }

  function applyDaylightBase(t) {
    lastAppliedT = t;
    if (Math.abs(t - bgCurrentT) >= 0.02 || ((t === 0 || t === 1) && bgCurrentT !== t)) {
      const next = makeBackground(t);
      const old = bgCurrent;
      bgCurrent = next; bgCurrentT = t;
      if (!transparentMode) scene.background = next;
      if (old && old.dispose) old.dispose();
    }
    if (transparentMode) scene.background = null;
    if (onBackground) onBackground(bgCurrent.image || bgCurrent, bgCurrentT);
    mixStops(LIGHT.sunColor, t, sun.color);
    sun.intensity = mixNum(LIGHT.sunIntensity, t);
    sun.position.set(-520, mixNum(LIGHT.sunY, t), 600);
    mixStops(LIGHT.hemiSky, t, hemi.color);
    mixStops(LIGHT.hemiGround, t, hemi.groundColor);
    hemi.intensity = mixNum(LIGHT.hemiIntensity, t);
    mixStops(LIGHT.fillColor, t, fillLight.color);
    fillLight.intensity = mixNum(LIGHT.fillIntensity, t);
    mixStops(LIGHT.ambColor, t, ambient.color);
    ambient.intensity = mixNum(LIGHT.ambIntensity, t);
    renderer.toneMappingExposure = mixNum(LIGHT.exposure, t);
    // 图集材质的自发光：白天压低避免冲淡贴图，夜晚抬高让窗格微微发亮
    const emMul = t < 0.5 ? (1.45 - (t * 2) * 0.65) : (0.8 - (t - 0.5) * 2 * 0.52);
    for (const e of emissiveMats) e.mat.emissiveIntensity = e.base * emMul * 0.55;
    if (beauty) beauty.setDaylight(t);
    updateFacadeNight(facadeMats, t);
    // 雾
    mixStops(skyStops.FOG_COLOR, t, scene.fog.color).convertLinearToSRGB();
    scene.fog.near = mixNum(skyStops.FOG_NEAR, t);
    scene.fog.far = mixNum(skyStops.FOG_FAR, t);
  }

  function applyDaylight(value) {
    const t = Math.max(0, Math.min(1, Number(value) || 0));
    if (Math.abs(t - lastAppliedT) < 0.004 && !activePreset) return;
    applyDaylightBase(t);
    activePreset = null;
    scheduleShadowBake();
  }

  // 三套美术预设：每套都有自己的太阳方位/色温、补光、曝光、雾距与窗灯强度。
  const ART_LOOKS = {
    noon: {
      t: 1, sunColor: 0xfff1dc, sunIntensity: 1.36, sunPos: [-520, 800, 600],
      hemiSky: 0xdfeeff, hemiGround: 0x8a8b7d, hemiIntensity: 0.42,
      fillColor: 0xd6e5ff, fillIntensity: 0.22,
      ambientColor: 0xe7f1f4, ambientIntensity: 0.14,
      exposure: 0.93, fogNear: 190, fogFar: 1020, emissive: 0.15,
    },
    dusk: {
      t: 0.5, sunColor: 0xffb36b, sunIntensity: 1.42, sunPos: [-760, 210, 520],
      hemiSky: 0x9aa5c8, hemiGround: 0x4a3f33, hemiIntensity: 0.40,
      fillColor: 0x6a7fa8, fillIntensity: 0.22,
      ambientColor: 0x8c8590, ambientIntensity: 0.12,
      exposure: 1.04, fogNear: 130, fogFar: 780, emissive: 0.70,
    },
    night: {
      t: 0, sunColor: 0x9dbcf4, sunIntensity: 0.62, sunPos: [300, 620, -380],
      hemiSky: 0x3a5675, hemiGround: 0x11181c, hemiIntensity: 0.36,
      fillColor: 0x415f8f, fillIntensity: 0.30,
      ambientColor: 0x52697d, ambientIntensity: 0.15,
      exposure: 1.20, fogNear: 110, fogFar: 640, emissive: 1.05,
    },
  };

  function applyArtPreset(name) {
    const look = ART_LOOKS[name];
    if (!look) return;
    applyDaylightBase(look.t);
    sun.color.setHex(look.sunColor);
    sun.intensity = look.sunIntensity;
    sun.position.set(look.sunPos[0], look.sunPos[1], look.sunPos[2]);
    hemi.color.setHex(look.hemiSky);
    hemi.groundColor.setHex(look.hemiGround);
    hemi.intensity = look.hemiIntensity;
    fillLight.color.setHex(look.fillColor);
    fillLight.intensity = look.fillIntensity;
    ambient.color.setHex(look.ambientColor);
    ambient.intensity = look.ambientIntensity;
    renderer.toneMappingExposure = look.exposure;
    scene.fog.near = look.fogNear;
    scene.fog.far = look.fogFar;
    for (const e of emissiveMats) e.mat.emissiveIntensity = e.base * look.emissive;
    if (beauty) beauty.setDaylight(look.t, look.emissive);
    updateFacadeNight(facadeMats, look.t);
    activePreset = name;
    scheduleShadowBake();
  }
  function applyTheme(name) { applyDaylight(name === 'night' ? 0 : 1); }

  function setTransparent(flag) {
    transparentMode = !!flag;
    if (transparentMode) {
      scene.background = null;
      renderer.setClearColor(0x000000, 0);
      if (onBackground) onBackground(bgCurrent.image || bgCurrent, bgCurrentT);
    } else {
      renderer.setClearColor(0x000000, 1);
      scene.background = bgCurrent;
    }
  }

  renderer.shadowMap.needsUpdate = true;
  applyDaylight(1);

  return {
    scene, renderer, treeColliders, staticMeshes, treeMeshes, beauty,
    applyDaylight, applyTheme, applyArtPreset, setTransparent,
    getBackgroundCanvas: () => bgCurrent.image || bgCurrent,
    getTextures: () => ({ facades: texFacades, campus: texCampus, site: texSite }),
  };
}
