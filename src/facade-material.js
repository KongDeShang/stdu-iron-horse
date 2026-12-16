// 程序化立面 / 屋顶材质（V1.22）
// 替换 V3 源模型里被拉伸、拼贴失真的「实景 · 立面采样」与「实景 · 屋顶与地面」材质：
// 立面使用世界坐标驱动的干净窗格（窗框、玻璃反射、窗帘、夜间随机亮窗），屋顶使用干净的灰色屋面；
// 每栋建筑按 campus-data.js 的类别与 id 取墙面色调，保证与 V3 模块化建筑群协调。
import { CAMPUS } from './map.js';

const PALETTE = {
  '公寓': 0xd7cdb9,
  '教学': 0xcdc4b0,
  '科研': 0xbcc6cc,
  '图书': 0xc6b497,
  '餐饮': 0xd4c4a8,
  '文化': 0xc0a892,
  '行政': 0xcfc4b0,
  '其他': 0xc4c0b6,
  '周边': 0xb7b2a6,
};

function hashStr(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mixHex(a, b, t) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}
function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi + 1e-12) + xi)) inside = !inside;
  }
  return inside;
}
function distToRing(x, z, ring) {
  let best = Infinity;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz || 1e-9;
    let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2;
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t));
    if (d < best) best = d;
  }
  return best;
}

// 给「实景 · 立面采样」几何体逐三角面写入建筑色调：aFacadeTint = vec4(线性 rgb, 随机种子)
// 该材质区域每栋楼的墙面通常只有两三个大三角形，且可能跨建筑边界；必须让同一三角形三个顶点取同一色调，
// 否则种子在墙面插值会让窗帘/亮窗哈希逐像素跳变（出现雪花噪点）。
export function assignFacadeAttribute(geo) {
  const buildings = (CAMPUS && CAMPUS.buildings) || [];
  const pos = geo.attributes.position.array;
  const vCount = pos.length / 3;
  const arr = new Float32Array(vCount * 4);
  const infoCache = new Map();
  const tmpColor = new THREE.Color();
  for (const b of buildings) {
    const cat = b.category || '其他';
    const base = PALETTE[cat] || PALETTE['其他'];
    const seed = (hashStr(b.id || b.name || 'b') % 10000) / 10000;
    // 同类别内明度/冷暖微调
    let hex = mixHex(base, 0xffffff, 0.02 + (seed % 0.1));
    hex = mixHex(hex, seed > 0.5 ? 0xf2ead9 : 0x8d877c, Math.abs(seed - 0.5) * 0.22);
    tmpColor.setHex(hex);
    infoCache.set(b.id, { r: tmpColor.r, g: tmpColor.g, b: tmpColor.b, seed });
  }
  const fallback = (() => {
    tmpColor.setHex(0xc6c0b2);
    return { r: tmpColor.r, g: tmpColor.g, b: tmpColor.b, seed: 0.37 };
  })();
  function lookup(mx, mz) {
    let hit = null, best = 1e9;
    for (const b of buildings) {
      const bb = b.bbox;
      if (!bb || mx < bb.minX - 3 || mx > bb.maxX + 3 || mz < bb.minZ - 3 || mz > bb.maxZ + 3) continue;
      for (const p of b.parts) {
        const d = pointInRing(mx, mz, p.ring) ? 0 : distToRing(mx, mz, p.ring);
        if (d < best) { best = d; hit = b; if (d === 0) break; }
      }
      if (best === 0) break;
    }
    if (!hit || best > 2.5) return fallback;
    return infoCache.get(hit.id) || fallback;
  }
  let lastKey = '', lastInfo = fallback;
  for (let t = 0; t < vCount; t += 3) {
    // 三角形重心（几何为非索引 BufferGeometry，坐标已是世界坐标）
    const mx = (pos[t * 3] + pos[(t + 1) * 3] + pos[(t + 2) * 3]) / 3;
    const mz = (pos[t * 3 + 2] + pos[(t + 1) * 3 + 2] + pos[(t + 2) * 3 + 2]) / 3;
    const key = Math.round(mx * 2) + ',' + Math.round(mz * 2);
    let inf;
    if (key === lastKey) inf = lastInfo;
    else { inf = lookup(mx, mz); lastKey = key; lastInfo = inf; }
    for (let k = 0; k < 3; k++) {
      const i = (t + k) * 4;
      arr[i] = inf.r; arr[i + 1] = inf.g; arr[i + 2] = inf.b; arr[i + 3] = inf.seed;
    }
  }
  geo.setAttribute('aFacadeTint', new THREE.BufferAttribute(arr, 4));
}

const FACADE_VERT_DECL = `
attribute vec4 aFacadeTint;
varying vec3 vFacadeWorld;
varying vec3 vFacadeNormal;
varying vec4 vFacadeTint;
`;
const FACADE_FRAG_DECL = `
uniform float uFacadeNight;
varying vec3 vFacadeWorld;
varying vec3 vFacadeNormal;
varying vec4 vFacadeTint;
float bHash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 bSrgb(float r, float g, float b) { return pow(vec3(r, g, b), vec3(2.2)); }
vec3 bFacadeColor(vec3 wp, vec3 wn, vec4 tint, out vec3 emitCol) {
  emitCol = vec3(0.0);
  vec3 wallBase = tint.rgb;
  // 量化种子：透视插值会让“常量” varying 出现 1ulp 级抖动，直接喂给哈希会逐像素跳变。
  // 量化到 1/2048 后同一三角面内每像素种子完全一致，窗帘/亮窗哈希稳定。
  float seed = floor(tint.a * 2048.0 + 0.5) * (1.0 / 2048.0);
  vec2 n2 = wn.xz;
  float nlen = length(n2);
  if (nlen < 0.25 || abs(wn.y) > 0.65) return wallBase * 0.9;
  n2 /= nlen;
  vec2 tang = vec2(n2.y, -n2.x);
  float s = dot(wp.xz, tang);
  float bayW = 3.3 + fract(seed * 7.31) * 0.35;
  float floorH = 3.15 + fract(seed * 3.17) * 0.2;
  float fy = wp.y / floorH;
  float fx = s / bayW + seed * 9.0;
  float fl = floor(fy), bx = floor(fx);
  float u = fract(fx), v = fract(fy);
  float winSeed = bHash21(vec2(bx + 17.0 * (seed - 0.5), fl + seed * 5.0));
  // 屏幕空间像素足迹（窗格单位），用于窗框/窗棂抗锯齿，避免远处闪烁
  vec2 fw = fwidth(vec2(fx, fy));
  float aa = clamp(max(fw.x, fw.y) * 0.9, 0.0005, 0.12);
  float grain = bHash21(floor(wp.xz * 1.7 + wp.y * 0.9));
  float grainFade = clamp(max(fwidth(wp.x), fwidth(wp.z)) * 1.6, 0.0, 1.0);
  vec3 wall = wallBase * (0.94 + (0.5 + (grain - 0.5) * (1.0 - grainFade)) * 0.06);
  // 楼层水平线（浅缝）
  float vLine = smoothstep(0.038, 0.0, v) + smoothstep(0.962, 1.0, v);
  wall *= 1.0 - 0.06 * vLine * (1.0 - clamp(aa * 8.0, 0.0, 0.8));
  // 底部基座
  if (wp.y < 0.85) wall = mix(wall, bSrgb(0.24, 0.24, 0.23), 0.5);
  // 窗洞：外框 0.5 bay 宽 × 0.54 层高（SDF 平滑边缘）
  float dOuter = max(abs(u - 0.5) - 0.25, abs(v - 0.55) - 0.27);
  float outer = 1.0 - smoothstep(-aa, aa, dOuter);
  // 窗上沿阴影 / 下沿高光
  float dLintel = max(abs(u - 0.5) - 0.264, abs(v - 0.55) - 0.282);
  float lintel = (1.0 - smoothstep(-aa, aa, dLintel)) - outer;
  wall *= 1.0 - 0.14 * clamp(lintel, 0.0, 1.0);
  vec3 col = wall;
  if (outer > 0.01) {
    // 玻璃区域（窗框内侧）
    float dGlass = max(abs(u - 0.5) - 0.208, abs(v - 0.55) - 0.228);
    float glassMask = 1.0 - smoothstep(-aa, aa, dGlass);
    float mullX = 1.0 - smoothstep(0.015 - aa, 0.015 + aa, abs(u - 0.5));
    float mullY = 1.0 - smoothstep(0.012 - aa, 0.012 + aa, abs(v - 0.60));
    float mullion = max(mullX, mullY);
    float glassVis = glassMask * (1.0 - mullion);
    float frameVis = clamp(outer - glassVis - glassMask * mullion, 0.0, 1.0);
    vec3 frameCol = bSrgb(0.87, 0.85, 0.80);
    if (dOuter > -0.02) frameCol *= 0.82;
    // 玻璃
    vec3 glassDark = bSrgb(0.10, 0.16, 0.21);
    vec3 glassSky = bSrgb(0.50, 0.64, 0.75);
    float grad = clamp((v - 0.32) / 0.52, 0.0, 1.0);
    vec3 glass = mix(glassDark, glassSky, 0.34 + 0.44 * grad);
    float shine = pow(clamp(1.0 - abs((u - 0.5) + (v - 0.56) * 0.55 - 0.04) * 3.6, 0.0, 1.0), 6.0);
    glass += vec3(0.5, 0.58, 0.62) * shine * 0.28;
    float curtain = step(0.56, winSeed);
    float cr = fract(winSeed * 13.7);
    vec3 curtainCol = mix(bSrgb(0.86, 0.83, 0.75), bSrgb(0.62, 0.66, 0.65), cr);
    glass = mix(glass, curtainCol * (0.66 + 0.26 * grad), curtain * 0.5);
    glass *= 0.74 + 0.26 * smoothstep(0.0, 0.7, grad);
    col = mix(col, frameCol, frameVis);
    col = mix(col, glass, glassVis);
    // 夜间随机亮窗
    float lit = step(0.56, bHash21(vec2(bx * 1.3 + 3.0, fl * 0.7 + seed * 11.0)));
    vec3 litCol = mix(bSrgb(1.0, 0.72, 0.38), bSrgb(1.0, 0.88, 0.66), cr);
    emitCol = litCol * lit * glassVis * (0.55 + 0.45 * cr) * (1.0 - curtain * 0.3) * (0.75 + 0.25 * grad);
  }
  return col;
}
`;
const FACADE_COLOR_CALL = `
  vec3 bEmit = vec3(0.0);
  diffuseColor.rgb = bFacadeColor(vFacadeWorld, normalize(vFacadeNormal), vFacadeTint, bEmit);
`;
const FACADE_EMISSIVE_ADD = `
  totalEmissiveRadiance += bEmit * uFacadeNight;
`;

export function createProceduralFacadeMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.02 });
  mat.extensions = { derivatives: true };
  const uniforms = { uFacadeNight: { value: 0 } };
  mat.userData.nightUniform = uniforms.uFacadeNight;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFacadeNight = uniforms.uFacadeNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + FACADE_VERT_DECL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacadeWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvFacadeNormal = normalize(mat3(modelMatrix) * objectNormal);\nvFacadeTint = aFacadeTint;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FACADE_FRAG_DECL)
      .replace('#include <map_fragment>', FACADE_COLOR_CALL)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + FACADE_EMISSIVE_ADD);
  };
  mat.customProgramCacheKey = () => 'procedural-facade-v2';
  return mat;
}

const ROOF_VERT_DECL = `
varying vec3 vRoofWorld;
`;
const ROOF_FRAG_DECL = `
varying vec3 vRoofWorld;
float rHash21(vec2 p) { return fract(sin(dot(p, vec2(269.5, 183.3))) * 43758.5453); }
`;
const ROOF_COLOR_CALL = `
  vec3 roofBase = pow(vec3(0.58, 0.59, 0.57), vec3(2.2));
  vec2 rc = vRoofWorld.xz / 2.6;
  float rCell = rHash21(floor(rc) + 3.7);
  vec2 rf = fract(rc);
  float rSeam = smoothstep(0.045, 0.0, min(rf.x, rf.y)) + smoothstep(0.955, 1.0, max(rf.x, rf.y));
  float rNoise = rHash21(floor(vRoofWorld.xz * 2.7));
  vec3 roofCol = roofBase * (0.86 + rCell * 0.2) * (0.93 + rNoise * 0.08) * (1.0 - 0.12 * rSeam);
  diffuseColor.rgb = roofCol;
`;

export function createCleanRoofMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93, metalness: 0.02 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + ROOF_VERT_DECL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoofWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + ROOF_FRAG_DECL)
      .replace('#include <map_fragment>', ROOF_COLOR_CALL);
  };
  mat.customProgramCacheKey = () => 'clean-roof-v1';
  return mat;
}

export function updateFacadeNight(mats, t) {
  const v = Math.pow(Math.max(0, 1 - t), 1.25);
  for (const mat of mats) {
    const u = mat && mat.userData && mat.userData.nightUniform;
    if (u) u.value = v;
  }
}
