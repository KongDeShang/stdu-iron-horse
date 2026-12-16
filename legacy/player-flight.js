// 玩家：MARK-00 战甲模型、悬浮飞行控制器、风格槽/过载
import { CFG, START, COLORS } from './config.js';
import { collidesPlayer, minAltitudeAt } from './map.js';
import { clamp, damp } from './geom.js';
import { getGlowTexture } from './textures.js';

const FORWARD = new THREE.Vector3();
const RIGHT = new THREE.Vector3();
const TARGET = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class Player {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'player';
    this.visual = new THREE.Group();
    this.root.add(this.visual);
    scene.add(this.root);

    this.pos = new THREE.Vector3(START.x, START.y, START.z);
    this.vel = new THREE.Vector3();
    this.yaw = START.yaw;
    this.pitch = START.pitch;
    this.boostEnergy = 1;
    this.style = 0;
    this.overdrive = 0;
    this.boosting = false;
    this.recoil = 0;
    this.clock = 0;
    this.bump = 0;
    this.bumpCooldown = 0;
    this.active = true;
    this.radius = CFG.PLAYER_RADIUS;
    this.height = 2.45;
    this.lastMuzzleSide = 1;

    this._buildModel();
    this._syncVisual();
  }

  _buildModel() {
    const armorRed = new THREE.MeshStandardMaterial({
      color: 0x9e2b1e, roughness: 0.42, metalness: 0.58,
      emissive: 0x2a0603, emissiveIntensity: 0.55,
    });
    const armorGold = new THREE.MeshStandardMaterial({
      color: 0xd28d2f, roughness: 0.36, metalness: 0.65,
      emissive: 0x2a1704, emissiveIntensity: 0.5,
    });
    const dark = new THREE.MeshStandardMaterial({
      color: 0x141b24, roughness: 0.62, metalness: 0.4,
      emissive: 0x030609, emissiveIntensity: 0.4,
    });
    const glowCyan = new THREE.MeshBasicMaterial({ color: 0x9cf4ff, toneMapped: false });
    const flameGeo = new THREE.ConeGeometry(0.16, 0.95, 10, 1, true);
    const flameMats = [];
    for (let i = 0; i < 2; i++) {
      const fm = new THREE.MeshBasicMaterial({
        color: 0xff8a33, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending,
        depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      });
      flameMats.push(fm);
    }
    this.armorMats = [armorRed, armorGold, dark];
    this.flameMats = flameMats;
    this.engineGlows = [];

    // 躯干
    const torsoGeo = THREE.CapsuleGeometry
      ? new THREE.CapsuleGeometry(0.33, 0.45, 4, 10)
      : new THREE.CylinderGeometry(0.33, 0.37, 0.9, 10);
    const torso = new THREE.Mesh(torsoGeo, armorRed);
    torso.position.y = 0.1;
    torso.scale.set(1.15, 1, 0.82);
    this.visual.add(torso);

    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.28, 0.18), armorGold);
    chest.position.set(0, 0.26, -0.25);
    this.visual.add(chest);

    const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.28, 8), dark);
    waist.position.y = -0.38;
    this.visual.add(waist);

    const hips = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.26, 0.38), armorRed);
    hips.position.y = -0.52;
    this.visual.add(hips);

    // 头
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.255, 14, 10), armorRed);
    head.position.set(0, 0.78, 0);
    head.scale.set(1, 1.05, 1);
    this.visual.add(head);
    const face = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.27, 0.1), armorGold);
    face.position.set(0, 0.79, -0.22);
    this.visual.add(face);
    this.eyeMat = glowCyan;
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.035, 0.025), glowCyan);
      eye.position.set(sx * 0.075, 0.81, -0.275);
      this.visual.add(eye);
    }
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.4), armorGold);
    crest.position.set(0, 1.02, 0.02);
    this.visual.add(crest);

    // 肩甲
    for (const sx of [-1, 1]) {
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.185, 10, 8), armorRed);
      shoulder.position.set(sx * 0.5, 0.42, 0);
      shoulder.scale.set(1.2, 0.72, 1.0);
      this.visual.add(shoulder);
      // 上臂
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.46, 8), armorRed);
      upper.position.set(sx * 0.58, 0.1, 0);
      upper.rotation.z = -sx * 0.14;
      this.visual.add(upper);
      // 小臂朝前（掌心炮姿态）
      const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.12, 0.46, 8), armorRed);
      fore.position.set(sx * 0.6, -0.08, -0.28);
      fore.rotation.x = Math.PI / 2;
      this.visual.add(fore);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.108, 0.07, 8), armorGold);
      cuff.position.set(sx * 0.6, -0.08, -0.49);
      cuff.rotation.x = Math.PI / 2;
      this.visual.add(cuff);
      // 手掌 + 掌心炮光斑
      const palm = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.1, 0.12, 8), dark);
      palm.position.set(sx * 0.6, -0.08, -0.54);
      palm.rotation.x = Math.PI / 2;
      this.visual.add(palm);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: getGlowTexture(), color: 0x8ff0ff, transparent: true, opacity: 0.82,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      }));
      glow.position.set(sx * 0.6, -0.08, -0.62);
      glow.scale.set(0.48, 0.48, 1);
      this.visual.add(glow);
      if (sx > 0) this.rightPalm = palm;
      else this.leftPalm = palm;
    }

    // 腿
    for (const sx of [-1, 1]) {
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.11, 0.55, 8), armorRed);
      thigh.position.set(sx * 0.19, -0.85, 0.02);
      this.visual.add(thigh);
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.13, 0.55, 8), dark);
      shin.position.set(sx * 0.21, -1.28, 0.02);
      this.visual.add(shin);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.16, 0.4), armorGold);
      boot.position.set(sx * 0.21, -1.58, -0.06);
      this.visual.add(boot);
    }

    // 喷气背包
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.18), armorRed);
    pack.position.set(0, 0.26, 0.34);
    this.visual.add(pack);
    const packTrim = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.06, 0.185), armorGold);
    packTrim.position.set(0, 0.49, 0.34);
    this.visual.add(packTrim);
    for (const sx of [-1, 1]) {
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.11, 0.22, 8), dark);
      nozzle.position.set(sx * 0.17, -0.18, 0.39);
      this.visual.add(nozzle);
      const flame = new THREE.Mesh(flameGeo, flameMats[sx > 0 ? 1 : 0]);
      flame.position.set(sx * 0.17, -0.75, 0.39);
      flame.rotation.x = Math.PI; // 尖端朝下
      flame.name = sx > 0 ? 'flame-r' : 'flame-l';
      this.visual.add(flame);
      if (sx < 0) this.flameL = flame; else this.flameR = flame;
      const engineGlow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: getGlowTexture(), color: 0xff8a3c, transparent: true, opacity: 0.72,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
      }));
      engineGlow.position.set(sx * 0.17, -0.28, 0.39);
      engineGlow.scale.set(0.9, 0.9, 1);
      this.visual.add(engineGlow);
      this.engineGlows.push(engineGlow);
    }

    const packGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: getGlowTexture(), color: 0xff9a3c, transparent: true, opacity: 0.6,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
    }));
    packGlow.position.set(0, 0.02, 0.45);
    packGlow.scale.set(1.5, 1.5, 1);
    this.visual.add(packGlow);
    this.packGlow = packGlow;

    // 胸口反应堆
    const core = new THREE.Mesh(new THREE.CircleGeometry(0.105, 16), glowCyan);
    core.position.set(0, 0.25, -0.34);
    core.rotation.y = Math.PI;
    this.visual.add(core);
    const coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: getGlowTexture(), color: 0x75eaff, transparent: true, opacity: 0.72,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
    }));
    coreGlow.position.set(0, 0.25, -0.42);
    coreGlow.scale.set(0.7, 0.7, 1);
    this.visual.add(coreGlow);
    this.coreGlow = coreGlow;

    // 机身灯（局部照亮周边与喷口）
    this.engineLight = new THREE.PointLight(0xffa04a, 1.1, 22, 2);
    this.engineLight.position.set(0, 0.1, 0.3);
    this.visual.add(this.engineLight);
  }

  reset(x = START.x, y = START.y, z = START.z, yaw = START.yaw, pitch = START.pitch) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = pitch;
    this.boostEnergy = 1;
    this.style = 0;
    this.overdrive = 0;
    this.boosting = false;
    this.recoil = 0;
    this.bump = 0;
    this.active = true;
    this.root.visible = true;
    this._syncVisual();
  }

  teleport(x, y, z, yaw = this.yaw, pitch = this.pitch) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = pitch;
    this._syncVisual();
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
    this.recoil = 1;
  }

  consumeBump() {
    const b = this.bump;
    this.bump = 0;
    return b;
  }

  getForward() {
    return FORWARD.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  getRight() {
    return RIGHT.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  getMuzzleWorld(side = null, out = new THREE.Vector3()) {
    const useRight = side === null ? true : side > 0;
    const palm = useRight ? this.rightPalm : this.leftPalm;
    if (palm) {
      this.root.updateMatrixWorld(true);
      return palm.getWorldPosition(out);
    }
    return out.copy(this.pos).addScaledVector(this.getForward(), 0.6).addScaledVector(this.getRight(), useRight ? 0.55 : -0.55);
  }

  update(dt, input, keymap, settings, upgrades) {
    this.clock += dt;

    if (!this.active) {
      this._syncVisual();
      return;
    }

    // 鼠标视角
    const look = input.consumeLook();
    const sens = CFG.LOOK_SENS * (settings.sensitivity ?? 1);
    this.yaw -= look.x * sens;
    this.pitch -= (settings.invertY ? -1 : 1) * look.y * sens;
    this.pitch = clamp(this.pitch, CFG.PITCH_MIN, CFG.PITCH_MAX);

    const down = (code) => input.isDown(code);
    const moveF = (down(keymap.forward) ? 1 : 0) - (down(keymap.back) ? 1 : 0);
    const moveR = (down(keymap.right) ? 1 : 0) - (down(keymap.left) ? 1 : 0);
    const vertical = (down(keymap.up) ? 1 : 0) - (down(keymap.down) ? 1 : 0);
    const shiftDown = down(keymap.boost) || down('ShiftLeft') || down('ShiftRight');

    const hasInput = moveF !== 0 || moveR !== 0 || vertical !== 0;
    const overdriving = this.overdrive > 0;
    const canBoost = shiftDown && this.boostEnergy > 0.001 && hasInput;
    this.boosting = canBoost;
    const speedMul = overdriving ? CFG.OVERDRIVE_SPEED_MUL : 1;

    const fwd = this.getForward();
    const right = this.getRight();
    let tx = fwd.x * moveF + right.x * moveR;
    let tz = fwd.z * moveF + right.z * moveR;
    const hlen = Math.hypot(tx, tz);
    if (hlen > 1) { tx /= hlen; tz /= hlen; }
    const hSpeed = (this.boosting ? CFG.BOOST : CFG.CRUISE) * speedMul;
    let vSpeed = CFG.VERTICAL * (this.boosting ? 1.15 : 1);
    TARGET.set(tx * hSpeed, vertical * vSpeed, tz * hSpeed);

    const targetLen = TARGET.length();
    const delta = TARGET.clone().sub(this.vel);
    const maxDelta = (targetLen > 0.01 ? CFG.ACCEL : CFG.DECEL) * dt;
    if (delta.length() <= maxDelta) this.vel.copy(TARGET);
    else this.vel.addScaledVector(delta.normalize(), maxDelta);

    // 冲刺能量
    if (this.boosting && !overdriving) {
      this.boostEnergy = clamp(this.boostEnergy - CFG.BOOST_DRAIN * dt, 0, 1);
    } else {
      this.boostEnergy = clamp(this.boostEnergy + CFG.BOOST_REGEN * dt, 0, 1);
    }

    if (this.overdrive > 0) {
      this.overdrive = Math.max(0, this.overdrive - dt);
    }

    // 碰撞移动（最多 2 个子步，防高速穿透）
    const steps = dt > 0.028 ? 2 : 1;
    const sub = dt / steps;
    let bump = 0;
    for (let s = 0; s < steps; s++) {
      let nx = this.pos.x + this.vel.x * sub;
      if (!collidesPlayer(nx, this.pos.z, this.pos.y, this.radius)) {
        this.pos.x = nx;
      } else {
        if (Math.abs(this.vel.x) > 7) bump = Math.max(bump, Math.abs(this.vel.x));
        this.vel.x = 0;
      }
      let nz = this.pos.z + this.vel.z * sub;
      if (!collidesPlayer(this.pos.x, nz, this.pos.y, this.radius)) {
        this.pos.z = nz;
      } else {
        if (Math.abs(this.vel.z) > 7) bump = Math.max(bump, Math.abs(this.vel.z));
        this.vel.z = 0;
      }
      const minY = minAltitudeAt(this.pos.x, this.pos.z);
      let ny = this.pos.y + this.vel.y * sub;
      if (ny > CFG.CEILING) {
        ny = CFG.CEILING;
        if (this.vel.y > 0) this.vel.y = 0;
      }
      if (ny < minY) {
        ny = minY;
        if (this.vel.y < 0) this.vel.y = 0;
      }
      this.pos.y = ny;
    }
    if (bump > 0) this.bump = Math.max(this.bump, bump);

    this.recoil = damp(this.recoil, 0, 16, dt);
    this._syncVisual();
  }

  _syncVisual() {
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;

    const overdriving = this.overdrive > 0;
    const boost = this.boosting;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const fwd = this.getForward();
    const right = this.getRight();
    const fSpeed = this.vel.x * fwd.x + this.vel.z * fwd.z;
    const rSpeed = this.vel.x * right.x + this.vel.z * right.z;
    const forwardFactor = clamp(fSpeed / CFG.CRUISE, -0.8, 1.4);
    const strafeFactor = clamp(rSpeed / CFG.CRUISE, -1, 1);
    const hover = Math.sin(this.clock * 2.15) * 0.035;

    this.visual.position.y = hover + this.recoil * 0.015;
    this.visual.position.z = this.recoil * 0.055;
    this.visual.rotation.x = clamp(this.pitch * 0.34 - forwardFactor * 0.13 - clamp(this.vel.y / 30, -0.2, 0.25) * 0.3, -0.62, 0.4);
    this.visual.rotation.z = -strafeFactor * 0.2;

    // 喷口与光效
    const lift = clamp(0.35 + (this.vel.y > 0 ? 0.5 : 0) + (boost ? 0.75 : 0) + (this.overdrive > 0 ? 0.3 : 0), 0.22, 1.7);
    const flicker = 0.92 + Math.sin(this.clock * 46) * 0.08;
    if (this.flameL) {
      this.flameL.scale.set(1, lift * flicker, 1);
      this.flameL.material.opacity = (boost ? 0.82 : 0.32) * (overdriving ? 1 : 0.9);
      this.flameL.material.color.setHex(overdriving ? 0x7dd6ff : 0xff8630);
    }
    if (this.flameR) {
      const f2 = 0.92 + Math.sin(this.clock * 49 + 1.3) * 0.08;
      this.flameR.scale.set(1, lift * f2, 1);
      this.flameR.material.opacity = (boost ? 0.82 : 0.32) * (overdriving ? 1 : 0.9);
      this.flameR.material.color.setHex(overdriving ? 0x7dd6ff : 0xff8630);
    }
    if (this.packGlow) {
      const s = 1.35 + lift * 0.75;
      this.packGlow.scale.set(s, s, 1);
      this.packGlow.material.color.setHex(overdriving ? 0x7ad6ff : 0xff9a3c);
      this.packGlow.material.opacity = 0.55 + lift * 0.14;
    }
    if (this.engineGlows) {
      const gs = 0.62 + lift * 0.55;
      for (const g of this.engineGlows) {
        g.scale.set(gs, gs * 1.25, 1);
        g.material.color.setHex(overdriving ? 0x7ad6ff : 0xff8a3c);
        g.material.opacity = 0.45 + lift * 0.28;
      }
    }
    if (this.engineLight) {
      this.engineLight.intensity = 1.0 + lift * 1.1;
      this.engineLight.color.setHex(overdriving ? 0x79d8ff : 0xffa04a);
    }
    if (this.coreGlow) {
      const s = 0.6 + Math.sin(this.clock * 3.1) * 0.05 + (overdriving ? 0.35 : 0);
      this.coreGlow.scale.set(s, s, 1);
      this.coreGlow.material.color.setHex(overdriving ? 0xffc36a : 0x75eaff);
    }
    if (this.eyeMat) this.eyeMat.color.setHex(overdriving ? 0xffd589 : 0x9cf4ff);
    for (let i = 0; i < this.armorMats.length; i++) {
      const m = this.armorMats[i];
      if (!m || !m.emissive) continue;
      m.emissiveIntensity = overdriving ? 1.35 : (i === 0 ? 0.55 : 0.5);
    }
    this.root.visible = this.active || this.root.visible;
  }
}
