// 红方佣兵：地面流场寻路 + 中距离架枪射击 + 玩家生命值
import { CFG, HOSTILE_KINDS, REINFORCEMENTS, GARRISONS, DEPLOY, POSTS, NODES, GATE } from './config.js';
import { BBOX, isGroundWalkable, hasLineOfSight } from './map.js';
import { clamp } from './geom.js';
import { makeContactShadow, setShadowDaylight } from './contact-shadow.js';

const CELL = 5.0;
const FLOW_INF = 65535;
const DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

const _v = new THREE.Vector3();
const _target = new THREE.Vector3();
const _miss = new THREE.Vector3();

export class HostileManager {
  constructor(scene, fx, audio, assets) {
    this.scene = scene;
    this.fx = fx;
    this.audio = audio || null;
    this.assets = assets;
    this.hostiles = [];
    this.nextId = 1;
    this.time = 0;
    this.dangerLevel = 0;
    this.dangerCount = 0;
    this.flowTimer = 0;
    this.flowTarget = { x: 0, z: 0 };
    this.flowStart = -1;
    this.ambientEnabled = true;
    this.ceasefire = false;
    this.daylight = 1.0;
    this.difficulty = { accuracyAdd: 0, damageMul: 1, spawnMul: 1 };
    this.weatherPenalty = 0;
    this.weather = 'clear';
    this.onKill = null;
    this.onHit = null;
    this.onNearMiss = null;
    this.enemyTemplate = assets && assets.enemyTemplate;
    this.gunTemplate = assets && assets.gunTemplate;
    this.clips = (assets && assets.enemyClips) || [];
    this.clipByName = new Map(this.clips.map((c) => [c.name, c]));
    this.animNames = ['aim_idle', 'aim_run', 'aim_crouch_idle', 'ready_idle', 'ready_run', 'death'];
    this._buildNav();
  }

  setDifficulty(def) {
    this.difficulty = {
      accuracyAdd: Number(def && def.accuracyAdd) || 0,
      damageMul: Math.max(0.1, Number(def && def.damageMul) || 1),
      spawnMul: Math.max(0.3, Number(def && def.spawnMul) || 1),
    };
  }

  setWeather(weather) {
    this.weather = weather || 'clear';
    this.weatherPenalty = this.weather === 'rain' ? 0.06 : this.weather === 'fog' ? 0.10 : 0;
  }

  _scaleCount(n) {
    if (!n || n <= 0) return 0;
    return Math.max(1, Math.round(n * (this.difficulty.spawnMul || 1)));
  }

  clear() {
    for (const z of this.hostiles) {
      this._disposeSniperLaser(z);
      this.scene.remove(z.root);
    }
    this.hostiles.length = 0;
    this.dangerLevel = 0;
    this.dangerCount = 0;
    this.flowTimer = 0;
  }

  // ---------------- navigation ----------------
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

  _moveGround(z, dx, dz, speed, dt) {
    const step = clamp(speed, 0, 5.2) * dt;
    const nx = z.pos.x + dx * step;
    if (isGroundWalkable(nx, z.pos.z)) z.pos.x = nx;
    const nz = z.pos.z + dz * step;
    if (isGroundWalkable(z.pos.x, nz)) z.pos.z = nz;
    if (dx || dz) z.yaw = Math.atan2(-dx, -dz);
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

  // 最远点采样：让散兵/增援占据不同方向，避免一堆人挤在一起。
  _pickSpread(cells, count) {
    if (!cells || !cells.length || count <= 0) return [];
    const chosen = [];
    const used = new Uint8Array(cells.length);
    let first = Math.floor(Math.random() * cells.length);
    used[first] = 1;
    chosen.push(cells[first]);
    while (chosen.length < count && chosen.length < cells.length) {
      let bestIdx = -1, bestDist = -1;
      for (let i = 0; i < cells.length; i++) {
        if (used[i]) continue;
        const c = cells[i];
        let nearest = Infinity;
        for (const q of chosen) {
          const d = Math.hypot(c.x - q.x, c.z - q.z);
          if (d < nearest) nearest = d;
        }
        if (nearest > bestDist) { bestDist = nearest; bestIdx = i; }
      }
      if (bestIdx < 0) break;
      used[bestIdx] = 1;
      chosen.push(cells[bestIdx]);
    }
    return chosen;
  }

  // 全校园散兵（V1.41）：直接从全校可行走格做最远点采样，覆盖教学楼、操场、生活区与外围道路；
  // 只避开玩家出生点周围 55m，避免开局贴脸。节点驻军与狙击手负责电源周边，散兵负责全校区游走。
  spawnDistributedAmbient(count, playerPos, patrolR = CFG.FIELD_PATROL_R) {
    // 沿路线带分布：校门到三处节点、节点之间的连线两侧 70m 内，且离节点 50m 以上（不与驻军重叠）。
    // 直接在全校做最远点采样会把巡逻队推到校园四个角，玩家赶路时遇不到。
    const corridor = this._routeCorridor();
    const awayFromPlayer = (c) => !playerPos || Math.hypot(c.x - playerPos.x, c.z - playerPos.z) >= 55;
    let pool = this.walkableCells.filter((c) => corridor(c) && awayFromPlayer(c));
    if (pool.length < count * 4) pool = this.walkableCells.filter(awayFromPlayer);
    const chosen = this._pickSpread(pool, count);
    let spawned = 0;
    for (const c of chosen) {
      if (this.hostiles.length >= CFG.MAX_HOSTILES) break;
      const z = this._makeHostile('walker', c.x, c.z, {
        ambient: true, aggro: false, cooldown: 1.5 + Math.random() * 1.5,
        patrolR, leashR: CFG.FIELD_LEASH_R,
      });
      if (z) spawned++;
    }
    return spawned;
  }

  // ---------------- models / animation ----------------
  _makeModel() {
    const root = new THREE.Group();
    const visual = new THREE.Group();
    visual.rotation.y = Math.PI; // 士兵模型朝 +Z，项目世界约定朝 -Z
    root.add(visual);
    const model = THREE.SkeletonUtils.clone(this.enemyTemplate);
    // 材质按个体克隆，这样受击时能单独闪红，不会把所有佣兵一起点亮。
    const flashMats = [];
    model.traverse((o) => {
      if (o.isSkinnedMesh) o.frustumCulled = false;
      if (o.isMesh) {
        o.castShadow = false; o.receiveShadow = false;
        if (Array.isArray(o.material)) o.material = o.material.map((m) => m.clone());
        else if (o.material) o.material = o.material.clone();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m && m.emissive) flashMats.push({ m, color: m.emissive.getHex(), intensity: m.emissiveIntensity ?? 1 });
        }
      }
    });
    visual.add(model);
    const gun = THREE.SkeletonUtils.clone(this.gunTemplate);
    gun.scale.setScalar(0.62);
    gun.rotation.y = Math.PI;
    gun.position.set(-0.12, 1.6, 0.45);
    model.add(gun);
    const muzzle = gun.getObjectByName('MuzzleDeviceTip') || gun.getObjectByName('MuzzleContact') || null;
    // 贴地接触阴影：不随身体倾斜，挂在 root 上
    const shadow = makeContactShadow(1.25, 1.25, 0.85);
    shadow.position.y = 0.045;
    root.add(shadow);
    return { root, visual, model, gun, muzzle, shadow, flashMats };
  }

  // 追击骑手：红方士兵 + 简易武装摩托（不参与校园动画，只用坐姿）
  _makeRiderModel() {
    const parts = this._makeModel();
    parts.visual.position.y = 0.3;
    if (parts.shadow) parts.shadow.scale.set(2.1, 1, 2.8);
    const bike = new THREE.Group();
    const rubber = new THREE.MeshStandardMaterial({ color: 0x08090b, roughness: 0.9, metalness: 0.05 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x12161c, roughness: 0.55, metalness: 0.45 });
    const red = new THREE.MeshStandardMaterial({ color: 0x8b1b14, roughness: 0.45, metalness: 0.35, emissive: 0x1a0302, emissiveIntensity: 0.5 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x727b84, roughness: 0.35, metalness: 0.85 });
    const glow = new THREE.MeshStandardMaterial({ color: 0xff3320, emissive: 0xff2a12, emissiveIntensity: 1.4, roughness: 0.35 });
    const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = false; mesh.receiveShadow = false;
      bike.add(mesh);
      return mesh;
    };
    const wheelGeo = new THREE.TorusGeometry(0.32, 0.09, 8, 18);
    add(wheelGeo, rubber, 0, 0.35, -0.76, 0, Math.PI / 2, 0);
    add(wheelGeo, rubber, 0, 0.35, 0.72, 0, Math.PI / 2, 0);
    add(new THREE.CylinderGeometry(0.11, 0.11, 0.12, 10), metal, 0, 0.35, -0.76, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.11, 0.11, 0.12, 10), metal, 0, 0.35, 0.72, 0, 0, Math.PI / 2);
    add(new THREE.BoxGeometry(0.24, 0.2, 0.95), dark, 0, 0.66, 0.02);
    add(new THREE.BoxGeometry(0.3, 0.2, 0.48), red, 0, 0.82, -0.16);
    add(new THREE.BoxGeometry(0.26, 0.07, 0.42), dark, 0, 0.91, 0.32);
    add(new THREE.BoxGeometry(0.27, 0.25, 0.2), red, 0, 0.84, -0.62);
    add(new THREE.BoxGeometry(0.16, 0.12, 0.28), red, 0, 0.76, 0.64);
    add(new THREE.CylinderGeometry(0.026, 0.026, 0.58, 8), metal, 0, 1.05, -0.47, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.035, 0.035, 0.58, 8), metal, 0.09, 0.64, -0.67, 0.24, 0, 0);
    add(new THREE.CylinderGeometry(0.035, 0.035, 0.58, 8), metal, -0.09, 0.64, -0.67, 0.24, 0, 0);
    add(new THREE.BoxGeometry(0.12, 0.09, 0.04), glow, 0, 0.84, -0.73);
    add(new THREE.BoxGeometry(0.14, 0.055, 0.03), glow, 0, 0.78, 0.8);
    add(new THREE.CylinderGeometry(0.055, 0.055, 0.78, 8), metal, 0.14, 0.4, 0.27, Math.PI / 2, 0, 0);
    add(new THREE.BoxGeometry(0.3, 0.04, 0.12), metal, 0, 0.55, -0.5);
    parts.root.add(bike);
    parts.bike = bike;
    return parts;
  }

  // 终局指挥车：程序化装甲卡车 + 炮塔，车头朝 -Z 与移动/朝向约定一致
  _makeCommandModel() {
    const root = new THREE.Group();
    const visual = new THREE.Group();
    root.add(visual);
    const rubber = new THREE.MeshStandardMaterial({ color: 0x08090b, roughness: 0.9, metalness: 0.05 });
    const armor = new THREE.MeshStandardMaterial({ color: 0x69737c, roughness: 0.52, metalness: 0.55, emissive: 0x141a20, emissiveIntensity: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b2229, roughness: 0.62, metalness: 0.4 });
    const red = new THREE.MeshStandardMaterial({ color: 0xaa281c, roughness: 0.45, metalness: 0.3, emissive: 0x3a0704, emissiveIntensity: 0.6 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x8a9299, roughness: 0.32, metalness: 0.9 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0b2028, roughness: 0.18, metalness: 0.65, emissive: 0x10333d, emissiveIntensity: 0.35 });
    const lamp = new THREE.MeshStandardMaterial({ color: 0xffd7a0, emissive: 0xffb45e, emissiveIntensity: 1.8, roughness: 0.3 });
    const glow = new THREE.MeshStandardMaterial({ color: 0xff3220, emissive: 0xff2a12, emissiveIntensity: 2.0, roughness: 0.35 });
    const flashMats = [armor, dark, red, metal, glass, lamp, glow].map((m) => ({
      m, color: m.emissive.getHex(), intensity: m.emissiveIntensity ?? 1,
    }));
    const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = visual) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = false; mesh.receiveShadow = false;
      parent.add(mesh);
      return mesh;
    };
    // 车体与车轮
    add(new THREE.BoxGeometry(2.15, 0.38, 4.5), dark, 0, 0.9, 0);
    const wheelGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.4, 14);
    for (const x of [-1.02, 1.02]) {
      for (const z of [-1.5, 1.45]) {
        add(wheelGeo, rubber, x, 0.5, z, 0, 0, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.22, 0.22, 0.43, 12), metal, x, 0.5, z, 0, 0, Math.PI / 2);
      }
    }
    // 装甲车厢、驾驶室与车头
    add(new THREE.BoxGeometry(2.0, 1.25, 3.0), armor, 0, 1.62, 0.25);
    add(new THREE.BoxGeometry(1.95, 1.25, 1.22), armor, 0, 1.58, -1.75);
    add(new THREE.BoxGeometry(2.05, 0.3, 4.2), armor, 0, 1.15, 0.05);
    add(new THREE.BoxGeometry(1.9, 1.25, 1.1), armor, 0, 1.6, 1.65);
    add(new THREE.BoxGeometry(1.9, 0.12, 1.3), armor, 0, 2.1, -1.9, -0.25, 0, 0);
    add(new THREE.BoxGeometry(2.08, 0.12, 0.5), red, 0, 2.28, -1.35);
    add(new THREE.BoxGeometry(1.45, 0.45, 0.08), glass, 0, 1.95, -2.29, -0.18, 0, 0);
    add(new THREE.BoxGeometry(2.2, 0.28, 0.28), dark, 0, 0.95, -2.33);
    add(new THREE.BoxGeometry(0.08, 0.38, 2.2), red, 1.02, 1.55, 0.35);
    add(new THREE.BoxGeometry(0.08, 0.38, 2.2), red, -1.02, 1.55, 0.35);
    // 侧裙装甲 / 前撞角 / 双排气：让指挥车从剪影上区别于普通卡车
    add(new THREE.BoxGeometry(0.22, 0.5, 3.35), armor, 1.14, 1.12, 0.15);
    add(new THREE.BoxGeometry(0.22, 0.5, 3.35), armor, -1.14, 1.12, 0.15);
    add(new THREE.BoxGeometry(2.35, 0.3, 0.3), dark, 0, 0.78, -2.42);
    add(new THREE.CylinderGeometry(0.09, 0.11, 0.6, 10), dark, 0.76, 1.75, 1.7, 0.16, 0, 0);
    add(new THREE.CylinderGeometry(0.09, 0.11, 0.6, 10), dark, -0.76, 1.75, 1.7, 0.16, 0, 0);
    // 车灯、尾灯与天线
    add(new THREE.BoxGeometry(0.32, 0.18, 0.06), lamp, 0.68, 1.25, -2.4);
    add(new THREE.BoxGeometry(0.32, 0.18, 0.06), lamp, -0.68, 1.25, -2.4);
    add(new THREE.BoxGeometry(0.7, 0.12, 0.06), glow, 0, 1.65, -2.42);
    add(new THREE.BoxGeometry(0.34, 0.14, 0.06), glow, 0.65, 1.3, 2.5);
    add(new THREE.BoxGeometry(0.34, 0.14, 0.06), glow, -0.65, 1.3, 2.5);
    add(new THREE.CylinderGeometry(0.015, 0.015, 1.2, 6), metal, 0.55, 2.8, 1.2);
    add(new THREE.CylinderGeometry(0.015, 0.015, 1.0, 6), metal, -0.55, 2.7, 1.2);
    // 后部雷达与顶部指挥灯
    const radar = new THREE.Group();
    radar.position.set(0, 2.64, 0.95);
    visual.add(radar);
    add(new THREE.CylinderGeometry(0.1, 0.14, 0.34, 10), metal, 0, 0.12, 0, 0, 0, 0, radar);
    add(new THREE.BoxGeometry(1.35, 0.08, 0.42), armor, 0, 0.34, 0, -0.24, 0, 0, radar);
    const beaconMat = new THREE.MeshStandardMaterial({ color: 0xff6040, emissive: 0xff2a12, emissiveIntensity: 2.2, roughness: 0.3 });
    add(new THREE.CylinderGeometry(0.09, 0.12, 0.2, 10), beaconMat, 0, 2.62, -0.45);
    // 炮塔
    const turret = new THREE.Group();
    turret.position.set(0, 2.38, -0.15);
    visual.add(turret);
    add(new THREE.CylinderGeometry(0.64, 0.72, 0.26, 18), dark, 0, 0.08, 0, 0, 0, 0, turret);
    add(new THREE.BoxGeometry(1.0, 0.42, 0.95), armor, 0, 0.38, 0, 0, 0, 0, turret);
    add(new THREE.BoxGeometry(0.52, 0.22, 0.55), red, 0.42, 0.62, 0.05, 0, 0, 0, turret);
    add(new THREE.BoxGeometry(0.3, 0.2, 0.74), armor, 0.67, 0.34, 0.02, 0, 0, 0, turret);
    add(new THREE.BoxGeometry(0.3, 0.2, 0.74), armor, -0.67, 0.34, 0.02, 0, 0, 0, turret);
    add(new THREE.CylinderGeometry(0.10, 0.12, 2.1, 12), metal, 0, 0.42, -1.35, Math.PI / 2, 0, 0, turret);
    add(new THREE.CylinderGeometry(0.16, 0.18, 0.45, 12), dark, 0, 0.42, -2.35, Math.PI / 2, 0, 0, turret);
    add(new THREE.TorusGeometry(0.23, 0.035, 6, 14), glow, 0, 0.63, 0, Math.PI / 2, 0, 0, turret);
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.42, -2.6);
    turret.add(muzzle);
    const shadow = makeContactShadow(4.2, 2.8, 0.86);
    shadow.position.y = 0.055;
    root.add(shadow);
    return { root, visual, model: visual, gun: null, muzzle, shadow, flashMats, turret, radar, beaconMat };
  }

  // 日照变化时同步所有佣兵脚下阴影的浓度
  setDaylight(daylight) {
    this.daylight = clamp(daylight, 0, 1);
    for (const h of this.hostiles) {
      if (h.gfx && h.gfx.shadow) setShadowDaylight(h.gfx.shadow, this.daylight);
    }
  }

  _setAnim(z, name, once = false) {
    if (z.kind === 'rider' && (name === 'aim_idle' || name === 'aim_run')) name = 'aim_crouch_idle';
    if (!z.actions || !z.actions[name]) return;
    if (z.currentAnim === name && !once) return;
    const next = z.actions[name];
    const prev = z.currentAnim ? z.actions[z.currentAnim] : null;
    if (prev && prev !== next) prev.fadeOut(0.18);
    next.reset();
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
    next.clampWhenFinished = once;
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.setEffectiveTimeScale(1);
    next.fadeIn(0.18).play();
    if (z.kind === 'rider' && name === 'aim_crouch_idle') {
      // 摩托骑手只取一帧坐姿，避免腿在车上走路/蹬脚。
      next.time = 0.45;
      next.setEffectiveTimeScale(0);
    }
    z.currentAnim = name;
  }

  _makeHostile(kind, x, z, opts = {}) {
    const cap = CFG.MAX_HOSTILES + (kind === 'command' ? 1 : 0);
    if (this.hostiles.length >= cap) return null;
    const stat = HOSTILE_KINDS[kind] || HOSTILE_KINDS.walker;
    const parts = kind === 'rider' ? this._makeRiderModel()
      : kind === 'command' ? this._makeCommandModel()
      : this._makeModel();
    const root = parts.root;
    root.position.set(x, 0, z);
    root.scale.setScalar(stat.scale);
    setShadowDaylight(parts.shadow, this.daylight);
    this.scene.add(root);
    root.updateMatrixWorld(true);

    // 指挥车是纯程序化模型，不套用士兵动画（否则士兵动画的位移轨道会把车体抬到空中）
    const mixer = kind === 'command' ? null : new THREE.AnimationMixer(parts.model);
    const actions = {};
    if (mixer) {
      for (const name of this.animNames) {
        const clip = this.clipByName.get(name);
        if (clip) actions[name] = mixer.clipAction(clip);
      }
    }
    const h = {
      id: this.nextId++, kind, stat, root, gfx: parts, mixer, actions, currentAnim: null,
      pos: new THREE.Vector3(x, 0, z),
      state: 'idle', aggro: !!opts.aggro, ambient: !!opts.ambient, alive: true,
      hp: stat.hp, maxHp: stat.hp, speed: stat.speed, scale: stat.scale,
      yaw: Math.random() * Math.PI * 2, timer: 0, cooldown: opts.cooldown ?? 0.5,
      burstLeft: 0, shotTimer: 0, deadTimer: 0,
      home: { x, z }, hitFlash: 0, punch: 0, flinch: 0,
      // 区域巡逻：在岗位周围 patrolR 内游走；发现玩家后最远追出 leashR，再远则返回岗位
      patrolR: opts.patrolR || 0, leashR: opts.leashR || 0, zone: opts.zone || null,
      patrolTarget: null, patrolWait: Math.random() * 1.6, patrolCells: null,
      detourSide: 0, stuckTimer: 0, lostTimer: 0, aggroAt: opts.aggro ? this.time - 5 : -999,
      sniperLaser: null,
      flankTimer: 0, flankSide: 1, tacticCooldown: 0,
      redeployTimer: 0, redeploySide: 1, redeployCooldown: 0,
    };
    if (kind === 'sniper') {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const mat = new THREE.LineBasicMaterial({ color: 0xff3b25, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      line.visible = false;
      this.scene.add(line);
      h.sniperLaser = { line, geo, mat };
    }
    root.rotation.y = h.yaw;
    this._setAnim(h, 'aim_idle');
    if (opts.aggro) h.state = 'chase';
    // 待命单位（追击骑手 / 指挥车）：开局就停在车位上，被唤醒前不发现、不移动、不受击
    if (opts.dormant) { h.state = 'dormant'; h.aggro = false; }
    if (h.patrolR > 0) h.patrolCells = this._cellsAround(x, z, 3, h.patrolR);
    this.hostiles.push(h);
    return h;
  }

  // 供测试/脚本直接放置一名佣兵
  spawn(kind, x, z, opts = {}) {
    return this._makeHostile(kind, x, z, opts);
  }

  // ---------------- spawning ----------------
  spawnAmbient(count, playerPos, minDistance = 60, maxDistance = 170) {
    let spawned = 0;
    const cells = this.walkableCells;
    if (!cells.length) return 0;
    const pool = playerPos
      ? cells.filter((c) => {
        const d = Math.hypot(c.x - playerPos.x, c.z - playerPos.z);
        return d >= minDistance && d <= maxDistance;
      })
      : cells.slice();
    const source = pool.length ? pool : cells;
    while (spawned < count && source.length) {
      if (this.hostiles.length >= CFG.MAX_HOSTILES) break;
      const c = source.splice(Math.floor(Math.random() * source.length), 1)[0];
      const z = this._makeHostile('walker', c.x, c.z, { ambient: true, aggro: false, cooldown: 0.8 + Math.random() });
      if (z) spawned++;
    }
    return spawned;
  }

  // 节点增援：按已启动节点数取编成
  spawnReinforcements(node, activeCount, playerPos) {
    const perNode = REINFORCEMENTS.byNode && REINFORCEMENTS.byNode[node.id];
    const source = perNode || REINFORCEMENTS.node;
    const table = source[Math.min(activeCount, source.length - 1)]
      .map(([kind, want]) => [kind, this._scaleCount(want)]);
    const total = table.reduce((n, [, want]) => n + want, 0);
    let pool = this._cellsAround(node.x, node.z, 16, 54, playerPos, 14);
    if (pool.length < total * 2) {
      pool = pool.concat(this._cellsAround(node.x, node.z, 10, 72, playerPos, 10));
    }
    const cells = this._pickSpread(pool, total);
    let spawned = 0;
    let idx = 0;
    for (const [kind, want] of table) {
      for (let n = 0; n < want; n++) {
        if (idx >= cells.length) break;
        if (this.hostiles.length >= CFG.MAX_HOSTILES) break;
        const c = cells[idx++];
        const h = this._makeHostile(kind, c.x, c.z, { ambient: false, aggro: true, cooldown: 0.4 + Math.random() * 0.8 });
        if (h) spawned++;
      }
    }
    const sniperCount = Math.max(1, Number(node.snipers) || 1);
    for (let i = 0; i < sniperCount; i++) this.spawnNodeSniper(node, playerPos);
    return spawned;
  }

  // 每处节点的远程狙击手：优先找能看见玩家、距离 45–115m 的掩体/开阔点
  spawnNodeSniper(node, playerPos) {
    if (this.hostiles.length >= CFG.MAX_HOSTILES) return null;
    let pool = this._cellsAround(node.x, node.z, 42, 125, playerPos, 40).filter((c) => {
      const dp = Math.hypot(c.x - playerPos.x, c.z - playerPos.z);
      return dp >= 42 && dp <= 115
        && hasLineOfSight(c.x, 1.55, c.z, playerPos.x, playerPos.y + 1.1, playerPos.z);
    });
    if (!pool.length) pool = this._cellsAround(playerPos.x, playerPos.z, 42, 108, null, 0);
    if (!pool.length) return null;
    const c = pool[Math.floor(Math.random() * pool.length)];
    return this._makeHostile('sniper', c.x, c.z, { ambient: false, aggro: true, cooldown: 1.2 + Math.random() * 0.8 });
  }

  // 第三节点完成后的红方追击骑手：从侧后方或后方公路追来
  spawnPursuitRiders(player, count = 2) {
    if (!player) return 0;
    count = this._scaleCount(count);
    const px = player.pos.x, pz = player.pos.z;
    const bx = Math.sin(player.yaw), bz = Math.cos(player.yaw);
    let pool = this._cellsAround(px, pz, 48, 100, null, 0).filter((c) => {
      const dx = c.x - px, dz = c.z - pz;
      const d = Math.hypot(dx, dz) || 1;
      return (dx * bx + dz * bz) / d > -0.25;
    });
    if (pool.length < count) pool = this._cellsAround(px, pz, 45, 105, null, 0);
    const cells = this._pickSpread(pool, count);
    let spawned = 0;
    for (const c of cells) {
      if (this.hostiles.length >= CFG.MAX_HOSTILES) break;
      const h = this._makeHostile('rider', c.x, c.z, { ambient: false, aggro: true, cooldown: 0.8 + Math.random() * 0.8 });
      if (h) spawned++;
    }
    return spawned;
  }

  // 终局装甲指挥车：优先出现在玩家 48–96m 外、能看见玩家的主干道/空地
  spawnCommandVehicle(player) {
    if (!player) return null;
    if (this.hostiles.some((z) => z.kind === 'command' && z.state !== 'dead')) return null;
    if (this.hostiles.length >= CFG.MAX_HOSTILES + 1) return null;
    const px = player.pos.x, pz = player.pos.z;
    let pool = this._cellsAround(px, pz, 48, 96, null, 0).filter((c) => {
      const d = Math.hypot(c.x - px, c.z - pz);
      return d >= 48 && d <= 96
        && hasLineOfSight(c.x, 1.7, c.z, px, player.pos.y + 1.0, pz);
    });
    if (!pool.length) pool = this._cellsAround(px, pz, 40, 110, null, 0);
    if (!pool.length) pool = this.walkableCells;
    if (!pool.length) return null;
    const c = pool[Math.floor(Math.random() * pool.length)];
    return this._makeHostile('command', c.x, c.z, { ambient: false, aggro: true, cooldown: 1.8 + Math.random() * 0.8 });
  }

  spawnExtractionWave(playerPos) {
    const want = REINFORCEMENTS.extraction.map(([kind, n]) => [kind, this._scaleCount(n)]);
    const total = want.reduce((n, [, c]) => n + c, 0);
    let pool = this._cellsAround(playerPos.x, playerPos.z, 34, 120, null, 0);
    if (!pool.length) pool = this._cellsAround(playerPos.x, playerPos.z, 22, 150, null, 0);
    const cells = this._pickSpread(pool, total);
    let spawned = 0;
    let idx = 0;
    for (const [kind, n] of want) {
      for (let j = 0; j < n; j++) {
        if (idx >= cells.length) break;
        if (this.hostiles.length >= CFG.MAX_HOSTILES) break;
        const c = cells[idx++];
        const h = this._makeHostile(kind, c.x, c.z, { ambient: false, aggro: true, cooldown: 0.5 + Math.random() });
        if (h) spawned++;
      }
    }
    return spawned;
  }

  // 开局巡逻：出生在前方 28–46m 的步枪手，带首发冷却
  spawnStarterPatrol(player, count) {
    count = this._scaleCount(count == null ? DEPLOY.starter : count);
    const yaw = player.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const pool = [];
    for (const c of this.walkableCells) {
      const dx = c.x - player.pos.x, dz = c.z - player.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 28 || d > 46) continue;
      if ((dx * fx + dz * fz) / (d || 1) < 0.5) continue;
      pool.push(c);
    }
    if (pool.length < count) {
      for (const c of this.walkableCells) {
        const dx = c.x - player.pos.x, dz = c.z - player.pos.z;
        const d = Math.hypot(dx, dz);
        if (d >= 28 && d <= 48) pool.push(c);
      }
    }
    let spawned = 0;
    for (const c of this._pickSpread(pool, count)) {
      if (this.hostiles.length >= CFG.MAX_HOSTILES) break;
      const h = this._makeHostile('walker', c.x, c.z, {
        ambient: true, aggro: false, cooldown: 2.2 + Math.random() * 1.2,
        patrolR: CFG.FIELD_PATROL_R, leashR: CFG.FIELD_LEASH_R,
      });
      if (h) spawned++;
    }
    return spawned;
  }

  // ---------------- 开局部署（V1.40：之后不再刷兵） ----------------
  // 全部红方在开局一次性就位：分散巡逻队 + 校门巡逻队 + 三处节点驻军（含狙击手）
  // + 停在固定车位的追击骑手与装甲指挥车。节点触发 / 撤离阶段只拉响警报、唤醒待命单位。
  deployAll(playerPos, opts = {}) {
    const player = opts.player || (playerPos ? { pos: playerPos, yaw: 0 } : null);
    this.spawnDistributedAmbient(this._scaleCount(DEPLOY.field), playerPos);
    if (player) this.spawnStarterPatrol(player, DEPLOY.starter);
    for (const def of NODES) this.spawnGarrison(def, playerPos);
    this.spawnReserve('rider', POSTS.riders, this._scaleCount(DEPLOY.riders));
    this.spawnReserve('command', POSTS.command, 1);
    return this.hostiles.length;
  }

  // 路线带判定：点到「校门—节点」「节点—节点」各线段的距离 < 70m，且离每个节点 ≥ 50m
  _routeCorridor() {
    const segs = [];
    for (const n of NODES) segs.push([GATE.x, GATE.z, n.x, n.z]);
    for (let i = 0; i < NODES.length; i++) {
      for (let j = i + 1; j < NODES.length; j++) segs.push([NODES[i].x, NODES[i].z, NODES[j].x, NODES[j].z]);
    }
    return (c) => {
      for (const n of NODES) if (Math.hypot(c.x - n.x, c.z - n.z) < 50) return false;
      for (const [ax, az, bx, bz] of segs) {
        const dx = bx - ax, dz = bz - az;
        const l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((c.x - ax) * dx + (c.z - az) * dz) / l2));
        if (Math.hypot(c.x - (ax + dx * t), c.z - (az + dz * t)) < 70) return true;
      }
      return false;
    };
  }

  // 节点驻军：开局就守在应急电源周围 14–38m，各自在岗位附近游走
  spawnGarrison(node, playerPos) {
    const table = (GARRISONS[node.id] || GARRISONS.west).map(([kind, n]) => [kind, this._scaleCount(n)]);
    const total = table.reduce((sum, [, n]) => sum + n, 0);
    const cells = this._pickSpread(this._cellsAround(node.x, node.z, 14, 38, playerPos, 30), total);
    let idx = 0, spawned = 0;
    for (const [kind, want] of table) {
      for (let n = 0; n < want; n++) {
        if (idx >= cells.length) break;
        const c = cells[idx++];
        const h = this._makeHostile(kind, c.x, c.z, {
          ambient: true, aggro: false, cooldown: 1.2 + Math.random(),
          patrolR: CFG.GARRISON_PATROL_R, leashR: CFG.GARRISON_LEASH_R, zone: node.id,
        });
        if (h) spawned++;
      }
    }
    const snipers = Math.max(1, Number(node.snipers) || 1);
    for (let i = 0; i < snipers; i++) this.spawnGarrisonSniper(node, i, snipers);
    return spawned;
  }

  // 驻军狙击手：开局就占据能俯瞰节点的位置（距节点 18–48m），原地守卫
  spawnGarrisonSniper(node, index, total) {
    const clearOfUnits = (c) => this.hostiles.every((h) => Math.hypot(h.pos.x - c.x, h.pos.z - c.z) > 7);
    let pool = this._cellsAround(node.x, node.z, 18, 48).filter((c) => (
      hasLineOfSight(c.x, 1.6, c.z, node.x, 1.2, node.z) && clearOfUnits(c)
    ));
    if (!pool.length) pool = this._cellsAround(node.x, node.z, 14, 52).filter(clearOfUnits);
    if (!pool.length) pool = this._cellsAround(node.x, node.z, 14, 52);
    if (!pool.length) return null;
    const cells = this._pickSpread(pool, Math.max(1, total));
    const c = cells[Math.min(index, cells.length - 1)];
    return this._makeHostile('sniper', c.x, c.z, {
      ambient: true, aggro: false, cooldown: 2.5, patrolR: 0, leashR: CFG.GARRISON_LEASH_R, zone: node.id,
    });
  }

  // 待命单位：开局就停在固定车位，进入相应阶段后由 activate() 唤醒
  spawnReserve(kind, post, count) {
    let spawned = 0;
    const cells = this._pickSpread(this._cellsAround(post.x, post.z, 0, 26), Math.max(1, count));
    for (let i = 0; i < count; i++) {
      const c = cells[Math.min(i, cells.length - 1)] || post;
      const h = this._makeHostile(kind, c.x, c.z, { ambient: false, aggro: false, dormant: true, cooldown: 2.2 });
      if (h) spawned++;
    }
    return spawned;
  }

  activate(kind) {
    let n = 0;
    for (const z of this.hostiles) {
      if (z.kind !== kind || z.state !== 'dormant') continue;
      z.state = 'chase';
      z.aggro = true;
      z.aggroAt = this.time - 5;
      z.cooldown = 1.4;
      n++;
    }
    return n;
  }

  activateRiders(count = Infinity) {
    let n = 0;
    for (const z of this.hostiles) {
      if (z.kind !== 'rider' || z.state !== 'dormant' || n >= count) continue;
      z.state = 'chase';
      z.aggro = true;
      z.aggroAt = this.time - 5;
      z.cooldown = 1.6;
      n++;
    }
    return n;
  }

  // 警报：让某一点周围的守军进入战斗（代替原来在玩家附近现场刷兵）
  alertArea(x, z, radius) {
    let n = 0;
    for (const h of this.hostiles) {
      if (h.state === 'dead' || h.state === 'dormant' || h.aggro) continue;
      if (Math.hypot(h.pos.x - x, h.pos.z - z) <= radius) {
        h.aggro = true;
        h.state = 'chase';
        h.aggroAt = this.time;
        n++;
      }
    }
    return n;
  }

  // ---------------- 区域巡逻 ----------------
  _aggro(z, player) {
    z.aggro = true;
    z.state = 'chase';
    z.aggroAt = this.time;
    z.patrolTarget = null;
    z.lostTimer = 0;
    this._setAnim(z, 'aim_run');
    this._sound('growl', z, player);
  }

  // 未发现玩家时：在岗位周围选点走动，到达后停留片刻再选下一点
  _patrolUpdate(z, dt) {
    if (z.patrolWait > 0) {
      z.patrolWait -= dt;
      this._setAnim(z, 'ready_idle');
      return;
    }
    if (!z.patrolTarget) {
      const t = this._pickPatrolTarget(z);
      if (!t) { z.patrolWait = 1.2 + Math.random(); return; }
      z.patrolTarget = t;
    }
    if (this._walkTo(z, z.patrolTarget.x, z.patrolTarget.z, CFG.PATROL_SPEED, dt)) {
      z.patrolTarget = null;
      z.patrolWait = 1.4 + Math.random() * 2.8;
      this._setAnim(z, 'ready_idle');
    } else {
      this._setAnim(z, 'ready_run');
    }
  }

  _pickPatrolTarget(z) {
    if (!z.patrolCells || !z.patrolCells.length) {
      z.patrolCells = this._cellsAround(z.home.x, z.home.z, 3, Math.max(8, z.patrolR));
    }
    const cells = z.patrolCells;
    for (let tries = 0; tries < 8; tries++) {
      const c = cells[Math.floor(Math.random() * cells.length)];
      const d = Math.hypot(c.x - z.pos.x, c.z - z.pos.z);
      if (d < 7 || d > z.patrolR * 2.2) continue;
      if (this._pathClear(z.pos.x, z.pos.z, c.x, c.z)) return c;
    }
    return null;
  }

  _pathClear(x0, z0, x1, z1) {
    const d = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.ceil(d / 2));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (!isGroundWalkable(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)) return false;
    }
    return true;
  }

  // 直线走向目标点；前方不可走时沿固定一侧贴墙绕行。返回 true 表示已到达（或走不通，放弃该目标）
  _walkTo(z, tx, tz, speed, dt) {
    const dx = tx - z.pos.x, dz = tz - z.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.8) return true;
    let mx = dx / d, mz = dz / d;
    const look = Math.min(2.2, d);
    if (!isGroundWalkable(z.pos.x + mx * look, z.pos.z + mz * look)) {
      if (!z.detourSide) z.detourSide = Math.random() < 0.5 ? -1 : 1;
      const base = Math.atan2(mx, mz);
      let ok = false;
      for (const a of [0.7, 1.2, 1.75]) {
        const ang = base + z.detourSide * a;
        const cx = Math.sin(ang), cz = Math.cos(ang);
        if (isGroundWalkable(z.pos.x + cx * look, z.pos.z + cz * look)) { mx = cx; mz = cz; ok = true; break; }
      }
      if (!ok) { z.detourSide = -z.detourSide || 1; return true; }
    } else {
      z.detourSide = 0;
    }
    const bx = z.pos.x, bz = z.pos.z;
    this._moveGround(z, mx, mz, speed, dt);
    const moved = Math.hypot(z.pos.x - bx, z.pos.z - bz);
    z.stuckTimer = moved < 0.004 ? (z.stuckTimer || 0) + dt : 0;
    if (z.stuckTimer > 1.2) { z.stuckTimer = 0; z.detourSide = -(z.detourSide || 1); return true; }
    return false;
  }

  // 是否已离开自己的防区：有追击半径的单位离岗位太远，或长时间看不到玩家且距离较远
  _leftZone(z, dist, los, dt) {
    if (!z.leashR) return false;
    if (z.kind === 'sniper') return dist > 150; // 狙击手守在制高点，玩家走远才解除警戒
    if (Math.hypot(z.pos.x - z.home.x, z.pos.z - z.home.z) > z.leashR) return true;
    if (!los && dist > z.stat.range * 1.6) {
      z.lostTimer = (z.lostTimer || 0) + dt;
      return z.lostTimer > 4;
    }
    z.lostTimer = 0;
    return false;
  }

  emitNoise(pos, radius) {
    for (const z of this.hostiles) {
      if (z.state === 'dead' || z.state === 'dormant' || z.aggro) continue;
      if (Math.hypot(z.pos.x - pos.x, z.pos.z - pos.z) <= radius) {
        z.aggro = true;
        z.state = 'chase';
        z.aggroAt = this.time;
      }
    }
  }

  // ---------------- combat ----------------
  _panVolume(x, z, player) {
    const dx = x - player.pos.x, dz = z - player.pos.z;
    const dist = Math.hypot(dx, dz) || 1;
    const rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
    const pan = clamp((dx * rx + dz * rz) / dist, -1, 1);
    return { pan, volume: 0.3 * clamp(1 - dist / 80, 0.06, 1) };
  }

  _sound(name, z, player) {
    if (!this.audio || !this.audio[name]) return;
    const { pan, volume } = this._panVolume(z.pos.x, z.pos.z, player);
    try { this.audio[name](pan, volume); } catch (err) { /* ignore */ }
  }

  _face(z, x, zz) {
    const dx = x - z.pos.x, dz = zz - z.pos.z;
    if (Math.hypot(dx, dz) > 0.05) z.yaw = Math.atan2(-dx, -dz);
  }

  _moveRiderStep(z, mx, mz, speed, dt) {
    const step = clamp(speed, 0, 18) * dt;
    const nx = z.pos.x + mx * step;
    if (isGroundWalkable(nx, z.pos.z)) z.pos.x = nx;
    const nz = z.pos.z + mz * step;
    if (isGroundWalkable(z.pos.x, nz)) z.pos.z = nz;
  }

  // 骑手始终在动：远距离流场追赶，进入视距后侧向绕行并保持 18–34m 射击距离
  _riderMove(z, dt, player, dist, los, facePlayer = false) {
    const dx = player.pos.x - z.pos.x, dz = player.pos.z - z.pos.z;
    const dd = Math.max(0.001, dist);
    const tx = dx / dd, tz = dz / dd;
    let mx = tx, mz = tz;
    let speed = z.speed;
    if (!los || dist > 46) {
      const dir = this._flowDirection(z.pos.x, z.pos.z);
      if (dir) { mx = dir.x; mz = dir.z; }
    } else {
      const side = z.id % 2 ? 1 : -1;
      const radial = dist > 34 ? 0.9 : dist < 17 ? -1.1 : 0;
      mx = -tz * side + tx * radial;
      mz = tx * side + tz * radial;
      if (dist < 13) {
        mx = -tz * side - tx * 0.2;
        mz = tx * side - tz * 0.2;
        speed *= 0.7;
      }
    }
    const len = Math.hypot(mx, mz) || 1;
    mx /= len; mz /= len;
    const beforeX = z.pos.x, beforeZ = z.pos.z;
    this._moveRiderStep(z, mx, mz, speed, dt);
    if (Math.hypot(z.pos.x - beforeX, z.pos.z - beforeZ) < 0.004) {
      const dir = this._flowDirection(z.pos.x, z.pos.z);
      if (dir) this._moveRiderStep(z, dir.x, dir.z, speed, dt);
    }
    if (facePlayer) this._face(z, player.pos.x, player.pos.z);
    else z.yaw = Math.atan2(-mx, -mz);
  }

  // 装甲指挥车：远距离流场接近，中距离绕行保持 24–52m，三连发炮击
  _commandUpdate(z, dt, player, dist, los, canAct) {
    if (!canAct) {
      z.burstLeft = 0;
      return;
    }
    const dx = player.pos.x - z.pos.x, dz = player.pos.z - z.pos.z;
    const dd = Math.max(0.001, dist);
    const tx = dx / dd, tz = dz / dd;
    const targetYaw = Math.atan2(-dx, -dz);
    let mx = tx, mz = tz;
    let speed = z.speed;
    if (!los || dist > 88) {
      const dir = this._flowDirection(z.pos.x, z.pos.z);
      if (dir) { mx = dir.x; mz = dir.z; }
      speed = z.speed * 1.25;
    } else {
      const side = z.id % 2 ? 1 : -1;
      const radial = dist > 52 ? 0.9 : dist < 24 ? -1.1 : 0;
      mx = -tz * side + tx * radial;
      mz = tx * side + tz * radial;
      if (dist < 16) {
        mx = -tz * side - tx * 0.3;
        mz = tx * side - tz * 0.3;
        speed *= 1.2;
      }
    }
    const len = Math.hypot(mx, mz) || 1;
    mx /= len; mz /= len;
    const beforeX = z.pos.x, beforeZ = z.pos.z;
    this._moveRiderStep(z, mx, mz, speed, dt);
    if (Math.hypot(z.pos.x - beforeX, z.pos.z - beforeZ) < 0.004) {
      const dir = this._flowDirection(z.pos.x, z.pos.z);
      if (dir) this._moveRiderStep(z, dir.x, dir.z, speed, dt);
    }
    // 车体朝着行进方向，炮塔独立追踪玩家（不再是整车原地转向）。
    const movedX = z.pos.x - beforeX, movedZ = z.pos.z - beforeZ;
    if (Math.hypot(movedX, movedZ) > 0.002) z.yaw = Math.atan2(-movedX, -movedZ);
    else z.yaw = Math.atan2(-mx, -mz);
    z.turretYaw = Math.atan2(Math.sin(targetYaw - z.yaw), Math.cos(targetYaw - z.yaw));
    z.root.position.copy(z.pos);
    z.root.rotation.y = z.yaw;
    if (z.gfx.turret) z.gfx.turret.rotation.y = z.turretYaw;
    z.root.updateMatrixWorld(true);

    if (!los || dist > z.stat.range + 8) {
      if (z.burstLeft > 0) { z.burstLeft = 0; z.shotTimer = 0; }
      return;
    }
    if (z.burstLeft > 0) {
      z.shotTimer -= dt;
      if (z.shotTimer <= 0) {
        this._fireAtPlayer(z, player, dist);
        z.burstLeft--;
        z.shotTimer = z.stat.shotInterval;
        if (z.burstLeft <= 0) z.cooldown = Math.max(z.cooldown, z.stat.cooldown);
      }
    } else if (z.cooldown <= 0) {
      z.burstLeft = z.stat.burst;
      z.shotTimer = z.stat.aimTime;
      z.cooldown = z.stat.cooldown + z.stat.aimTime + z.stat.shotInterval * z.stat.burst;
    }
  }

  _flankMove(z, dt, player, dist, dx, dz, los) {
    if (!los || dist >= 70) {
      const dir = this._flowDirection(z.pos.x, z.pos.z);
      if (dir) {
        this._moveGround(z, dir.x, dir.z, z.speed, dt);
        return;
      }
    }
    const dd = Math.max(0.001, dist);
    const tx = dx / dd, tz = dz / dd;
    const radial = dist > 30 ? 0.75 : dist < 15 ? -0.8 : 0.15;
    const side = z.flankSide || 1;
    let mx = -tz * side + tx * radial;
    let mz = tx * side + tz * radial;
    const len = Math.hypot(mx, mz) || 1;
    mx /= len; mz /= len;
    const beforeX = z.pos.x, beforeZ = z.pos.z;
    this._moveGround(z, mx, mz, z.speed, dt);
    if (Math.hypot(z.pos.x - beforeX, z.pos.z - beforeZ) < 0.004) {
      const dir = this._flowDirection(z.pos.x, z.pos.z);
      if (dir) this._moveGround(z, dir.x, dir.z, z.speed, dt);
    }
  }

  /**
   * 普通佣兵的边打边动：与玩家保持距离的同时缓慢侧移/推进，
   * 不会像靶子一样站桩。骑手和指挥车保持各自专属移动逻辑。
   */
  _infantryMove(z, dt, player, dist, dx, dz, los) {
    if (!los || z.kind === 'rider' || z.kind === 'command') return false;
    const dd = Math.max(0.001, dist);
    const tx = dx / dd, tz = dz / dd;
    const range = z.stat.range || 40;
    const radial = dist > range * 0.72 ? 0.8 : dist < range * 0.34 ? -0.75 : 0.12;
    let side = Math.sin(this.time * 0.72 + z.id * 2.1);
    if (Math.abs(side) < 0.22) side = z.id % 2 ? 0.22 : -0.22;
    let mx = -tz * side + tx * radial;
    let mz = tx * side + tz * radial;
    const len = Math.hypot(mx, mz) || 1;
    mx /= len; mz /= len;
    const factor = z.kind === 'runner' ? 0.86 : z.kind === 'elite' ? 0.55 : z.kind === 'sniper' ? 0.36 : 0.68;
    const speed = Math.max(1.15, z.speed * factor);
    const beforeX = z.pos.x, beforeZ = z.pos.z;
    this._moveGround(z, mx, mz, speed, dt);
    if (Math.hypot(z.pos.x - beforeX, z.pos.z - beforeZ) < 0.002) {
      const dir = this._flowDirection(z.pos.x, z.pos.z);
      if (dir) this._moveGround(z, dir.x, dir.z, speed, dt);
    }
    // 移动后重新面向玩家，保证瞄准与开火方向正确。
    this._face(z, player.pos.x, player.pos.z);
    this._setAnim(z, 'aim_run');
    return true;
  }

  // 一名佣兵开火时，让附近的步枪手/突击手横向换位；重装兵压制时可带动两人。
  _orderSquadFlank(shooter, player) {
    if (!shooter || shooter.kind === 'rider' || shooter.kind === 'sniper') return;
    const maxOrder = shooter.kind === 'elite' ? 2 : 1;
    let ordered = 0;
    for (const other of this.hostiles) {
      if (ordered >= maxOrder) break;
      if (other === shooter || other.state !== 'chase') continue;
      if (other.kind !== 'walker' && other.kind !== 'runner') continue;
      if (other.flankTimer > 0 || other.tacticCooldown > 0) continue;
      const d = Math.hypot(other.pos.x - shooter.pos.x, other.pos.z - shooter.pos.z);
      if (d > 28) continue;
      other.flankTimer = shooter.kind === 'elite' ? 2.5 : 1.7;
      other.flankSide = other.id % 2 ? 1 : -1;
      other.tacticCooldown = 5.5;
      ordered++;
    }
  }

  _beginSniperRedeploy(z) {
    if (!z || z.kind !== 'sniper' || z.state === 'dead') return;
    if (z.redeployTimer > 0 || z.redeployCooldown > 0) return;
    z.redeployTimer = 1.55;
    z.redeployCooldown = 6.0;
    z.redeploySide = z.id % 2 ? 1 : -1;
    z.state = 'chase';
    z.cooldown = Math.max(z.cooldown, 1.8);
    z.burstLeft = 0;
    if (z.sniperLaser) z.sniperLaser.line.visible = false;
    this._setAnim(z, 'aim_run');
  }

  // 玩家准星持续对准狙击手时调用，让其转移阵地
  alertSniperAim(z) {
    this._beginSniperRedeploy(z);
  }

  _fireAtPlayer(z, player, dist) {
    const gfx = z.gfx;
    let origin;
    if (gfx.muzzle) {
      z.root.updateMatrixWorld(true);
      origin = gfx.muzzle.getWorldPosition(_v).clone();
    } else {
      origin = new THREE.Vector3(z.pos.x, 1.45 * z.scale, z.pos.z);
    }
    const speed = Math.hypot(player.vel.x, player.vel.z);
    // 提前量：按距离估算弹丸飞行时间，向玩家运动方向提前瞄准
    const lead = clamp(dist / 160, 0.025, 0.3) * (z.kind === 'sniper' ? 0.8 : 0.5);
    _target.set(
      player.pos.x + player.vel.x * lead,
      player.pos.y + 0.8,
      player.pos.z + player.vel.z * lead
    );
    // V1.0：提高基础命中率、放缓距离/速度惩罚，骑手必须靠走位而不是靠敌人打不中
    let chance = z.stat.accuracy - dist * 0.0045 - speed * 0.013
      + (this.difficulty.accuracyAdd || 0) - (this.weatherPenalty || 0);
    // 刚发现玩家的 1.5 秒内命中率较低（从 40% 逐渐升到 100%），给玩家留出反应时间
    chance *= clamp((this.time - (z.aggroAt || 0)) / 1.5, 0.4, 1);
    chance = clamp(chance, 0.06, 0.72);
    const hit = Math.random() < chance;
    this.fx.muzzle(origin, 0xff9b45);
    if (hit) {
      _miss.copy(_target);
      this.fx.tracer(origin, _miss, 0xff6a3a, 0.8);
      if (this.onHit) this.onHit(z, z.stat.damage * (this.difficulty.damageMul || 1), _miss.clone());
    } else {
      const dx = _target.x - origin.x, dz = _target.z - origin.z;
      const len = Math.hypot(dx, dz) || 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      const off = 1.2 + Math.random() * 1.9;
      _miss.set(
        _target.x - (dz / len) * off * side,
        _target.y + (Math.random() - 0.5) * 1.2,
        _target.z + (dx / len) * off * side
      );
      this.fx.tracer(origin, _miss, 0xff6a3a, 0.7);
      // 擦弹：落点贴着玩家掠过时触发破空脆响与受击方向提示
      const missDist = Math.hypot(off, _miss.y - _target.y);
      if (missDist <= CFG.NEAR_MISS_DIST && this.onNearMiss) {
        const pv = this._panVolume(z.pos.x, z.pos.z, player);
        this.onNearMiss(z, { dist: missDist, x: _miss.x, z: _miss.z, pan: pv.pan, volume: pv.volume });
      }
    }
    if (z.kind === 'command' && this.audio && this.audio.commandShot) {
      const pv = this._panVolume(z.pos.x, z.pos.z, player);
      this.audio.commandShot(pv.pan, pv.volume);
    } else {
      this._sound('enemyShoot', z, player);
    }
    if (gfx.gun) {
      gfx.gun.position.z = gfx.gun.userData.baseZ ?? (gfx.gun.userData.baseZ = gfx.gun.position.z);
      gfx.gun.position.z = (gfx.gun.userData.baseZ || 0.45) + 0.03;
    }
    z.recoil = (z.recoil || 0) + 1;
  }

  _updateSniperLaser(z, player) {
    const laser = z.sniperLaser;
    if (!laser) return;
    const aiming = z.state === 'aim' && z.timer > 0 && z.timer < z.stat.aimTime * 0.72;
    if (!aiming) {
      laser.line.visible = false;
      return;
    }
    z.root.updateMatrixWorld(true);
    let origin = _v;
    if (z.gfx && z.gfx.muzzle) z.gfx.muzzle.getWorldPosition(origin);
    else origin.set(z.pos.x, 1.45 * z.scale, z.pos.z);
    const pos = laser.geo.attributes.position;
    pos.setXYZ(0, origin.x, origin.y, origin.z);
    pos.setXYZ(1, player.pos.x, player.pos.y + 0.85, player.pos.z);
    pos.needsUpdate = true;
    laser.mat.opacity = 0.45 + 0.25 * (0.5 + 0.5 * Math.sin(this.time * 28));
    laser.line.visible = true;
  }

  _disposeSniperLaser(z) {
    if (!z.sniperLaser) return;
    this.scene.remove(z.sniperLaser.line);
    z.sniperLaser.geo.dispose();
    z.sniperLaser.mat.dispose();
    z.sniperLaser = null;
  }

  // 对佣兵造成伤害；返回是否击杀。info.source: 'rifle' | 'missile'
  damage(h, amount, info = {}) {
    if (!h || h.state === 'dead' || h.state === 'dormant') return false;
    h.hp -= amount;
    if (h.hp <= 0) {
      h.state = 'dead';
      h.alive = false;
      h.deadTimer = 1.7;
      h.cooldown = 0;
      h.burstLeft = 0;
      h.flinch = 0;
      if (h.sniperLaser) h.sniperLaser.line.visible = false;
      if (h.gfx && h.gfx.visual) h.gfx.visual.rotation.x = 0;
      this._setFlash(h, 0);
      this._setAnim(h, 'death', true);
      if (this.audio && this.audio.enemyDown) this.audio.enemyDown(0, 0.16);
      // 没有 death 动画片段（程序化模型）时，用后倒 + 落地回弹代替原地消失
      h.proceduralDeath = !(h.actions && h.actions.death);
      h.deadT = 0;
      h.visBaseY = h.gfx && h.gfx.visual ? h.gfx.visual.position.y : 0;
      if (this.onKill) this.onKill(h, { source: info.source || 'rifle', headshot: !!info.headshot });
      return true;
    }
    h.hitFlash = 0.09;
    h.punch = 1;
    // 区域巡逻的守军被远距离射击时不会无动于衷：本人与 30m 内的同伴立即警戒
    if (!h.aggro && h.leashR) this.alertArea(h.pos.x, h.pos.z, 30);
    // 受击后仰：叠加冲量（爆头更大），并沿面朝反方向被顶退一小步
    h.flinch = Math.min(1.4, (h.flinch || 0) + (info.headshot ? 1.15 : 0.8));
    if (info.source !== 'missile') {
      const kb = (info.headshot ? 0.24 : 0.12) * (h.kind === 'elite' ? 0.45 : 1);
      const nx = h.pos.x + Math.sin(h.yaw) * kb, nz = h.pos.z + Math.cos(h.yaw) * kb;
      if (isGroundWalkable(nx, nz)) { h.pos.x = nx; h.pos.z = nz; }
    }
    if (h.kind === 'sniper') this._beginSniperRedeploy(h);
    return false;
  }

  // 摩托撞击：低速不触发；命中后沿撞击方向抛飞 1.15–2.2m，落地侧翻后躺倒。
  // 人形佣兵直接击杀（含骑手），指挥车留给火力/火箭。
  ram(h, speed, player) {
    if (!h || h.state === 'dead' || h.state === 'dormant' || h.kind === 'command') return false;
    if (!player) return false;
    const sp = Math.max(1, Math.abs(speed || 0));
    const pvx = player.vel ? player.vel.x : 0;
    const pvz = player.vel ? player.vel.z : 0;
    const pvLen = Math.hypot(pvx, pvz);
    let ax = h.pos.x - player.pos.x;
    let az = h.pos.z - player.pos.z;
    let al = Math.hypot(ax, az);
    if (al < 0.01) {
      if (pvLen > 0.01) { ax = pvx / pvLen; az = pvz / pvLen; }
      else { ax = -Math.sin(player.yaw || 0); az = -Math.cos(player.yaw || 0); }
      al = 1;
    }
    ax /= al; az /= al;
    // 以「从车身向外」为主，叠加一点车速方向，保证擦碰时也自然飞向车外
    let dx = ax * 0.65, dz = az * 0.65;
    if (pvLen > 0.01) { dx += (pvx / pvLen) * 0.35; dz += (pvz / pvLen) * 0.35; }
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl; dz /= dl;
    const launch = clamp(CFG.RAM_LAUNCH_MIN + sp * 0.055, CFG.RAM_LAUNCH_MIN, CFG.RAM_LAUNCH_MAX);
    const height = clamp(0.35 + sp * 0.022, 0.45, 0.95);
    const startX = h.pos.x, startZ = h.pos.z, yaw = h.yaw;
    // 先走正常击杀/计分回调，再覆盖成撞飞轨迹
    this.damage(h, h.hp + 100, { source: 'ram' });
    if (h.state !== 'dead') return false;
    h.proceduralDeath = true;
    h.deadTimer = 2.7;
    h.ram = {
      t: 0,
      dur: 0.48 + launch * 0.12,
      dist: launch,
      height,
      startX, startZ, yaw, dirX: dx, dirZ: dz,
      spin: (Math.random() < 0.5 ? -1 : 1) * (0.7 + Math.min(1.3, sp / 12)),
    };
    h.visBaseY = h.gfx && h.gfx.visual ? h.gfx.visual.position.y : 0;
    if (h.gfx && h.gfx.shadow) h.gfx.shadow.visible = false;
    return true;
  }

  _updateRammed(z, dt) {
    const r = z.ram;
    if (!r) return;
    r.t += dt;
    const k = clamp(r.t / r.dur, 0, 1);
    const ease = 1 - Math.pow(1 - k, 2.2);
    const vis = z.gfx && z.gfx.visual;
    z.pos.x = r.startX + r.dirX * r.dist * ease;
    z.pos.z = r.startZ + r.dirZ * r.dist * ease;
    z.pos.y = 0;
    let y = 0;
    if (k < 1) {
      // 飞行段：先快后慢的抛物线，最高约 0.45–0.95m
      y = r.height * Math.sin(Math.PI * Math.pow(k, 0.82));
    } else {
      const lt = r.t - r.dur;
      if (lt < 0.26) y = Math.sin((lt / 0.26) * Math.PI) * 0.07;
    }
    if (z.deadTimer < 0.35) y -= (0.35 - z.deadTimer) * 1.05;
    if (z.root) z.root.position.set(z.pos.x, y, z.pos.z);
    z.root.rotation.y = r.yaw;
    if (vis) {
      const lie = Math.PI * 0.48;
      const landT = r.t - r.dur;
      const bounce = landT > 0 ? Math.sin(Math.min(1, landT / 0.26) * Math.PI) * 0.06 : 0;
      vis.rotation.x = ease * lie - bounce;
      vis.rotation.z = r.spin * Math.sin(Math.min(1, k) * Math.PI) * 0.38;
      vis.position.y = (z.visBaseY || 0) - ease * 0.1;
    }
  }

  stun(h, seconds = CFG.STUN_TIME, fromX = null, fromZ = null) {
    if (!h || h.state === 'dead' || h.state === 'dormant') return;
    if (h.sniperLaser) h.sniperLaser.line.visible = false;
    h.state = 'stagger';
    h.timer = seconds;
    h.burstLeft = 0;
    h.cooldown = Math.max(h.cooldown, 1.0);
    this._setAnim(h, 'aim_idle');
    if (fromX !== null) {
      const dx = h.pos.x - fromX, dz = h.pos.z - fromZ;
      const len = Math.hypot(dx, dz) || 1;
      const nx = h.pos.x + (dx / len), nz = h.pos.z + (dz / len);
      if (isGroundWalkable(nx, nz)) { h.pos.x = nx; h.pos.z = nz; }
    }
  }

  // 受击闪红：直接改个体克隆材质的 emissive；on=false 时恢复原值
  _setFlash(h, on) {
    const mats = h.gfx && h.gfx.flashMats;
    if (!mats) return;
    for (const ref of mats) {
      if (on) { ref.m.emissive.setHex(0xff2a1a); ref.m.emissiveIntensity = 0.9; }
      else { ref.m.emissive.setHex(ref.color); ref.m.emissiveIntensity = ref.intensity; }
    }
  }

  // ---------------- update ----------------
  update(dt, player, active = true) {
    this.time += dt;
    if (this.ceasefire) {
      // 开局外场引导：红方照常在各自区域巡逻，但不发现玩家、不开火，等玩家穿过正门后再恢复。
      this.dangerLevel = 0;
      this.dangerCount = 0;
      for (const z of this.hostiles) {
        if (z.mixer) z.mixer.update(dt);
        if (z.state === 'idle' && z.patrolR > 0) this._patrolUpdate(z, dt);
        z.root.position.copy(z.pos);
        z.root.rotation.y = z.yaw;
      }
      return;
    }
    this.flowTimer -= dt;
    if (this.flowTimer <= 0) {
      this.flowTimer = 0.28;
      this._computeFlow(player.pos.x, player.pos.z);
    }
    let danger = 0;
    let dangerCount = 0;

    for (let i = this.hostiles.length - 1; i >= 0; i--) {
      const z = this.hostiles[i];
      if (z.mixer) {
        z.mixer.timeScale = z.state === 'idle' && z.patrolTarget ? 0.8 : 1;
        z.mixer.update(dt);
      }

      if (z.state === 'dead') {
        if (z.sniperLaser) z.sniperLaser.line.visible = false;
        z.deadTimer -= dt;
        if (z.ram) {
          this._updateRammed(z, dt);
        } else if (z.proceduralDeath) {
          // 后倒：0–0.45s 倒地（带一点回弹），最后 0.35s 下沉入地后移除
          const vis = z.gfx && z.gfx.visual;
          z.deadT = (z.deadT || 0) + dt;
          const k = Math.min(1, z.deadT / 0.45);
          const ease = 1 - Math.pow(1 - k, 3);
          const bounce = k >= 1 ? Math.sin(Math.min(1, (z.deadT - 0.45) / 0.25) * Math.PI) * 0.06 : 0;
          if (vis) vis.rotation.x = ease * (Math.PI * 0.46) - bounce;
          if (vis) vis.position.y = (z.visBaseY || 0) - ease * 0.1;
          if (z.deadTimer < 0.35 && z.root) {
            z.root.position.y = z.pos.y - (0.35 - z.deadTimer) * 0.9;
          }
        }
        if (z.deadTimer <= 0) {
          this._disposeSniperLaser(z);
          this.scene.remove(z.root);
          this.hostiles.splice(i, 1);
        }
        continue;
      }

      // 受击闪红 / 受击缩放脉冲（放在状态分支之前，硬直期间也能正常消退）
      const flashing = z.hitFlash > 0;
      if (flashing !== !!z.flashOn) { z.flashOn = flashing; this._setFlash(z, flashing); }
      if (z.punch > 0) z.punch = Math.max(0, z.punch - dt * 9);
      const punchScale = z.stat.scale * (1 + z.punch * 0.045);
      if (Math.abs(z.root.scale.x - punchScale) > 1e-4) z.root.scale.setScalar(punchScale);
      // 受击后仰：躯干绕 X 轴向后仰（visual 已绕 Y 旋转 π，正 X 旋转即向后倒）
      if (z.flinch > 0) z.flinch = Math.max(0, z.flinch - dt * 5.5);
      const flinchPose = z.flinch > 0 ? z.flinch * 0.26 : 0;
      const vis = z.gfx && z.gfx.visual;
      if (vis && Math.abs(vis.rotation.x - flinchPose) > 1e-4) vis.rotation.x = flinchPose;

      if (z.state === 'stagger') {
        if (z.sniperLaser) z.sniperLaser.line.visible = false;
        z.timer -= dt;
        if (z.timer <= 0) z.state = z.aggro ? 'chase' : 'idle';
        z.root.position.copy(z.pos);
        z.root.rotation.y = z.yaw;
        continue;
      }

      // 待命单位：被唤醒前原地待命
      if (z.state === 'dormant') {
        if (z.kind === 'command') {
          if (z.gfx.radar) z.gfx.radar.rotation.y += dt * 1.35;
          if (z.gfx.beaconMat) z.gfx.beaconMat.emissiveIntensity = 1.8 + 0.9 * Math.sin(this.time * 5.5);
        } else {
          this._setAnim(z, 'aim_idle'); // 骑手：坐在车上的待命姿势
        }
        z.root.position.copy(z.pos);
        z.root.rotation.y = z.yaw;
        continue;
      }

      if (z.hitFlash > 0) z.hitFlash = Math.max(0, z.hitFlash - dt);
      z.cooldown = Math.max(0, z.cooldown - dt);
      if (z.flankTimer > 0) z.flankTimer = Math.max(0, z.flankTimer - dt);
      z.tacticCooldown = Math.max(0, z.tacticCooldown - dt);
      if (z.redeployTimer > 0) z.redeployTimer = Math.max(0, z.redeployTimer - dt);
      z.redeployCooldown = Math.max(0, z.redeployCooldown - dt);

      const dx = player.pos.x - z.pos.x, dz = player.pos.z - z.pos.z;
      const dist = Math.hypot(dx, dz);
      const eyeY = z.pos.y + 1.45 * z.scale;
      const targetY = player.pos.y + 0.85;
      const los = hasLineOfSight(z.pos.x, eyeY, z.pos.z, player.pos.x, targetY, player.pos.z);
      const canAct = active && Math.abs(dx) + Math.abs(dz) > 0.02;

      if (z.redeployTimer > 0) {
        if (z.sniperLaser) z.sniperLaser.line.visible = false;
        if (canAct) {
          const dd = Math.max(0.001, dist);
          const tx = dx / dd, tz = dz / dd;
          const side = z.redeploySide || 1;
          let mx = -tz * side - tx * 0.2;
          let mz = tx * side - tz * 0.2;
          const len = Math.hypot(mx, mz) || 1;
          mx /= len; mz /= len;
          const beforeX = z.pos.x, beforeZ = z.pos.z;
          this._moveGround(z, mx, mz, 4.2, dt);
          if (Math.hypot(z.pos.x - beforeX, z.pos.z - beforeZ) < 0.004) {
            const dir = this._flowDirection(z.pos.x, z.pos.z);
            if (dir) this._moveGround(z, dir.x, dir.z, 4.2, dt);
          }
          this._face(z, player.pos.x, player.pos.z);
        }
        this._setAnim(z, 'aim_run');
        z.root.position.copy(z.pos);
        z.root.rotation.y = z.yaw;
        continue;
      }

      if (z.kind === 'command') {
        this._commandUpdate(z, dt, player, dist, los, canAct);
        z.root.position.copy(z.pos);
        z.root.rotation.y = z.yaw;
        if (z.gfx.turret) {
          z.gfx.turret.rotation.y = z.turretYaw || 0;
          z.recoil = Math.max(0, (z.recoil || 0) - dt * 6.5);
          z.gfx.turret.position.z = -0.15 + Math.min(0.2, (z.recoil || 0) * 0.035);
        }
        if (z.gfx.radar) z.gfx.radar.rotation.y += dt * 1.35;
        if (z.gfx.beaconMat) z.gfx.beaconMat.emissiveIntensity = 1.8 + 0.9 * Math.sin(this.time * 5.5);
        continue;
      }

      if (z.state === 'idle') {
        if (canAct && dist < z.stat.detect) {
          this._aggro(z, player);
        } else if (z.leashR && Math.hypot(z.pos.x - z.home.x, z.pos.z - z.home.z) > z.patrolR + 8) {
          z.state = 'return'; // 被打退到防区外：先走回岗位
        } else if (z.patrolR > 0) {
          this._patrolUpdate(z, dt); // 未发现玩家：在岗位周围游走
        } else {
          this._setAnim(z, 'aim_idle');
        }
      } else if (z.state === 'return') {
        // 玩家已离开防区：走回岗位，途中再次发现玩家则重新接战
        if (canAct && dist < z.stat.detect) {
          this._aggro(z, player);
        } else {
          const arrived = this._walkTo(z, z.home.x, z.home.z, Math.max(1.6, z.speed * 0.62), dt);
          const homeDist = Math.hypot(z.pos.x - z.home.x, z.pos.z - z.home.z);
          if (arrived && homeDist < 6) {
            z.aggro = false;
            z.state = 'idle';
            z.patrolTarget = null;
            z.patrolWait = 0.6 + Math.random() * 1.2;
            this._setAnim(z, 'aim_idle');
          } else {
            this._setAnim(z, 'aim_run');
          }
        }
      } else if (z.state === 'chase') {
        if (this._leftZone(z, dist, los, dt)) {
          z.lostTimer = 0;
          z.state = 'return';
        } else if (canAct && los && dist <= z.stat.range && z.cooldown <= 0 && z.flankTimer <= 0) {
          z.state = 'aim';
          z.timer = z.stat.aimTime;
          z.burstLeft = 0;
          this._face(z, player.pos.x, player.pos.z);
          this._setAnim(z, 'aim_idle');
          this._orderSquadFlank(z, player);
        } else if (canAct) {
          if (z.kind === 'rider') {
            this._riderMove(z, dt, player, dist, los, false);
            this._setAnim(z, 'aim_run');
          } else if (z.flankTimer > 0 && los && dist < 70 && (z.kind === 'walker' || z.kind === 'runner')) {
            this._flankMove(z, dt, player, dist, dx, dz, los);
            this._setAnim(z, 'aim_run');
          } else if (z.leashR && dist > z.stat.range && Math.hypot(z.pos.x - z.home.x, z.pos.z - z.home.z) > z.leashR * 0.9) {
            // 已到防区边界仍够不着玩家：来回横向机动，不站着当靶子
            z.strafeTimer = (z.strafeTimer || 0) - dt;
            if (z.strafeTimer <= 0) { z.strafeTimer = 0.8 + Math.random() * 1.2; z.strafeDir = Math.random() < 0.5 ? -1 : 1; }
            const dd = Math.max(0.001, dist);
            const sx = -(dz / dd) * z.strafeDir, sz = (dx / dd) * z.strafeDir;
            const bx = z.pos.x, bz = z.pos.z;
            this._moveGround(z, sx, sz, z.speed * 0.8, dt);
            if (Math.hypot(z.pos.x - bx, z.pos.z - bz) < 0.004) z.strafeDir = -(z.strafeDir || 1);
            this._face(z, player.pos.x, player.pos.z);
            this._setAnim(z, 'aim_run');
          } else {
            const dir = this._flowDirection(z.pos.x, z.pos.z);
            if (dir) {
            const beforeX = z.pos.x, beforeZ = z.pos.z;
            this._moveGround(z, dir.x, dir.z, z.speed, dt);
            const moved = Math.hypot(z.pos.x - beforeX, z.pos.z - beforeZ);
            if (moved < 0.004) {
              const side = (z.id % 2 ? 1 : -1) * dt * 1.4;
              const sx = z.pos.x - dir.z * side, sz = z.pos.z + dir.x * side;
              if (isGroundWalkable(sx, sz)) { z.pos.x = sx; z.pos.z = sz; }
            }
            this._setAnim(z, 'aim_run');
            } else {
              this._setAnim(z, 'aim_idle');
            }
          }
        }
      } else if (z.state === 'aim') {
        this._face(z, player.pos.x, player.pos.z);
        if (canAct && los) this._infantryMove(z, dt, player, dist, dx, dz, los);
        if (!canAct || !los || dist > z.stat.range * 1.35) {
          z.state = 'chase';
          this._setAnim(z, 'aim_run');
        } else {
          z.timer -= dt;
          if (z.kind === 'rider') this._riderMove(z, dt, player, dist, los, true);
          danger = Math.max(danger, 0.34);
          if (z.timer <= 0) {
            z.state = 'shoot';
            z.burstLeft = z.stat.burst;
            z.shotTimer = 0;
            this._setAnim(z, 'aim_idle');
          }
        }
      } else if (z.state === 'shoot') {
        this._face(z, player.pos.x, player.pos.z);
        if (canAct && los) this._infantryMove(z, dt, player, dist, dx, dz, los);
        if (!los || dist > z.stat.range * 1.4) {
          z.state = 'chase';
          z.burstLeft = 0;
          this._setAnim(z, 'aim_run');
        } else {
          if (z.kind === 'rider') this._riderMove(z, dt, player, dist, los, true);
          danger = Math.max(danger, 0.78);
          dangerCount++;
          z.shotTimer -= dt;
          if (z.shotTimer <= 0 && z.burstLeft > 0) {
            this._fireAtPlayer(z, player, dist);
            z.burstLeft--;
            z.shotTimer = z.stat.shotInterval;
          }
          if (z.burstLeft <= 0) {
            z.state = 'aim';
            z.timer = z.stat.cooldown + Math.random() * 0.4;
            z.cooldown = Math.max(z.cooldown, 0.45);
          }
        }
      }

      z.root.position.copy(z.pos);
      z.root.rotation.y = z.yaw;
      if (z.sniperLaser) this._updateSniperLaser(z, player);
    }

    this.dangerLevel = danger;
    this.dangerCount = dangerCount;
  }

  // 开局（或检查点重试）时一次性部署全部红方；此后场上不再出现新的佣兵。
  reset(playerPos, opts = {}) {
    this.clear();
    this.time = 0;
    if (playerPos) this._computeFlow(playerPos.x, playerPos.z);
    this.deployAll(playerPos, opts);
  }
}
