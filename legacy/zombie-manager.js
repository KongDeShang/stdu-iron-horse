// 丧尸：地面流场寻路、跳咬预警、咬击失败、尸群按节点难度递增
import { CFG } from './config.js';
import {
  CAMPUS, isGroundWalkable, roofAt, BBOX,
} from './map.js';
import { clamp, polygonEdgeDistance, pointInPolygon } from './geom.js';

const CELL = 5.0;
const FLOW_INF = 65535;
const DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

const KIND_STATS = {
  walker: {
    label: '行尸', speed: 3.35, hp: CFG.WALKER_HP, scale: 1.0, biteHeight: 1.66,
    reach: CFG.BITE_REACH, jumpH: CFG.BITE_HORIZ, windup: CFG.JUMP_WINDUP, jumpTime: CFG.JUMP_TIME,
    bodyColor: 0x4d664b, limbColor: 0x344434, eyeColor: 0xff5a37, score: 100,
  },
  runner: {
    label: '奔尸', speed: 5.2, hp: CFG.RUNNER_HP, scale: 0.88, biteHeight: 1.46,
    reach: CFG.BITE_REACH, jumpH: 4.2, windup: 0.36, jumpTime: 0.5,
    bodyColor: 0x6d6b3d, limbColor: 0x4b482a, eyeColor: 0xffc23a, score: 150,
  },
  elite: {
    label: '精英跳跃者', speed: 2.55, hp: CFG.ELITE_HP, scale: 1.36, biteHeight: 2.25,
    reach: CFG.ELITE_REACH, jumpH: CFG.ELITE_HORIZ, windup: CFG.ELITE_WINDUP, jumpTime: CFG.ELITE_JUMP_TIME,
    bodyColor: 0x523f5d, limbColor: 0x352a3d, eyeColor: 0xff3a2a, score: 400,
  },
};

const _v = new THREE.Vector3();

// 将多个带颜色的基础几何体烘焙成单个 BufferGeometry（每个丧尸 2 个 draw call）。
function mergeColoredParts(parts) {
  let total = 0;
  const prepared = [];
  for (const part of parts) {
    let g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    g.applyMatrix4(part.matrix);
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const c = new THREE.Color(part.color);
    prepared.push({ geo: g, count: pos.count, cr: c.r, cg: c.g, cb: c.b });
    total += pos.count;
  }
  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  let offset = 0;
  for (const p of prepared) {
    const pa = p.geo.attributes.position.array;
    const na = p.geo.attributes.normal.array;
    positions.set(pa, offset * 3);
    normals.set(na, offset * 3);
    for (let i = 0; i < p.count; i++) {
      colors[(offset + i) * 3] = p.cr;
      colors[(offset + i) * 3 + 1] = p.cg;
      colors[(offset + i) * 3 + 2] = p.cb;
    }
    offset += p.count;
    p.geo.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

function partMatrix(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
}

export class ZombieManager {
  constructor(scene, fx, audio) {
    this.scene = scene;
    this.fx = fx;
    this.audio = audio || null;
    this.zombies = [];
    this.nextId = 1;
    this.time = 0;
    this.attackTokens = 0;
    this.dangerLevel = 0;
    this.dangerCount = 0;
    this.flowTimer = 0;
    this.flowTarget = { x: 0, z: 0 };
    this.flowStart = -1;
    this.respawnTimer = 1.5;
    this.ambientEnabled = true;
    this.onKill = null;
    this.onBite = null;
    this.onDodge = null;

    this._buildNav();
    this._buildSharedAssets();
  }

  _buildNav() {
    this.gminX = BBOX.minX;
    this.gminZ = BBOX.minZ;
    this.gnx = Math.ceil(BBOX.w / CELL);
    this.gnz = Math.ceil(BBOX.d / CELL);
    const n = this.gnx * this.gnz;
    this.walk = new Uint8Array(n);
    this.dist = new Uint16Array(n);
    this.queue = new Int32Array(n);
    this.walkableCells = [];
    for (let iz = 0; iz < this.gnz; iz++) {
      for (let ix = 0; ix < this.gnx; ix++) {
        const x = this.gminX + (ix + 0.5) * CELL;
        const z = this.gminZ + (iz + 0.5) * CELL;
        if (isGroundWalkable(x, z)) {
          this.walk[iz * this.gnx + ix] = 1;
          this.walkableCells.push({ ix, iz, x, z });
        }
      }
    }
  }

  _buildSharedAssets() {
    const torsoGeo = THREE.CapsuleGeometry
      ? new THREE.CapsuleGeometry(0.3, 0.62, 4, 8)
      : new THREE.CylinderGeometry(0.3, 0.34, 1.05, 8);
    const headGeo = new THREE.SphereGeometry(0.24, 10, 8);
    const limbGeo = new THREE.CylinderGeometry(0.085, 0.1, 0.82, 6);
    const eyeGeo = new THREE.SphereGeometry(0.038, 6, 4);
    this.geo = { torsoGeo, headGeo, limbGeo, eyeGeo };
    this.ringGeo = new THREE.RingGeometry(0.82, 1.0, 28);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xff3a2c, transparent: true, opacity: 0.85, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    this.zMats = {};
    this.zGeo = {};
    this.zEyeGeo = {};
    this.zEyeMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    for (const [kind, s] of Object.entries(KIND_STATS)) {
      const bodyParts = [
        { geo: torsoGeo, matrix: partMatrix(0, 1.1, 0, 0, 0, 0, 1, 1, 0.74), color: s.bodyColor },
        { geo: headGeo, matrix: partMatrix(0, 1.76, -0.03), color: s.bodyColor },
        { geo: limbGeo, matrix: partMatrix(-0.38, 1.3, -0.12, -1.22, 0, -0.16), color: s.limbColor },
        { geo: limbGeo, matrix: partMatrix(0.38, 1.3, -0.12, -1.22, 0, 0.16), color: s.limbColor },
        { geo: limbGeo, matrix: partMatrix(-0.16, 0.45, 0, 0, 0, -0.05), color: s.limbColor },
        { geo: limbGeo, matrix: partMatrix(0.16, 0.45, 0, 0, 0, 0.05), color: s.limbColor },
      ];
      const eyeParts = [
        { geo: eyeGeo, matrix: partMatrix(-0.082, 1.8, -0.215), color: s.eyeColor },
        { geo: eyeGeo, matrix: partMatrix(0.082, 1.8, -0.215), color: s.eyeColor },
      ];
      this.zGeo[kind] = mergeColoredParts(bodyParts);
      this.zEyeGeo[kind] = mergeColoredParts(eyeParts);
      this.zMats[kind] = new THREE.MeshLambertMaterial({
        vertexColors: true,
        emissive: new THREE.Color(s.bodyColor).multiplyScalar(0.13),
        emissiveIntensity: 0.7,
      });
    }
  }

  _makeZombie(kind, x, z, opts = {}) {
    if (this.zombies.length >= CFG.MAX_ZOMBIES) return null;
    const stat = KIND_STATS[kind];
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    const bodyMesh = new THREE.Mesh(this.zGeo[kind], this.zMats[kind]);
    const eyeMesh = new THREE.Mesh(this.zEyeGeo[kind], this.zEyeMat);
    body.add(bodyMesh, eyeMesh);

    const ring = new THREE.Mesh(this.ringGeo, this.ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    ring.visible = false;
    root.add(ring);

    root.scale.setScalar(stat.scale);
    root.position.set(x, 0, z);
    this.scene.add(root);

    const zObj = {
      id: this.nextId++, kind, stat, root, refs: { body, ring },
      pos: new THREE.Vector3(x, 0, z),
      state: 'idle', aggro: !!opts.aggro, ambient: !!opts.ambient,
      hp: stat.hp, maxHp: stat.hp,
      speed: stat.speed, scale: stat.scale, biteHeight: stat.biteHeight,
      reach: stat.reach, jumpH: stat.jumpH, windup: stat.windup, jumpTime: stat.jumpTime,
      timer: 0, cooldown: opts.cooldown ?? 0, phase: Math.random() * Math.PI * 2,
      hasToken: false, hasBitten: false,
      vx: 0, vy: 0, vz: 0, jumpT: 0, jumpStart: null, minBiteDist: Infinity,
      home: { x, z }, wanderTimer: Math.random() * 3, wanderDir: { x: 0, z: 0 },
    };
    if (opts.aggro) zObj.state = 'chase';
    zObj.refs.ring.visible = false;
    if (kind === 'runner') {
      zObj.refs.body.rotation.x = -0.12;
    }
    this.zombies.push(zObj);
    return zObj;
  }

  _cellAt(x, z) {
    const ix = clamp(Math.floor((x - this.gminX) / CELL), 0, this.gnx - 1);
    const iz = clamp(Math.floor((z - this.gminZ) / CELL), 0, this.gnz - 1);
    return { ix, iz, idx: iz * this.gnx + ix };
  }

  _nearestWalkableCell(ix, iz, maxR = 24) {
    if (ix >= 0 && ix < this.gnx && iz >= 0 && iz < this.gnz && this.walk[iz * this.gnx + ix]) {
      return iz * this.gnx + ix;
    }
    for (let r = 1; r <= maxR; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const nx = ix + dx, nz = iz + dz;
          if (nx < 0 || nz < 0 || nx >= this.gnx || nz >= this.gnz) continue;
          const idx = nz * this.gnx + nx;
          if (this.walk[idx]) return idx;
        }
      }
    }
    return -1;
  }

  _computeFlow(tx, tz) {
    this.flowTarget.x = tx; this.flowTarget.z = tz;
    const c = this._cellAt(tx, tz);
    const start = this._nearestWalkableCell(c.ix, c.iz, 30);
    this.flowStart = start;
    this.dist.fill(FLOW_INF);
    if (start < 0) return;
    const q = this.queue;
    let head = 0, tail = 0;
    this.dist[start] = 0;
    q[tail++] = start;
    while (head < tail) {
      const idx = q[head++];
      const cur = this.dist[idx];
      const ix = idx % this.gnx;
      const iz = (idx - ix) / this.gnx;
      for (const [dx, dz] of DIRS) {
        const nx = ix + dx, nz = iz + dz;
        if (nx < 0 || nz < 0 || nx >= this.gnx || nz >= this.gnz) continue;
        const nidx = nz * this.gnx + nx;
        if (!this.walk[nidx] || this.dist[nidx] !== FLOW_INF) continue;
        if (dx !== 0 && dz !== 0) {
          if (!this.walk[iz * this.gnx + nx] || !this.walk[nz * this.gnx + ix]) continue;
        }
        this.dist[nidx] = cur + 1;
        q[tail++] = nidx;
      }
    }
  }

  _flowDirection(x, z) {
    const c = this._cellAt(x, z);
    let idx = c.idx;
    if (!this.walk[idx]) {
      idx = this._nearestWalkableCell(c.ix, c.iz, 8);
      if (idx < 0) return null;
    }
    const cur = this.dist[idx];
    if (cur === FLOW_INF) {
      // 流场不可达：退回朝目标直走，交给碰撞滑动处理。
      const dx = this.flowTarget.x - x, dz = this.flowTarget.z - z;
      const len = Math.hypot(dx, dz);
      return len > 0.2 ? { x: dx / len, z: dz / len } : null;
    }
    const ix = idx % this.gnx;
    const iz = (idx - ix) / this.gnx;
    let best = cur, bx = ix, bz = iz;
    for (const [dx, dz] of DIRS) {
      const nx = ix + dx, nz = iz + dz;
      if (nx < 0 || nz < 0 || nx >= this.gnx || nz >= this.gnz) continue;
      if (dx !== 0 && dz !== 0) {
        if (!this.walk[iz * this.gnx + nx] || !this.walk[nz * this.gnx + ix]) continue;
      }
      const nidx = nz * this.gnx + nx;
      if (!this.walk[nidx]) continue;
      if (this.dist[nidx] < best) { best = this.dist[nidx]; bx = nx; bz = nz; }
    }
    if (best === 0) {
      const dx = this.flowTarget.x - x, dz = this.flowTarget.z - z;
      const len = Math.hypot(dx, dz);
      return len > 0.2 ? { x: dx / len, z: dz / len } : null;
    }
    const ncx = this.gminX + (bx + 0.5) * CELL;
    const ncz = this.gminZ + (bz + 0.5) * CELL;
    const dx = ncx - x, dz = ncz - z;
    const len = Math.hypot(dx, dz);
    return len > 0.01 ? { x: dx / len, z: dz / len } : null;
  }

  _panVolume(x, z, player) {
    const dx = x - player.pos.x, dz = z - player.pos.z;
    const dist = Math.hypot(dx, dz) || 1;
    const rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
    const pan = clamp((dx * rx + dz * rz) / dist, -1, 1);
    return { pan, volume: 0.26 * clamp(1 - dist / 70, 0.08, 1) };
  }

  _sound(name, z, player) {
    if (!this.audio || !this.audio[name]) return;
    const { pan, volume } = this._panVolume(z.pos.x, z.pos.z, player);
    try { this.audio[name](pan, volume); } catch (err) { /* ignore */ }
  }

  _releaseToken(z) {
    if (z.hasToken) {
      z.hasToken = false;
      this.attackTokens = Math.max(0, this.attackTokens - 1);
    }
  }

  _startWindup(z, player) {
    z.state = 'windup';
    z.timer = z.windup;
    z.hasToken = true;
    z.refs.ring.visible = true;
    z.refs.ring.scale.setScalar(1 + z.scale * 0.1);
    this.attackTokens++;
    this._sound('growl', z, player);
  }

  _cancelWireup(z) {
    z.state = 'chase';
    z.cooldown = Math.max(z.cooldown, 0.7);
    z.refs.ring.visible = false;
    this._releaseToken(z);
  }

  _launch(z, player) {
    const target = player.pos;
    const T = z.jumpTime;
    const targetRootY = Math.max(0, target.y - z.biteHeight);
    const dx = target.x - z.pos.x, dz = target.z - z.pos.z;
    z.vx = dx / T;
    z.vz = dz / T;
    z.vy = (targetRootY - z.pos.y + 0.5 * CFG.JUMP_GRAVITY * T * T) / T;
    z.jumpT = 0;
    z.hasBitten = false;
    z.minBiteDist = Infinity;
    z.jumpStart = { x: z.pos.x, z: z.pos.z };
    z.state = 'jump';
    z.refs.ring.visible = false;
    z.refs.body.rotation.x = 0.32;
    this._sound('jumpCue', z, player);
  }

  _land(z, player) {
    const landed = isGroundWalkable(z.pos.x, z.pos.z);
    if (!landed && z.jumpStart) { z.pos.x = z.jumpStart.x; z.pos.z = z.jumpStart.z; }
    z.pos.y = 0;
    this._releaseToken(z);
    z.cooldown = CFG.JUMP_COOLDOWN;
    if (!z.hasBitten && z.minBiteDist < 2.7 && this.onDodge) {
      try { this.onDodge(z, z.minBiteDist); } catch (err) { /* ignore */ }
    }
    z.state = 'stunned';
    z.timer = CFG.STUN_TIME;
    z.refs.body.rotation.x = 0;
    z.refs.ring.visible = false;
  }

  _moveGround(z, dx, dz, speed, dt) {
    const step = clamp(speed, 0, 6.4) * dt;
    let nx = z.pos.x + dx * step;
    if (isGroundWalkable(nx, z.pos.z)) z.pos.x = nx;
    let nz = z.pos.z + dz * step;
    if (isGroundWalkable(z.pos.x, nz)) z.pos.z = nz;
    if (dx || dz) z.root.rotation.y = Math.atan2(-dx, -dz);
  }

  _updateIdle(z, dt) {
    z.wanderTimer -= dt;
    if (z.wanderTimer <= 0) {
      z.wanderTimer = 1.8 + Math.random() * 4.5;
      if (Math.random() < 0.55) {
        const a = Math.random() * Math.PI * 2;
        z.wanderDir.x = Math.cos(a);
        z.wanderDir.z = Math.sin(a);
      } else {
        z.wanderDir.x = 0; z.wanderDir.z = 0;
      }
    }
    if (z.wanderDir.x || z.wanderDir.z) {
      // 漫游不超过出生点 10m，避免大批丧尸在开场就漂到玩家出生点。
      const hx = z.pos.x - z.home.x, hz = z.pos.z - z.home.z;
      if (Math.hypot(hx, hz) > 10) {
        z.wanderDir.x = -hx; z.wanderDir.z = -hz;
        const l = Math.hypot(z.wanderDir.x, z.wanderDir.z) || 1;
        z.wanderDir.x /= l; z.wanderDir.z /= l;
      }
      this._moveGround(z, z.wanderDir.x, z.wanderDir.z, 0.66, dt);
      z.phase += dt * 4.0;
    } else {
      z.phase += dt * 0.8;
    }
  }

  spawnAmbient(count, playerPos, minDistance = 42, maxDistance = 150) {
    let spawned = 0;
    const cells = this.walkableCells;
    if (!cells.length) return 0;
    let pool = null;
    if (playerPos) {
      pool = cells.filter((c) => {
        const d = Math.hypot(c.x - playerPos.x, c.z - playerPos.z);
        return d >= minDistance && d <= maxDistance;
      });
    }
    if (!pool || !pool.length) pool = cells;
    while (spawned < count && pool.length) {
      if (this.zombies.length >= CFG.MAX_ZOMBIES) break;
      const c = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
      const z = this._makeZombie('walker', c.x, c.z, { ambient: true, aggro: false });
      if (z) spawned++;
    }
    return spawned;
  }

  spawnHorde(node, activeCount, playerPos) {
    const walkers = 10 + activeCount * 3;
    const runners = activeCount >= 1 ? 2 + activeCount : 0;
    const elites = activeCount >= 2 ? 1 : 0;
    const counts = [['walker', walkers], ['runner', runners], ['elite', elites]];
    let spawned = 0;
    const pool = this._cellsAround(node.x, node.z, 12, 44, playerPos, 10);
    if (pool.length < walkers + runners + elites) {
      for (const c of this._cellsAround(node.x, node.z, 8, 60, playerPos, 6)) pool.push(c);
    }
    for (const [kind, want] of counts) {
      let got = 0;
      while (got < want) {
        if (this.zombies.length >= CFG.MAX_ZOMBIES) break;
        if (!pool.length) pool.push(...this._cellsAround(node.x, node.z, 6, 75, playerPos, 4));
        if (!pool.length) break;
        const c = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
        const z = this._makeZombie(kind, c.x, c.z, { ambient: false, aggro: true, cooldown: 0.3 + Math.random() * 0.8 });
        if (z) { got++; spawned++; }
      }
    }
    return spawned;
  }

  spawnExtractionWave(playerPos) {
    let spawned = 0;
    const want = [['walker', 7], ['runner', 3], ['elite', 1]];
    const pool = this._cellsAround(playerPos.x, playerPos.z, 28, 110, null, 0);
    for (const [kind, n] of want) {
      let got = 0;
      while (got < n) {
        if (this.zombies.length >= CFG.MAX_ZOMBIES) break;
        if (!pool.length) pool.push(...this._cellsAround(playerPos.x, playerPos.z, 18, 135, null, 0));
        if (!pool.length) break;
        const c = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
        const z = this._makeZombie(kind, c.x, c.z, { ambient: false, aggro: true, cooldown: 0.5 + Math.random() });
        if (z) { got++; spawned++; }
      }
    }
    return spawned;
  }

  // 开局教学目标：在出生点前方 24–40m 放几只慢速行尸，给骑手留出反应时间。
  spawnStarterHorde(player, count = 4) {
    const yaw = player.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const pool = [];
    for (const c of this.walkableCells) {
      const dx = c.x - player.pos.x, dz = c.z - player.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 24 || d > 40) continue;
      if ((dx * fx + dz * fz) / (d || 1) < 0.5) continue;
      pool.push(c);
    }
    if (pool.length < count) {
      for (const c of this.walkableCells) {
        const dx = c.x - player.pos.x, dz = c.z - player.pos.z;
        const d = Math.hypot(dx, dz);
        if (d >= 24 && d <= 42) pool.push(c);
      }
    }
    let spawned = 0;
    while (spawned < count && pool.length) {
      if (this.zombies.length >= CFG.MAX_ZOMBIES) break;
      const c = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
      const z = this._makeZombie('walker', c.x, c.z, { ambient: true, aggro: false, cooldown: 0.4 + Math.random() * 0.5 });
      if (z) spawned++;
    }
    return spawned;
  }

  _cellsAround(cx, cz, minR, maxR, playerPos = null, minPlayerDist = 0) {
    const out = [];
    for (const c of this.walkableCells) {
      const d = Math.hypot(c.x - cx, c.z - cz);
      if (d < minR || d > maxR) continue;
      if (playerPos && Math.hypot(c.x - playerPos.x, c.z - playerPos.z) < minPlayerDist) continue;
      out.push(c);
    }
    return out;
  }

  emitNoise(pos, radius) {
    for (const z of this.zombies) {
      if (z.state === 'dead' || z.aggro) continue;
      if (Math.hypot(z.pos.x - pos.x, z.pos.z - pos.z) <= radius) {
        z.aggro = true;
        z.state = 'chase';
      }
    }
  }

  damageZombie(z, amount, info = {}) {
    if (!z || z.state === 'dead') return false;
    const wasAir = z.state === 'jump';
    z.hp -= amount;
    if (z.hp <= 0) {
      this._releaseToken(z);
      z.state = 'dead';
      z.root.visible = false;
      z.refs.ring.visible = false;
      if (this.onKill) this.onKill(z, { air: wasAir, ...info });
      return true;
    }
    // 受击轻微硬直，不停下追猎
    z.phase += 0.4;
    return false;
  }

  stunZombie(z, seconds = 1.1, fromX = null, fromZ = null) {
    if (!z || z.state === 'dead') return;
    const wasWindupOrJump = z.state === 'windup' || z.state === 'jump';
    if (wasWindupOrJump) this._releaseToken(z);
    z.pos.y = 0;
    z.refs.ring.visible = false;
    z.refs.body.rotation.x = 0;
    z.state = 'stunned';
    z.timer = seconds;
    z.cooldown = Math.max(z.cooldown, 1.2);
    if (fromX !== null) {
      const dx = z.pos.x - fromX, dz = z.pos.z - fromZ;
      const len = Math.hypot(dx, dz) || 1;
      const push = 1.0;
      const nx = z.pos.x + (dx / len) * push, nz = z.pos.z + (dz / len) * push;
      if (isGroundWalkable(nx, nz)) { z.pos.x = nx; z.pos.z = nz; }
    }
  }

  getAliveZombies() {
    return this.zombies;
  }

  _respawnAmbient(dt, playerPos) {
    if (!this.ambientEnabled) return;
    this.respawnTimer -= dt;
    if (this.respawnTimer > 0) return;
    this.respawnTimer = CFG.AMBIENT_RESPAWN_INTERVAL;
    let ambientAlive = 0;
    for (const z of this.zombies) if (z.ambient) ambientAlive++;
    if (ambientAlive >= CFG.AMBIENT_CAP || this.zombies.length >= CFG.MAX_ZOMBIES) return;
    const pool = this._cellsAround(playerPos.x, playerPos.z, 34, 82, null, 0);
    if (!pool.length) return;
    const c = pool[Math.floor(Math.random() * pool.length)];
    this._makeZombie('walker', c.x, c.z, { ambient: true, aggro: false });
  }

  update(dt, player, active = true) {
    this.time += dt;
    this.flowTimer -= dt;
    if (this.flowTimer <= 0) {
      this.flowTimer = 0.24;
      this._computeFlow(player.pos.x, player.pos.z);
    }

    let danger = 0;
    let dangerCount = 0;

    for (const z of this.zombies) {
      if (z.state === 'dead') continue;
      z.cooldown = Math.max(0, z.cooldown - dt);
      if (z.state === 'idle') {
        const distToPlayer = Math.hypot(player.pos.x - z.pos.x, player.pos.z - z.pos.z);
        if (distToPlayer < 54) {
          z.aggro = true;
          z.state = 'chase';
        } else {
          this._updateIdle(z, dt);
        }
      }

      if (z.state === 'chase') {
        const distToPlayer = Math.hypot(player.pos.x - z.pos.x, player.pos.z - z.pos.z);
        if (z.ambient && distToPlayer > 180) {
          z.aggro = false;
          z.state = 'idle';
          z.home.x = z.pos.x; z.home.z = z.pos.z;
        } else if (active) {
          const dir = this._flowDirection(z.pos.x, z.pos.z);
          if (dir) {
            const beforeX = z.pos.x, beforeZ = z.pos.z;
            this._moveGround(z, dir.x, dir.z, z.speed, dt);
            const moved = Math.hypot(z.pos.x - beforeX, z.pos.z - beforeZ);
            z.phase += moved * 2.8 + dt * 1.2;
            if (moved < 0.004) {
              // 卡在拐角时给一点轻微侧滑
              const side = (z.id % 2 ? 1 : -1) * dt * 1.5;
              const sx = z.pos.x - dir.z * side, sz = z.pos.z + dir.x * side;
              if (isGroundWalkable(sx, sz)) { z.pos.x = sx; z.pos.z = sz; }
            }
          }
          // 尝试开始跳咬
          if (z.cooldown <= 0 && !z.hasToken && this.attackTokens < CFG.JUMP_MAX_CONCURRENT) {
            const playerOnRoof = roofAt(player.pos.x, player.pos.z) > 0.5;
            const hd = Math.hypot(player.pos.x - z.pos.x, player.pos.z - z.pos.z);
            if (!playerOnRoof && player.pos.y <= z.reach && hd <= z.jumpH) {
              this._startWindup(z, player);
            }
          }
        }
      }

      if (z.state === 'windup') {
        if (!active) {
          this._cancelWireup(z);
        } else {
          z.timer -= dt;
          // 面向玩家，蓄力
          const dx = player.pos.x - z.pos.x, dz = player.pos.z - z.pos.z;
          if (Math.abs(dx) + Math.abs(dz) > 0.1) z.root.rotation.y = Math.atan2(-dx, -dz);
          danger = Math.max(danger, 0.82);
          dangerCount++;
          if (z.timer <= 0) {
            const hd = Math.hypot(dx, dz);
            if (player.pos.y > z.reach + 0.9 || hd > z.jumpH * 2.3 || roofAt(player.pos.x, player.pos.z) > 0.5) {
              this._cancelWireup(z);
            } else {
              this._launch(z, player);
            }
          }
        }
      }

      if (z.state === 'jump') {
        z.jumpT += dt;
        z.vy -= CFG.JUMP_GRAVITY * dt;
        z.pos.x += z.vx * dt;
        z.pos.z += z.vz * dt;
        z.pos.y += z.vy * dt;
        const bx = z.pos.x, by = z.pos.y + z.biteHeight, bz = z.pos.z;
        const ddx = player.pos.x - bx, ddy = player.pos.y - by, ddz = player.pos.z - bz;
        const biteDist = Math.hypot(ddx, ddy, ddz);
        if (biteDist < z.minBiteDist) z.minBiteDist = biteDist;
        danger = Math.max(danger, 0.95);
        dangerCount++;
        if (!z.hasBitten && z.jumpT > 0.08 && biteDist < 1.28) {
          z.hasBitten = true;
          this._releaseToken(z);
          z.state = 'bite';
          if (this.audio && this.audio.bite) { try { this.audio.bite(); } catch (err) { /* ignore */ } }
          if (this.onBite) this.onBite(z);
        } else if (z.pos.y <= 0 && z.vy < 0 && z.jumpT > 0.12) {
          this._land(z, player);
          if (z.state === 'stunned') { danger = Math.max(danger, 0.0); }
        }
      }

      if (z.state === 'stunned') {
        z.timer -= dt;
        if (z.timer <= 0) {
          z.state = z.aggro ? 'chase' : 'idle';
        }
      }

      if (z.state === 'bite') {
        danger = Math.max(danger, 1);
        dangerCount++;
      }

      this._animateZombie(z, dt);
    }

    // 移除死亡个体
    if (this.zombies.some((z) => z.state === 'dead')) {
      for (const z of this.zombies) {
        if (z.state === 'dead') this.scene.remove(z.root);
      }
      this.zombies = this.zombies.filter((z) => z.state !== 'dead');
    }

    this.dangerLevel = danger;
    this.dangerCount = dangerCount;
    if (active) this._respawnAmbient(dt, player.pos);
  }

  _animateZombie(z, dt) {
    const r = z.refs;
    z.root.position.copy(z.pos);
    r.ring.visible = z.state === 'windup';
    if (r.ring.visible) {
      const s = 1.0 + Math.sin(this.time * 22 + z.id) * 0.12;
      r.ring.scale.setScalar(s + z.scale * 0.08);
    }

    const state = z.state;
    if (state === 'chase' || state === 'idle') {
      const mover = state === 'chase' ? 1 : 0.45;
      r.body.position.y = Math.abs(Math.sin(z.phase)) * 0.04 * mover;
      r.body.rotation.x = (z.kind === 'runner' ? -0.12 : 0) + (state === 'chase' ? 0.04 : 0);
      r.body.rotation.z = Math.sin(z.phase * 0.5) * 0.045 * mover;
    } else if (state === 'windup') {
      r.body.position.y = -0.16 + Math.sin(this.time * 24) * 0.025;
      r.body.rotation.x = 0.12;
      r.body.rotation.z = Math.sin(this.time * 18 + z.id) * 0.035;
    } else if (state === 'jump' || state === 'bite') {
      r.body.position.y = 0;
      r.body.rotation.x = 0.32;
      r.body.rotation.z = 0;
    } else if (state === 'stunned') {
      r.body.position.y = 0.18;
      r.body.rotation.x = 0;
      r.body.rotation.z = 1.05;
    } else {
      r.body.position.y = 0;
      r.body.rotation.x = 0;
      r.body.rotation.z = 0;
    }
  }

  reset(playerPos) {
    for (const z of this.zombies) this.scene.remove(z.root);
    this.zombies = [];
    this.attackTokens = 0;
    this.dangerLevel = 0;
    this.dangerCount = 0;
    this.flowTimer = 0;
    this.respawnTimer = 1.2;
    this.time = 0;
    if (playerPos) this._computeFlow(playerPos.x, playerPos.z);
    this.spawnAmbient(10, playerPos, 56, 170);
  }
}
