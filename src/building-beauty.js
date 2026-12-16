// 建筑美化层（V1.22）：基于 campus-data.js 的建筑轮廓/高度 + V3 静态网格高度场，为校园建筑批量补充程序化细节——
// 女儿墙与檐口线脚、转角壁柱、楼层腰线、宿舍阳台、屋顶设备（楼梯间/空调机组/水箱/太阳能板/桅杆红灯）、
// 入口雨棚与暖光灯带、底商遮阳棚等。全部合并为少量带顶点色的 BufferGeometry，额外仅 2–3 个 draw call。
// 细节高度全部按 V3 实际几何高度场裁剪，避免多高度裙房/连体楼的女儿墙与腰线悬空成“脚手架”。
import { CAMPUS } from './map.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function mixHex(a, b, t) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}
function shade(hex, k) {
  const r = clamp(Math.round(((hex >> 16) & 255) * k), 0, 255);
  const g = clamp(Math.round(((hex >> 8) & 255) * k), 0, 255);
  const b = clamp(Math.round((hex & 255) * k), 0, 255);
  return (r << 16) | (g << 8) | b;
}

// ---------- V3 高度场（2m 网格，向下投影三角面取最高点） ----------
const HF_EXCLUDE = new Set([
  '标线', '沥青 · 暖灰', '浅灰方砖', '花岗石', '园路砂岩', '麦冬草坪', '绿篱',
  '交通黄', '人造草 · 浅条', '人造草 · 深条', '西操场 · 灰色面层', '地表 · 实景采样',
  '底座 · 石灰岩', '木座',
]);
export function buildV3HeightField(positions, indices, staticMeta) {
  const CELL = 1.0, MINX = -520, MINZ = -320, W = 1040, H = 640;
  const grid = new Float32Array(W * H);
  const splatVertex = (x, z, h) => {
    const ix = Math.floor((x - MINX) / CELL), iz = Math.floor((z - MINZ) / CELL);
    if (ix < 0 || iz < 0 || ix >= W || iz >= H) return;
    const k = iz * W + ix; if (h > grid[k]) grid[k] = h;
  };
  for (const m of staticMeta.materials) {
    if (!m.iCount || HF_EXCLUDE.has(m.name)) continue;
    const iEnd = m.iStart + m.iCount;
    for (let t = m.iStart; t < iEnd; t += 3) {
      // 静态网格的 index 为材质内局部顶点索引，需加上该材质的 vStart
      const ia = (m.vStart + indices[t]) * 3, ib = (m.vStart + indices[t + 1]) * 3, ic = (m.vStart + indices[t + 2]) * 3;
      const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
      const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
      const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];
      const yTop = Math.max(ay, by, cy);
      if (yTop < 2.2) continue;
      // 墙顶/屋顶顶点邻域撒点：覆盖竖直墙面这类平面投影退化成线段的三角面
      if (ay > 2.2) splatVertex(ax, az, yTop);
      if (by > 2.2) splatVertex(bx, bz, yTop);
      if (cy > 2.2) splatVertex(cx, cz, yTop);
      // 屋面/平台向下投影光栅化，填充大三角面内部
      const area2 = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      if (Math.abs(area2) < 0.8) continue;
      const ix0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - MINX) / CELL));
      const ix1 = Math.min(W - 1, Math.floor((Math.max(ax, bx, cx) - MINX) / CELL));
      const iz0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - MINZ) / CELL));
      const iz1 = Math.min(H - 1, Math.floor((Math.max(az, bz, cz) - MINZ) / CELL));
      const inv = 1 / area2;
      for (let iz = iz0; iz <= iz1; iz++) {
        const pz = MINZ + (iz + 0.5) * CELL;
        for (let ix = ix0; ix <= ix1; ix++) {
          const px = MINX + (ix + 0.5) * CELL;
          const w0 = ((bx - ax) * (pz - az) - (px - ax) * (bz - az)) * inv;
          const w1 = ((cx - bx) * (pz - bz) - (px - bx) * (cz - bz)) * inv;
          const w2 = 1 - w0 - w1;
          if (w0 >= -0.02 && w1 >= -0.02 && w2 >= -0.02) {
            const k = iz * W + ix; if (yTop > grid[k]) grid[k] = yTop;
          }
        }
      }
    }
  }
  function heightAt(x, z, r = 1.25) {
    const ix = Math.floor((x - MINX) / CELL), iz = Math.floor((z - MINZ) / CELL);
    const rad = Math.max(1, Math.ceil((r - 0.5) / CELL));
    let best = 0;
    for (let dz = -rad; dz <= rad; dz++) for (let dx = -rad; dx <= rad; dx++) {
      const jx = ix + dx, jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= W || jz >= H) continue;
      const v = grid[jz * W + jx]; if (v > best) best = v;
    }
    return best;
  }
  return { heightAt, cell: CELL, grid, W, H, MINX, MINZ };
}

// ---------- 2D 多边形工具（x,z 平面） ----------
function polyArea(fp) {
  let a = 0;
  for (let i = 0, n = fp.length; i < n; i++) {
    const p = fp[i], q = fp[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) * 0.5;
}
function polySignedArea(fp) {
  let a = 0;
  for (let i = 0, n = fp.length; i < n; i++) {
    const p = fp[i], q = fp[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a * 0.5;
}
function polyCentroid(fp) {
  let x = 0, z = 0, w = 0;
  for (let i = 0; i < fp.length; i++) {
    const p = fp[i], q = fp[(i + 1) % fp.length];
    const a = p[0] * q[1] - q[0] * p[1];
    x += (p[0] + q[0]) * a; z += (p[1] + q[1]) * a; w += a;
  }
  if (Math.abs(w) < 1e-6) {
    let sx = 0, sz = 0;
    for (const p of fp) { sx += p[0]; sz += p[1]; }
    return [sx / fp.length, sz / fp.length];
  }
  return [x / (3 * w), z / (3 * w)];
}
function pointInPoly(x, z, fp) {
  let inside = false;
  for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
    const xi = fp[i][0], zi = fp[i][1], xj = fp[j][0], zj = fp[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi + 1e-12) + xi)) inside = !inside;
  }
  return inside;
}
function distToPolyEdges(x, z, fp) {
  let best = Infinity;
  for (let i = 0; i < fp.length; i++) {
    const a = fp[i], b = fp[(i + 1) % fp.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz || 1e-9;
    const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / l2, 0, 1);
    const px = a[0] + dx * t, pz = a[1] + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) best = d;
  }
  return best;
}
function getEdges(fp, centroid) {
  const out = [];
  for (let i = 0; i < fp.length; i++) {
    const a = fp[i], b = fp[(i + 1) % fp.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.5) continue;
    const ux = dx / len, uz = dz / len;
    let nx = -uz, nz = ux;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if (nx * (mx - centroid[0]) + nz * (mz - centroid[1]) < 0) { nx = -nx; nz = -nz; }
    out.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], ux, uz, nx, nz, len, ry: Math.atan2(-uz, ux), mx, mz, idx: i });
  }
  return out;
}

// ---------- 几何收集器 ----------
function makeSink() {
  return { pos: [], nor: [], col: [] };
}
const _colTmp = { r: 1, g: 1, b: 1 };
function hexToLinear(hex) {
  // 转线性 RGB 以匹配 vertexColors（Three r147 线性工作流）
  const f = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  _colTmp.r = f((hex >> 16) & 255);
  _colTmp.g = f((hex >> 8) & 255);
  _colTmp.b = f(hex & 255);
  return _colTmp;
}
const BOX_FACES = [
  { n: [1, 0, 0], v: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]] },
  { n: [-1, 0, 0], v: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]] },
  { n: [0, 1, 0], v: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]] },
  { n: [0, -1, 0], v: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
  { n: [0, 0, 1], v: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
  { n: [0, 0, -1], v: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
];
function pushBox(sink, cx, cy, cz, sx, sy, sz, hex, ry = 0, tilt = 0) {
  const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
  const c = hexToLinear(hex);
  const cr = c.r, cg = c.g, cb = c.b;
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const cyaw = Math.cos(ry), syaw = Math.sin(ry);
  const tf = (x, y, z) => {
    const y1 = y * ct - z * st;
    const z1 = y * st + z * ct;
    return [cx + x * cyaw + z1 * syaw, cy + y1, cz - x * syaw + z1 * cyaw];
  };
  const tn = (x, y, z) => {
    const y1 = y * ct - z * st;
    const z1 = y * st + z * ct;
    return [x * cyaw + z1 * syaw, y1, -x * syaw + z1 * cyaw];
  };
  for (const face of BOX_FACES) {
    const n = tn(face.n[0], face.n[1], face.n[2]);
    const p0 = tf(face.v[0][0] * hx, face.v[0][1] * hy, face.v[0][2] * hz);
    const p1 = tf(face.v[1][0] * hx, face.v[1][1] * hy, face.v[1][2] * hz);
    const p2 = tf(face.v[2][0] * hx, face.v[2][1] * hy, face.v[2][2] * hz);
    const p3 = tf(face.v[3][0] * hx, face.v[3][1] * hy, face.v[3][2] * hz);
    for (const p of [p0, p1, p2, p0, p2, p3]) {
      sink.pos.push(p[0], p[1], p[2]);
      sink.nor.push(n[0], n[1], n[2]);
      sink.col.push(cr, cg, cb);
    }
  }
}
function pushCylinder(sink, cx, baseY, cz, radius, height, hex, seg = 10) {
  const c = hexToLinear(hex);
  const cr = c.r, cg = c.g, cb = c.b;
  const topY = baseY + height;
  const pushTri = (a, b, d, n) => {
    for (const p of [a, b, d]) {
      sink.pos.push(p[0], p[1], p[2]);
      sink.nor.push(n[0], n[1], n[2]);
      sink.col.push(cr, cg, cb);
    }
  };
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const x0 = Math.cos(a0), z0 = Math.sin(a0), x1 = Math.cos(a1), z1 = Math.sin(a1);
    const b0 = [cx + x0 * radius, baseY, cz + z0 * radius];
    const b1 = [cx + x1 * radius, baseY, cz + z1 * radius];
    const t0 = [cx + x0 * radius, topY, cz + z0 * radius];
    const t1 = [cx + x1 * radius, topY, cz + z1 * radius];
    const am = (a0 + a1) / 2;
    const n = [Math.cos(am), 0, Math.sin(am)];
    pushTri(b0, b1, t1, n); pushTri(b0, t1, t0, n);
    pushTri([cx, topY, cz], t0, t1, [0, 1, 0]);
  }
}

// 建筑美化主函数（heightField 可选：不传时退回 campus-data 的建筑高度）
export function buildBuildingBeauty(scene, heightField = null) {
  const buildings = (CAMPUS && CAMPUS.buildings) || [];
  const hf = heightField || null;
  const hAt = (x, z, r = 1.25) => (hf ? hf.heightAt(x, z, r) : null);
  const detail = makeSink();
  const glow = makeSink();
  const beacon = makeSink();

  const WALL_LIGHT = 0xe4dfd4;
  const WALL_MID = 0xd2ccc0;
  const TRIM_DARK = 0x9c988e;
  const METAL = 0x8f979c;
  const METAL_DARK = 0x525a60;
  const GLASS_DARK = 0x2c3e4b;
  const GLASS_BLUE = 0x88a9bd;
  const SOLAR = 0x16324b;
  const GREEN = 0x4e7a3b;
  const RED_FLAG = 0xb33426;
  const ACCENTS = {
    '公寓': 0xcdb896,
    '教学': 0xc8a97a,
    '科研': 0x9fb0ba,
    '图书': 0xb9976c,
    '餐饮': 0xd99a5c,
    '文化': 0xb06548,
    '行政': 0xc7b695,
    '其他': 0xb4aea1,
    '周边': 0xa8a297,
  };
  const AWNING_COLORS = [0xa5483a, 0x3f6a88, 0xd3c3a2, 0x4e7651, 0xb5653a];

  function placeOnEdge(sink, e, tAlong, outDist, y, wAlong, h, depth, hex, ry = e.ry) {
    const x = e.mx + e.ux * tAlong + e.nx * outDist;
    const z = e.mz + e.uz * tAlong + e.nz * outDist;
    pushBox(sink, x, y, z, wAlong, h, depth, hex, ry);
  }
  // 按实际高度场计算边缘某点的可用檐高（取不到时退回 campus 高度）
  function edgeTop(e, tAlong, fallback, probe = 1.25) {
    const x = e.mx + e.ux * tAlong;
    const z = e.mz + e.uz * tAlong;
    const v = hAt(x, z, probe);
    if (v == null) return fallback;
    return v;
  }

  function activeParts(b) {
    const src = (b.parts && b.parts.length) ? b.parts : (b.ring || b.footprint ? [{ ring: b.ring, footprint: b.footprint, height: b.height, floors: b.floors }] : []);
    const raw = src.map((p) => ({ footprint: p.ring || p.footprint || null, height: p.height ?? b.height ?? 10, floors: p.floors }))
      .filter((p) => p && p.footprint && p.footprint.length >= 3 && (p.height || 0) >= 4.5);
    if (!raw.length) return [];
    return raw.filter((p, idx) => {
      const fp = p.footprint, area = polyArea(fp), c = polyCentroid(fp), h = p.height || 0;
      return !raw.some((q, j) => {
        if (j === idx) return false;
        if ((q.height || 0) < h - 0.5) return false;
        if (polyArea(q.footprint) < area * 0.85) return false;
        return pointInPoly(c[0], c[1], q.footprint);
      });
    });
  }

  let boxCount = 0;

  for (const b of buildings) {
    const cat = b.category || '其他';
    const accent = ACCENTS[cat] || ACCENTS['其他'];
    const parts = activeParts(b);
    if (!parts.length) continue;
    // 主体 part（面积最大）承担入口雨棚、主立面细部
    let primaryIdx = 0, maxArea = -1;
    parts.forEach((p, i) => { const a = polyArea(p.footprint); if (a > maxArea) { maxArea = a; primaryIdx = i; } });
    const rng = mulberry32(hashStr(b.id || b.name || b.short || 'b'));
    const isPeri = cat === '周边';
    const styleSeed = rng();
    const wallTone = isPeri ? mixHex(WALL_MID, accent, 0.35 + styleSeed * 0.25) : mixHex(WALL_LIGHT, accent, 0.18 + styleSeed * 0.2);
    const trimTone = mixHex(shade(wallTone, 0.82), accent, 0.35);
    const accentSoft = mixHex(accent, 0xffffff, 0.25);

    parts.forEach((part, pi) => {
      const fp = part.footprint;
      const partH = part.height || 10;
      const centroid = polyCentroid(fp);
      const area = polyArea(fp);
      const edges = getEdges(fp, centroid);
      if (!edges.length) return;
      const sorted = edges.slice().sort((a, c) => c.len - a.len);
      const isPrimary = pi === primaryIdx;
      const floors = Math.max(1, Math.round(partH / 3.2));
      const floorH = partH / floors;
      const isResidential = cat === '公寓' || isPeri;
      const saSign = polySignedArea(fp) >= 0 ? 1 : -1;

      // 把每条边切成若干 ≤4.5m 的小段，按小段实际檐高放置女儿墙/腰线/遮阳棚等，适配错层/裙房
      const segmentsOf = (e, fallbackH) => {
        const n = Math.max(1, Math.ceil(e.len / 3.6));
        const segLen = e.len / n;
        const out = [];
        for (let i = 0; i < n; i++) {
          const t = -e.len / 2 + (i + 0.5) * segLen;
          // 段内三点取最低檐高：错层屋顶/退台处不会把檐口悬挑到低屋面外侧
          let hLoc = Math.min(
            edgeTop(e, t - segLen * 0.35, fallbackH),
            edgeTop(e, t, fallbackH),
            edgeTop(e, t + segLen * 0.35, fallbackH),
          );
          if (hLoc > fallbackH + 2.5) hLoc = fallbackH;
          if (hLoc < 3.6) continue; // 该处 V3 无对应高度的墙体（空地/极低裙房），跳过
          const x = e.mx + e.ux * t, z = e.mz + e.uz * t;
          out.push({ e, t, len: segLen, h: hLoc, x, z });
        }
        return out;
      };
      // 把连续同高小段合并成“檐口段”：腰线与女儿墙按段合并，避免每 3.6m 重复拆成大量小方块
      const runsOf = (e, fallbackH) => {
        const segs = segmentsOf(e, fallbackH);
        const runs = [];
        for (const sg of segs) {
          const last = runs[runs.length - 1];
          if (last && Math.abs(last.h - sg.h) < 1.2 && Math.abs((last.t + last.len / 2) - (sg.t - sg.len / 2)) < 0.05) {
            const start = last.t - last.len / 2;
            last.len += sg.len;
            last.t = start + last.len / 2;
            last.h = Math.min(last.h, sg.h);
          } else {
            runs.push({ t: sg.t, len: sg.len, h: sg.h });
          }
        }
        return runs;
      };

      // ---- 女儿墙（屋顶围栏）+ 压顶 + 檐口线脚 ----
      for (const e of edges) {
        if (e.len < 1.2) continue;
        for (const run of runsOf(e, partH)) {
          const hL = run.h;
          placeOnEdge(detail, e, run.t, -0.06, hL + 0.28, run.len + 0.06, 0.56, 0.34, mixHex(wallTone, 0xffffff, 0.12));
          placeOnEdge(detail, e, run.t, -0.04, hL + 0.60, run.len + 0.10, 0.12, 0.44, trimTone);
          if (hL >= 7) placeOnEdge(detail, e, run.t, 0.09, hL - 0.32, run.len + 0.04, 0.26, 0.24, mixHex(trimTone, 0xffffff, 0.15));
          boxCount += hL >= 7 ? 3 : 2;
        }
      }

      // ---- 楼层腰线 / 窗下线条 ----
      for (const e of edges) {
        if (e.len < 3.5) continue;
        for (const run of runsOf(e, partH)) {
          if (run.h < 9) continue;
          const step = clamp(floorH, 2.9, 3.6);
          for (let y = 3.4; y < run.h - 2.4; y += step) {
            placeOnEdge(detail, e, run.t, 0.035, y, run.len - 0.08, 0.13, 0.1, shade(trimTone, 1.03));
            boxCount++;
          }
        }
      }

      // ---- 转角壁柱（仅凸角，高度取该点实际檐高） ----
      if (!isPeri || partH >= 10) {
        for (let vi = 0; vi < fp.length; vi++) {
          const v = fp[vi], pv = fp[(vi - 1 + fp.length) % fp.length], nv = fp[(vi + 1) % fp.length];
          const ax = v[0] - pv[0], az = v[1] - pv[1], bx = nv[0] - v[0], bz = nv[1] - v[1];
          const cross = ax * bz - az * bx;
          const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
          if (cross * saSign <= 0.08 * la * lb) continue; // 凹角/近似共线不设壁柱
          let hv = hAt(v[0], v[1], 1.3);
          if (hv == null) hv = partH;
          if (hv > partH + 2.5) hv = partH;
          if (hv < 7.5) continue;
          const pw = hv >= 30 ? 0.62 : 0.46;
          pushBox(detail, v[0], hv * 0.5, v[1], pw, hv, pw, mixHex(wallTone, 0xffffff, 0.1), 0);
          boxCount++;
        }
      }

      // ---- 宿舍 / 住宅阳台 ----
      if (isResidential && partH >= 7) {
        const edgeLimit = sorted.slice(0, 2);
        const balconyProb = isPeri ? 0.4 : 0.62;
        for (const e of edgeLimit) {
          if (e.len < 9) continue;
          const margin = 2.4;
          const usable = e.len - margin * 2;
          const count = Math.max(0, Math.floor(usable / 3.5));
          if (!count) continue;
          const start = -usable / 2 + (usable - (count - 1) * 3.5) / 2 + 1.5;
          for (let f = 1; f < floors; f++) {
            // 阳台板对到楼层线，而不是悬在窗洞中部
            const yBase = f * floorH - 0.02;
            for (let k = 0; k < count; k++) {
              if (rng() > balconyProb) continue;
              const t = start + k * 3.5;
              const bxw = e.mx + e.ux * t + e.nx * 0.45, bzw = e.mz + e.uz * t + e.nz * 0.45;
              const roofHere = hAt(bxw, bzw, 1.3);
              if (roofHere != null && roofHere < yBase + 2.0) continue; // 超出该处屋顶高度（裙房/错层）
              const bw = 2.35, bd = 0.78;
              const railHex = mixHex(accentSoft, 0x9fb2bd, 0.55);
              placeOnEdge(detail, e, t, bd * 0.5 - 0.06, yBase, bw, 0.13, bd, mixHex(wallTone, 0xffffff, 0.04));
              // 通透栏杆：上下两道横杆 + 立柱，不再用一块实心板遮住窗洞
              placeOnEdge(detail, e, t, bd - 0.08, yBase + 1.0, bw, 0.08, 0.075, railHex);
              placeOnEdge(detail, e, t, bd - 0.08, yBase + 0.42, bw, 0.055, 0.06, railHex);
              for (const u of [-0.46, -0.23, 0, 0.23, 0.46]) {
                const px = e.mx + e.ux * (t + u * bw) + e.nx * (bd - 0.08);
                const pz = e.mz + e.uz * (t + u * bw) + e.nz * (bd - 0.08);
                pushBox(detail, px, yBase + 0.55, pz, 0.055, 0.94, 0.055, railHex, e.ry);
              }
              for (const side of [-1, 1]) {
                const ex = e.mx + e.ux * (t + side * bw * 0.5) + e.nx * bd * 0.5;
                const ez = e.mz + e.uz * (t + side * bw * 0.5) + e.nz * bd * 0.5;
                pushBox(detail, ex, yBase + 1.0, ez, 0.06, 0.08, bd, railHex, e.ry);
              }
              boxCount += 10;
            }
          }
        }
      }

      // ---- 空调外机 ----
      const acCount = isPeri ? 2 : 3 + Math.floor(rng() * 3);
      for (let i = 0; i < acCount; i++) {
        for (let attempt = 0; attempt < 4; attempt++) {
          const e = edges[Math.floor(rng() * edges.length)];
          if (!e || e.len < 3) continue;
          const t = (rng() - 0.5) * (e.len - 2.2);
          const f = 1 + Math.floor(rng() * Math.max(1, floors - 1));
          const y = clamp(f * floorH + 0.55, 3.4, partH - 1.4);
          const px = e.mx + e.ux * t + e.nx * 0.2, pz = e.mz + e.uz * t + e.nz * 0.2;
          const roofHere = hAt(px, pz, 1.3);
          if (roofHere != null && roofHere < y + 0.9) continue;
          placeOnEdge(detail, e, t, 0.2, y, 0.78, 0.52, 0.36, rng() < 0.5 ? 0xc7c9c4 : 0xb4b7b2);
          boxCount++;
          break;
        }
      }

      // ---- 底商遮阳棚（餐饮 / 其他 / 周边临街） ----
      if ((cat === '餐饮' || cat === '其他' || isPeri) && partH <= 28 && isPrimary) {
        const targetEdge = (cat === '餐饮' || cat === '其他') ? (sorted[1] && sorted[1].len >= 6 ? sorted[1] : null) : (rng() < 0.55 ? sorted[0] : null);
        if (targetEdge && targetEdge.len >= 7) {
          for (const sg of segmentsOf(targetEdge, partH)) {
            if (sg.h < 4.6 || sg.len < 2.2) continue;
            if (rng() < 0.25) continue;
            const hex = AWNING_COLORS[Math.floor(rng() * AWNING_COLORS.length)];
            placeOnEdge(detail, targetEdge, sg.t, 0.48, 3.05, sg.len * 0.86, 0.13, 0.96, hex);
            if (rng() < 0.55) placeOnEdge(glow, targetEdge, sg.t, 0.16, 3.45, sg.len * 0.68, 0.36, 0.09, 0xffe9c4);
            boxCount += 2;
          }
        }
      }

      // ---- 主入口雨棚（仅主体 part；沿最长边找一段有墙体的位置） ----
      if (isPrimary && partH >= 6 && sorted[0] && sorted[0].len >= 7.5) {
        const e = sorted[0];
        const cw = clamp(e.len * 0.36, 3.6, 6.0);
        // 依次尝试 中心 / ±20% / ±35% 位置，要求雨棚宽度范围内有足够的 V3 墙体
        let tEnt = null;
        for (const frac of [0, 0.2, -0.2, 0.35, -0.35]) {
          const t = frac * e.len;
          let ok = true;
          for (const off of [-0.45, 0, 0.45]) {
            const hv = edgeTop(e, t + off * cw, partH, 1.25);
            if (hv < 4.6) { ok = false; break; }
          }
          if (ok) { tEnt = t; break; }
        }
        if (tEnt !== null) {
          const cd = 1.75;
          const off = cd * 0.5 - 0.12;
          // 门头主体（深色金属框 + 浅色顶）
          placeOnEdge(detail, e, tEnt, off, 3.22, cw, 0.22, cd, METAL_DARK);
          placeOnEdge(detail, e, tEnt, off, 3.34, cw * 0.92, 0.05, cd * 0.86, mixHex(GLASS_BLUE, 0xffffff, 0.35));
          // 两根立柱
          for (const side of [-1, 1]) {
            const px = e.mx + e.ux * (tEnt + side * (cw * 0.44)) + e.nx * (cd - 0.22);
            const pz = e.mz + e.uz * (tEnt + side * (cw * 0.44)) + e.nz * (cd - 0.22);
            pushBox(detail, px, 1.58, pz, 0.14, 3.0, 0.14, METAL_DARK, e.ry);
            boxCount++;
          }
          // 门套与玻璃门
          placeOnEdge(detail, e, tEnt, 0.07, 1.42, 2.35, 2.55, 0.14, mixHex(GLASS_DARK, 0x5a7686, 0.35));
          placeOnEdge(detail, e, tEnt, 0.12, 2.82, 2.75, 0.16, 0.16, accentSoft);
          // 棚下暖光灯带
          placeOnEdge(glow, e, tEnt, off * 0.8, 3.03, cw * 0.78, 0.07, 0.12, 0xffe6bd);
          // 门头招牌色带
          placeOnEdge(detail, e, tEnt, 0.11, 3.78, cw * 0.72, 0.46, 0.16, accent);
          boxCount += 4;
        }
      }

      // ---- 屋顶设备 / 太阳能 / 桅杆（全部按实际屋面高度落地） ----
      if (area >= 55) {
        const baseEdge = sorted[0];
        const ux = baseEdge.ux, uz = baseEdge.uz;
        const vx = baseEdge.nx, vz = baseEdge.nz;
        const ry = baseEdge.ry;
        let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
        for (const p of fp) {
          const px = p[0] - centroid[0], pz = p[1] - centroid[1];
          const pu = px * ux + pz * uz, pv = px * vx + pz * vz;
          if (pu < minU) minU = pu; if (pu > maxU) maxU = pu;
          if (pv < minV) minV = pv; if (pv > maxV) maxV = pv;
        }
        const placed = [];
        const fits = (x, z, r) => {
          if (!pointInPoly(x, z, fp) || distToPolyEdges(x, z, fp) < r + 0.65) return false;
          for (const q of placed) if (Math.hypot(x - q[0], z - q[1]) < r + q[2] + 0.55) return false;
          return true;
        };
        // 返回 [x, z, 实际屋面高度] 或 null
        const findSpot = (r) => {
          for (let tries = 0; tries < 30; tries++) {
            const u = minU + r + 0.9 + rng() * Math.max(0.1, (maxU - minU) - 2 * r - 1.8);
            const v = minV + r + 0.9 + rng() * Math.max(0.1, (maxV - minV) - 2 * r - 1.8);
            const x = centroid[0] + ux * u + vx * v;
            const z = centroid[1] + uz * u + vz * v;
            if (!fits(x, z, r)) continue;
            const rh = hAt(x, z, 1.25);
            if (rh != null) {
              if (rh < 3.5 || rh > partH + 3) continue; // 不在实际屋面上（中庭/地面/邻楼）
              placed.push([x, z, r]);
              return [x, z, rh];
            }
            placed.push([x, z, r]);
            return [x, z, partH];
          }
          return null;
        };
        const roofOf = (sp) => (sp[2] != null ? sp[2] : partH);

        // 楼梯间/机房（大部分屋顶）
        if (area > 110 && rng() < 0.8) {
          const sp = findSpot(2.0);
          if (sp) {
            const px = sp[0], pz = sp[1], h = roofOf(sp);
            pushBox(detail, px, h + 1.15, pz, 3.3, 2.3, 2.7, mixHex(wallTone, 0xffffff, 0.05), ry);
            pushBox(detail, px, h + 2.38, pz, 3.6, 0.18, 3.0, mixHex(trimTone, 0x8a8d8a, 0.45), ry);
            boxCount += 2;
          }
        }

        // 太阳能板阵列
        const solarChance = cat === '公寓' ? 0.62 : (cat === '教学' || cat === '科研' || cat === '餐饮' ? 0.4 : (isPeri ? 0.3 : 0.12));
        if (area > 130 && rng() < solarChance) {
          const rows = Math.min(3, Math.max(1, Math.floor((maxV - minV - 3) / 2.4)));
          const cols = Math.min(5, Math.max(2, Math.floor((maxU - minU - 3) / 2.5)));
          const center = findSpot(2.6);
          if (center) {
            const ch = roofOf(center);
            const startU = -(cols - 1) * 1.25;
            const startV = -(rows - 1) * 1.15;
            for (let r = 0; r < rows; r++) {
              for (let c = 0; c < cols; c++) {
                if (rng() < 0.12) continue;
                const u = startU + c * 2.5, v = startV + r * 2.3;
                const px = center[0] + ux * u + vx * v;
                const pz = center[1] + uz * u + vz * v;
                if (!pointInPoly(px, pz, fp) || distToPolyEdges(px, pz, fp) < 0.6) continue;
                const ph = hAt(px, pz, 1.1);
                if (ph != null && Math.abs(ph - ch) > 1.4) continue; // 跨到不同高度的屋面上，跳过
                pushBox(detail, px, ch + 0.42, pz, 2.25, 0.08, 1.15, SOLAR, ry, -0.3);
                pushBox(detail, px, ch + 0.18, pz, 2.0, 0.12, 0.12, METAL, ry);
                boxCount += 2;
              }
            }
          }
        }

        // 空调机组 / 通风箱
        const unitCount = isPeri ? (area > 160 ? 2 : 1) : (area > 240 ? 4 : area > 140 ? 3 : 2);
        for (let i = 0; i < unitCount; i++) {
          const big = rng() < 0.55;
          const r = big ? 1.15 : 0.8;
          const sp = findSpot(r);
          if (!sp) continue;
          const h = roofOf(sp);
          const w = big ? 1.9 : 1.25, d = big ? 1.25 : 0.95, hh = big ? 1.25 : 0.85;
          const hex = [0xb7bcbe, 0xa3a9ac, 0xcfd2ce, 0x9aa2a7][Math.floor(rng() * 4)];
          pushBox(detail, sp[0], h + hh * 0.5 + 0.05, sp[1], w, hh, d, hex, ry);
          pushBox(detail, sp[0], h + hh + 0.1, sp[1], w * 0.9, 0.08, d * 0.86, shade(hex, 0.72), ry);
          boxCount += 2;
        }

        // 水箱（圆柱）
        if (area > 120 && rng() < 0.28) {
          const sp = findSpot(1.15);
          if (sp) {
            const h = roofOf(sp);
            pushCylinder(detail, sp[0], h, sp[1], 0.95, 1.9, 0xc9cdd0, 10);
            pushCylinder(detail, sp[0], h + 1.9, sp[1], 1.02, 0.16, 0x9aa0a3, 10);
            boxCount += 2;
          }
        }

        // 屋顶绿化花池（低层公建 / 个别住宅）
        if (area > 150 && !isPeri && (cat === '图书' || cat === '文化' || cat === '行政' || cat === '教学') && rng() < 0.35) {
          const sp = findSpot(1.4);
          if (sp) {
            const h = roofOf(sp);
            pushBox(detail, sp[0], h + 0.35, sp[1], 2.8, 0.5, 1.7, 0xb5aea0, ry);
            pushBox(detail, sp[0], h + 0.66, sp[1], 2.5, 0.26, 1.4, mixHex(GREEN, 0x6f9a4d, rng() * 0.5), ry);
            boxCount += 2;
          }
        }

        // 高层桅杆 + 航空障碍灯
        if (partH >= 26) {
          const sp = findSpot(0.4);
          const h = sp ? roofOf(sp) : partH;
          const sx = sp ? sp[0] : centroid[0], sz = sp ? sp[1] : centroid[1];
          if (!hf || h >= 24) {
            const mastH = h >= 45 ? 6.5 : 4.2;
            pushBox(detail, sx, h + mastH * 0.5, sz, 0.16, mastH, 0.16, METAL_DARK, 0);
            pushBox(detail, sx, h + mastH * 0.72, sz, 0.9, 0.1, 0.1, METAL_DARK, ry);
            pushBox(beacon, sx, h + mastH + 0.14, sz, 0.28, 0.28, 0.28, 0xff3b22, 0);
            boxCount += 3;
            // 部分高层挂红旗
            if (!isPeri && rng() < 0.45 && cat !== '公寓') {
              pushBox(detail, sx + 0.35, h + mastH * 0.62, sz, 1.25, 0.72, 0.05, RED_FLAG, ry);
              boxCount++;
            }
          }
        }
      }
    });
  }

  const group = new THREE.Group();
  group.name = 'building-beauty';
  // 注意：makeMesh 会把网格挂到 group 下（Three 的 add 会从原父级移出），因此 group 本身必须加入场景
  scene.add(group);
  const detailMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.06 });
  const glowMat = new THREE.MeshStandardMaterial({
    vertexColors: true, color: 0xffffff, roughness: 0.55, metalness: 0.0,
    emissive: 0xffb45c, emissiveIntensity: 0.35,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff3a22, roughness: 0.4, metalness: 0.1, emissive: 0xff2a14, emissiveIntensity: 1.1,
  });

  function makeMesh(sink, mat, name, cast = true) {
    if (!sink.pos.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sink.pos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(sink.nor), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(sink.col), 3));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    group.add(mesh);
    return mesh;
  }
  const detailMesh = makeMesh(detail, detailMat, 'building-beauty-detail', true);
  // 暖光件不投影，避免灯带产生奇怪阴影
  makeMesh(glow, glowMat, 'building-beauty-glow', false);
  makeMesh(beacon, beaconMat, 'building-beauty-beacon', false);

  function setDaylight(t, presetEmissive = null) {
    t = clamp(Number(t) || 0, 0, 1);
    let glowI;
    if (t >= 0.5) glowI = 0.10 + (1 - t) * 2 * 0.55;
    else glowI = 0.65 + (0.5 - t) * 2 * 0.75;
    if (presetEmissive != null) glowI *= clamp(0.4 + presetEmissive * 0.8, 0.4, 1.5);
    glowMat.emissiveIntensity = glowI;
    beaconMat.emissiveIntensity = 0.55 + (1 - t) * 1.5;
  }

  return { group, detailMesh, detailMat, glowMat, beaconMat, setDaylight, boxCount };
}
