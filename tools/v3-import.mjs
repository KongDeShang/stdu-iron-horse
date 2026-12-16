// 离线导入 STDU_Modular_V3 地图包 → 游戏可用资产
// 用法: node tools/v3-import.mjs [V3_work目录]
// 输出:
//   assets/v3/static.bin|static.json   —— 合并后的建筑/道路/场地/家具网格（按材质拆分）
//   assets/v3/trees.bin|trees.json     —— 4 套简化树模板 + 255 棵树实例
//   assets/v3/textures/*.png           —— 三张图集贴图
//   src/campus-data.js                 —— 碰撞 / 小地图 / 地标数据（沿用旧 CAMPUS_DATA 结构）
import fs from 'node:fs';
import path from 'node:path';

const SRC = process.argv[2] || 'C:/Users/kong/Documents/ChatGPT/小铁搭子/V3_work';
const MAP = path.join(SRC, 'map');
const OUT = 'D:/铁大枪战/assets/v3';
const DATA_OUT = 'D:/铁大枪战/src/campus-data.js';
const TREE_CELL = Number(process.env.TREE_CELL) || 0.11;
const ONLY_TREES = process.env.ONLY_TREES === '1';

// Blender 材质审计（线性 RGB）—— glTF 导出丢失了节点调色材质的颜色
const BLENDER_COLORS = {
  '一教 · 米色面砖': [0.67, 0.56, 0.40],
  '人造草 · 浅条': [0.21, 0.30, 0.07],
  '人造草 · 深条': [0.15, 0.25, 0.06],
  '园路砂岩': [0.51, 0.45, 0.35],
  '国槐 · 树皮': [0.13, 0.09, 0.06],
  '暖粉面砖': [0.62, 0.49, 0.45],
  '木座': [0.34, 0.14, 0.06],
  '沥青 · 暖灰': [0.27, 0.26, 0.24],
  '浅灰方砖': [0.56, 0.53, 0.47],
  '米白石材': [0.75, 0.72, 0.64],
  '绿篱': [0.11, 0.17, 0.06],
  '花岗石': [0.55, 0.51, 0.43],
  '西操场 · 灰色面层': [0.27, 0.23, 0.22],
  '门柱 · 玫瑰花岗石': [0.45, 0.22, 0.17],
  '麦冬草坪': [0.22, 0.22, 0.10],
  '底座 · 石灰岩': [0.48, 0.47, 0.45],
};

// ---------------- math ----------------
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
function nodeMatrix(n) {
  if (n.matrix) return n.matrix.slice();
  const t = n.translation || [0, 0, 0];
  const q = n.rotation || [0, 0, 0, 1];
  const s = n.scale || [1, 1, 1];
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const m00 = (1 - (yy + zz)) * s[0], m01 = (xy + wz) * s[0], m02 = (xz - wy) * s[0];
  const m10 = (xy - wz) * s[1], m11 = (1 - (xx + zz)) * s[1], m12 = (yz + wx) * s[1];
  const m20 = (xz + wy) * s[2], m21 = (yz - wx) * s[2], m22 = (1 - (xx + yy)) * s[2];
  return [m00, m10, m20, 0, m01, m11, m21, 0, m02, m12, m22, 0, t[0], t[1], t[2], 1];
}
function normalMatrix(m) {
  const a = m[0], b = m[1], c = m[2];
  const d = m[4], e = m[5], f = m[6];
  const g = m[8], h = m[9], i = m[10];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const inv = 1 / det;
  // (M^-1)^T = cofactor matrix / det
  return [
    (e * i - f * h) * inv, -(b * i - c * h) * inv, (b * f - c * e) * inv,
    -(d * i - f * g) * inv, (a * i - c * g) * inv, -(a * f - c * d) * inv,
    (d * h - e * g) * inv, -(a * h - b * g) * inv, (a * e - b * d) * inv,
  ];
}

// ---------------- glTF ----------------
const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readAccessor(gltf, buffers, idx) {
  const acc = gltf.accessors[idx];
  const bv = gltf.bufferViews[acc.bufferView];
  const buf = buffers[bv.buffer];
  const Type = COMP[acc.componentType];
  const nc = NCOMP[acc.type];
  const elem = Type.BYTES_PER_ELEMENT;
  const start = buf.byteOffset + (bv.byteOffset || 0) + (acc.byteOffset || 0);
  if (!bv.byteStride || bv.byteStride === nc * elem) {
    const ab = buf.buffer.slice(start, start + acc.count * nc * elem);
    return new Type(ab);
  }
  const out = new Type(acc.count * nc);
  for (let i = 0; i < acc.count; i++) {
    const off = start + i * bv.byteStride;
    out.set(new Type(buf.buffer.slice(off, off + nc * elem)), i * nc);
  }
  return out;
}

const bufferCache = new Map();
function loadBuffers(gltf, dir, key) {
  if (bufferCache.has(key)) return bufferCache.get(key);
  const buffers = gltf.buffers.map((b) => {
    if (b.uri.startsWith('data:')) return Buffer.from(b.uri.split(',')[1], 'base64');
    return fs.readFileSync(path.resolve(dir, decodeURIComponent(b.uri)));
  });
  bufferCache.set(key, buffers);
  return buffers;
}

function collectMeshNodes(gltf, worldOf) {
  const out = [];
  const scene = gltf.scenes[gltf.scene || 0];
  const visit = (ni, parent) => {
    const n = gltf.nodes[ni];
    const world = mul(parent, nodeMatrix(n));
    if (n.mesh !== undefined) out.push({ node: n, world, meshIndex: n.mesh });
    for (const c of n.children || []) visit(c, world);
  };
  for (const r of scene.nodes) visit(r, worldOf || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return out;
}

const TEX_KEYS = { 'Facades.png': 'facades', 'Campus_202208.png': 'campus', 'Site.png': 'site' };

// 全局材质表
const baseMaterials = new Map();
const materials = new Map(); // 输出材质（按 cast 标志拆分）
function baseMaterialFor(gltf, mi) {
  const src = (gltf.materials || [])[mi] || { name: 'default' };
  const pbr = src.pbrMetallicRoughness || {};
  let tex = null;
  if (pbr.baseColorTexture !== undefined) {
    const t = gltf.textures[pbr.baseColorTexture.index];
    const img = gltf.images[t.source];
    const base = path.basename(img.uri);
    tex = TEX_KEYS[base] || null;
  }
  const rawName = src.name || 'default';
  const key = rawName + '|' + (tex || 'color');
  if (!baseMaterials.has(key)) {
    let color = null;
    let emissive = 0;
    if (tex) {
      emissive = src.emissiveFactor ? Math.max(src.emissiveFactor[0], src.emissiveFactor[1], src.emissiveFactor[2]) : 0;
    } else if (pbr.baseColorFactor) {
      color = [pbr.baseColorFactor[0], pbr.baseColorFactor[1], pbr.baseColorFactor[2]];
    } else if (BLENDER_COLORS[rawName]) {
      color = BLENDER_COLORS[rawName].slice();
    } else {
      color = [0.55, 0.52, 0.46];
    }
    baseMaterials.set(key, {
      name: rawName, tex, color,
      emissive, rough: pbr.roughnessFactor ?? 0.86, metal: pbr.metallicFactor ?? 0,
      doubleSided: !!src.doubleSided,
    });
  }
  return key;
}
function outputMaterial(baseKey, cast) {
  const key = baseKey + (cast ? '|cast' : '|plain');
  if (!materials.has(key)) {
    materials.set(key, {
      ...baseMaterials.get(baseKey), key, cast,
      receive: true, vStart: 0, vCount: 0, iStart: 0, iCount: 0,
    });
  }
  return key;
}

// 输出桶
const buckets = new Map(); // key -> { pos:[], nor:[], uv:[], idx:[], vCount:0 }
function bucketFor(key) {
  let b = buckets.get(key);
  if (!b) { b = { pos: [], nor: [], uv: [], idx: [], vCount: 0 }; buckets.set(key, b); }
  return b;
}

// ---------------- 地面障碍（大门 / 绿篱 / 护栏 / 长椅 / 路灯）----------------
// 对指定资产的低高度几何（0.34m ~ 2.1m 与骑行高度相交）做 2D 占据栅格，
// 再合并成 AABB 写入 campus-data.js，供 map.js 碰撞使用，避免穿模。
const OB_MINX = -490, OB_MINZ = -280, OB_GRID = 0.45;
const OB_NX = Math.ceil(950 / OB_GRID), OB_NZ = Math.ceil(540 / OB_GRID);
const obstacleCells = new Set();
const tri = [0, 0, 0, 0, 0, 0, 0, 0, 0];
function markObstacleTri(ax, ay, az, bx, by, bz, cx, cy, cz) {
  const minY = Math.min(ay, by, cy), maxY = Math.max(ay, by, cy);
  if (maxY < 0.34 || minY > 2.1) return;
  const minX = Math.min(ax, bx, cx), maxX = Math.max(ax, bx, cx);
  const minZ = Math.min(az, bz, cz), maxZ = Math.max(az, bz, cz);
  if (maxX - minX > 14 || maxZ - minZ > 14) return;
  const x0 = Math.max(0, Math.floor((minX - OB_MINX) / OB_GRID));
  const x1 = Math.min(OB_NX - 1, Math.floor((maxX - OB_MINX) / OB_GRID));
  const z0 = Math.max(0, Math.floor((minZ - OB_MINZ) / OB_GRID));
  const z1 = Math.min(OB_NZ - 1, Math.floor((maxZ - OB_MINZ) / OB_GRID));
  for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) obstacleCells.add(iz * OB_NX + ix);
}
function buildObstacleBoxes() {
  const boxes = [];
  let active = new Map();
  for (let iz = 0; iz < OB_NZ; iz++) {
    const runs = [];
    let ix = 0;
    while (ix < OB_NX) {
      if (!obstacleCells.has(iz * OB_NX + ix)) { ix++; continue; }
      const x0 = ix;
      while (ix < OB_NX && obstacleCells.has(iz * OB_NX + ix)) ix++;
      runs.push([x0, ix - 1]);
    }
    const next = new Map();
    for (const [x0, x1] of runs) {
      const key = x0 + ',' + x1;
      const prev = active.get(key);
      if (prev) { prev.z1 = iz; next.set(key, prev); }
      else next.set(key, { x0, x1, z0: iz, z1: iz });
    }
    for (const [key, r] of active) if (!next.has(key)) boxes.push(r);
    active = next;
  }
  for (const r of active.values()) boxes.push(r);
  return boxes.map((r) => [
    Math.round((OB_MINX + r.x0 * OB_GRID) * 100) / 100,
    Math.round((OB_MINZ + r.z0 * OB_GRID) * 100) / 100,
    Math.round((OB_MINX + (r.x1 + 1) * OB_GRID) * 100) / 100,
    Math.round((OB_MINZ + (r.z1 + 1) * OB_GRID) * 100) / 100,
  ]);
}

function appendAsset(asset) {
  const file = path.join(MAP, asset.file);
  const gltf = JSON.parse(fs.readFileSync(file, 'utf8'));
  const dir = path.dirname(file);
  const buffers = loadBuffers(gltf, dir, 'asset:' + asset.id);
  const kind = asset.kind;
  const cast = kind === 'building' || kind === 'furniture' || asset.id === 'G01';
  const collectObstacle = ['G01', 'G02', 'G03', 'G04', 'S01', 'S02', 'R00'].includes(asset.id) || kind === 'bench' || kind === 'lamp' || kind === 'site_patch';
  const nodes = collectMeshNodes(gltf);
  for (const { world, meshIndex } of nodes) {
    const mesh = gltf.meshes[meshIndex];
    const nm = normalMatrix(world);
    const det = world[0] * (world[5] * world[10] - world[6] * world[9]) - world[4] * (world[1] * world[10] - world[2] * world[9]) + world[8] * (world[1] * world[6] - world[2] * world[5]);
    for (const prim of mesh.primitives) {
      const mkey = outputMaterial(baseMaterialFor(gltf, prim.material), cast);
      const pos = readAccessor(gltf, buffers, prim.attributes.POSITION);
      const nor = prim.attributes.NORMAL !== undefined ? readAccessor(gltf, buffers, prim.attributes.NORMAL) : null;
      const uv = prim.attributes.TEXCOORD_0 !== undefined ? readAccessor(gltf, buffers, prim.attributes.TEXCOORD_0) : null;
      let idx;
      if (prim.indices !== undefined) idx = readAccessor(gltf, buffers, prim.indices);
      else idx = Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
      const b = bucketFor(mkey);
      const base = b.vCount;
      const vcount = pos.length / 3;
      for (let i = 0; i < vcount; i++) {
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        b.pos.push(
          world[0] * x + world[4] * y + world[8] * z + world[12],
          world[1] * x + world[5] * y + world[9] * z + world[13],
          world[2] * x + world[6] * y + world[10] * z + world[14],
        );
        let nx = 0, ny = 1, nz = 0;
        if (nor) {
          const a = nor[i * 3], bb = nor[i * 3 + 1], c = nor[i * 3 + 2];
          nx = nm[0] * a + nm[3] * bb + nm[6] * c;
          ny = nm[1] * a + nm[4] * bb + nm[7] * c;
          nz = nm[2] * a + nm[5] * bb + nm[8] * c;
          const l = Math.hypot(nx, ny, nz) || 1;
          nx /= l; ny /= l; nz /= l;
        }
        b.nor.push(nx, ny, nz);
        b.uv.push(uv ? uv[i * 2] : 0, uv ? uv[i * 2 + 1] : 0);
      }
      if (det < 0) {
        for (let i = 0; i < idx.length; i += 3) {
          b.idx.push(base + idx[i], base + idx[i + 2], base + idx[i + 1]);
        }
      } else {
        for (let i = 0; i < idx.length; i++) b.idx.push(base + idx[i]);
      }
      if (collectObstacle) {
        for (let i = 0; i < idx.length; i += 3) {
          for (let k = 0; k < 3; k++) {
            const vi = idx[i + k];
            const x = pos[vi * 3], y = pos[vi * 3 + 1], z = pos[vi * 3 + 2];
            tri[k * 3] = world[0] * x + world[4] * y + world[8] * z + world[12];
            tri[k * 3 + 1] = world[1] * x + world[5] * y + world[9] * z + world[13];
            tri[k * 3 + 2] = world[2] * x + world[6] * y + world[10] * z + world[14];
          }
          markObstacleTri(tri[0], tri[1], tri[2], tri[3], tri[4], tri[5], tri[6], tri[7], tri[8]);
        }
      }
      b.vCount += vcount;
    }
  }
}

// ---------------- 简化树木 ----------------
function simplifyTree(parts, cell) {
  // parts: [{ pos: Float32Array, nor: Float32Array, col:[r,g,b], idx: Uint32Array }]
  const clusters = new Map();
  const cpos = [], cnor = [], ccol = [];
  const remaps = [];
  for (const src of parts) {
    const n = src.pos.length / 3;
    const remap = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const x = src.pos[i * 3], y = src.pos[i * 3 + 1], z = src.pos[i * 3 + 2];
      const key = Math.round(x / cell) + ',' + Math.round(y / cell) + ',' + Math.round(z / cell);
      let ci = clusters.get(key);
      if (ci === undefined) {
        ci = cpos.length / 3;
        clusters.set(key, ci);
        cpos.push(x, y, z);
        cnor.push(src.nor[i * 3], src.nor[i * 3 + 1], src.nor[i * 3 + 2]);
        ccol.push(src.col[0], src.col[1], src.col[2]);
      }
      remap[i] = ci;
    }
    remaps.push(remap);
  }
  const idx = [];
  const center = [0, 0, 0];
  parts.forEach((src, pi) => {
    const remap = remaps[pi];
    for (let i = 0; i < src.idx.length; i += 3) {
      const a = remap[src.idx[i]], b = remap[src.idx[i + 1]], c = remap[src.idx[i + 2]];
      if (a === b || b === c || a === c) continue;
      idx.push(a, b, c);
    }
  });
  // 只保留被引用到的簇
  const used = new Int32Array(cpos.length / 3).fill(-1);
  const outPos = [], outNor = [], outCol = [], outIdx = [];
  const addVert = (ci) => {
    if (used[ci] >= 0) return used[ci];
    const ni = outPos.length / 3;
    used[ci] = ni;
    outPos.push(cpos[ci * 3], cpos[ci * 3 + 1], cpos[ci * 3 + 2]);
    outNor.push(cnor[ci * 3], cnor[ci * 3 + 1], cnor[ci * 3 + 2]);
    outCol.push(ccol[ci * 3], ccol[ci * 3 + 1], ccol[ci * 3 + 2]);
    return ni;
  };
  for (let i = 0; i < idx.length; i += 3) {
    outIdx.push(addVert(idx[i]), addVert(idx[i + 1]), addVert(idx[i + 2]));
  }
  return {
    pos: Float32Array.from(outPos), nor: Float32Array.from(outNor),
    col: Float32Array.from(outCol), idx: Uint32Array.from(outIdx),
  };
}

// ---------------- main ----------------
const manifest = JSON.parse(fs.readFileSync(path.join(MAP, 'manifest.json'), 'utf8'));
fs.mkdirSync(path.join(OUT, 'textures'), { recursive: true });

// 1) 静态资产
let done = 0;
if (!ONLY_TREES) {
  for (const a of manifest.assets) {
    if (a.kind === 'tree' || a.kind === 'terrain' && a.id === 'SITE03') continue;
    appendAsset(a);
    done++;
    if (done % 20 === 0) process.stdout.write(`static ${done}\r`);
  }
}
console.log(`\nstatic assets merged: ${done}`);

// 组装 static 输出
if (!ONLY_TREES) {
  const matList = [...materials.values()];
  let posTotal = 0, norTotal = 0, uvTotal = 0, idxTotal = 0;
  for (const m of matList) {
    const b = buckets.get(m.key) || { pos: [], nor: [], uv: [], idx: [], vCount: 0 };
    m.vStart = posTotal / 3; m.vCount = b.vCount;
    m.iStart = idxTotal; m.iCount = b.idx.length;
    posTotal += b.pos.length; norTotal += b.nor.length; uvTotal += b.uv.length; idxTotal += b.idx.length;
  }
  const positions = new Float32Array(posTotal), normals = new Float32Array(norTotal), uvs = new Float32Array(uvTotal), indices = new Uint32Array(idxTotal);
  {
    let po = 0, no = 0, uo = 0, io = 0;
    for (const m of matList) {
      const b = buckets.get(m.key);
      if (!b) continue;
      positions.set(b.pos, po); po += b.pos.length;
      normals.set(b.nor, no); no += b.nor.length;
      uvs.set(b.uv, uo); uo += b.uv.length;
      indices.set(b.idx, io); io += b.idx.length;
    }
  }
  const staticBuf = Buffer.concat([
    Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength),
    Buffer.from(normals.buffer, normals.byteOffset, normals.byteLength),
    Buffer.from(uvs.buffer, uvs.byteOffset, uvs.byteLength),
    Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength),
  ]);
  fs.writeFileSync(path.join(OUT, 'static.bin'), staticBuf);
  fs.writeFileSync(path.join(OUT, 'static.json'), JSON.stringify({
    vertexCount: posTotal / 3, indexCount: idxTotal,
    materials: matList.map((m) => ({
      key: m.key, name: m.name, tex: m.tex, color: m.color, emissive: m.emissive, rough: m.rough, metal: m.metal,
      doubleSided: m.doubleSided, cast: m.cast, receive: m.receive,
      vStart: m.vStart, vCount: m.vCount, iStart: m.iStart, iCount: m.iCount,
    })),
  }));
  console.log(`static: verts=${posTotal / 3} tris=${idxTotal / 3} mats=${matList.length} bin=${(staticBuf.length / 1e6).toFixed(1)}MB`);
}

// 2) 树木
const treeAssets = manifest.assets.filter((a) => a.kind === 'tree');
const templates = new Map(); // binUri -> templateIndex
const treeParts = []; // per template: { pos:[], nor:[], col:[], idx:[], vCount }
const treeInstances = [];
for (const a of treeAssets) {
  const file = path.join(MAP, a.file);
  const gltf = JSON.parse(fs.readFileSync(file, 'utf8'));
  const dir = path.dirname(file);
  const scene = gltf.scenes[gltf.scene || 0];
  const root = gltf.nodes[scene.nodes[0]];
  const binKey = (gltf.buffers && gltf.buffers[0] && gltf.buffers[0].uri || '').split('/').pop();
  let ti = templates.get(binKey);
  if (ti === undefined) {
    ti = treeParts.length;
    templates.set(binKey, ti);
    const buffers = loadBuffers(gltf, dir, 'tree:' + binKey);
    const part = { pos: [], nor: [], col: [], idx: [], vCount: 0 };
    // 用模板本身的局部坐标（不含 root 变换）
    const nodes = [];
    const visit = (ni, parent) => {
      const n = gltf.nodes[ni];
      const world = mul(parent, nodeMatrix(n));
      if (n.mesh !== undefined) nodes.push({ world, meshIndex: n.mesh });
      for (const c of n.children || []) visit(c, world);
    };
    for (const c of root.children || []) visit(c, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    for (const { world, meshIndex } of nodes) {
      const mesh = gltf.meshes[meshIndex];
      const nm = normalMatrix(world);
      for (const prim of mesh.primitives) {
        const src = gltf.materials[prim.material];
        const pbr = src.pbrMetallicRoughness || {};
        let col;
        if (pbr.baseColorFactor) col = [pbr.baseColorFactor[0], pbr.baseColorFactor[1], pbr.baseColorFactor[2]];
        else col = BLENDER_COLORS[src.name] || [0.16, 0.12, 0.08];
        const pos = readAccessor(gltf, buffers, prim.attributes.POSITION);
        const nor = prim.attributes.NORMAL !== undefined ? readAccessor(gltf, buffers, prim.attributes.NORMAL) : null;
        const idx = prim.indices !== undefined ? readAccessor(gltf, buffers, prim.indices) : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
        const base = part.vCount;
        for (let i = 0; i < pos.length / 3; i++) {
          const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
          part.pos.push(world[0] * x + world[4] * y + world[8] * z + world[12], world[1] * x + world[5] * y + world[9] * z + world[13], world[2] * x + world[6] * y + world[10] * z + world[14]);
          let nx = 0, ny = 1, nz = 0;
          if (nor) {
            nx = nm[0] * nor[i * 3] + nm[3] * nor[i * 3 + 1] + nm[6] * nor[i * 3 + 2];
            ny = nm[1] * nor[i * 3] + nm[4] * nor[i * 3 + 1] + nm[7] * nor[i * 3 + 2];
            nz = nm[2] * nor[i * 3] + nm[5] * nor[i * 3 + 1] + nm[8] * nor[i * 3 + 2];
            const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
          }
          part.nor.push(nx, ny, nz);
          part.col.push(col[0], col[1], col[2]);
        }
        for (let i = 0; i < idx.length; i++) part.idx.push(base + idx[i]);
        part.vCount += pos.length / 3;
      }
    }
    treeParts.push(part);
  }
  const t = root.translation || [0, 0, 0];
  const r = root.rotation || [0, 0, 0, 1];
  const s = root.scale || [1, 1, 1];
  treeInstances.push([ti, t[0], t[1], t[2], r[0], r[1], r[2], r[3], s[0], s[1], s[2]]);
}
// 简化模板
const simplified = treeParts.map((part) => simplifyTree([part], TREE_CELL));
const tmplMeta = [];
{
  let tv = 0, ti = 0;
  for (const s of simplified) {
    tmplMeta.push({ vStart: tv, vCount: s.pos.length / 3, iStart: ti, iCount: s.idx.length });
    tv += s.pos.length / 3;
    ti += s.idx.length;
  }
  const tPos = new Float32Array(tv * 3), tNor = new Float32Array(tv * 3), tCol = new Float32Array(tv * 3), tIdx = new Uint32Array(ti);
  let po = 0, no = 0, co = 0, io = 0;
  for (const s of simplified) {
    tPos.set(s.pos, po); po += s.pos.length;
    tNor.set(s.nor, no); no += s.nor.length;
    tCol.set(s.col, co); co += s.col.length;
    tIdx.set(s.idx, io); io += s.idx.length;
  }
  const treeBuf = Buffer.concat([
    Buffer.from(tPos.buffer, tPos.byteOffset, tPos.byteLength),
    Buffer.from(tNor.buffer, tNor.byteOffset, tNor.byteLength),
    Buffer.from(tCol.buffer, tCol.byteOffset, tCol.byteLength),
    Buffer.from(tIdx.buffer, tIdx.byteOffset, tIdx.byteLength),
  ]);
  fs.writeFileSync(path.join(OUT, 'trees.bin'), treeBuf);
  fs.writeFileSync(path.join(OUT, 'trees.json'), JSON.stringify({ templates: tmplMeta, instances: treeInstances }));
  console.log(`trees: templates=${simplified.length} tris=${ti / 3} (${simplified.map((s) => s.idx.length / 3).join('/')}) instances=${treeInstances.length} bin=${(treeBuf.length / 1e6).toFixed(2)}MB`);
}

// 3) 贴图复制
if (!ONLY_TREES) {
for (const f of ['Facades.png', 'Campus_202208.png', 'Site.png']) {
  const src = path.join(MAP, 'textures', f);
  const dst = path.join(OUT, 'textures', f.toLowerCase().replace('campus_202208', 'campus'));
  if (!fs.existsSync(dst) || fs.statSync(dst).size !== fs.statSync(src).size) fs.copyFileSync(src, dst);
}
console.log('textures copied');
}

// 4) 生成 campus-data.js（碰撞 / 小地图 / 地标）
if (!ONLY_TREES) {
const layouts = JSON.parse(fs.readFileSync(path.join(SRC, 'layouts.json'), 'utf8'));
const routes = JSON.parse(fs.readFileSync(path.join(SRC, 'routes.json'), 'utf8'));
const manifestById = new Map(manifest.assets.map((a) => [a.id, a]));

function bl2game(ring) { return ring.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(-y * 100) / 100]); }

const bldOut = [];
for (const b of layouts) {
  const man = manifestById.get(b.id);
  if (!man) continue;
  const seen = new Set();
  const parts = [];
  const levels = b.levels || [];
  // 用每一层的外轮廓环（去重）作为碰撞/小地图多边形；z = -BlenderY
  for (const lv of levels) {
    for (const poly of lv.outline || []) {
      const outer = poly[0];
      if (!outer || outer.length < 3) continue;
      const ring = bl2game(outer);
      const key = ring.map((p) => p.join(',')).join(';');
      if (seen.has(key)) continue;
      seen.add(key);
      parts.push({ footprint: ring, height: b.roof_m ?? man.bounds[1][1], floors: levels.length });
    }
  }
  if (!parts.length) {
    const bb = man.bounds;
    parts.push({ footprint: bl2game([[bb[0][0], -bb[0][2]], [bb[1][0], -bb[0][2]], [bb[1][0], -bb[1][2]], [bb[0][0], -bb[1][2]]]), height: b.roof_m ?? bb[1][1], floors: levels.length });
  }
  const bb = man.bounds;
  const height = Math.max(b.roof_m || 0, ...levels.map((l) => l.top_m || 0), bb[1][1]);
  bldOut.push({
    id: b.legacy || b.id,
    name: b.name,
    short: b.name,
    category: b.category || '其他',
    style: 'v3',
    floors: levels.length,
    height: Math.round(height * 10) / 10,
    desc: `${b.category || '建筑'}，地上 ${levels.length} 层。`,
    tags: [b.category || '其他'],
    parts,
  });
}

const treeRoots = treeInstances.map((t) => [Math.round(t[1] * 10) / 10, Math.round(t[3] * 10) / 10]);
const roadOut = routes.map((r) => ({ id: r.id, name: r.name, width: r.width, points: r.points.map(([x, y]) => [x, -y]) }));
const obstacleOut = buildObstacleBoxes();
const boundary = [[-484, -274], [454, -274], [454, 254], [-484, 254]];
const data = {
  meta: {
    school: '石家庄铁道大学', title: '校本部 · V3 写实模型', english: 'SHIJIAZHUANG TIEDAO UNIVERSITY',
    version: '3.0', updated: '2022-08', source: 'STDU_Modular_V3 (Blender)',
    note: '建筑/道路/场地/树木来自 STDU_Modular_V3.blend 分件导出；碰撞轮廓取自 layouts.json 各层外轮廓。',
    attribution: 'Buildings / model © STDU V3 project · Roads © OpenStreetMap contributors (ODbL) · Imagery © Esri, Maxar, Earthstar Geographics',
  },
  texture: { minX: -490, maxX: 460, minZ: -280, maxZ: 260 },
  bounds: { boundary },
  buildings: bldOut,
  roads: roadOut,
  trees: treeRoots.map(([x, z]) => ({ x, z, r: 2.4 })),
  obstacles: obstacleOut,
  areas: [],
};
fs.writeFileSync(DATA_OUT, '// 由 tools/v3-import.mjs 从 STDU_Modular_V3 地图包生成：碰撞 / 小地图 / 地标数据（CAMPUS_DATA 结构兼容旧版）\nwindow.CAMPUS_DATA = ' + JSON.stringify(data) + ';\n');
console.log(`campus-data: buildings=${bldOut.length} roads=${roadOut.length} trees=${treeRoots.length} obstacles=${obstacleOut.length} parts=${bldOut.reduce((s, b) => s + b.parts.length, 0)} bytes=${fs.statSync(DATA_OUT).size}`);
}
