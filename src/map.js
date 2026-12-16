// 校园地图数据、碰撞与空间查询。
// 复用原沙盘 campus-data.js 的 44 栋建筑轮廓/高度与 90 段道路。
import { CFG } from './config.js';
import {
  pointInPolygon, polygonEdgeDistance, polygonBounds, polygonCentroid,
  circleOverlapsRing, rayAABB,
} from './geom.js';

const DATA = globalThis.CAMPUS_DATA;
if (!DATA) throw new Error('CAMPUS_DATA 未加载：请确认 src/campus-data.js 在 main.js 之前加载');

const BOUNDARY = DATA.bounds.boundary;
const BBOX = polygonBounds(BOUNDARY);
const texture = DATA.texture;
// V3 道具障碍（正门门体、广场绿篱/护栏、长椅、路灯等）的 AABB 列表 [minX, minZ, maxX, maxZ]
const OBSTACLES = DATA.obstacles || [];

/** 圆（玩家）是否与任意道具障碍相交。 */
function hitsObstacle(x, z, radius) {
  for (let i = 0; i < OBSTACLES.length; i++) {
    const o = OBSTACLES[i];
    if (x + radius < o[0] || x - radius > o[2] || z + radius < o[1] || z - radius > o[3]) continue;
    const nx = x < o[0] ? o[0] : x > o[2] ? o[2] : x;
    const nz = z < o[1] ? o[1] : z > o[3] ? o[3] : z;
    const dx = x - nx, dz = z - nz;
    if (dx * dx + dz * dz < radius * radius) return o;
  }
  return null;
}

const buildings = [];
const parts = [];

function partToBox(p) {
  return {
    minX: p.minX, maxX: p.maxX,
    minY: 0, maxY: p.height,
    minZ: p.minZ, maxZ: p.maxZ,
  };
}

for (const b of DATA.buildings) {
  const rawParts = Array.isArray(b.parts) && b.parts.length
    ? b.parts
    : [{ footprint: b.footprint, height: b.height, floors: b.floors }];
  const wallHeight = Math.max(...rawParts.map((p) => p.height ?? b.height));
  const rec = {
    id: b.id,
    name: b.name,
    short: b.short || b.name,
    category: b.category || '其他',
    style: b.style || 'plain',
    floors: b.floors || 1,
    height: wallHeight,
    desc: b.desc || '',
    tags: b.tags || [],
    parts: [],
    discovered: false,
  };
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of rawParts) {
    const ring = p.footprint;
    const bounds = polygonBounds(ring);
    const center = polygonCentroid(ring);
    const part = {
      building: rec,
      ring,
      height: p.height ?? b.height,
      floors: p.floors ?? b.floors ?? 1,
      center,
      ...bounds,
      box: null,
    };
    part.box = partToBox(part);
    parts.push(part);
    rec.parts.push(part);
    minX = Math.min(minX, bounds.minX);
    maxX = Math.max(maxX, bounds.maxX);
    minZ = Math.min(minZ, bounds.minZ);
    maxZ = Math.max(maxZ, bounds.maxZ);
  }
  rec.bbox = { minX, maxX, minZ, maxZ, w: maxX - minX, d: maxZ - minZ };
  rec.center = [(minX + maxX) / 2, (minZ + maxZ) / 2];
  rec.extent = Math.max(rec.bbox.w, rec.bbox.d);
  buildings.push(rec);
}

export const CAMPUS = {
  data: DATA,
  boundary: BOUNDARY,
  bbox: BBOX,
  texture,
  buildings,
  parts,
  roads: DATA.roads || [],
  areas: DATA.areas || [],
  totalBuildings: buildings.length,
  meta: DATA.meta || {},
};

export function isInsideBoundary(x, z) {
  return pointInPolygon(BOUNDARY, x, z);
}

/** 玩家中心是否与建筑实体相撞（在高度下方判断）。 */
export function buildingAt(x, z, y, radius = CFG.PLAYER_RADIUS) {
  for (const p of parts) {
    if (y >= p.height + CFG.ROOF_CLEARANCE) continue;
    if (circleOverlapsRing(p.ring, x, z, radius)) return p;
  }
  return null;
}

/** 返回 'boundary' | 'building' | null */
export function collidesPlayer(x, z, y, radius = CFG.PLAYER_RADIUS) {
  if (!pointInPolygon(BOUNDARY, x, z)) return 'boundary';
  if (buildingAt(x, z, y, radius)) return 'building';
  return null;
}

let treeColliders = [];

// 从写实场景的实例树提取树干位置；骑行时树干参与碰撞，避免摩托穿树而过。
export function setTreeColliders(list) {
  treeColliders = Array.isArray(list) ? list : [];
}

export function collidesGroundObstacle(x, z, y, radius = CFG.PLAYER_RADIUS) {
  const base = collidesPlayer(x, z, y, radius);
  if (base) return base;
  const rr = radius + 0.38;
  for (const t of treeColliders) {
    const dx = x - t[0], dz = z - t[1];
    if (dx * dx + dz * dz < rr * rr) return 'tree';
  }
  if (hitsObstacle(x, z, radius)) return 'obstacle';
  return null;
}

/** 玩家所在平面能站上的最高屋顶高度（地面为 0）。 */
export function roofAt(x, z) {
  let h = 0;
  for (const p of parts) {
    if (p.height > h && pointInPolygon(p.ring, x, z)) h = p.height;
  }
  return h;
}

/** 当前位置允许的最低中心高度（屋顶上保留 1.15m 悬停间隙）。 */
export function minAltitudeAt(x, z) {
  const roof = roofAt(x, z);
  return Math.max(CFG.MIN_ALT, roof > 0 ? roof + CFG.ROOF_CLEARANCE : 0);
}

/** 地面佣兵可行走（边界内、远离建筑外墙、避开绿篱/大门/长椅/路灯等道具障碍）。 */
export function isGroundWalkable(x, z) {
  if (!pointInPolygon(BOUNDARY, x, z)) return false;
  if (polygonEdgeDistance(BOUNDARY, x, z) < 1.4) return false;
  for (const p of parts) {
    if (pointInPolygon(p.ring, x, z)) return false;
    if (polygonEdgeDistance(p.ring, x, z) < 0.75) return false;
  }
  for (const o of OBSTACLES) {
    if (x > o[0] - 0.45 && x < o[2] + 0.45 && z > o[1] - 0.45 && z < o[3] + 0.45) return false;
  }
  return true;
}

/**
 * 射线与建筑棱柱（footprint 多边形 × 高度）精确求交：
 * 先用 AABB 粗筛，再逐边与多边形轮廓求交，避免旋转楼宇 AABB 偏大造成的
 * 相机卡顿抖动 / 隔空挡子弹。
 */
function rayBuilding(origin, dir, p, maxT) {
  const tBox = rayAABB(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, p.box);
  if (tBox === null || tBox > maxT) return null;
  const ring = p.ring;
  const dx = dir.x, dz = dir.z;
  let best = maxT;
  let hit = false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const denom = dx * ez - dz * ex;
    if (Math.abs(denom) < 1e-9) continue;
    const px = a[0] - origin.x, pz = a[1] - origin.z;
    const t = (px * ez - pz * ex) / denom;
    if (t <= 0.001 || t >= best) continue;
    const u = (px * dz - pz * dx) / denom;
    if (u < 0 || u > 1) continue;
    const y = origin.y + dir.y * t;
    if (y < -0.05 || y > p.height) continue;
    best = t; hit = true;
  }
  return hit ? best : null;
}

/**
 * 射线检测：建筑（精确轮廓棱柱）+ 地面。返回最近命中。
 * @param {{x:number,y:number,z:number}} origin
 * @param {{x:number,y:number,z:number}} dir 单位向量
 */
export function raycastWorld(origin, dir, maxDist = 300, opts = {}) {
  const { includeGround = true, ignoreParts = null } = opts;
  let best = { t: maxDist, type: null, part: null, x: 0, y: 0, z: 0 };
  for (const p of parts) {
    if (ignoreParts && ignoreParts.has(p)) continue;
    const t = rayBuilding(origin, dir, p, best.t);
    if (t !== null && t >= 0) {
      best = {
        t, type: 'building', part: p,
        x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t,
      };
    }
  }
  if (includeGround && dir.y < -1e-5) {
    const t = -origin.y / dir.y;
    if (t > 0.01 && t < best.t) {
      best = {
        t, type: 'ground', part: null,
        x: origin.x + dir.x * t, y: 0, z: origin.z + dir.z * t,
      };
    }
  }
  return best.type ? best : null;
}

export function hasLineOfSight(ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.05) return true;
  const origin = { x: ax, y: ay, z: az };
  const dir = { x: dx / dist, y: dy / dist, z: dz / dist };
  const hit = raycastWorld(origin, dir, dist - 0.05, { includeGround: false });
  return !hit;
}

export function nearestBuilding(x, z, maxDist = 46) {
  let best = null, bestD = maxDist;
  for (const b of buildings) {
    const d = Math.hypot(b.center[0] - x, b.center[1] - z);
    if (d < bestD) { bestD = d; best = b; }
  }
  return best ? { building: best, distance: bestD } : null;
}

export function clampToBoundary(x, z) {
  if (pointInPolygon(BOUNDARY, x, z)) return { x, z };
  const cx = (BBOX.minX + BBOX.maxX) / 2;
  const cz = (BBOX.minZ + BBOX.maxZ) / 2;
  const dx = cx - x, dz = cz - z;
  const len = Math.hypot(dx, dz) || 1;
  for (let step = 2; step <= 120; step += 2) {
    const nx = x + (dx / len) * step;
    const nz = z + (dz / len) * step;
    if (pointInPolygon(BOUNDARY, nx, nz)) return { x: nx, z: nz };
  }
  return { x: cx, z: cz };
}

export { BOUNDARY, BBOX };
