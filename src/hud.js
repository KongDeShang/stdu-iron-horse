// HUD、小地图、目标标记、提示与横幅
import { CFG, NODES, GATE } from './config.js';
import { CAMPUS, BBOX } from './map.js';
import { clamp, formatDuration } from './geom.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor() {
    this.root = $('hud');
    this.objCount = $('obj-count');
    this.objState = $('obj-state');
    this.objGuide = $('objective-guide');
    this.ogArrow = $('og-arrow');
    this.ogTitle = $('og-title');
    this.ogSub = $('og-sub');
    this.ogDist = $('og-dist');
    this.objSteps = $('objective-steps');
    this._lastGuide = '';
    this.metaScore = $('hud-score');
    this.metaTime = $('hud-time');
    this.location = $('hud-location');
    this.landmarks = $('hud-landmarks');
    this.band = $('hud-band');
    this.bandHint = $('hud-band-hint');
    this.altCursor = $('alt-cursor');
    this.altValue = $('alt-value');
    this.speed = $('hud-speed');
    this.healthBar = $('hud-health');
    this.healthVal = $('hud-health-val');
    this.healthRow = this.healthBar ? this.healthBar.closest('.meter-row') : null;
    this.speedFill = $('hud-speed-fill');
    this.magFill = $('hud-mag-fill');
    this.clusterState = $('hud-cluster-state');
    this.energy = $('hud-energy');
    this.energyVal = $('hud-energy-val');
    this.energyRow = this.energy ? this.energy.closest('.meter-row') : null;
    this.heat = $('hud-heat');
    this.heatVal = $('hud-heat-val');
    this.heatRow = this.heat ? this.heat.closest('.meter-row') : null;
    this.styleRing = $('style-ring');
    this.stylePct = $('style-pct');
    this.overdriveTag = $('overdrive-tag');
    this.overdriveTime = $('overdrive-time');
    this.weaponState = $('weapon-state');
    this.weaponStateTitle = $('weapon-state-title');
    this.weaponStateSub = $('weapon-state-sub');
    this.weaponStateFill = $('weapon-state-fill');
    this._weaponStateKey = '';
    this.promptEl = $('interact-prompt');
    this.promptKey = $('prompt-key');
    this.promptText = $('prompt-text');
    this.promptSub = $('prompt-sub');
    this.promptProgress = $('prompt-progress');
    this.dangerVignette = $('danger-vignette');
    this.flashVignette = $('flash-vignette');
    this.speedFx = $('speed-fx');
    this.dangerLabel = $('danger-label');
    this.bannerLayer = $('banner-layer');
    this.markersLayer = $('markers');
    this.hitmarkerEl = $('hitmarker');
    this.damageLayer = $('damage-layer');
    this.crosshair = $('crosshair');
    this.minimapCanvas = $('minimap');
    this.minimapCtx = this.minimapCanvas.getContext('2d');
    // 3DGS 实景正射底图（由高斯泼溅模型离线烘焙并对齐到 V3 坐标系）
    this._minimapOrtho = new Image();
    this._minimapOrtho.src = 'assets/v3gs/campus_ortho.jpg';
    this.mapCoords = $('minimap-coords');
    this.mapHostiles = $('minimap-zcount');
    this.controlHint = $('control-hint');
    this.ammoRow = $('ammo-row');
    this.ammoEl = $('hud-ammo');
    this.ammoPips = $('ammo-pips');
    this.reserveEl = $('hud-reserve');
    this.ammoTag = $('ammo-tag');
    this.reloadBar = $('hud-reload');
    this._lastReserveText = '';
    this.killFeedEl = $('kill-feed');
    this.hurtDirsEl = $('hurt-dirs');
    this.hurtDirs = [];
    this._lastAmmoText = '';
    this.nodePips = {
      west: $('node-pip-west'),
      library: $('node-pip-library'),
      canteen: $('node-pip-canteen'),
    };

    this.flashLevel = 0;
    this._flashColor = 'rgba(255,120,50,.55)';
    this._hitTimer = null;
    this._hintFaded = false;
    this._lastMapDraw = 0;
    this._lastPrompt = '';
    this._lastLocation = '';
    // 伤害飘字池：{ el, x, y, life, maxLife, drift }
    this.damageNumbers = [];
    this._dmgProj = new THREE.Vector3();
    this.MAX_DAMAGE_NUMBERS = 28;

    this.markers = new Map();
    for (const def of NODES) this._makeMarker(def.id, def.short, 'node');
    this._makeMarker(GATE.id, GATE.short, 'gate');

    this._prepareMinimap();
  }

  _makeMarker(id, label, kind) {
    const el = document.createElement('div');
    el.className = `marker ${kind}`;
    const dot = document.createElement('i');
    dot.className = 'm-dot';
    const lab = document.createElement('span');
    lab.className = 'm-label';
    lab.textContent = label;
    el.append(dot, lab);
    this.markersLayer.appendChild(el);
    this.markers.set(id, { el, lab, kind });
  }

  _prepareMinimap() {
    const pad = 10;
    const W = this.minimapCanvas.width, H = this.minimapCanvas.height;
    const scale = Math.min((W - pad * 2) / BBOX.w, (H - pad * 2) / BBOX.d);
    const ox = (W - BBOX.w * scale) / 2;
    const oy = (H - BBOX.d * scale) / 2;
    this.mapT = {
      W, H, scale, ox, oy,
      mx: (x) => ox + (x - BBOX.minX) * scale,
      my: (z) => oy + (z - BBOX.minZ) * scale,
    };
    const m = this.mapT;
    this.boundaryPath = new Path2D();
    CAMPUS.boundary.forEach(([x, z], i) => {
      if (i === 0) this.boundaryPath.moveTo(m.mx(x), m.my(z));
      else this.boundaryPath.lineTo(m.mx(x), m.my(z));
    });
    this.boundaryPath.closePath();
    this.roadPaths = [];
    for (const r of CAMPUS.roads) {
      const pts = r.points || [];
      if (pts.length < 2) continue;
      const p = new Path2D();
      pts.forEach(([x, z], i) => {
        if (i === 0) p.moveTo(m.mx(x), m.my(z));
        else p.lineTo(m.mx(x), m.my(z));
      });
      this.roadPaths.push(p);
    }
    this.buildingPaths = [];
    for (const b of CAMPUS.buildings) {
      const path = new Path2D();
      for (const part of b.parts) {
        part.ring.forEach(([x, z], i) => {
          if (i === 0) path.moveTo(m.mx(x), m.my(z));
          else path.lineTo(m.mx(x), m.my(z));
        });
        path.closePath();
      }
      this.buildingPaths.push({ building: b, path });
    }
  }

  show() {
    this.root.classList.remove('hidden');
    this.root.setAttribute('aria-hidden', 'false');
  }

  hide() {
    this.root.classList.add('hidden');
    this.root.setAttribute('aria-hidden', 'true');
    this.hideDamageNumbers();
    for (const d of this.hurtDirs) if (d.el.parentNode) d.el.parentNode.removeChild(d.el);
    this.hurtDirs.length = 0;
  }

  fadeHint() {
    if (this._hintFaded) return;
    this._hintFaded = true;
    this.controlHint.classList.add('fade');
  }

  banner(title, sub = '', tone = 'cyan', duration = 2600) {
    const el = document.createElement('div');
    el.className = `banner ${tone}`;
    const b = document.createElement('b');
    b.textContent = title;
    el.appendChild(b);
    if (sub) {
      const small = document.createElement('small');
      small.textContent = sub;
      el.appendChild(small);
    }
    this.bannerLayer.appendChild(el);
    while (this.bannerLayer.children.length > 3) this.bannerLayer.firstElementChild.remove();
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 420);
    }, duration);
  }

  // 击杀播报：右上角逐条滑入，几秒后淡出
  killFeed(weapon, target, points, combo = 1, elite = false, headshot = false) {
    if (!this.killFeedEl) return;
    const row = document.createElement('div');
    row.className = `kf-item${elite ? ' elite' : ''}${headshot ? ' head' : ''}`;
    row.innerHTML = `<span class="kf-w">${weapon}</span><i class="kf-ico"></i><span class="kf-t">${target}</span>${headshot ? '<i class="kf-hs">爆头</i>' : ''}<b>+${points}</b>${combo >= 2 ? `<em>×${combo}</em>` : ''}`;
    this.killFeedEl.appendChild(row);
    while (this.killFeedEl.children.length > 5) this.killFeedEl.firstElementChild.remove();
    setTimeout(() => {
      row.classList.add('out');
      setTimeout(() => row.remove(), 360);
    }, 2600);
  }

  // 受击/擦弹方向弧：dx/dz 为「玩家 → 来源」的世界向量，每帧按玩家朝向换算屏幕角度
  hurtDirection(dx, dz, strength = 1, kind = 'hit') {
    if (!this.hurtDirsEl) return;
    const len = Math.hypot(dx, dz);
    if (len < 0.001) return;
    while (this.hurtDirs.length >= 6) {
      const old = this.hurtDirs.shift();
      if (old.el.parentNode) old.el.parentNode.removeChild(old.el);
    }
    const el = document.createElement('i');
    el.className = `hurt-dir ${kind}`;
    el.appendChild(document.createElement('b'));
    this.hurtDirsEl.appendChild(el);
    this.hurtDirs.push({
      el, dx, dz, strength, kind,
      life: 0, maxLife: kind === 'near' ? 0.62 : 1.05,
    });
  }

  _updateHurtDirs(dt, player) {
    const list = this.hurtDirs;
    if (!list.length) return;
    const yaw = player ? player.yaw : 0;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    for (let i = list.length - 1; i >= 0; i--) {
      const d = list[i];
      d.life += dt;
      const t = d.life / d.maxLife;
      if (t >= 1) {
        if (d.el.parentNode) d.el.parentNode.removeChild(d.el);
        list.splice(i, 1);
        continue;
      }
      const f = d.dx * fx + d.dz * fz;
      const r = d.dx * rx + d.dz * rz;
      const ang = Math.atan2(r, f) * 180 / Math.PI;
      const fadeIn = Math.min(1, t / 0.08);
      const fadeOut = 1 - Math.max(0, (t - 0.4) / 0.6);
      const pulse = d.kind === 'hit' && t < 0.2 ? 1.22 - t * 1.1 : 1;
      d.el.style.opacity = (d.strength * fadeIn * fadeOut).toFixed(2);
      d.el.style.transform = `rotate(${ang.toFixed(1)}deg) scale(${pulse.toFixed(3)})`;
    }
  }

  hitmarker(kill = false, head = false) {
    const el = this.hitmarkerEl;
    el.classList.remove('show');
    // 强制重排，让连续命中时缩放动画每次都重新播放
    void el.offsetWidth;
    el.classList.add('show');
    el.classList.toggle('kill', kill);
    el.classList.toggle('head', head && !kill);
    clearTimeout(this._hitTimer);
    this._hitTimer = setTimeout(() => {
      el.classList.remove('show', 'kill', 'head');
    }, kill ? 220 : head ? 160 : 110);
  }

  // 伤害飘字：world 处投影到屏幕，向上飘并淡出。kill 时用金色显示得分与连杀数；爆头用红橙高亮。
  damageNumber(camera, world, amount, { kill = false, combo = 0, headshot = false } = {}) {
    if (!this.damageLayer || !camera) return;
    if (this.damageNumbers.length >= this.MAX_DAMAGE_NUMBERS) {
      const old = this.damageNumbers.shift();
      if (old.el.parentNode) old.el.parentNode.removeChild(old.el);
    }
    const v = this._dmgProj.set(world.x, world.y, world.z);
    const behind = v.clone().applyMatrix4(camera.matrixWorldInverse).z > -0.2;
    if (behind) return;
    v.project(camera);
    const W = window.innerWidth, H = window.innerHeight;
    const el = document.createElement('div');
    el.className = `dmg${kill ? ' kill' : ''}${headshot ? ' head' : ''}`;
    if (kill) {
      let comboTag;
      if (combo >= 2) comboTag = `<small>${headshot ? '爆头 · ' : ''}×${(1 + Math.min(combo - 1, 10) * 0.1).toFixed(1)} 连杀 ${combo}</small>`;
      else comboTag = `<small>${headshot ? '爆头击倒' : '击倒'}</small>`;
      el.innerHTML = `<b>+${amount}</b>${comboTag}`;
    } else if (headshot) {
      el.innerHTML = `<b>${amount}</b><small>爆头</small>`;
    } else {
      el.textContent = String(amount);
    }
    const num = {
      el,
      x: (v.x * 0.5 + 0.5) * W + (Math.random() - 0.5) * 26,
      y: (-v.y * 0.5 + 0.5) * H - 12 + (Math.random() - 0.5) * 14,
      drift: (Math.random() - 0.5) * 34,
      life: 0, maxLife: kill ? 0.95 : headshot ? 0.82 : 0.7,
    };
    el.style.transform = `translate3d(${num.x}px, ${num.y}px, 0) translate(-50%, -50%)`;
    this.damageLayer.appendChild(el);
    this.damageNumbers.push(num);
  }

  _updateDamageNumbers(dt) {
    const list = this.damageNumbers;
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i];
      n.life += dt;
      const t = n.life / n.maxLife;
      if (t >= 1) {
        if (n.el.parentNode) n.el.parentNode.removeChild(n.el);
        list.splice(i, 1);
        continue;
      }
      const rise = 1 - Math.pow(1 - t, 2);          // ease-out 上升
      const pop = t < 0.12 ? 1.35 - (t / 0.12) * 0.35 : 1;
      const alpha = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
      n.el.style.opacity = alpha.toFixed(2);
      n.el.style.transform = `translate3d(${n.x + n.drift * t}px, ${n.y - rise * 54}px, 0) translate(-50%, -50%) scale(${pop.toFixed(3)})`;
    }
  }

  hideDamageNumbers() {
    for (const n of this.damageNumbers) if (n.el.parentNode) n.el.parentNode.removeChild(n.el);
    this.damageNumbers.length = 0;
  }

  flash(alpha = 0.45, color = 'rgba(255,120,50,.55)') {
    this._flashColor = color;
    this.flashLevel = Math.max(this.flashLevel, alpha);
    this.flashVignette.style.setProperty('--flash-color', color);
  }

  setCrosshairFiring(firing) {
    this.crosshair.classList.toggle('firing', firing);
  }

  setControlHintFade() {
    this.controlHint.classList.add('fade');
  }

  _screenMarker(camera, x, y, z) {
    const world = new THREE.Vector3(x, y, z);
    const camV = world.clone().applyMatrix4(camera.matrixWorldInverse);
    const cam = { x: camV.x, y: camV.y, z: camV.z };
    const W = window.innerWidth, H = window.innerHeight;
    let sx, sy;
    if (cam.z > -0.3) {
      const len = Math.hypot(cam.x, cam.y) || 1;
      sx = W / 2 + (cam.x / len) * W * 0.46;
      sy = H / 2 - (cam.y / len) * H * 0.4;
    } else {
      world.project(camera);
      sx = (world.x * 0.5 + 0.5) * W;
      sy = (-world.y * 0.5 + 0.5) * H;
    }
    const padX = W > 1000 ? 176 : 34;
    const padRight = W > 1000 ? 134 : 34;
    const padTop = 118;
    const padBottom = H > 700 ? 146 : 100;
    let edge = false;
    let cx = clamp(sx, padX, W - padRight);
    let cy = clamp(sy, padTop, H - padBottom);
    if (cx !== sx || cy !== sy) edge = true;
    return { x: cx, y: cy, edge };
  }

  update(dt, s) {
    const { player, camera, nodes, gateUnlocked, hostiles } = s;
    const p = player;
    const kmh = (s.speed ?? 0) * 3.6;
    // 高速/过载速度线（外圈径向细条，冲刺与过载时淡入）
    if (this.speedFx) {
      const spN = Math.min(1, Math.abs(s.speed ?? 0) / 20);
      const od = p.overdrive > 0;
      const op = (p.boosting || od) ? (od ? 0.9 : 0.55) : Math.max(0, (spN - 0.86) * 2.0);
      this.speedFx.style.opacity = op.toFixed(2);
      this.speedFx.classList.toggle('blue', od);
    }

    // 伤害飘字
    this._updateDamageNumbers(dt);
    // 受击 / 擦弹方向弧
    this._updateHurtDirs(dt, p);

    // 秒表/分数
    this.metaScore.textContent = String(Math.max(0, Math.floor(s.score))).padStart(6, '0');
    this.metaTime.textContent = formatDuration(s.time);

    // 骑行状态（原来的高度带位置）
    let band, hint;
    if (p.mode === 'foot') {
      band = p.footWeapon === 'knife' ? '徒步 · 刀战' : '徒步';
      hint = p.footWeapon === 'knife' ? '左键挥刀 · Z 切回步枪 · G 上车'
        : p.footSprinting ? '冲刺中 · Shift 松开减速 · G 上车'
        : 'WASD 移动 · Shift 快跑 · G 上车';
    } else if (kmh < 5) { band = '停车'; hint = '停稳后可按 E 交互'; }
    else if (p.boosting) { band = '冲刺'; hint = '注意交火 · 别停进人堆'; }
    else { band = '骑行中'; hint = 'W 油门 · A/D 转向'; }
    this.band.textContent = band;
    this.bandHint.textContent = hint;
    if (this.altValue) this.altValue.textContent = kmh.toFixed(0);
    if (this.altCursor) this.altCursor.style.bottom = `${clamp(kmh / 95, 0, 1) * 100}%`;

    // 准星扩散：由连射/受击扩散量决定十字准星张口
    if (this.crosshair) {
      const gap = 2 + clamp(s.bloom ?? 0, 0, 1) * 9 + (p.boosting ? 1.5 : 0);
      this.crosshair.style.setProperty('--gap', `${gap.toFixed(1)}px`);
    }

    // 速度/能量/热量（环形仪表：--v 驱动 conic-gradient，文本显示百分比）
    this.speed.textContent = kmh.toFixed(0);
    if (this.speedFill) this.speedFill.style.width = `${clamp(kmh / 95, 0, 1) * 100}%`;
    const setRing = (ring, txt, v) => {
      if (!ring) return;
      const c = clamp(v, 0, 1);
      ring.style.setProperty('--v', c.toFixed(3));
      if (txt) txt.textContent = Math.round(c * 100);
    };
    if (this.healthBar) {
      const hp = clamp(p.maxHealth ? p.health / p.maxHealth : 1, 0, 1);
      setRing(this.healthBar, this.healthVal, hp);
      if (this.healthRow) this.healthRow.classList.toggle('low', hp < 0.3);
    }
    setRing(this.energy, this.energyVal, p.boostEnergy);
    setRing(this.heat, this.heatVal, s.heat ?? 0);
    if (this.energyRow) this.energyRow.classList.toggle('low', p.boostEnergy < 0.18);
    const heatNow = s.heat ?? 0;
    if (this.heatRow) this.heatRow.classList.toggle('hot', heatNow >= 0.78);
    if (this.clusterState) {
      const hpNow = p.maxHealth ? p.health / p.maxHealth : 1;
      const state = p.overdrive > 0 ? 'NITRO' : s.overheat ? 'OVERHEAT' : s.reloading ? 'RELOAD'
        : p.mode === 'foot' ? (p.footWeapon === 'knife' ? 'KNIFE' : 'FOOT')
        : hpNow <= 0.3 ? 'CRITICAL' : p.boosting ? 'DASH' : 'ONLINE';
      if (this.clusterState.textContent !== state) this.clusterState.textContent = state;
      this.clusterState.dataset.state = state;
    }

    // 弹匣 / 备弹读数 / 换弹进度
    if (this.ammoEl) {
      const reloading = !!s.reloading;
      const ammo = Math.max(0, s.ammo ?? 0);
      const reserve = Math.max(0, s.reserve ?? 0);
      const magSize = s.magSize ?? 30;
      const ammoTxt = String(ammo);
      if (ammoTxt !== this._lastAmmoText) { this._lastAmmoText = ammoTxt; this.ammoEl.textContent = ammoTxt; }
      const reserveTxt = String(reserve);
      if (this.reserveEl && reserveTxt !== this._lastReserveText) { this._lastReserveText = reserveTxt; this.reserveEl.textContent = reserveTxt; }
      if (this.magFill) this.magFill.style.width = `${clamp(ammo / Math.max(1, magSize), 0, 1) * 100}%`;
      // 子弹式弹匣指示：一发一枚，打掉的熄灭
      if (this.ammoPips) {
        if (this._pipCount !== magSize) {
          this._pipCount = magSize;
          this.ammoPips.textContent = '';
          for (let i = 0; i < magSize; i++) {
            const pip = document.createElement('i');
            pip.style.setProperty('--i', String(i));
            this.ammoPips.appendChild(pip);
          }
          this._pipEls = Array.from(this.ammoPips.children);
        }
        const els = this._pipEls;
        if (els) {
          for (let i = 0; i < els.length; i++) els[i].classList.toggle('spent', i >= ammo);
        }
      }
      const empty = ammo <= 0 && reserve <= 0;
      if (this.ammoRow) {
        this.ammoRow.classList.toggle('reloading', reloading);
        this.ammoRow.classList.toggle('low', !reloading && !empty && (ammo + reserve) <= magSize);
        this.ammoRow.classList.toggle('empty', !reloading && empty);
      }
      if (this.ammoTag) {
        const knife = s.mode === 'foot' && s.footWeapon === 'knife';
        const tag = knife ? '战术刀' : reloading ? '换弹中' : empty ? '弹药耗尽' : ammo <= 0 ? '弹匣已空' : 'M4A1';
        if (this.ammoTag.textContent !== tag) this.ammoTag.textContent = tag;
      }
      if (this.reloadBar) {
        const pct = reloading && s.reloadTotal > 0 ? clamp(1 - s.reloadTimer / s.reloadTotal, 0, 1) * 100 : 0;
        this.reloadBar.style.width = `${pct}%`;
      }
    }
    // 准星下方武器状态：枪温过热 / 换弹中 / 弹匣已空，持续可见，不再只靠瞬间横幅
    if (this.weaponState) {
      const ammo = Math.max(0, s.ammo ?? 0);
      const reserve = Math.max(0, s.reserve ?? 0);
      const reloading = !!s.reloading;
      const foot = s.mode === 'foot';
      const knife = foot && s.footWeapon === 'knife';
      let ws = '', title = '', sub = '', fill = 0;
      if (knife) {
        ws = 'knife'; title = '战术刀'; sub = '左键挥刀 · Z 切回步枪';
      } else if (s.overheat) {
        const total = Math.max(0.01, s.overheatTotal ?? 1);
        const left = Math.max(0, s.overheatTimer ?? 0);
        ws = 'overheat'; title = '枪温过热'; sub = `强制冷却 ${left.toFixed(1)}s`; fill = clamp(left / total, 0, 1);
      } else if (reloading) {
        const total = Math.max(0.01, s.reloadTotal ?? 1);
        const left = Math.max(0, s.reloadTimer ?? 0);
        ws = 'reloading'; title = '换弹中'; sub = `剩余 ${left.toFixed(1)}s · 更换弹匣`; fill = clamp(1 - left / total, 0, 1);
      } else if (ammo <= 0) {
        ws = 'empty';
        title = '弹匣已空';
        sub = reserve > 0 ? '按 R 换弹' : '备弹耗尽 · 寻找弹药包';
      }
      this.weaponState.classList.toggle('hidden', !ws);
      this.weaponState.classList.toggle('overheat', ws === 'overheat');
      this.weaponState.classList.toggle('reloading', ws === 'reloading');
      this.weaponState.classList.toggle('empty', ws === 'empty');
      this.weaponState.classList.toggle('knife', ws === 'knife');
      if (ws) {
        const key = `${ws}|${title}|${sub}`;
        if (key !== this._weaponStateKey) {
          this._weaponStateKey = key;
          if (this.weaponStateTitle) this.weaponStateTitle.textContent = title;
          if (this.weaponStateSub) this.weaponStateSub.textContent = sub;
        }
        if (this.weaponStateFill) this.weaponStateFill.style.width = `${(fill * 100).toFixed(1)}%`;
      } else {
        this._weaponStateKey = '';
      }
    }
    this.styleRing.style.setProperty('--style', clamp(p.style, 0, 1));
    this.styleRing.classList.toggle('full', p.style >= 0.999 && p.overdrive <= 0);
    this.stylePct.textContent = `${Math.round(clamp(p.style, 0, 1) * 100)}%`;
    const od = p.overdrive > 0;
    this.overdriveTag.classList.toggle('hidden', !od);
    if (od) this.overdriveTime.textContent = p.overdrive.toFixed(1);

    // 节点/目标
    const activeCount = nodes.filter((n) => n.active).length;
    if (this.objCount.textContent !== String(activeCount)) this.objCount.textContent = String(activeCount);
    let stateText = '未启动', stateClass = '';
    if (activeCount >= 3) { stateText = '撤离点开启'; stateClass = 'done'; }
    else if (activeCount > 0) { stateText = '进行中'; stateClass = 'ready'; }
    if (this.objState.textContent !== stateText) this.objState.textContent = stateText;
    this.objState.className = `obj-chip ${stateClass}`;
    for (const n of nodes) {
      const pip = this.nodePips[n.def.id];
      if (!pip) continue;
      pip.classList.toggle('done', n.active);
      pip.classList.toggle('active', n.triggered && !n.active);
    }
    // 任务导航：方向箭头 + 下一目标名称/距离 + 步骤条
    const guide = s.guide;
    if (guide) {
      const dx = guide.x - p.pos.x, dz = guide.z - p.pos.z;
      const dist = Math.hypot(dx, dz);
      const targetYaw = Math.atan2(-dx, -dz);
      let rel = targetYaw - p.yaw;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      const deg = Math.round(-rel * 180 / Math.PI);
      const title = guide.kind === 'gate' ? '返回正门 · 撤离'
        : guide.kind === 'intro' ? '穿过正门 · 进入校园'
        : `下一目标 · ${guide.short}`;
      const sub = guide.kind === 'gate'
        ? '停稳后按住 E 撤离'
        : guide.kind === 'intro'
          ? '红方尚未发现你 · 跟随地面箭头前进'
          : (guide.triggered ? '已交火 · 清场并停稳按住 E 启动' : `前往 ${guide.name}`);
      const gkey = `${title}|${sub}|${Math.round(dist)}|${deg}`;
      if (gkey !== this._lastGuide) {
        this._lastGuide = gkey;
        if (this.ogArrow) this.ogArrow.style.transform = `rotate(${deg}deg)`;
        if (this.ogTitle) this.ogTitle.textContent = title;
        if (this.ogSub) this.ogSub.textContent = sub;
        if (this.ogDist) this.ogDist.textContent = `${Math.round(dist)}m`;
      }
      if (this.objGuide) this.objGuide.classList.toggle('gold', guide.kind === 'gate' || guide.kind === 'intro');
    }
    if (this.objSteps) {
      const [st1, st2] = this.objSteps.children;
      if (st1) { st1.classList.toggle('done', activeCount >= 3); st1.classList.toggle('cur', activeCount < 3); }
      if (st2) { st2.classList.toggle('cur', activeCount >= 3); st2.classList.toggle('done', false); }
    }

    // 位置、地标
    if (s.location && this.location.textContent !== s.location) this.location.textContent = s.location;
    this.landmarks.innerHTML = `${s.landmarkCount ?? 0} <small>/ ${CAMPUS.totalBuildings}</small>`;

    // 危险/闪光
    const danger = clamp(s.danger ?? 0, 0, 1);
    this.dangerVignette.style.opacity = danger > 0.02 ? String(danger * 0.9) : '0';
    this.dangerLabel.classList.toggle('hidden', danger <= 0.12);
    this.flashLevel = Math.max(0, this.flashLevel - dt * 3.2);
    this.flashVignette.style.opacity = this.flashLevel.toFixed(2);

    // 交互提示
    const prompt = s.prompt;
    if (prompt) {
      this.promptEl.classList.remove('hidden');
      const key = prompt.key || 'E';
      if (this._lastPrompt !== `${key}|${prompt.text}|${prompt.sub}`) {
        this._lastPrompt = `${key}|${prompt.text}|${prompt.sub}`;
        this.promptKey.textContent = key;
        this.promptText.textContent = prompt.text;
        this.promptSub.textContent = prompt.sub || '';
      }
      this.promptProgress.style.width = `${clamp(prompt.progress || 0, 0, 1) * 100}%`;
    } else {
      this.promptEl.classList.add('hidden');
      this._lastPrompt = '';
    }

    // 标记
    camera.updateMatrixWorld();
    this._updateMarkers(camera, p, nodes, gateUnlocked, guide);

    // 小地图 10fps
    const now = performance.now();
    if (now - this._lastMapDraw > 105) {
      this._lastMapDraw = now;
      this._drawMinimap(p, nodes, gateUnlocked, hostiles || [], s.landmarkCount || 0, s.drops || [], guide);
      this.mapCoords.textContent = `X ${Math.round(p.pos.x)} / Z ${Math.round(p.pos.z)}`;
      this.mapHostiles.textContent = `HOSTILES ${hostiles ? hostiles.filter((h) => h.state !== 'dead').length : 0}`;
    }
  }

  _updateMarkers(camera, player, nodes, gateUnlocked, guide) {
    const byId = new Map();
    for (const n of nodes) byId.set(n.def.id, n);
    for (const def of NODES) {
      const m = this.markers.get(def.id);
      const n = byId.get(def.id);
      if (!m || !n) continue;
      const dist = Math.hypot(def.x - player.pos.x, def.z - player.pos.z);
      const wy = 4.2;
      const pos = this._screenMarker(camera, def.x, wy, def.z);
      const shouldShow = n.active ? dist > 15 : dist > 8.5;
      const isTarget = !!guide && guide.kind === 'node' && guide.id === def.id;
      m.el.style.display = shouldShow ? '' : 'none';
      if (!shouldShow) continue;
      m.el.classList.toggle('done', !!n.active);
      m.el.classList.toggle('edge', pos.edge);
      m.el.classList.toggle('target', isTarget);
      m.el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) translate(-50%, -100%)`;
      const text = `${n.active ? '✓ ' : isTarget ? '★ ' : ''}${def.short} · ${Math.round(dist)}m`;
      if (m.lab.textContent !== text) m.lab.textContent = text;
    }
    const gate = this.markers.get(GATE.id);
    if (gate) {
      const dist = Math.hypot(GATE.x - player.pos.x, GATE.z - player.pos.z);
      const show = gateUnlocked || dist < 90;
      gate.el.style.display = show ? '' : 'none';
      if (show) {
        const pos = this._screenMarker(camera, GATE.x, 4.8, GATE.z);
        const isTarget = !!guide && (guide.kind === 'gate' || guide.kind === 'intro');
        gate.el.classList.toggle('edge', pos.edge);
        gate.el.classList.toggle('target', isTarget);
        gate.el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) translate(-50%, -100%)`;
        const text = gateUnlocked ? `${isTarget ? '★ ' : ''}撤离点 · ${Math.round(dist)}m` : `校门 · ${Math.round(dist)}m`;
        if (gate.lab.textContent !== text) gate.lab.textContent = text;
        gate.el.style.opacity = isTarget ? '1' : gateUnlocked ? '0.95' : '0.45';
      }
    }
  }

  _drawMinimap(player, nodes, gateUnlocked, hostiles, _landmarkCount, drops, guide) {
    const g = this.minimapCtx;
    const m = this.mapT;
    g.clearRect(0, 0, m.W, m.H);
    g.fillStyle = '#061019';
    g.fillRect(0, 0, m.W, m.H);
    const ortho = this._minimapOrtho;
    if (ortho && ortho.complete && ortho.naturalWidth > 0) {
      // 实景正射影像底图 + 暗色战术滤镜，保证节点/佣兵/自身标记清晰可读
      g.save();
      g.clip(this.boundaryPath);
      g.drawImage(ortho, m.mx(BBOX.minX), m.my(BBOX.minZ), BBOX.w * m.scale, BBOX.d * m.scale);
      g.fillStyle = 'rgba(3, 14, 22, 0.30)';
      g.fillRect(0, 0, m.W, m.H);
      g.restore();
      g.strokeStyle = 'rgba(150, 225, 240, 0.6)';
      g.lineWidth = 1.2;
      g.stroke(this.boundaryPath);
    } else {
      g.fillStyle = 'rgba(13, 43, 52, 0.78)';
      g.fill(this.boundaryPath);
      g.strokeStyle = 'rgba(150, 220, 235, 0.45)';
      g.lineWidth = 1.2;
      g.stroke(this.boundaryPath);
      g.strokeStyle = 'rgba(135, 165, 175, 0.18)';
      g.lineWidth = 0.7;
      for (const p of this.roadPaths) g.stroke(p);
      g.fillStyle = '#172834';
      g.strokeStyle = 'rgba(110, 190, 210, 0.2)';
      g.lineWidth = 0.7;
      for (const item of this.buildingPaths) {
        g.fill(item.path);
        g.stroke(item.path);
      }
    }
    // 战术网格、暗角与内框：让正射底图更像一块可读的作战屏
    g.save();
    g.strokeStyle = 'rgba(120, 215, 240, 0.055)';
    g.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const gx = Math.round(m.W * i / 4) + 0.5;
      const gy = Math.round(m.H * i / 4) + 0.5;
      g.beginPath();
      g.moveTo(gx, 10);
      g.lineTo(gx, m.H - 10);
      g.moveTo(10, gy);
      g.lineTo(m.W - 10, gy);
      g.stroke();
    }
    const vignette = g.createRadialGradient(m.W / 2, m.H / 2, m.W * 0.12, m.W / 2, m.H / 2, m.W * 0.68);
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(0, 6, 12, 0.38)');
    g.fillStyle = vignette;
    g.fillRect(0, 0, m.W, m.H);
    g.strokeStyle = 'rgba(155, 225, 245, 0.14)';
    g.lineWidth = 1;
    g.strokeRect(8.5, 8.5, m.W - 17, m.H - 17);
    g.restore();
    // 节点
    for (const n of nodes) {
      const x = m.mx(n.def.x), y = m.my(n.def.z);
      g.save();
      g.translate(x, y);
      g.rotate(Math.PI / 4);
      g.fillStyle = n.active ? '#ffb25e' : 'rgba(79, 231, 255, 0.24)';
      g.strokeStyle = n.active ? '#ffd49b' : '#4fe7ff';
      g.lineWidth = 1.4;
      g.fillRect(-4, -4, 8, 8);
      g.strokeRect(-4, -4, 8, 8);
      g.restore();
      g.fillStyle = n.active ? 'rgba(255, 180, 100, 0.9)' : 'rgba(170, 236, 246, 0.95)';
      g.font = '700 11px "Cascadia Mono", Consolas, monospace';
      g.fillText(String(n.def.order), x + 7, y - 6);
    }
    // 校门 / 撤离点
    {
      const x = m.mx(GATE.x), y = m.my(GATE.z);
      g.strokeStyle = gateUnlocked ? '#ffb25e' : 'rgba(160, 190, 200, 0.55)';
      g.lineWidth = 1.6;
      g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(x - 3, y); g.lineTo(x + 3, y); g.moveTo(x, y - 3); g.lineTo(x, y + 3); g.stroke();
    }
    // 导航线：玩家 → 下一目标
    if (guide) {
      const px = m.mx(player.pos.x), py = m.my(player.pos.z);
      const tx = m.mx(guide.x), ty = m.my(guide.z);
      g.save();
      g.strokeStyle = (guide.kind === 'gate' || guide.kind === 'intro') ? 'rgba(255,178,94,0.78)' : 'rgba(79,231,255,0.72)';
      g.lineWidth = 1.6;
      g.setLineDash([4, 4]);
      g.beginPath(); g.moveTo(px, py); g.lineTo(tx, ty); g.stroke();
      g.setLineDash([]);
      const pulse = 1 + 0.32 * Math.sin(performance.now() / 260);
      g.strokeStyle = (guide.kind === 'gate' || guide.kind === 'intro') ? '#ffd49b' : '#9df3ff';
      g.lineWidth = 1.8;
      g.beginPath(); g.arc(tx, ty, 8.5 * pulse, 0, Math.PI * 2); g.stroke();
      g.restore();
    }
    // 弹药包
    if (drops && drops.length) {
      g.fillStyle = 'rgba(255, 206, 106, 0.95)';
      for (const d of drops) {
        const x = m.mx(d.x), y = m.my(d.z);
        g.fillRect(x - 1.8, y - 1.8, 3.6, 3.6);
      }
    }
    // 红方佣兵：高亮红点 + 外圈光晕；狙击手菱形、精英/骑手加大、指挥车橙色双环
    const t = performance.now();
    for (const h of hostiles) {
      if (!h || h.state === 'dead' || !h.pos) continue;
      const x = m.mx(h.pos.x), y = m.my(h.pos.z);
      const kind = h.kind || 'walker';
      const hot = !!(h.aggro || h.state === 'chase' || h.state === 'aim' || h.state === 'shoot');
      const big = kind === 'command' ? 5.8 : kind === 'sniper' ? 4.8 : (kind === 'elite' || kind === 'rider') ? 4.5 : 4;
      const beat = hot ? 0.94 + 0.2 * Math.sin(t / 170 + x * 0.07) : 1 + 0.04 * Math.sin(t / 310 + y * 0.05);
      const baseColor = kind === 'command' ? '#ffb35a' : kind === 'sniper' ? '#ffc26f' : '#ff5144';
      g.save();
      g.translate(x, y);
      // 光晕：让红点从实景底图上跳出来
      g.fillStyle = kind === 'command' ? 'rgba(255, 180, 90, 0.24)' : 'rgba(255, 74, 61, 0.24)';
      g.beginPath();
      g.arc(0, 0, big * 2.1 * beat, 0, Math.PI * 2);
      g.fill();
      if (kind === 'command' || kind === 'sniper') {
        g.strokeStyle = kind === 'command' ? 'rgba(255, 208, 140, 0.92)' : 'rgba(255, 190, 120, 0.86)';
        g.lineWidth = 1.2;
        g.beginPath();
        g.arc(0, 0, big + 3.1 * beat, 0, Math.PI * 2);
        g.stroke();
      }
      g.shadowColor = 'rgba(255, 66, 48, 0.95)';
      g.shadowBlur = 9;
      g.fillStyle = baseColor;
      g.strokeStyle = 'rgba(16, 5, 5, 0.94)';
      g.lineWidth = 1.3;
      g.beginPath();
      if (kind === 'sniper') {
        g.moveTo(0, -big); g.lineTo(big, 0); g.lineTo(0, big); g.lineTo(-big, 0); g.closePath();
      } else {
        g.arc(0, 0, big * beat, 0, Math.PI * 2);
      }
      g.fill();
      g.stroke();
      g.shadowBlur = 0;
      g.fillStyle = 'rgba(255, 245, 228, 0.72)';
      g.beginPath();
      g.arc(-big * 0.32, -big * 0.34, big * 0.25, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    // 玩家箭头
    {
      const x = m.mx(player.pos.x), y = m.my(player.pos.z);
      g.save();
      g.translate(x, y);
      g.rotate(-player.yaw);
      g.fillStyle = 'rgba(255, 186, 100, 0.16)';
      g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 26, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); g.closePath(); g.fill();
      g.fillStyle = '#ffd596';
      g.strokeStyle = 'rgba(4, 12, 18, 0.9)';
      g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(0, -9); g.lineTo(5.7, 6); g.lineTo(0, 3); g.lineTo(-5.7, 6); g.closePath(); g.fill(); g.stroke();
      g.restore();
    }
  }
}
