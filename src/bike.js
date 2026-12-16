// 玩家：铁骑-00 武装摩托、地面骑行控制器、氮气槽/过载
import { CFG, START } from './config.js';
import { collidesGroundObstacle } from './map.js';
import { clamp, damp } from './geom.js';
import { getGlowTexture } from './textures.js';
import { makeContactShadow, setShadowDaylight } from './contact-shadow.js';

const FORWARD = new THREE.Vector3();
const RIGHT = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const _gunX = new THREE.Vector3(1, 0, 0);
const _gunZ = new THREE.Vector3(0, 0, 1);
const _gunQ = new THREE.Quaternion();
const _gunQ2 = new THREE.Quaternion();

function wrapAngle(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

function limbBetween(a, b, radius, material, seg = 6) {
  const start = new THREE.Vector3(...a);
  const end = new THREE.Vector3(...b);
  const dir = end.clone().sub(start);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 0.88, len, seg), material);
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
  return mesh;
}

export class Bike {
  constructor(scene, assets = null) {
    this.scene = scene;
    this.assets = assets;
    this.root = new THREE.Group();
    this.root.name = 'player';
    this.visual = new THREE.Group();
    this.root.add(this.visual);
    scene.add(this.root);

    this.pos = new THREE.Vector3(START.x, CFG.RIDE_HEIGHT, START.z);
    this.vel = new THREE.Vector3();
    this.yaw = START.yaw;
    this.pitch = START.pitch;
    this.speed = 0;
    this.throttle = 0;
    this.boostEnergy = 1;
    this.maxHealth = 100;
    this.health = 100;
    this.lastHitAt = -100;
    this.style = 0;
    this.overdrive = 0;
    this.ads = false;
    this.boosting = false;
    this.handbrake = false;
    this.recoil = 0;
    this.clock = 0;
    this.bump = 0;
    this.lean = 0;
    this.wheelSpin = 0;
    this.active = true;
    this.radius = CFG.PLAYER_RADIUS;
    this.height = 2.1;
    this.lastMuzzleSide = 1;
    this._engineHeat = 0;
    // 骑行姿态动画状态：车把转角、加减速俯仰、悬挂弹簧、枪口后坐、受击抖动
    this.steerVis = 0;
    this.steerState = 0;
    this._moveDir = null;
    this.slip = 0;
    this.accelVis = 0;
    this.susp = 0;
    this.suspVel = 0;
    this._lastSpeed = 0;
    this._wasBoosting = false;
    this.gunKick = 0;
    this.riderFlinch = 0;
    this._riderBase = '';
    this._riderBaseAction = null;
    this._upper = null;
    this._upperName = '';
    this._upperFade = null;

    this._buildModel();
    this._buildAssetRider();
    // 步战状态：下车后使用独立的站姿骨架，摩托留在原地。
    this.mode = 'ride';
    this.footWeapon = 'rifle';
    this.foot = null;
    this.footRig = null;
    this.footMixer = null;
    this.footBaseActions = {};
    this.footUpperActions = {};
    this.footGun = null;
    this.footKnife = null;
    this.footMuzzle = null;
    this.footShadow = null;
    this.parked = null;
    this._footBase = '';
    this._footBaseAction = null;
    this._footUpper = null;
    this._footUpperName = '';
    this._footUpperFade = null;
    this.footSprinting = false;
    this.knifeKick = 0;
    this._buildFootRig();

    // 接触阴影：挂在 root（只随航向旋转，不随车身侧倾），贴在地面 y≈0.05
    this.shadow = makeContactShadow(1.5, 2.9, 1.0);
    this.shadow.position.y = -CFG.RIDE_HEIGHT + 0.05;
    this.root.add(this.shadow);
    this.daylight = 1.0;

    this._syncVisual();
  }

  _buildAssetRider() {
    const assets = this.assets;
    if (!assets || !assets.playerTemplate || !THREE.SkeletonUtils) return;
    const model = THREE.SkeletonUtils.clone(assets.playerTemplate);
    model.traverse((o) => {
      if (o.isSkinnedMesh) o.frustumCulled = false;
      if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; }
    });
    const pivot = new THREE.Group();
    // aim_crouch_* 的髋部在模型 y≈0.62；抬到座椅高度，双腿自然落在车体两侧。
    pivot.position.set(0, 0.32, 0.03);
    pivot.rotation.y = Math.PI; // 士兵模型朝 +Z，铁骑车头朝 -Z
    pivot.add(model);
    this.visual.add(pivot);

    const gun = THREE.SkeletonUtils.clone(assets.gunTemplate);
    const hand = model.getObjectByName('mixamorigRightHand');
    if (hand) {
      // 挂在右手骨骼上：握把压在掌心，枪管指向角色正前方（偏移量由蹲姿持枪动作反推）。
      gun.position.set(0.736, -7.774, -2.16);
      gun.quaternion.set(0.94409, 0.05276, -0.15576, -0.28573);
      gun.scale.setScalar(62); // 骨骼继承 rig 的 0.01 缩放，62 × 0.01 = 0.62
      hand.add(gun);
      this.gunHand = hand;
      this.gunBack = new THREE.Vector3(0, 0, 1).applyQuaternion(gun.quaternion);
      this.gunUp = new THREE.Vector3(0, 1, 0).applyQuaternion(gun.quaternion);
    } else {
      gun.scale.setScalar(0.62);
      gun.rotation.order = 'YXZ';
      gun.rotation.set(0, Math.PI - 0.18, 0); // 枪口略偏向镜头一侧，第三人称能看清枪身
      gun.position.set(-0.25, 1.02, 0.2);
      model.add(gun);
    }
    this.gunBasePos = gun.position.clone();
    this.gunBaseQuat = gun.quaternion.clone();
    this.riderPivot = pivot;
    this.riderModel = model;
    this.rifle = gun;
    this.rifleMuzzle = gun.getObjectByName('MuzzleDeviceTip') || gun.getObjectByName('MuzzleContact') || null;

    // 动画分层：待机/骑行播放蹲姿持枪循环；上半身（脊柱以上）可叠加射击 / 换弹 / 受击剪辑，髋部保持坐在车上。
    this.riderMixer = new THREE.AnimationMixer(model);
    const clips = assets.playerClips || [];
    this.riderClips = new Map(clips.map((c) => [c.name, c]));
    this.riderBaseActions = {};
    for (const name of ['aim_crouch_idle', 'aim_crouch_walk']) {
      const clip = this.riderClips.get(name);
      if (clip) this.riderBaseActions[name] = this.riderMixer.clipAction(clip);
    }
    this.riderUpperActions = {};
    // 上半身叠加层只取脊柱以上到头部：手臂轨道的站姿和蹲姿持枪差异过大，会让枪口甩向侧面。
    const upperRe = /mixamorig(Spine|Spine1|Spine2|Neck|Head)\./;
    for (const name of ['shoot', 'reload', 'hit']) {
      const clip = this.riderClips.get(name);
      if (!clip) continue;
      const tracks = clip.tracks.filter((t) => upperRe.test(t.name));
      if (!tracks.length) continue;
      const upperClip = new THREE.AnimationClip(`${name}_upper`, clip.duration, tracks);
      const action = this.riderMixer.clipAction(upperClip);
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      this.riderUpperActions[name] = action;
    }
    this.riderMixer.addEventListener('finished', (e) => {
      const act = e.action;
      if (!act) return;
      for (const key of Object.keys(this.riderUpperActions)) {
        if (this.riderUpperActions[key] !== act) continue;
        act.fadeOut(0.18);
        this._upperFade = { action: act, t: 0.2 };
        if (this._upper === act) { this._upper = null; this._upperName = ''; }
      }
    });
    this._playBase('aim_crouch_idle', 0);

    // 资源就绪后隐藏旧的程序化骑手与车头机枪；旧模型留作没有资源时的回退。
    if (this.rider) this.rider.visible = false;
    if (this.guns) for (const g of Object.values(this.guns)) g.visible = false;

    // 补一盏贴近骑手的暖色轮廓光，避免夜战里人物与枪械糊成一团。
    const fill = new THREE.PointLight(0xffd2a6, 1.6, 9, 2);
    fill.position.set(0.8, 2.35, 1.05);
    this.visual.add(fill);
    this.riderFill = fill;
  }

  // 下车后的独立站姿角色：与摩托解耦，摩托留在原地。
  _buildFootRig() {
    const group = new THREE.Group();
    group.name = 'player-on-foot';
    group.visible = false;
    this.root.add(group);
    this.foot = group;

    const shadow = makeContactShadow(0.86, 1.02, 0.76);
    shadow.position.y = -CFG.RIDE_HEIGHT + 0.05;
    group.add(shadow);
    this.footShadow = shadow;

    const assets = this.assets;
    if (!assets || !assets.playerTemplate || !THREE.SkeletonUtils) {
      // 资源缺失时的最小可读轮廓（正常加载不会走到这里）
      const rig = new THREE.Group();
      rig.position.y = -CFG.RIDE_HEIGHT;
      const mat = new THREE.MeshStandardMaterial({ color: 0x35424d, roughness: 0.8, metalness: 0.2 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.48, 1.25, 0.32), mat);
      body.position.y = 1.0; rig.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), mat);
      head.position.y = 1.78; rig.add(head);
      group.add(rig);
      this.footRig = rig;
      return;
    }

    const model = THREE.SkeletonUtils.clone(assets.playerTemplate);
    model.traverse((o) => {
      if (o.isSkinnedMesh) o.frustumCulled = false;
      if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; }
    });
    const rig = new THREE.Group();
    rig.rotation.y = Math.PI; // 士兵模型朝 +Z，项目约定朝 -Z
    rig.position.y = -CFG.RIDE_HEIGHT;
    rig.add(model);
    group.add(rig);
    this.footRig = rig;
    this.footModel = model;

    const clips = assets.playerClips || [];
    this.footClips = new Map(clips.map((c) => [c.name, c]));
    const mixer = new THREE.AnimationMixer(model);
    this.footMixer = mixer;
    for (const name of ['aim_idle', 'aim_run', 'ready_idle', 'ready_run']) {
      const clip = this.footClips.get(name);
      if (clip) this.footBaseActions[name] = mixer.clipAction(clip);
    }
    // 上半身叠加：开火 / 换弹 / 受击，与骑手同样的脊柱以上筛选，脚步仍由基础层驱动
    const upperRe = /mixamorig(Spine|Spine1|Spine2|Neck|Head)\./;
    for (const name of ['shoot', 'reload', 'hit']) {
      const clip = this.footClips.get(name);
      if (!clip) continue;
      const tracks = clip.tracks.filter((t) => upperRe.test(t.name));
      if (!tracks.length) continue;
      const action = mixer.clipAction(new THREE.AnimationClip(`${name}_foot_upper`, clip.duration, tracks));
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      this.footUpperActions[name] = action;
    }
    mixer.addEventListener('finished', (e) => {
      const act = e.action;
      if (!act) return;
      for (const key of Object.keys(this.footUpperActions)) {
        if (this.footUpperActions[key] !== act) continue;
        act.fadeOut(0.16);
        this._footUpperFade = { action: act, t: 0.18 };
        if (this._footUpper === act) { this._footUpper = null; this._footUpperName = ''; }
      }
    });
    this._setFootBase('aim_idle', 0);

    // 步枪：与红方佣兵一致挂在胸前偏右，避免站姿骨架与骑手手部挂点的缩放差
    const gun = THREE.SkeletonUtils.clone(assets.gunTemplate);
    gun.scale.setScalar(0.62);
    gun.rotation.y = Math.PI;
    gun.position.set(-0.12, 1.52, 0.45);
    model.add(gun);
    this.footGun = gun;
    this.footMuzzle = gun.getObjectByName('MuzzleDeviceTip') || gun.getObjectByName('MuzzleContact') || null;

    // 战术刀：模型局部坐标，刀刃朝站立模型前方（+Z），放在右手站姿高度；换刀只切换显隐
    const knife = new THREE.Group();
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.72, metalness: 0.3 });
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0xe2ebf4, roughness: 0.2, metalness: 0.96, emissive: 0x2a3138, emissiveIntensity: 0.42 });
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.15), gripMat);
    grip.position.set(0, 0, -0.065);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.028, 0.03), gripMat);
    guard.position.set(0, 0, 0.018);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.05, 0.4), bladeMat);
    blade.position.set(0, 0, 0.235);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.12, 4), bladeMat);
    tip.position.set(0, 0, 0.495);
    tip.rotation.x = Math.PI / 2;
    knife.add(grip, guard, blade, tip);
    knife.position.set(-0.28, 1.34, 0.32);
    knife.rotation.set(-0.12, 0.14, -0.3);
    model.add(knife);
    this.footKnife = knife;
    knife.visible = false;
    this._setFootWeaponVisual();
  }

  _setFootBase(name, fade = 0.2) {
    const a = this.footBaseActions && this.footBaseActions[name];
    if (!a) return;
    if (this._footBase === name && this._footBaseAction === a) return;
    const prev = this._footBaseAction;
    this._footBase = name;
    this._footBaseAction = a;
    a.enabled = true;
    a.setLoop(THREE.LoopRepeat, Infinity);
    a.setEffectiveWeight(1);
    a.setEffectiveTimeScale(1);
    a.reset();
    if (fade > 0) a.fadeIn(fade);
    a.play();
    if (prev && prev !== a) prev.fadeOut(fade || 0.18);
  }

  _playFootUpper(name, { fadeIn = 0.04, timeScale = 1, restart = false } = {}) {
    const act = this.footUpperActions && this.footUpperActions[name];
    if (!act) return false;
    if (this._footUpperName === 'reload' && name !== 'reload') return false;
    if (this._footUpper === act) {
      if (!restart && act.isRunning() && !act.paused) return true;
      act.paused = false;
      act.time = 0;
      act.setEffectiveWeight(1);
      act.setEffectiveTimeScale(timeScale);
      act.play();
      return true;
    }
    const prev = this._footUpper;
    this._footUpper = act;
    this._footUpperName = name;
    act.enabled = true;
    act.paused = false;
    act.setLoop(THREE.LoopOnce, 1);
    act.clampWhenFinished = true;
    act.setEffectiveWeight(1);
    act.setEffectiveTimeScale(timeScale);
    act.reset();
    act.fadeIn(fadeIn).play();
    if (prev && prev !== act) prev.fadeOut(0.1);
    return true;
  }

  _setFootWeaponVisual() {
    const knife = this.mode === 'foot' && this.footWeapon === 'knife';
    if (this.footGun) this.footGun.visible = !knife;
    if (this.footKnife) this.footKnife.visible = knife;
  }

  knifeSwing() {
    if (this.mode !== 'foot') return;
    this.knifeKick = 1;
    this._playFootUpper('shoot', { fadeIn: 0.015, timeScale: 1.65, restart: true });
  }

  _buildModel() {
    // 车漆：哑光深红（去玩具感）。亮红 + 金黄在低多边形上像塑料玩具；
    // 压暗、降饱和、加粗糙度后，反射靠环境贴图（scene.environment）而不是 emissive。
    const paint = (color, rough, extra = {}) => new THREE.MeshStandardMaterial({
      color, roughness: rough, metalness: 0.55, envMapIntensity: 1.15,
      emissive: 0x1a0302, emissiveIntensity: 0.18, ...extra,
    });
    const red = paint(0x5c1410, 0.46);
    const bodyRed = paint(0x7a1a14, 0.32);
    const gold = paint(0x8c6a2a, 0.42, { metalness: 0.75, emissive: 0x1a1002 });
    const dark = new THREE.MeshStandardMaterial({
      color: 0x121920, roughness: 0.62, metalness: 0.4, envMapIntensity: 0.9,
      emissive: 0x020406, emissiveIntensity: 0.35,
    });
    const carbon = new THREE.MeshStandardMaterial({ color: 0x0b0e12, roughness: 0.4, metalness: 0.52, envMapIntensity: 1.0 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x080b0e, roughness: 0.92, metalness: 0.02 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x7d858c, roughness: 0.34, metalness: 0.85, envMapIntensity: 1.2 });
    const alu = new THREE.MeshStandardMaterial({ color: 0xa9b2ba, roughness: 0.26, metalness: 0.9, envMapIntensity: 1.3 });
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x0d1013, roughness: 0.8, metalness: 0.12 });
    const screenMat = new THREE.MeshStandardMaterial({
      color: 0x1a2c3a, roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.62, envMapIntensity: 1.4,
      emissive: 0x0a1a24, emissiveIntensity: 0.5, side: THREE.DoubleSide, depthWrite: false,
    });
    const glowCyan = new THREE.MeshBasicMaterial({ color: 0xa7f6ff, toneMapped: false });
    const glowWhite = new THREE.MeshBasicMaterial({ color: 0xeafcff, toneMapped: false });
    const glowRed = new THREE.MeshBasicMaterial({ color: 0xff3b26, toneMapped: false });
    const steel = new THREE.MeshStandardMaterial({ color: 0x545d66, roughness: 0.3, metalness: 0.9, envMapIntensity: 1.3 });
    this.armorMats = [red, bodyRed, gold, dark];

    const add = (parent, mesh, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      parent.add(mesh);
      return mesh;
    };
    const B = (w, h, d, mat) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    const C = (r0, r1, h, mat, seg = 12) => new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, seg), mat);
    const V = (x, y, z) => new THREE.Vector3(x, y, z);

    // ---- 车轮（圆环轮胎 + 轮辋 + 轮辐 + 双刹车盘；前轮挂在转向组上随车把摆动） ----
    const makeWheel = (front) => {
      const wheel = new THREE.Group();
      const tire = new THREE.Mesh(new THREE.TorusGeometry(0.265, 0.078, 10, 26), rubber);
      tire.rotation.y = Math.PI / 2;
      wheel.add(tire);
      const rim = C(0.205, 0.205, 0.085, carbon, 18);
      rim.rotation.z = Math.PI / 2;
      wheel.add(rim);
      const rimLip = C(0.225, 0.225, 0.025, alu, 18);
      rimLip.rotation.z = Math.PI / 2;
      rimLip.position.x = front ? -0.045 : 0.045;
      wheel.add(rimLip);
      for (let i = 0; i < 5; i++) {
        const spoke = B(0.07, 0.034, 0.385, dark);
        spoke.rotation.x = (i / 5) * Math.PI;
        wheel.add(spoke);
      }
      for (const sx of [-1, 1]) {
        const disc = C(front ? 0.15 : 0.115, front ? 0.15 : 0.115, 0.012, steel, 20);
        disc.rotation.z = Math.PI / 2;
        disc.position.x = sx * 0.06;
        wheel.add(disc);
      }
      const hub = C(0.06, 0.06, 0.15, metal, 12);
      hub.rotation.z = Math.PI / 2;
      wheel.add(hub);
      return wheel;
    };
    const fork = new THREE.Group();
    fork.position.set(0, 1.02, -0.5);
    this.fork = fork;
    this.visual.add(fork);
    this.wheels = [];
    const frontWheel = makeWheel(true);
    frontWheel.position.set(0, -0.68, -0.28);
    fork.add(frontWheel);
    this.wheels.push(frontWheel);
    const rearWheel = makeWheel(false);
    rearWheel.position.set(0, 0.34, 0.72);
    this.visual.add(rearWheel);
    this.wheels.push(rearWheel);

    // ---- 车架 / 发动机 / 散热器 ----
    for (const sx of [-1, 1]) {
      this.visual.add(limbBetween([sx * 0.16, 0.88, -0.40], [sx * 0.20, 0.60, 0.26], 0.042, alu, 8));   // 主车架梁
      this.visual.add(limbBetween([sx * 0.16, 0.60, 0.20], [sx * 0.135, 0.34, 0.72], 0.034, alu, 8));  // 后摇臂
    }
    add(this.visual, B(0.34, 0.30, 0.44, dark), 0, 0.50, 0.08);                    // 曲轴箱
    for (let i = 0; i < 4; i++) add(this.visual, B(0.40, 0.022, 0.26, metal), 0, 0.60 + i * 0.038, -0.02); // 气缸散热片
    add(this.visual, B(0.28, 0.10, 0.24, carbon), 0, 0.73, -0.02, 0.35);           // 缸头盖
    for (const sx of [-1, 1]) {
      add(this.visual, C(0.115, 0.115, 0.045, gold, 16), sx * 0.185, 0.52, 0.12, 0, 0, Math.PI / 2);  // 金色发动机边盖
      add(this.visual, C(0.06, 0.06, 0.05, dark, 12), sx * 0.19, 0.40, 0.18, 0, 0, Math.PI / 2);
    }
    add(this.visual, B(0.34, 0.26, 0.05, carbon), 0, 0.70, -0.32, 0.22);           // 散热器
    add(this.visual, B(0.26, 0.14, 0.50, carbon), 0, 0.37, 0.0);                   // 下护板

    // ---- 侧整流罩 / 油箱 / 座椅 / 尾罩 ----
    for (const sx of [-1, 1]) {
      add(this.visual, B(0.06, 0.28, 0.56, bodyRed), sx * 0.225, 0.70, -0.06, 0, sx * 0.12, sx * -0.1);
      add(this.visual, B(0.05, 0.055, 0.46, gold), sx * 0.252, 0.80, -0.08, 0, sx * 0.12, sx * -0.1);
      add(this.visual, B(0.018, 0.026, 0.40, glowCyan), sx * 0.258, 0.665, -0.06, 0, sx * 0.12, sx * -0.1);
    }
    const tank = new THREE.Mesh(new THREE.SphereGeometry(0.28, 18, 12), bodyRed);
    tank.scale.set(0.96, 0.64, 1.5);
    tank.position.set(0, 0.86, -0.10);
    this.visual.add(tank);
    add(this.visual, B(0.20, 0.05, 0.50, carbon), 0, 1.0, -0.06);                  // 油箱顶盖
    add(this.visual, B(0.075, 0.02, 0.62, gold), 0, 1.032, -0.10);                 // 中央金色拉花
    add(this.visual, C(0.048, 0.048, 0.022, alu, 12), 0, 1.045, -0.27);            // 油箱盖
    for (const sx of [-1, 1]) {
      add(this.visual, B(0.075, 0.20, 0.44, carbon), sx * 0.245, 0.84, -0.06, 0, 0, sx * 0.35);
      add(this.visual, B(0.012, 0.035, 0.40, gold), sx * 0.292, 0.875, -0.08, 0, 0, sx * 0.35);
    }
    add(this.visual, B(0.30, 0.075, 0.42, seatMat), 0, 0.995, 0.30, -0.04);        // 骑手座垫
    add(this.visual, B(0.25, 0.085, 0.20, seatMat), 0, 1.02, 0.58, 0.12);          // 后座垫
    add(this.visual, B(0.28, 0.13, 0.40, bodyRed), 0, 0.93, 0.72, -0.16);          // 尾罩
    add(this.visual, B(0.20, 0.09, 0.24, bodyRed), 0, 1.01, 0.91, -0.24);          // 尾尖
    add(this.visual, B(0.22, 0.10, 0.30, carbon), 0, 0.83, 0.66, -0.10);           // 尾下护板
    add(this.visual, B(0.20, 0.028, 0.03, glowRed), 0, 0.955, 0.985, -0.24);       // LED 尾灯条
    add(this.visual, B(0.17, 0.10, 0.015, alu), 0, 0.76, 0.93, 0.42);              // 牌照架
    for (const a of [-0.55, -0.2, 0.15]) {
      add(this.visual, B(0.18, 0.028, 0.18, carbon), 0, 0.34 + Math.cos(a) * 0.39, 0.72 + Math.sin(a) * 0.39, a); // 后挡泥
    }
    // 后链轮 / 链条 / 后减震 / 脚踏
    add(this.visual, C(0.12, 0.12, 0.02, metal, 18), -0.095, 0.34, 0.72, 0, 0, Math.PI / 2);
    add(this.visual, B(0.02, 0.03, 0.58, dark), -0.12, 0.42, 0.44, 0.28);
    this.visual.add(limbBetween([0, 0.86, 0.32], [0, 0.55, 0.42], 0.035, gold, 8));
    for (const sx of [-1, 1]) {
      add(this.visual, C(0.016, 0.016, 0.14, alu, 8), sx * 0.27, 0.40, 0.30, 0, 0, Math.PI / 2);
      add(this.visual, B(0.02, 0.12, 0.05, gold), sx * 0.2, 0.46, 0.30);
    }

    // ---- 前叉：金色倒置前叉 + 上下三角台 + 前挡泥板 + 分体车把 + 后视镜（全部挂在转向组 fork 上） ----
    for (const sx of [-1, 1]) {
      fork.add(limbBetween([sx * 0.12, 0.06, 0.0], [sx * 0.14, -0.30, -0.125], 0.036, gold, 10));
      fork.add(limbBetween([sx * 0.14, -0.30, -0.125], [sx * 0.15, -0.68, -0.28], 0.03, metal, 10));
      add(fork, B(0.035, 0.09, 0.09, gold), sx * 0.088, -0.56, -0.21, 0.35);       // 刹车卡钳
      fork.add(limbBetween([sx * 0.16, 0.075, -0.01], [sx * 0.41, 0.10, 0.12], 0.02, dark, 8));   // 分体车把
      fork.add(limbBetween([sx * 0.36, 0.093, 0.09], [sx * 0.46, 0.105, 0.15], 0.03, rubber, 10)); // 握把
      fork.add(limbBetween([sx * 0.30, 0.10, -0.04], [sx * 0.44, 0.23, -0.02], 0.012, dark, 6));  // 镜杆
      add(fork, B(0.14, 0.075, 0.035, dark), sx * 0.46, 0.245, -0.02, 0, sx * -0.3, sx * 0.12);   // 镜壳
    }
    add(fork, B(0.34, 0.05, 0.13, carbon), 0, 0.02, -0.01);                        // 上三角台
    add(fork, B(0.36, 0.05, 0.12, carbon), 0, -0.26, -0.115);                      // 下三角台
    for (let i = 0; i < 8; i++) {
      const a = -0.95 + i * 0.2;
      add(fork, B(0.155, 0.024, 0.15, bodyRed), 0, -0.68 + Math.cos(a) * 0.39, -0.28 + Math.sin(a) * 0.39, a); // 前挡泥板
    }

    // ---- 前整流罩：楔形车头 + 侧翼 + 风挡 + 双 LED 大灯 ----
    add(fork, B(0.40, 0.20, 0.30, bodyRed), 0, -0.10, -0.17, 0.16);
    add(fork, B(0.30, 0.14, 0.26, bodyRed), 0, -0.02, -0.22, 0.42);
    add(fork, B(0.36, 0.10, 0.16, carbon), 0, -0.22, -0.20, -0.1);
    for (const sx of [-1, 1]) {
      add(fork, B(0.055, 0.16, 0.30, bodyRed), sx * 0.215, -0.12, -0.09, 0.14, sx * -0.32, sx * 0.16);
      add(fork, B(0.05, 0.07, 0.24, gold), sx * 0.225, -0.215, -0.08, 0.12, sx * -0.3, sx * 0.2);
      add(fork, B(0.16, 0.085, 0.03, carbon), sx * 0.095, -0.106, -0.305, 0.16, sx * -0.22, sx * 0.22); // 大灯灯碗
      add(fork, B(0.122, 0.038, 0.028, glowCyan), sx * 0.095, -0.104, -0.322, 0.16, sx * -0.22, sx * 0.22); // LED 大灯
      add(fork, B(0.066, 0.017, 0.016, glowWhite), sx * 0.092, -0.103, -0.334, 0.16, sx * -0.22, sx * 0.22); // 透镜高光
    }
    add(fork, B(0.13, 0.26, 0.035, screenMat), 0, 0.10, -0.12, 0.72);              // 风挡
    const headlightGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: getGlowTexture(), color: 0xd6f4ff, transparent: true, opacity: 0.3,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
    }));
    headlightGlow.position.set(0, -0.12, -0.36);
    headlightGlow.scale.set(0.72, 0.72, 1);
    fork.add(headlightGlow);
    this.headlightGlow = headlightGlow;
    this.headlight = new THREE.PointLight(0xd8efff, 1.1, 26, 2);
    this.headlight.position.set(0, -0.02, -0.7);
    fork.add(this.headlight);

    // ---- 上翘双排气 / 尾灯 ----
    this.exhausts = [];
    for (const sx of [-1, 1]) {
      this.visual.add(limbBetween([sx * 0.13, 0.42, -0.10], [sx * 0.20, 0.34, 0.24], 0.028, metal, 8));
      this.visual.add(limbBetween([sx * 0.20, 0.34, 0.24], [sx * 0.255, 0.44, 0.48], 0.045, metal, 10));
      this.visual.add(limbBetween([sx * 0.255, 0.44, 0.48], [sx * 0.285, 0.62, 0.94], 0.062, carbon, 12));
      const tipDir = V(sx * 0.03, 0.18, 0.46).normalize();
      const tipC = V(sx * 0.285, 0.62, 0.94);
      const tip = C(0.07, 0.07, 0.07, dark, 12);
      tip.position.copy(tipC).addScaledVector(tipDir, 0.03);
      tip.quaternion.setFromUnitVectors(UP, tipDir);
      this.visual.add(tip);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: getGlowTexture(), color: 0xff8a36, transparent: true, opacity: 0.3,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
      }));
      glow.position.copy(tipC).addScaledVector(tipDir, 0.12);
      glow.scale.set(0.42, 0.42, 1);
      this.visual.add(glow);
      this.exhausts.push(glow);
    }
    const tailLight = new THREE.Sprite(new THREE.SpriteMaterial({
      map: getGlowTexture(), color: 0xff3f2c, transparent: true, opacity: 0.6,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
    }));
    tailLight.position.set(0, 0.955, 1.02);
    tailLight.scale.set(0.42, 0.28, 1);
    this.visual.add(tailLight);
    this.tailLight = tailLight;

    // ---- 双联车载机枪 ----
    this.guns = {};
    for (const sx of [-1, 1]) {
      const gun = new THREE.Group();
      gun.position.set(sx * 0.275, 0.98, -0.62);
      const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 0.38), dark);
      receiver.position.z = 0.1;
      gun.add(receiver);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.52, 8), metal);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.z = -0.36;
      gun.add(barrel);
      const muzzle = new THREE.Sprite(new THREE.SpriteMaterial({
        map: getGlowTexture(), color: 0xaef4ff, transparent: true, opacity: 0.55,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
      }));
      muzzle.position.z = -0.64;
      muzzle.scale.set(0.32, 0.32, 1);
      gun.add(muzzle);
      gun.userData.muzzle = muzzle;
      this.visual.add(gun);
      this.guns[sx > 0 ? 'right' : 'left'] = gun;
    }

    // ---- 骑手 ----
    const rider = new THREE.Group();
    this.rider = rider;
    this.visual.add(rider);

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.36, 4, 10), red);
    torso.position.set(0, 1.44, 0.1);
    torso.rotation.x = -0.24;
    torso.scale.set(1.05, 1, 0.84);
    rider.add(torso);
    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.12), gold);
    chest.position.set(0, 1.55, -0.1);
    chest.rotation.x = -0.24;
    rider.add(chest);
    const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.25, 8), dark);
    waist.position.set(0, 1.12, 0.23);
    rider.add(waist);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 10), red);
    head.position.set(0, 1.94, 0.02);
    head.scale.set(1, 1.06, 1);
    rider.add(head);
    const face = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.09), gold);
    face.position.set(0, 1.95, -0.18);
    rider.add(face);
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.025), glowCyan);
      eye.position.set(sx * 0.065, 1.97, -0.235);
      rider.add(eye);
    }
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.13, 0.34), gold);
    crest.position.set(0, 2.15, 0.04);
    rider.add(crest);

    for (const sx of [-1, 1]) {
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.155, 10, 8), red);
      shoulder.position.set(sx * 0.35, 1.74, 0.04);
      shoulder.scale.set(1.15, 0.78, 1);
      rider.add(shoulder);
      rider.add(limbBetween([sx * 0.38, 1.7, 0.0], [sx * 0.43, 1.38, -0.2], 0.085, red));
      rider.add(limbBetween([sx * 0.43, 1.38, -0.2], [sx * 0.33, 1.1, -0.44], 0.075, red));
      const glove = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.07, 0.14, 8), dark);
      glove.position.set(sx * 0.32, 1.08, -0.47);
      glove.rotation.x = 0.9;
      rider.add(glove);
    }
    for (const sx of [-1, 1]) {
      rider.add(limbBetween([sx * 0.16, 1.13, 0.22], [sx * 0.28, 0.86, -0.08], 0.095, red));
      rider.add(limbBetween([sx * 0.28, 0.86, -0.08], [sx * 0.3, 0.46, 0.14], 0.075, dark));
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.3), gold);
      boot.position.set(sx * 0.3, 0.46, 0.08);
      rider.add(boot);
    }
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 0.12), red);
    pack.position.set(0, 1.51, 0.34);
    pack.rotation.x = -0.24;
    rider.add(pack);
    const packTrim = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.14), gold);
    packTrim.position.set(0, 1.7, 0.32);
    rider.add(packTrim);

    // 引擎核心光
    this.coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: getGlowTexture(), color: 0x75eaff, transparent: true, opacity: 0.6,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
    }));
    this.coreGlow.position.set(0, 0.62, -0.08);
    this.coreGlow.scale.set(0.75, 0.75, 1);
    this.visual.add(this.coreGlow);
  }

  reset(x = START.x, _y = START.y, z = START.z, yaw = START.yaw, pitch = START.pitch) {
    if (this.mode === 'foot' || (this.visual && this.visual.parent !== this.root)) this._restoreRideVisual();
    this.parked = null;
    this.mode = 'ride';
    this.footWeapon = 'rifle';
    this.pos.set(x, CFG.RIDE_HEIGHT, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = pitch;
    this.speed = 0;
    this.throttle = 0;
    this.boostEnergy = 1;
    this.health = this.maxHealth;
    this.lastHitAt = -100;
    this.style = 0;
    this.overdrive = 0;
    this.ads = false;
    this.boosting = false;
    this.recoil = 0;
    this.bump = 0;
    this.lean = 0;
    this.wheelSpin = 0;
    this.steerVis = 0;
    this.steerState = 0;
    this._moveDir = null;
    this.slip = 0;
    this.accelVis = 0;
    this.susp = 0;
    this.suspVel = 0;
    this._lastSpeed = 0;
    this._wasBoosting = false;
    this.gunKick = 0;
    this.riderFlinch = 0;
    this._resetRiderPose();
    this.active = true;
    this.root.visible = true;
    this._syncVisual();
  }

  teleport(x, _y, z, yaw = this.yaw, pitch = this.pitch) {
    if (this.mode === 'foot' || (this.visual && this.visual.parent !== this.root)) this._restoreRideVisual();
    this.parked = null;
    this.mode = 'ride';
    this.footWeapon = 'rifle';
    this.pos.set(x, CFG.RIDE_HEIGHT, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = pitch;
    this.speed = 0;
    this.lean = 0;
    this.steerVis = 0;
    this.steerState = 0;
    this._moveDir = null;
    this.slip = 0;
    this.accelVis = 0;
    this.susp = 0;
    this.suspVel = 0;
    this._lastSpeed = 0;
    this._resetRiderPose();
    this._syncVisual();
  }

  _resetRiderPose() {
    if (this._upper) { this._upper.stop(); this._upper = null; }
    if (this._upperFade) { this._upperFade.action.stop(); this._upperFade = null; }
    this._upperName = '';
    if (this.riderBaseActions) {
      for (const name of Object.keys(this.riderBaseActions)) {
        if (name !== 'aim_crouch_idle') this.riderBaseActions[name].stop();
      }
    }
    this._riderBase = '';
    this._playBase('aim_crouch_idle', 0);
  }

  addStyle(amount) {
    if (this.overdrive > 0) return;
    this.style = clamp(this.style + amount, 0, CFG.STYLE_FULL);
  }

  canOverdrive() {
    return this.style >= CFG.STYLE_FULL && this.overdrive <= 0;
  }

  triggerOverdrive() {
    if (!this.canOverdrive()) return false;
    this.overdrive = CFG.OVERDRIVE_TIME;
    this.style = 0;
    return true;
  }

  onFire() {
    this.recoil = Math.min(1.35, this.recoil + 0.62);
    this.gunKick = Math.min(1.5, this.gunKick + 0.85);
    if (this.mode === 'foot') this._playFootUpper('shoot', { fadeIn: 0.03 });
    else this._playUpper('shoot', { fadeIn: 0.03 });
  }

  onPlayerHit() {
    this.riderFlinch = Math.min(1.4, this.riderFlinch + 0.9);
    this.suspVel += 0.45;
    if (this.mode === 'foot') this._playFootUpper('hit', { fadeIn: 0.04 });
    else this._playUpper('hit', { fadeIn: 0.04 });
  }

  onReload() {
    if (this.mode === 'foot') {
      const footAct = this.footUpperActions && this.footUpperActions.reload;
      const footDur = footAct ? footAct.getClip().duration : CFG.RELOAD_TIME;
      this._playFootUpper('reload', { fadeIn: 0.06, timeScale: footDur / CFG.RELOAD_TIME, restart: true });
      return;
    }
    const act = this.riderUpperActions && this.riderUpperActions.reload;
    const dur = act ? act.getClip().duration : CFG.RELOAD_TIME;
    this._playUpper('reload', { fadeIn: 0.08, timeScale: dur / CFG.RELOAD_TIME, restart: true });
  }

  _playBase(name, fade = 0.28) {
    const a = this.riderBaseActions && this.riderBaseActions[name];
    if (!a || this._riderBase === name) return;
    const prev = this._riderBaseAction;
    this._riderBase = name;
    this._riderBaseAction = a;
    a.enabled = true;
    a.setEffectiveWeight(1);
    a.reset();
    if (fade > 0) a.fadeIn(fade);
    a.play();
    if (name === 'aim_crouch_idle') {
      // 骑姿固定在 0.45s 帧：只保留坐姿，不让腿部 idle 循环在车轮上“蹬脚”。
      a.time = 0.45;
      a.setEffectiveTimeScale(0);
    }
    if (prev && prev !== a) prev.fadeOut(fade);
  }

  _desiredBase() {
    // 骑行时腿部不走路，避免看起来像在蹬脚。上半身的射击/换弹层仍由 riderUpperActions 单独播放。
    return 'aim_crouch_idle';
  }

  _detachBikeVisual() {
    if (!this.visual || this.visual.parent !== this.root) return;
    this.root.updateMatrixWorld(true);
    this.visual.updateMatrixWorld(true);
    const wp = new THREE.Vector3();
    const wq = new THREE.Quaternion();
    const ws = new THREE.Vector3();
    this.visual.getWorldPosition(wp);
    this.visual.getWorldQuaternion(wq);
    this.visual.getWorldScale(ws);
    this.root.remove(this.visual);
    this.scene.add(this.visual);
    this.visual.position.copy(wp);
    this.visual.quaternion.copy(wq);
    this.visual.scale.copy(ws);
    this.visual.updateMatrixWorld(true);
    if (this.riderPivot) this.riderPivot.visible = false;
  }

  _restoreRideVisual() {
    if (this.visual && this.visual.parent !== this.root) {
      if (this.visual.parent) this.visual.parent.remove(this.visual);
      this.root.add(this.visual);
    }
    if (this.visual) {
      this.visual.position.set(0, -CFG.RIDE_HEIGHT, 0);
      this.visual.quaternion.identity();
      this.visual.scale.set(1, 1, 1);
    }
    if (this.riderPivot) this.riderPivot.visible = true;
    if (this.foot) this.foot.visible = false;
    if (this.footShadow) this.footShadow.visible = false;
    if (this.shadow) this.shadow.visible = true;
    this.mode = 'ride';
    this.footWeapon = 'rifle';
    this.footSprinting = false;
    this._setFootWeaponVisual();
  }

  canRemount() {
    return this.mode === 'foot' && !!this.parked
      && Math.hypot(this.pos.x - this.parked.x, this.pos.z - this.parked.z) <= CFG.FOOT_REMOUNT_RADIUS;
  }

  dismount() {
    if (this.mode === 'foot') return false;
    if (!this.foot) this._buildFootRig();
    if (!this.foot) return false;
    const right = this.getRight();
    let standX = this.pos.x, standZ = this.pos.z;
    for (const side of [1, -1]) {
      const tx = this.pos.x + right.x * 0.95 * side;
      const tz = this.pos.z + right.z * 0.95 * side;
      if (!collidesGroundObstacle(tx, tz, this.pos.y, CFG.FOOT_RADIUS)) {
        standX = tx; standZ = tz;
        break;
      }
    }
    // 停稳并摆正，再保留世界变换把摩托留在原地
    this.speed = 0;
    this.vel.set(0, 0, 0);
    this.throttle = 0;
    this.boosting = false;
    this.handbrake = false;
    this.footSprinting = false;
    this.overdrive = 0;
    this.slip = 0;
    this.lean = 0;
    this.steerVis = 0;
    this.steerState = 0;
    this.susp = 0;
    this.suspVel = 0;
    this.recoil = 0;
    this.accelVis = 0;
    this.parked = { x: this.pos.x, z: this.pos.z, yaw: this.yaw };
    this._syncVisual();
    this.root.updateMatrixWorld(true);
    this._detachBikeVisual();
    this.mode = 'foot';
    this.footWeapon = 'rifle';
    if (this.shadow) this.shadow.visible = false;
    this.foot.visible = true;
    if (this.footShadow) this.footShadow.visible = true;
    this._setFootWeaponVisual();
    this.pos.x = standX;
    this.pos.z = standZ;
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;
    if (this._footUpper) this._footUpper.stop();
    this._footUpper = null;
    this._footUpperName = '';
    this._footUpperFade = null;
    this._footBase = '';
    this._footBaseAction = null;
    this._setFootBase('aim_idle', 0.1);
    return true;
  }

  remount() {
    if (!this.canRemount()) return false;
    const parked = this.parked;
    this._restoreRideVisual();
    this.pos.set(parked.x, CFG.RIDE_HEIGHT, parked.z);
    this.yaw = parked.yaw;
    this.vel.set(0, 0, 0);
    this.speed = 0;
    this.throttle = 0;
    this.boosting = false;
    this.handbrake = false;
    this.footSprinting = false;
    this.overdrive = 0;
    this.slip = 0;
    this.lean = 0;
    this.steerVis = 0;
    this.steerState = 0;
    this._moveDir = null;
    this.accelVis = 0;
    this.susp = 0;
    this.suspVel = 0;
    this.parked = null;
    this._resetRiderPose();
    this._syncVisual();
    this._setFootBase('aim_idle', 0.1);
    return true;
  }

  toggleFootWeapon() {
    if (this.mode !== 'foot') return false;
    this.footWeapon = this.footWeapon === 'knife' ? 'rifle' : 'knife';
    this.knifeKick = 0;
    this._setFootWeaponVisual();
    return true;
  }

  _blockedFootAt(x, z) {
    return collidesGroundObstacle(x, z, this.pos.y, CFG.FOOT_RADIUS);
  }

  _updateFoot(dt, input, keymap, settings) {
    if (this._footUpperFade) {
      this._footUpperFade.t -= dt;
      if (this._footUpperFade.t <= 0) {
        this._footUpperFade.action.stop();
        this._footUpperFade = null;
      }
    }
    const look = input.consumeLook();
    const sens = CFG.LOOK_SENS * (settings.sensitivity ?? 1) * (this.ads ? CFG.ADS_SENS : 1);
    this.yaw -= look.x * sens;
    this.pitch -= (settings.invertY ? -1 : 1) * look.y * sens;
    this.pitch = clamp(this.pitch, CFG.PITCH_MIN, CFG.PITCH_MAX);
    const down = (code) => (code ? input.isDown(code) : false);
    let f = (down(keymap.forward) ? 1 : 0) - (down(keymap.back) ? 1 : 0);
    let s = (down(keymap.right) ? 1 : 0) - (down(keymap.left) ? 1 : 0);
    const il = Math.hypot(f, s);
    if (il > 0) { f /= il; s /= il; }
    const shiftDown = down(keymap.boost);
    const sprint = shiftDown && f > 0.15;
    const maxSpeed = sprint ? CFG.FOOT_SPRINT : CFG.FOOT_SPEED;
    const fwd = this.getForward();
    const right = this.getRight();
    const wishX = (fwd.x * f + right.x * s) * maxSpeed;
    const wishZ = (fwd.z * f + right.z * s) * maxSpeed;
    // 步战转向与起步更跟手，但绝对速度远低于摩托
    const accel = il > 0 ? 16 : 22;
    this.vel.x = damp(this.vel.x, wishX, accel, dt);
    this.vel.z = damp(this.vel.z, wishZ, accel, dt);
    const sp = Math.hypot(this.vel.x, this.vel.z);
    const steps = Math.max(1, Math.ceil((sp * dt) / 0.24));
    const sub = dt / steps;
    for (let i = 0; i < steps; i++) {
      const nx = this.pos.x + this.vel.x * sub;
      if (!this._blockedFootAt(nx, this.pos.z)) this.pos.x = nx;
      else this.vel.x = 0;
      const nz = this.pos.z + this.vel.z * sub;
      if (!this._blockedFootAt(this.pos.x, nz)) this.pos.z = nz;
      else this.vel.z = 0;
    }
    this.speed = Math.hypot(this.vel.x, this.vel.z);
    this.throttle = 0;
    this.boosting = false;
    this.handbrake = false;
    this.slip = 0;
    this.footSprinting = sprint && this.speed > CFG.FOOT_SPEED * 0.9;
    this.lean = damp(this.lean, 0, 12, dt);
    this.recoil = damp(this.recoil, 0, 16, dt);
    this.gunKick = damp(this.gunKick, 0, 18, dt);
    this.riderFlinch = damp(this.riderFlinch, 0, 7, dt);
    this.accelVis = damp(this.accelVis, 0, 8, dt);
    this.steerVis = damp(this.steerVis, 0, 8, dt);
    this.knifeKick = damp(this.knifeKick, 0, 12, dt);
    if (this.footMixer) {
      const moving = this.speed > 0.35;
      this._setFootBase(moving ? 'aim_run' : 'aim_idle', 0.16);
      if (this._footBaseAction) {
        this._footBaseAction.setEffectiveTimeScale(moving ? clamp(0.75 + this.speed / 7, 0.8, 1.4) : 1);
      }
      this.footMixer.update(dt);
    }
    if (this.footRig) {
      const bob = this.speed > 0.35 ? Math.sin(this.clock * (this.footSprinting ? 12 : 8.5)) * 0.012 : 0;
      this.footRig.position.y = -CFG.RIDE_HEIGHT + bob + this.recoil * 0.006;
      this.footRig.rotation.x = -this.recoil * 0.02;
      this.footRig.rotation.z = this.knifeKick * 0.16;
    }
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;
  }

  _playUpper(name, { fadeIn = 0.05, timeScale = 1, restart = false } = {}) {
    const act = this.riderUpperActions && this.riderUpperActions[name];
    if (!act) return false;
    if (this._upperName === 'reload' && name !== 'reload') return false; // 换弹动作不打断
    if (this._upper === act) {
      if (!restart && act.isRunning() && !act.paused) return true;
      act.paused = false;
      act.time = 0;
      act.setEffectiveWeight(1);
      act.setEffectiveTimeScale(timeScale);
      act.play();
      return true;
    }
    if (this._upper) this._upper.fadeOut(0.07);
    if (this._upperFade) { this._upperFade.action.stop(); this._upperFade = null; }
    act.reset();
    act.setLoop(THREE.LoopOnce, 1);
    act.clampWhenFinished = true;
    act.setEffectiveTimeScale(timeScale);
    act.setEffectiveWeight(1);
    act.fadeIn(fadeIn);
    act.play();
    this._upper = act;
    this._upperName = name;
    return true;
  }

  consumeBump() {
    const b = this.bump;
    this.bump = 0;
    return b;
  }

  // daylight: 0 夜晚 … 1 白天；同步骑手补光、车灯与接触阴影浓度
  setDaylight(daylight) {
    const t = clamp(Number(daylight), 0, 1);
    this.daylight = t;
    if (this.riderFill) this.riderFill.intensity = 1.6 - 1.1 * t;
    if (this.shadow) setShadowDaylight(this.shadow, t);
    if (this.footShadow) setShadowDaylight(this.footShadow, t);
  }

  getForward() {
    return FORWARD.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  getRight() {
    return RIGHT.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  // 摩托胶囊碰撞：车身中心 + 前轮 + 后轮三个圆，避免车头/车尾穿进墙体与绿篱
  _blockedAt(x, z) {
    const y = this.pos.y;
    if (collidesGroundObstacle(x, z, y, 0.46)) return true;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    if (collidesGroundObstacle(x + fx * 0.78, z + fz * 0.78, y, 0.36)) return true;
    if (collidesGroundObstacle(x - fx * 0.68, z - fz * 0.68, y, 0.36)) return true;
    return false;
  }

  getMuzzleWorld(side = null, out = new THREE.Vector3()) {
    if (this.mode === 'foot') {
      if (this.footWeapon === 'rifle' && this.footMuzzle) {
        this.root.updateMatrixWorld(true);
        return this.footMuzzle.getWorldPosition(out);
      }
      return out.copy(this.pos).addScaledVector(this.getForward(), 0.62);
    }
    if (this.rifleMuzzle) {
      this.root.updateMatrixWorld(true);
      return this.rifleMuzzle.getWorldPosition(out);
    }
    const useRight = side === null ? true : side > 0;
    const gun = this.guns[useRight ? 'right' : 'left'];
    if (gun) {
      this.root.updateMatrixWorld(true);
      return gun.localToWorld(out.set(0, 0, -0.66));
    }
    return out.copy(this.pos).addScaledVector(this.getForward(), 0.9);
  }

  update(dt, input, keymap, settings) {
    this.clock += dt;
    // 悬挂弹簧（始终推进，停车/失败时也会回弹归位；V1.3 再放软弹簧，过坎更有重量）
    this.suspVel += (-this.susp * 82 - this.suspVel * 10) * dt;
    this.susp += this.suspVel * dt;
    if (this._upperFade) {
      this._upperFade.t -= dt;
      if (this._upperFade.t <= 0) { this._upperFade.action.stop(); this._upperFade = null; }
    }
    if (this.mode === 'foot') {
      this._updateFoot(dt, input, keymap, settings);
      return;
    }
    if (!this.active) {
      this.steerVis = damp(this.steerVis, 0, 8, dt);
      this.accelVis = damp(this.accelVis, 0, 6, dt);
      this.gunKick = damp(this.gunKick, 0, 18, dt);
      this.riderFlinch = damp(this.riderFlinch, 0, 7, dt);
      if (this.riderMixer) {
        this._playBase('aim_crouch_idle');
        this.riderMixer.update(dt);
      }
      this._syncVisual();
      return;
    }

    const yawBefore = this.yaw;
    const look = input.consumeLook();
    const sens = CFG.LOOK_SENS * (settings.sensitivity ?? 1) * (this.ads ? CFG.ADS_SENS : 1);
    this.yaw -= look.x * sens;
    this.pitch -= (settings.invertY ? -1 : 1) * look.y * sens;
    this.pitch = clamp(this.pitch, CFG.PITCH_MIN, CFG.PITCH_MAX);

    const down = (code) => (code ? input.isDown(code) : false);
    const throttleInput = (down(keymap.forward) ? 1 : 0) - (down(keymap.back) ? 1 : 0);
    const steerInput = (down(keymap.left) ? 1 : 0) - (down(keymap.right) ? 1 : 0);
    const shiftDown = down(keymap.boost);
    const handbrake = down(keymap.up);

    // 车把转向：A/D 先经过更慢的一阶惯性再作用于车头（不再瞬间打满）；高速时转向权重下降，车身更沉
    this.steerState = damp(this.steerState, steerInput, 2.8, dt);
    if (Math.abs(this.steerState) > 0.002) {
      const dir = this.speed < -0.2 ? -1 : 1;
      const sp = Math.abs(this.speed);
      const steerFactor = clamp(sp / 10, 0.14, 1) / (1 + sp * 0.02);
      this.yaw += this.steerState * dir * CFG.BIKE_TURN_RATE * steerFactor * dt;
    }
    this.yaw = wrapAngle(this.yaw);
    const yawDelta = wrapAngle(this.yaw - yawBefore);
    const turnRate = dt > 0 ? yawDelta / dt : 0;

    const overdriving = this.overdrive > 0;
    const canBoost = shiftDown && throttleInput > 0 && this.boostEnergy > 0.002 && !handbrake;
    this.boosting = canBoost;
    this.handbrake = !!handbrake;
    this.throttle = throttleInput;

    const speedMul = overdriving ? CFG.OVERDRIVE_SPEED_MUL : 1;
    let targetSpeed = 0;
    let approach = CFG.BIKE_COAST;

    if (handbrake) {
      targetSpeed = 0;
      approach = CFG.DECEL;
    } else if (throttleInput > 0) {
      targetSpeed = (canBoost ? CFG.BOOST : CFG.CRUISE) * speedMul;
      if (this.speed < targetSpeed) {
        approach = canBoost ? CFG.ACCEL * 1.85 : CFG.ACCEL;
      } else {
        approach = CFG.BIKE_OVERSPEED_DECEL;
      }
    } else if (throttleInput < 0) {
      if (this.speed > 0.6) {
        targetSpeed = 0;
        approach = CFG.DECEL;
      } else {
        targetSpeed = -CFG.BIKE_REVERSE;
        approach = CFG.ACCEL * 0.65;
      }
    } else {
      targetSpeed = 0;
      approach = CFG.BIKE_COAST;
    }

    const diff = targetSpeed - this.speed;
    const step = approach * dt;
    if (Math.abs(diff) <= step) this.speed = targetSpeed;
    else this.speed += Math.sign(diff) * step;

    if (this.boosting && !overdriving) {
      this.boostEnergy = clamp(this.boostEnergy - CFG.BOOST_DRAIN * dt, 0, 1);
    } else {
      this.boostEnergy = clamp(this.boostEnergy + CFG.BOOST_REGEN * dt, 0, 1);
    }

    if (this.overdrive > 0) {
      this.overdrive = Math.max(0, this.overdrive - dt);
    }

    const fwd = this.getForward();
    // 行进方向惯性：低速抓地快，高速转向时行进方向滞后于车头 → 轻微甩尾/侧滑，车身更有分量
    if (!this._moveDir) this._moveDir = { x: fwd.x, z: fwd.z };
    const spNow = Math.abs(this.speed);
    const grip = spNow < 0.8 ? 30 : 3.0 + clamp(7.5 - spNow * 0.42, 1.7, 7.5);
    const align = 1 - Math.exp(-grip * dt);
    this._moveDir.x += (fwd.x - this._moveDir.x) * align;
    this._moveDir.z += (fwd.z - this._moveDir.z) * align;
    const ml = Math.hypot(this._moveDir.x, this._moveDir.z) || 1;
    this._moveDir.x /= ml; this._moveDir.z /= ml;
    const dotF = clamp(this._moveDir.x * fwd.x + this._moveDir.z * fwd.z, -1, 1);
    this.slip = spNow > 2 ? Math.acos(dotF) : 0;
    this.vel.set(this._moveDir.x * this.speed, 0, this._moveDir.z * this.speed);

    // 碰撞移动（高速时用子步，防穿透）。
    const steps = Math.abs(this.speed) * dt > 0.9 ? 2 : 1;
    const sub = dt / steps;
    let bump = 0;
    for (let s = 0; s < steps; s++) {
      const nx = this.pos.x + this.vel.x * sub;
      if (!this._blockedAt(nx, this.pos.z)) {
        this.pos.x = nx;
      } else {
        if (Math.abs(this.vel.x) > 4) bump = Math.max(bump, Math.abs(this.vel.x));
        this.vel.x = 0;
      }
      const nz = this.pos.z + this.vel.z * sub;
      if (!this._blockedAt(this.pos.x, nz)) {
        this.pos.z = nz;
      } else {
        if (Math.abs(this.vel.z) > 4) bump = Math.max(bump, Math.abs(this.vel.z));
        this.vel.z = 0;
      }
    }
    if (bump > 0) {
      this.speed *= 0.2;
      this.bump = Math.max(this.bump, bump);
      this.suspVel += clamp(bump * 0.055, 0, 1.0);
      // 撞墙后车头方向与行进方向重新对齐，避免持续顶着墙抖动
      if (this._moveDir) { this._moveDir.x = fwd.x; this._moveDir.z = fwd.z; }
      this.slip = 0;
    }
    if (this.boosting && !this._wasBoosting) this.suspVel += 0.3; // 冲刺点火时车身后蹲
    this._wasBoosting = this.boosting;

    // 转弯侧倾（更慢更沉，压弯时能明显看出车身重量）
    const leanTarget = clamp(-turnRate * Math.min(Math.abs(this.speed), 30) * 0.030, -0.68, 0.68);
    this.lean = damp(this.lean, leanTarget, 5.0, dt);
    this.recoil = damp(this.recoil, 0, 16, dt);
    this.wheelSpin += (this.speed / 0.34) * dt;
    this._engineHeat = damp(this._engineHeat, this.boosting ? 1 : 0, 4, dt);

    const accelRaw = dt > 0 ? (this.speed - this._lastSpeed) / dt : 0;
    this._lastSpeed = this.speed;
    this.accelVis = damp(this.accelVis, clamp(accelRaw / 7, -1, 1), 3.4, dt);
    this.steerVis = damp(this.steerVis, clamp(this.steerState + turnRate * 0.4, -1.3, 1.3), 4.5, dt);
    this.gunKick = damp(this.gunKick, 0, 18, dt);
    this.riderFlinch = damp(this.riderFlinch, 0, 7, dt);

    // 骑手动画：停车待机 / 骑行循环，按车速调整步伐节奏
    if (this.riderMixer) {
      this._playBase(this._desiredBase());
      if (this._riderBaseAction) {
        // 基础骑姿永远冻结；车体起伏/侧倾与上半身动作由 pivot 和 upper actions 提供。
        this._riderBaseAction.setEffectiveTimeScale(0);
      }
      this.riderMixer.update(dt);
    }
    this._syncVisual();
  }

  _syncVisual() {
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;

    const overdriving = this.overdrive > 0;
    const boost = this.boosting;
    const speedN = clamp(Math.abs(this.speed) / 15, 0, 1);
    const rumble = Math.sin(this.clock * 17) * 0.006 * speedN + Math.sin(this.clock * 61) * 0.0016 * (0.35 + 0.65 * speedN);
    // 悬挂压缩 + 路面震动；加速抬头、刹车点头
    this.visual.position.y = -CFG.RIDE_HEIGHT - this.susp + rumble;
    this.visual.rotation.z = -this.lean;
    this.visual.rotation.x = (boost ? 0.05 : 0) + this.recoil * 0.02 + this.accelVis * 0.042 - this.susp * 0.065;

    if (this.fork) this.fork.rotation.y = this.steerVis * 0.36;
    for (const w of this.wheels) w.rotation.x = -this.wheelSpin; // 车头朝 -Z：正向前滚时轮顶向 -Z 转
    if (this.rider) {
      this.rider.position.y = Math.sin(this.clock * 7.5) * 0.012 * speedN;
      this.rider.rotation.z = -this.lean * 0.24;
      this.rider.rotation.x = this.recoil * 0.012;
    }
    if (this.riderPivot) {
      const bob = Math.sin(this.clock * 7.5) * 0.014 * speedN;
      const tuck = (boost || overdriving) ? 1 : 0;
      this.riderPivot.position.y = 0.32 + bob - this.susp * 0.55;
      this.riderPivot.position.z = 0.03 + this.recoil * 0.02;
      this.riderPivot.rotation.z = -this.lean * 0.4;
      this.riderPivot.rotation.x = -tuck * 0.07 + this.riderFlinch * 0.075 + this.recoil * 0.022 + this.accelVis * 0.045;
    }
    if (this.rifle) {
      if (this.gunHand) {
        const k = this.gunKick;
        // 枪口后坐：在右手骨骼空间里沿枪管后移、轻微上抬，并带出侧倾摆动
        this.rifle.position.copy(this.gunBasePos)
          .addScaledVector(this.gunBack, k * 5.0)
          .addScaledVector(this.gunUp, k * 1.2);
        _gunQ.setFromAxisAngle(_gunX, k * 0.07);
        _gunQ2.setFromAxisAngle(_gunZ, -this.lean * 0.2 + this.steerVis * 0.12);
        this.rifle.quaternion.copy(this.gunBaseQuat).multiply(_gunQ).multiply(_gunQ2);
      }
    }

    const flicker = 0.9 + Math.sin(this.clock * 43) * 0.1;
    for (const glow of this.exhausts) {
      const s = 0.34 + (boost ? 0.3 : 0) + this._engineHeat * 0.18;
      glow.scale.set(s * flicker, s * flicker, 1);
      glow.material.color.setHex(overdriving ? 0x78d9ff : 0xff8a36);
      glow.material.opacity = 0.24 + (boost ? 0.28 : 0) + this._engineHeat * 0.1;
    }
    for (const gun of Object.values(this.guns)) {
      const m = gun.userData.muzzle;
      if (m) m.material.opacity = 0.35 + this.recoil * 0.5;
    }
    if (this.headlight) {
      this.headlight.intensity = (1.0 - 0.75 * this.daylight) + (boost ? 0.5 : 0);
      this.headlight.color.setHex(overdriving ? 0x9bd9ff : 0xd8efff);
    }
    if (this.headlightGlow) {
      this.headlightGlow.material.opacity = 0.18 + 0.38 * (1 - this.daylight) + (boost ? 0.12 : 0);
    }
    if (this.tailLight) {
      const braking = this.handbrake || this.throttle < 0;
      this.tailLight.material.opacity = braking ? 0.85 : 0.5 + (boost ? 0.18 : 0);
      const ts = braking ? 1.25 : 1;
      this.tailLight.scale.set(0.42 * ts, 0.3 * ts, 1);
    }
    if (this.coreGlow) {
      const s = 0.42 + Math.sin(this.clock * 4.1) * 0.04 + (boost ? 0.2 : 0);
      this.coreGlow.scale.set(s, s, 1);
      this.coreGlow.material.color.setHex(overdriving ? 0x7bd7ff : 0xffb14a);
    }
    for (const m of this.armorMats) {
      if (!m || !m.emissive) continue;
      m.emissiveIntensity = overdriving ? 1.25 : 0.5;
    }
    this.root.visible = this.active ? !this.ads : this.root.visible;
  }
}
