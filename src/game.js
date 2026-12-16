// 铁大铁骑 — 游戏主循环、任务、武器、节点、失败/撤离/设置
import {
  CFG, NODES, GATE, START, START_GATE, UPGRADES, RANKS, PLAYER_HEALTH,
  SETTINGS_DEFAULT, KEYMAP_DEFAULT, KEY_LABELS, COLORS, DIFFICULTIES,
  ART_PRESETS, MENU_SHOTS,
} from './config.js';
import { Bike } from './bike.js';
import { HostileManager } from './hostiles.js';
import {
  CAMPUS, BBOX, nearestBuilding, raycastWorld, hasLineOfSight, isGroundWalkable,
} from './map.js';
import { clamp, damp, formatDuration } from './geom.js';
import { getGlowTexture, getSoftDotTexture } from './textures.js';

const $ = (id) => document.getElementById(id);
const SETTINGS_KEY = 'stdu_lowalt_settings_v1';
const BEST_KEY = 'stdu_lowalt_best_v1';
// 本局战报：用于复盘「路线 / 构筑 / 失败点」，也是判断改动是否让循环变好的唯一数据源。
// 只保留最近 20 局，避免无限增长；[待验证] 正式 playtest 时从这里取样本。
const RUNLOG_KEY = 'stdu_lowalt_runlog_v1';
const RUNLOG_MAX = 20;
const DEG = Math.PI / 180;
const HIT_T_MIN = 0.02;

// 射线与球体求交：返回最近的有效命中距离（起点在球内时取近端下限），无命中返回 Infinity。
function raySphereT(origin, dir, cx, cy, cz, r, maxDist) {
  const ox = origin.x - cx, oy = origin.y - cy, oz = origin.z - cz;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const sq = Math.sqrt(disc);
  if (-b + sq <= HIT_T_MIN) return Infinity;
  const t = Math.max(-b - sq, HIT_T_MIN);
  return t < maxDist ? t : Infinity;
}

// 射线与竖直圆柱（带上下端面）求交：XZ 圆柱区间与 Y 高度区间取交集，起点在体内也能命中。
function rayVerticalCylinderT(origin, dir, cx, cz, r, ymin, ymax, maxDist) {
  const px = origin.x - cx, pz = origin.z - cz;
  const a = dir.x * dir.x + dir.z * dir.z;
  let lo, hi;
  if (a > 1e-6) {
    const b = px * dir.x + pz * dir.z;
    const c = px * px + pz * pz - r * r;
    const disc = b * b - a * c;
    if (disc < 0) return Infinity;
    const sq = Math.sqrt(disc);
    lo = (-b - sq) / a;
    hi = (-b + sq) / a;
  } else {
    // 垂直射线：XZ 必须落在圆内
    if (px * px + pz * pz > r * r) return Infinity;
    lo = -Infinity; hi = Infinity;
  }
  if (Math.abs(dir.y) > 1e-6) {
    const ya = (ymin - origin.y) / dir.y, yb = (ymax - origin.y) / dir.y;
    lo = Math.max(lo, Math.min(ya, yb));
    hi = Math.min(hi, Math.max(ya, yb));
  } else if (origin.y < ymin || origin.y > ymax) {
    return Infinity;
  }
  if (hi < lo || hi <= HIT_T_MIN) return Infinity;
  const t = Math.max(lo, HIT_T_MIN);
  return t < maxDist ? t : Infinity;
}

function deepCopy(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function friendlyKey(code) {
  if (!code) return '—';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const map = {
    Space: 'SPACE', ShiftLeft: 'SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'CTRL', ControlRight: 'R-CTRL',
    AltLeft: 'ALT', AltRight: 'R-ALT', Escape: 'ESC', Tab: 'TAB', Enter: 'ENTER', Backspace: 'BKSP',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  };
  return map[code] || code;
}

// 日照滑杆的读数：夜晚 / 黄昏 / 白天 + 百分比
function daylightLabel(v) {
  const t = Number(v);
  const name = t < 0.2 ? '夜晚' : t < 0.42 ? '破晓' : t < 0.62 ? '黄昏' : t < 0.85 ? '上午' : '白天';
  return `${name} ${Math.round(t * 100)}%`;
}

export class Game {
  constructor({ scene, renderer, camera, world, input, hud, fx, audio, assets = null, testMode = false, splatActive = false, splatWorld = null, splatRide = false }) {
    this.scene = scene;
    this.renderer = renderer;
    this.camera = camera;
    this.world = world;
    this.input = input;
    this.hud = hud;
    this.fx = fx;
    this.audio = audio;
    this.assets = assets;
    this.testMode = testMode;
    this.splatWorld = splatWorld || null;
    this.splatRide = !!(splatWorld && splatRide);
    this.splatActive = this.splatRide || !!splatActive;
    this._splatView = false;
    this._splatAerial = false;
    this._mapUsesSplat = false;
    this._tourDrag = null;
    this._tourSpotEls = Array.from(document.querySelectorAll('#splat-tour-screen [data-tour-spot]:not(.st-pin)'));
    this._tourPinEls = Array.from(document.querySelectorAll('#splat-tour-screen .st-pin'));
    this._lastTourSpot = null;
    this._lastTourAuto = null;

    this.state = 'boot';
    this.clock = 0;
    this.menuTime = 0;
    this.settings = this._loadSettings();
    this.best = this._loadBest();
    this.runLog = this._loadRunLog();
    this.input.testMode = testMode;
    this.input.onLockLost = (reason) => this._onLockLost(reason);

    this.player = new Bike(scene, assets);
    this.hostiles = new HostileManager(scene, fx, audio, assets);
    this.hostiles.onKill = (h, info) => this._handleKill(h, info);
    this.hostiles.onHit = (h, damage, point) => this._handlePlayerHit(h, damage, point);
    this.hostiles.onNearMiss = (h, info) => this._handleNearMiss(h, info);

    this.nodes = NODES.map((def) => ({
      def, active: false, triggered: false, progress: 0, visual: null,
    }));
    this.extractionUnlocked = false;
    this.extractionWaveSpawned = false;
    this.extractWindowActive = false;
    this.extractTimer = 0;
    this.failReasonOverride = null;
    const bossPanel = $('boss-panel');
    if (bossPanel) bossPanel.classList.add('hidden');
    this.lastCheckpointNodeId = null;
    this.gateProgress = 0;
    this.currentPrompt = null;
    this.discovered = new Set();
    this.locationName = '校门内侧';
    this.lastDiscoveryNotice = -10;
    this.heat = 0;
    this.overheat = false;
    this.overheatTimer = 0;
    this.fireTimer = 0;
    this.missileCooldown = 0;
    this.knifeCooldown = 0;
    this._footstepTimer = 0;
    this.timeSinceFire = 10;
    this.muzzleSide = 1;
    // 战术射击状态：弹匣 / 备弹 / 换弹 / 镜头上跳与准星扩散 / 枪口闪光
    this.mag = CFG.MAG_SIZE;
    this.reserve = CFG.AMMO_START_RESERVE;
    this._lastNoAmmoAt = -99;
    this._lastEmptyClickAt = -99;
    this.reloadTimer = 0;
    this.reloadTotal = CFG.RELOAD_TIME;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.bloom = 0;
    this.muzzleFlash = 0;
    this.dustTimer = 0;
    this.skidTimer = 0;
    this.trailTimer = 0;
    this.boostNoiseTimer = 0;
    this.shake = 0;
    this.failTimer = 0;
    this.failKiller = null;
    this.camInit = false;
    this.currentFov = this.settings.fov;
    this.missiles = [];
    this.drops = [];
    this._dropAssets = null;
    this.hitstop = 0;
    this.lastDodgeAt = -10;
    this._lastInterruptNotice = -10;
    this.aimTimer = 0;
    this._aimSniper = null;
    this._aimSniperTime = 0;
    this.aimMarker = null;
    this.run = this._blankRun();
    this.musicIntensity = -1;
    this.keyListening = null;
    this._keyguideFromPlay = false;
    this.aiming = false;
    this.firstPerson = !!this.settings.firstPerson;
    this.viewRaise = 1;
    this.viewKick = 0;
    this.weaponFlash = null;
    this.weaponFlashSprites = [];
    this._flashScale = 1;
    this._flashRot = 0;
    this._fpSwayX = 0;
    this._fpSwayY = 0;
    this._fpPrevYaw = 0;
    this._fpPrevPitch = 0;
    this._fpSwayReady = false;
    this.tutorialActive = false;
    this.tutorialStep = 0;
    this._tutorialSig = '';
    this._forceTutorial = false;
    this._scopeEl = $('scope-overlay');
    this.breath = 1;
    this.holdBreathActive = false;
    this._scopeBreathFill = $('scope-breath-fill');
    this._scopeBreathBox = $('scope-breath');
    this.weaponView = null;
    this.weaponViewGun = null;
    this.knifeView = null;
    this.knifeViewRig = null;
    this.magNode = null;
    this.magBase = null;
    this.bulletDecals = [];
    this.bulletDecalIdx = 0;
    this.decalGeo = null;
    this.decalMat = null;
    this._fogBase = null;
    this.rainLines = null;
    this._rainDrops = null;
    this._lastRadioAt = -99;
    this._radioTimer = null;
    this._lowHealthWarned = false;
    this._wasHoldingBreath = false;
    this._heartbeatTimer = 0;
    this._thunderTimer = 8 + Math.random() * 8;
    this.extractWindowActive = false;
    this.extractTimer = 0;
    this.failReasonOverride = null;
    this.difficultyDef = DIFFICULTIES.veteran;
    this.introActive = false;
    this.introRouteGroup = null;
    this.introRouteMats = [];
    this.gateSign = null;

    // 复用向量，减少每帧分配
    this._camDir = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();
    this._camDesired = new THREE.Vector3();
    this._camPos = new THREE.Vector3();
    this._camClamp = 1;
    this._muzzleTmp = new THREE.Vector3();
    this._nearOriginTmp = new THREE.Vector3();
    this._tmpV = new THREE.Vector3();
    this._tmpV2 = new THREE.Vector3();
    // 质感层：胎痕、空气浮尘
    this._skids = [];
    this._skidGeo = null;
    this._skidSpawnAcc = 0;
    this._lastSkidPos = null;
    this._motes = null;
    this._motePos = null;
    this._moteVel = null;
    this._moteCount = 0;
    // 全图：俯视 3D 相机与叠加标记
    this._mapTmp = new THREE.Vector3();
    this._mapTmpB = new THREE.Vector3();
    this._mapReturnState = null;
    this._mapDrag = null;
    this._mapCanvas = $('tacmap-markers');
    this._mapCtx = null;
    this._mapCanvasSize = { w: 0, h: 0, dpr: 0 };
    this._mapHome = null;
    this._mapView = null;
    this._orthoMap = null;
    this._resetMapView();
    this._loadOrthoMapLayer();

    this._buildNodeVisuals();
    this._buildMissileGeo();
    this._buildAimMarker();
    this._buildWeaponView();
    this._buildKnifeView();
    this._buildRain();
    this._buildIntroRoute();
    this._buildCampusGateSign();
    if (this.splatActive && this.gateSign) this.gateSign.visible = false;
    this._initMotes();
    // 枪口闪光点光源（开火时短暂点亮周围）
    this.muzzleLight = new THREE.PointLight(0xffa24a, 0, 13, 2);
    this.muzzleLight.position.set(0, -50, 0);
    scene.add(this.muzzleLight);
    this._bindUI();
    this._bindLobbyFX();
    this._bindMapControls();
    this._bindSplatTourControls();
    this._syncSettingsUI();
    this._applyAudioSettings();
    this._bindGlobalKeys();
    this._bindAudioUnlock();
    this.audio.setVolume(this.settings.volume);
    this.audio.setMuted(this.settings.muted);
    this._applyDaylight();
    this._applyDifficulty();
    if (this.splatRide) this._enterSplatView(false);

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pause('页面切到后台，铁骑自动待机。');
    });
  }

  // ---------------- persistence ----------------
  _loadSettings() {
    const fallback = deepCopy(SETTINGS_DEFAULT);
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return fallback;
      const p = JSON.parse(raw);
      const merged = {
        ...fallback,
        ...p,
        keys: { ...KEYMAP_DEFAULT, ...(p.keys || {}) },
      };
    // 旧版本用布尔 daytime，迁移为 0..1 的 daylight 滑杆
    if (p.daytime !== undefined && p.daylight === undefined) merged.daylight = p.daytime ? 1 : 0;
    delete merged.daytime;
    const d = Number(merged.daylight);
    merged.daylight = Number.isFinite(d) ? clamp(d, 0, 1) : SETTINGS_DEFAULT.daylight;
    // 旧版只保存日照滑杆：原先的默认白天迁移到新的黄昏美术预设，自定义日照保留。
    if (p.artPreset === undefined) {
      if (p.daylight === undefined || Math.abs(Number(p.daylight) - 1) < 0.001) {
        merged.artPreset = 'dusk';
        merged.daylight = ART_PRESETS.dusk.daylight;
      } else {
        merged.artPreset = 'custom';
      }
    }
    if (merged.artPreset !== 'custom' && !ART_PRESETS[merged.artPreset]) merged.artPreset = 'dusk';
    if (merged.artPreset !== 'custom') merged.daylight = ART_PRESETS[merged.artPreset].daylight;
    return merged;
    } catch (err) {
      return fallback;
    }
  }

  _saveSettings() {
    // 大厅展示光照（白天）只作用于画面：保存时换回玩家自己的光影设置
    const look = this._lobbyLook;
    const noon = ART_PRESETS.noon;
    const shown = !!(look && noon && this.settings.artPreset === 'noon' && Math.abs(this.settings.daylight - noon.daylight) < 0.001);
    if (look && !shown) this._lobbyLook = null; // 玩家在大厅里主动改过光影，以玩家为准
    if (shown) { this.settings.artPreset = look.artPreset; this.settings.daylight = look.daylight; }
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch (err) { /* ignore */ }
    if (shown) { this.settings.artPreset = 'noon'; this.settings.daylight = noon.daylight; }
  }

  _loadBest() {
    try {
      const raw = localStorage.getItem(BEST_KEY);
      if (!raw) return null;
      const b = JSON.parse(raw);
      if (typeof b.score === 'number') return b;
    } catch (err) { /* ignore */ }
    return null;
  }

  _saveBest(best) {
    try { localStorage.setItem(BEST_KEY, JSON.stringify(best)); } catch (err) { /* ignore */ }
  }

  _loadRunLog() {
    try {
      const raw = localStorage.getItem(RUNLOG_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (err) { return []; }
  }

  // 战报只记「可复盘的设计变量」，不记帧率/渲染等瞬态数据。
  // playtest 判读口径：路线分布是否收敛于单一顺序、构筑是否收敛于单一卡、
  // deaths 集中在哪个节点之后 —— 三者任一收敛即说明该处缺少真实决策。
  _saveRunLog(entry) {
    const log = this._loadRunLog();
    log.unshift(entry);
    if (log.length > RUNLOG_MAX) log.length = RUNLOG_MAX;
    this.runLog = log;
    try { localStorage.setItem(RUNLOG_KEY, JSON.stringify(log)); } catch (err) { /* ignore */ }
    return log;
  }

  _applyAudioSettings() {
    this.audio.setVolume(this.settings.volume);
    this.audio.setMuted(this.settings.muted);
  }

  // 光照：预设走 scene 层独立调过的三套美术方案；滑杆为自定义连续日照。
  // 这里同步星月、骑手、佣兵与 HUD，并把预设标记到 body 供场景色调层使用。
  _applyDaylight() {
    let artKey = this.settings.artPreset;
    let preset = ART_PRESETS[artKey];
    // 直接改 daylight 的旧脚本 / 控制台调试：自动切回自定义日照，避免被预设值覆盖。
    if (preset && Math.abs(clamp(Number(this.settings.daylight), 0, 1) - preset.daylight) > 0.001) {
      artKey = 'custom';
      preset = null;
      this.settings.artPreset = 'custom';
    }
    if (preset) this.settings.daylight = preset.daylight;
    const daylight = clamp(Number(this.settings.daylight), 0, 1);
    this.settings.daylight = daylight;
    if (this.environment) this.environment.update(daylight);
    this.activeArtPreset = preset ? artKey : 'custom';
    let applied = false;
    if (this.world) {
      try {
        if (preset && typeof this.world.applyArtPreset === 'function') {
          this.world.applyArtPreset(artKey);
          applied = true;
        }
      } catch (err) { console.warn('美术预设切换失败', err); }
      if (!applied && typeof this.world.applyDaylight === 'function') {
        try { this.world.applyDaylight(daylight); applied = true; } catch (err) { console.warn('日照切换失败', err); }
      }
      if (!applied && typeof this.world.applyTheme === 'function') {
        try { this.world.applyTheme(daylight < 0.5 ? 'night' : 'day'); } catch (err) { console.warn('昼夜切换失败', err); }
      }
    }
    if (document.body) document.body.dataset.artPreset = this.activeArtPreset;
    if (this.scene.fog) this._fogBase = { near: this.scene.fog.near, far: this.scene.fog.far };
    // 星空与月亮随日照淡出；白天完全隐藏
    const nightAmount = Math.pow(1 - daylight, 1.6);
    const stars = this.scene.getObjectByName('game-stars');
    const moon = this.scene.getObjectByName('game-moon');
    if (stars) {
      stars.visible = nightAmount > 0.01;
      stars.material.opacity = 0.72 * nightAmount;
    }
    if (moon) {
      moon.visible = nightAmount > 0.01;
      moon.material.opacity = 0.78 * nightAmount;
    }
    if (this.player && this.player.setDaylight) this.player.setDaylight(daylight);
    if (this.hostiles && this.hostiles.setDaylight) this.hostiles.setDaylight(daylight);
    const hudRoot = document.getElementById('hud');
    if (hudRoot) hudRoot.classList.toggle('daylight', daylight >= 0.5);
    this._applyWeather();
  }

  // 大厅展示光照（V1.38）：校园巡礼固定用白天，只改当前画面、不写入存档。
  // 开始游戏时恢复玩家自己的光影设置；若玩家在大厅里主动改过光影，则尊重其选择。
  _setLobbyLook(on) {
    const noon = ART_PRESETS.noon;
    if (on) {
      if (!noon || this._lobbyLook) return;
      this._lobbyLook = { artPreset: this.settings.artPreset, daylight: this.settings.daylight };
      this.settings.artPreset = 'noon';
      this.settings.daylight = noon.daylight;
    } else {
      const look = this._lobbyLook;
      if (!look) return;
      this._lobbyLook = null;
      const untouched = this.settings.artPreset === 'noon' && Math.abs(this.settings.daylight - noon.daylight) < 0.001;
      if (!untouched) return;
      this.settings.artPreset = look.artPreset;
      this.settings.daylight = look.daylight;
    }
    this._applyDaylight();
  }

  _setArtPreset(name) {
    const preset = ART_PRESETS[name];
    if (!preset) return;
    this._lobbyLook = null; // 玩家主动选择光影预设：离开大厅时不再恢复
    this.settings.artPreset = name;
    this.settings.daylight = preset.daylight;
    this._saveSettings();
    this._applyDaylight();
    this._syncSettingsUI();
  }

  _syncArtPresetUI() {
    const current = this.settings.artPreset;
    document.querySelectorAll('.art-preset').forEach((btn) => {
      const active = btn.dataset.artPreset === current;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  // ---------------- world visuals ----------------
  _buildNodeVisuals() {
    this.nodeRingGeo = new THREE.RingGeometry(2.55, 3.06, 40);
    this.nodeInnerGeo = new THREE.RingGeometry(1.12, 1.28, 32);
    this.nodeBeamGeo = new THREE.CylinderGeometry(0.08, 0.34, 30, 8, 1, true);
    this.nodeCoreGeo = new THREE.OctahedronGeometry(0.46, 0);
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const def = n.def;
      const group = new THREE.Group();
      group.position.set(def.x, 0, def.z);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x2f93a6, transparent: true, opacity: 0.62, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      });
      const ring = new THREE.Mesh(this.nodeRingGeo, ringMat);
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.09;
      group.add(ring);
      const inner = new THREE.Mesh(this.nodeInnerGeo, ringMat);
      inner.rotation.x = -Math.PI / 2; inner.position.y = 0.13;
      group.add(inner);
      const beamMat = new THREE.MeshBasicMaterial({
        color: 0x2f93a6, transparent: true, opacity: 0.16, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      });
      const beam = new THREE.Mesh(this.nodeBeamGeo, beamMat);
      beam.position.y = 15;
      group.add(beam);
      const coreMat = new THREE.MeshBasicMaterial({ color: 0x5ec6d8, toneMapped: false });
      const core = new THREE.Mesh(this.nodeCoreGeo, coreMat);
      core.position.y = 5.2;
      group.add(core);
      const glowMat = new THREE.SpriteMaterial({
        map: getGlowTexture(), color: 0x4bc8dc, transparent: true, opacity: 0.55,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
      });
      const glow = new THREE.Sprite(glowMat);
      glow.position.y = 5.2; glow.scale.set(3.8, 3.8, 1);
      group.add(glow);
      this.scene.add(group);
      n.visual = { group, ring, inner, beam, core, glow, ringMat, beamMat, coreMat, glowMat };
    }

    // 撤离点
    const gate = new THREE.Group();
    gate.position.set(GATE.x, 0, GATE.z);
    const gateRingMat = new THREE.MeshBasicMaterial({
      color: 0xff9c3f, transparent: true, opacity: 0.72, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    const gateRing = new THREE.Mesh(new THREE.RingGeometry(4.0, 4.55, 48), gateRingMat);
    gateRing.rotation.x = -Math.PI / 2; gateRing.position.y = 0.09;
    gate.add(gateRing);
    const gateInner = new THREE.Mesh(new THREE.RingGeometry(2.1, 2.3, 36), gateRingMat);
    gateInner.rotation.x = -Math.PI / 2; gateInner.position.y = 0.13;
    gate.add(gateInner);
    const gateBeamMat = new THREE.MeshBasicMaterial({
      color: 0xff9c3f, transparent: true, opacity: 0.2, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    const gateBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.42, 28, 8, 1, true), gateBeamMat);
    gateBeam.position.y = 14;
    gate.add(gateBeam);
    const gateGlowMat = new THREE.SpriteMaterial({
      map: getGlowTexture(), color: 0xff9c3f, transparent: true, opacity: 0.65,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
    });
    const gateGlow = new THREE.Sprite(gateGlowMat);
    gateGlow.position.y = 4.5; gateGlow.scale.set(7, 7, 1);
    gate.add(gateGlow);
    gate.visible = false;
    this.scene.add(gate);
    this.gateVisual = { group: gate, ring: gateRing, inner: gateInner, beam: gateBeam, glow: gateGlow, ringMat: gateRingMat, beamMat: gateBeamMat, glowMat: gateGlowMat };
  }

  _buildMissileGeo() {
    this.missileGeo = new THREE.ConeGeometry(0.07, 0.52, 6);
    this.missileGeo.rotateX(Math.PI / 2);
    this.missileMat = new THREE.MeshBasicMaterial({ color: 0xffc06c, toneMapped: false });
  }

  _buildAimMarker() {
    const group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      color: 0x9cefff, transparent: true, opacity: 0.6, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.36, 28), mat);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.045, 10), mat);
    group.add(ring, dot);
    group.visible = false;
    this.scene.add(group);
    this.aimMarker = { group, ring, dot, mat };
  }

  _updateAimMarker(dt) {
    if (!this.aimMarker) return;
    if (this.aiming) {
      this.aimMarker.group.visible = false;
      return;
    }
    this.aimTimer -= dt;
    if (this.aimTimer > 0) return;
    this.aimTimer = 0.055;
    const dir = this.camera.getWorldDirection(this._camDir);
    const origin = this.camera.position;
    const hit = this._raycastShot(origin, dir, 130);
    const worldHit = raycastWorld(origin, dir, 130);
    const blocked = worldHit && (!hit || worldHit.t < hit.t);
    let point = null;
    let enemy = false;
    let head = false;
    if (hit && !blocked) {
      head = hit.headshot;
      enemy = true;
      point = this._tmpV.copy(origin).addScaledVector(dir, Math.max(1.2, hit.t - 0.06));
    } else if (worldHit) {
      point = this._tmpV.set(worldHit.x, worldHit.y, worldHit.z);
    }
    const sniperTarget = (hit && !blocked && hit.h && hit.h.kind === 'sniper') ? hit.h : null;
    if (sniperTarget) {
      if (this._aimSniper === sniperTarget) this._aimSniperTime += 0.055;
      else { this._aimSniper = sniperTarget; this._aimSniperTime = 0.055; }
      if (this._aimSniperTime >= 0.55 && this.hostiles.alertSniperAim) {
        this.hostiles.alertSniperAim(sniperTarget);
        this._aimSniper = null;
        this._aimSniperTime = 0;
      }
    } else {
      this._aimSniper = null;
      this._aimSniperTime = 0;
    }
    if (!point) {
      this.aimMarker.group.visible = false;
      return;
    }
    const dist = this.camera.position.distanceTo(point);
    this.aimMarker.group.visible = true;
    this.aimMarker.group.position.copy(point);
    this.aimMarker.group.position.addScaledVector(dir, -0.06);
    this.aimMarker.group.quaternion.copy(this.camera.quaternion);
    this.aimMarker.group.scale.setScalar(clamp(dist * 0.06, 0.35, 3.4) * (head ? 0.78 : 1));
    this.aimMarker.mat.color.setHex(head ? 0xff4a30 : enemy ? 0xffb25c : 0x8fe6f5);
    this.aimMarker.mat.opacity = enemy ? (head ? 1.0 : 0.92) : 0.5;
  }

  _buildWeaponView() {
    if (!this.assets || !this.assets.gunTemplate) return;
    const view = new THREE.Group();
    let gun;
    try {
      gun = this.assets.gunTemplate.clone(true);
    } catch (err) {
      return;
    }
    const envMap = this._makeWeaponEnvMap();
    this._weaponEnvMap = envMap;
    gun.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      o.castShadow = false;
      o.receiveShadow = false;
      // 只给第一人称枪模换一组材质：压低金属度并略提亮，避免纯黑剪影。
      const tune = (mat) => {
        const c = mat.clone();
        if (c.map) {
          // 原厂 FDE 贴图在暖光下会偏塑料感：压成冷灰枪钢色，保留贴图细节。
          c.color.setRGB(0.55, 0.61, 0.72);
          c.metalness = 0.82;
          c.roughness = 0.42;
        } else {
          if (c.metalness !== undefined) c.metalness = Math.min(c.metalness, 0.72);
          if (c.roughness !== undefined) c.roughness = Math.max(c.roughness, 0.32);
          if (c.color) c.color.multiplyScalar(1.05);
        }
        if (envMap) {
          c.envMap = envMap;
          c.envMapIntensity = c.map ? 0.95 : 0.7;
        }
        c.needsUpdate = true;
        return c;
      };
      o.material = Array.isArray(o.material) ? o.material.map(tune) : tune(o.material);
    });
    const spare = gun.getObjectByName('SpareMagazine'); if (spare) spare.visible = false;
    // 第一人称只隐藏枪托；机匣、弹匣、握把、前护木与持枪双手保留。
    const stock = gun.getObjectByName('Stock');
    if (stock) stock.visible = false;
    this.magNode = gun.getObjectByName('Magazine');
    if (this.magNode) this.magBase = { pos: this.magNode.position.clone(), rot: this.magNode.rotation.clone() };
    gun.scale.setScalar(0.3);
    // 模型自带枪管朝 -Z；旋转 0 才是从枪托后方向前看的第一人称机位。
    gun.rotation.set(0.045, 0, -0.015);
    // 第一人称正面持枪：保留枪管、机匣、弹匣、握把与双手，枪托不入画。
    gun.position.set(0.13, -0.14, -0.62);
    view.add(gun);
    if (this.assets && this.assets.handsTemplate) {
      this.fpsArms = this._buildFPSArms(gun, envMap);
      this.fpsHands = null;
    } else {
      this.fpsArms = null;
      this.fpsHands = this._buildFPSHands(gun, envMap);
    }
    // 镜内可见的 M4A1 机匣与瞄准镜筒；跟随枪身缩放，不做全屏黑框
    const metal = new THREE.MeshStandardMaterial({ color: 0x232a31, roughness: 0.32, metalness: 0.85, emissive: 0x050709, emissiveIntensity: 0.3 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x0c1014, roughness: 0.5, metalness: 0.6 });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.065, 0.62, 16, 1, false), metal);
    tube.rotation.x = Math.PI / 2;
    tube.position.set(-0.07, 0.29, -0.24);
    gun.add(tube);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.012, 6, 16), dark);
    ring.position.set(-0.07, 0.29, 0.075);
    gun.add(ring);
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.34), dark);
    mount.position.set(-0.07, 0.21, -0.24);
    gun.add(mount);
    // 这组镜筒/环/准星座只用于开镜时的实体瞄具；腰射时隐藏，露出枪模自带机械瞄具。
    this.scopeParts = [tube, ring, mount];
    for (const m of [metal, dark]) {
      if (envMap) { m.envMap = envMap; m.envMapIntensity = 0.75; m.needsUpdate = true; }
    }
    // 枪口焰（视图模型专用）：只在开火瞬间显示，使用星形贴图 + 加色混合。
    const flashGroup = new THREE.Group();
    flashGroup.position.set(0, 0.03, -1.56);
    flashGroup.visible = false;
    gun.add(flashGroup);
    const flashTex = this._makeMuzzleFlashTexture();
    const outer = new THREE.Sprite(new THREE.SpriteMaterial({
      map: flashTex, color: 0xffb45c, transparent: true, opacity: 0.7,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    outer.scale.set(0.68, 0.68, 1);
    flashGroup.add(outer);
    const core = new THREE.Sprite(new THREE.SpriteMaterial({
      map: flashTex, color: 0xfff3d2, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    core.scale.set(0.32, 0.32, 1);
    flashGroup.add(core);
    this.weaponFlash = flashGroup;
    this.weaponFlashSprites = [outer, core];
    // 第一人称补光：主光 + 暖色侧缘光 + 冷色轮廓光，保证黄昏/夜间也能看清枪身细节。
    const light = new THREE.PointLight(0xdbe8f5, 1.0, 4, 2);
    light.position.set(0.04, 0.13, 0.08);
    view.add(light);
    const rimWarm = new THREE.PointLight(0xffd2a0, 0.55, 4, 2);
    rimWarm.position.set(-0.35, 0.1, 0.12);
    view.add(rimWarm);
    const rimCool = new THREE.PointLight(0xa9ccff, 0.38, 4, 2);
    rimCool.position.set(0.22, -0.06, -0.25);
    view.add(rimCool);
    view.visible = false;
    this.scene.add(view);
    this.weaponView = view;
    this.weaponViewGun = gun;
    this.weaponViewBase = { pos: gun.position.clone(), rot: gun.rotation.clone() };
  }

  // 第一人称战术刀：独立于步枪模型，随镜头移动，挥刀时用 knifeKick 驱动横斩
  _buildKnifeView() {
    const group = new THREE.Group();
    group.name = 'knife-view';
    group.visible = false;
    const rig = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({
      color: 0xe6eff8, roughness: 0.2, metalness: 0.96, emissive: 0x28313a, emissiveIntensity: 0.45,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x14181d, roughness: 0.62, metalness: 0.32 });
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.033, 0.16, 8), dark);
    grip.position.set(0, -0.065, 0);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.03, 0.055), dark);
    guard.position.set(0, 0.025, 0);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.46, 0.022), steel);
    blade.position.set(0, 0.265, 0);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.44, 0.026), new THREE.MeshBasicMaterial({ color: 0xd8fbff }));
    edge.position.set(-0.027, 0.265, 0.002);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.15, 4), steel);
    tip.position.set(0, 0.57, 0);
    tip.rotation.y = Math.PI / 4;
    rig.add(grip, guard, blade, edge, tip);
    rig.position.set(0.46, -0.4, -0.64);
    rig.rotation.set(-0.22, -0.18, -0.64);
    rig.scale.setScalar(0.72);
    group.add(rig);
    this.scene.add(group);
    this.knifeView = group;
    this.knifeViewRig = rig;
  }

  _makeMuzzleFlashTexture() {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 256, 256);
    g.globalCompositeOperation = 'lighter';
    const core = g.createRadialGradient(128, 128, 0, 128, 128, 122);
    core.addColorStop(0, 'rgba(255,255,240,1)');
    core.addColorStop(0.22, 'rgba(255,225,160,0.96)');
    core.addColorStop(0.52, 'rgba(255,145,50,0.5)');
    core.addColorStop(1, 'rgba(255,80,20,0)');
    g.fillStyle = core;
    g.beginPath(); g.arc(128, 128, 124, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 7; i++) {
      g.save();
      g.translate(128, 128);
      g.rotate(i * Math.PI * 2 / 7 + 0.2);
      const ray = g.createLinearGradient(0, 0, 0, -124);
      ray.addColorStop(0, 'rgba(255,250,220,0.95)');
      ray.addColorStop(0.35, 'rgba(255,190,95,0.5)');
      ray.addColorStop(1, 'rgba(255,110,20,0)');
      g.fillStyle = ray;
      g.beginPath();
      g.moveTo(-8, -10); g.lineTo(0, -124); g.lineTo(8, -10);
      g.closePath(); g.fill();
      g.restore();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    tex.needsUpdate = true;
    return tex;
  }

  _makeHandDetailTexture(kind = 'fabric') {
    try {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 256;
      const g = c.getContext('2d');
      g.fillStyle = kind === 'fabric' ? '#d0d0d0' : '#c8c8c8';
      g.fillRect(0, 0, 256, 256);
      if (kind === 'fabric') {
        for (let i = 0; i < 256; i += 4) {
          g.fillStyle = 'rgba(0,0,0,0.07)'; g.fillRect(0, i, 256, 1); g.fillRect(i, 0, 1, 256);
          g.fillStyle = 'rgba(255,255,255,0.035)'; g.fillRect(0, i + 2, 256, 1); g.fillRect(i + 2, 0, 1, 256);
        }
      } else {
        for (let i = 0; i < 900; i++) {
          const x = Math.random() * 256, y = Math.random() * 256, r = 1 + Math.random() * 1.5;
          g.fillStyle = `rgba(0,0,0,${0.03 + Math.random() * 0.06})`;
          g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
        }
        for (let i = 0; i < 60; i++) {
          g.strokeStyle = 'rgba(255,255,255,0.04)';
          g.beginPath(); const x = Math.random() * 256, y = Math.random() * 256;
          g.moveTo(x, y); g.lineTo(x + 20 + Math.random() * 40, y + 4 + Math.random() * 10); g.stroke();
        }
      }
      for (let i = 0; i < 2200; i++) {
        const v = Math.floor(80 + Math.random() * 80);
        g.fillStyle = `rgba(${v},${v},${v},0.05)`;
        g.fillRect(Math.random() * 256, Math.random() * 256, 1, 1);
      }
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(2.5, 2.5);
      tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = 4;
      return tex;
    } catch (err) {
      return null;
    }
  }

  _buildFPSArms(gun, envMap) {
    const template = this.assets && this.assets.handsTemplate;
    if (!template) return null;
    template.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      o.castShadow = false;
      o.receiveShadow = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || !m.isMeshStandardMaterial) continue;
        m.envMap = envMap;
        m.envMapIntensity = 0.6;
        m.needsUpdate = true;
      }
    });
    // 手套模型的指尖簇、前臂方向与握持锚点（在资产本地坐标系中测得）。
    const HAND = new THREE.Vector3(-0.386, 0.859, -0.493);
    const ELB = new THREE.Vector3(0.366, -0.826, 0.521);
    const localDir = ELB.clone().sub(HAND).normalize();
    const arms = new THREE.Group();
    arms.name = 'fp-arms';
    const addArm = (target, dir, roll) => {
      const arm = template.clone(true);
      arm.position.copy(HAND).multiplyScalar(-1);
      const pivot = new THREE.Group();
      pivot.add(arm);
      const d = new THREE.Vector3(...dir).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(localDir, d);
      q.premultiply(new THREE.Quaternion().setFromAxisAngle(d, roll));
      pivot.quaternion.copy(q);
      pivot.position.set(...target);
      pivot.scale.setScalar(0.3);
      arms.add(pivot);
      return pivot;
    };
    // 左手托住前握把，右手握在手枪握把上，两条前臂从画面下方自然离开。
    addArm([-0.06, -0.145, -0.585], [-0.15, -0.9, 0.4], 0);
    addArm([0.06, -0.16, 0.10], [0.2, -0.9, 0.4], 0);
    arms.traverse((o) => {
      if (o.isMesh) {
        o.frustumCulled = false;
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
    gun.add(arms);
    return arms;
  }

  _buildFPSHands(gun, envMap) {
    const fabricTex = this._makeHandDetailTexture('fabric');
    const leatherTex = this._makeHandDetailTexture('leather');
    const fabric = new THREE.MeshStandardMaterial({
      color: 0x3b4036, map: fabricTex, roughness: 0.9, metalness: 0.02,
      envMap, envMapIntensity: 0.15,
    });
    const leather = new THREE.MeshStandardMaterial({
      color: 0x5a4d3a, map: leatherTex, roughness: 0.82, metalness: 0.02,
      envMap, envMapIntensity: 0.2,
    });
    const armor = new THREE.MeshStandardMaterial({
      color: 0x1f2627, roughness: 0.52, metalness: 0.22,
      envMap, envMapIntensity: 0.35,
    });
    const sleeve = new THREE.MeshStandardMaterial({
      color: 0x20251f, map: fabricTex, roughness: 0.96, metalness: 0.0,
      envMap, envMapIntensity: 0.1,
    });
    const hands = new THREE.Group();
    hands.name = 'fp-hands';
    const sphere = new THREE.SphereGeometry(1, 28, 18);
    const cap = (r, len) => new THREE.CapsuleGeometry(r, len, 8, 16);
    const add = (geo, mat, pos, rot, scale) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(...pos);
      if (rot) mesh.rotation.set(...rot);
      if (scale) mesh.scale.set(...scale);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      hands.add(mesh);
      return mesh;
    };
    const addForearm = (wrist, dir, len) => {
      const d = dir.clone().normalize();
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.086, len, 18), sleeve);
      m.position.copy(wrist).addScaledVector(d, len * 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
      hands.add(m);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.073, 0.073, 0.06, 18), armor);
      cuff.position.copy(wrist).addScaledVector(d, 0.05);
      cuff.quaternion.copy(m.quaternion);
      hands.add(cuff);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.022, 18), leather);
      band.position.copy(wrist).addScaledVector(d, 0.095);
      band.quaternion.copy(m.quaternion);
      hands.add(band);
    };

    // 左手四指分三节环绕前握把，深橄榄织物 + 土狼棕护片 + 炭黑护甲。
    add(sphere, fabric, [-0.085, -0.17, -0.585], [0.05, 0.12, 0.08], [0.12, 0.185, 0.21]);
    for (let i = 0; i < 4; i++) {
      const y = -0.10 - i * 0.05;
      add(sphere, armor, [-0.175, y, -0.588], [0.05, 0.06, 0.05], [0.028, 0.04, 0.055]);
      add(cap(0.03, 0.07), fabric, [-0.045, y, -0.545], [0, 0.12, Math.PI / 2], [1, 1, 0.9]);
      add(cap(0.027, 0.06), fabric, [0.005, y, -0.528], [0, 0.28, Math.PI / 2], [1, 1, 0.9]);
      add(cap(0.022, 0.05), fabric, [0.05, y, -0.508], [0, 0.48, Math.PI / 2], [1, 1, 0.85]);
      add(new THREE.TorusGeometry(0.033, 0.005, 6, 14), armor, [0.006, y, -0.524], [0, Math.PI / 2, 0.28], [1, 1, 1]);
      add(cap(0.016, 0.035), leather, [-0.01, y, -0.514], [0, 0.15, Math.PI / 2], [1, 1, 0.8]);
    }
    add(cap(0.03, 0.075), fabric, [-0.065, -0.07, -0.53], [0.15, 0.35, 0.8], [1, 1, 1]);
    add(cap(0.025, 0.055), fabric, [-0.03, -0.045, -0.512], [0.15, 0.5, 0.8], [1, 1, 1]);
    addForearm(new THREE.Vector3(-0.115, -0.29, -0.55), new THREE.Vector3(-0.12, -1.0, 0.32), 0.28);

    // 右手四指分节握住手枪握把。
    add(sphere, fabric, [0.04, -0.19, 0.1], [0.05, 0.08, 0.1], [0.115, 0.175, 0.165]);
    for (let i = 0; i < 3; i++) {
      add(sphere, armor, [-0.06, -0.145 - i * 0.055, 0.085], [0.05, 0.06, 0.05], [0.025, 0.04, 0.05]);
    }
    for (let i = 0; i < 4; i++) {
      const y = -0.135 - i * 0.043;
      add(cap(0.028, 0.065), fabric, [-0.035, y, 0.04], [0, 0.18, Math.PI / 2], [1, 1, 0.9]);
      add(cap(0.025, 0.055), fabric, [0.01, y, 0.025], [0, 0.34, Math.PI / 2], [1, 1, 0.9]);
      add(cap(0.021, 0.045), fabric, [0.05, y, 0.01], [0, 0.5, Math.PI / 2], [1, 1, 0.85]);
      add(new THREE.TorusGeometry(0.031, 0.005, 6, 14), armor, [0.01, y, 0.027], [0, Math.PI / 2, 0.34], [1, 1, 1]);
    }
    add(cap(0.028, 0.07), fabric, [0.085, -0.1, 0.13], [0.1, 0.3, 0.7], [1, 1, 1]);
    add(cap(0.023, 0.05), fabric, [0.095, -0.065, 0.155], [0.1, 0.3, 0.7], [1, 1, 1]);
    addForearm(new THREE.Vector3(0.085, -0.28, 0.16), new THREE.Vector3(0.22, -1.0, 0.32), 0.28);
    hands.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
    gun.add(hands);
    return hands;
  }

  _makeWeaponEnvMap() {
    if (!this.renderer || !THREE.PMREMGenerator) return null;
    try {
      const c = document.createElement('canvas');
      c.width = 1024; c.height = 512;
      const g = c.getContext('2d');
      const sky = g.createLinearGradient(0, 0, 0, 512);
      sky.addColorStop(0, '#243445');
      sky.addColorStop(0.42, '#66717c');
      sky.addColorStop(0.5, '#b28766');
      sky.addColorStop(0.56, '#2b3037');
      sky.addColorStop(1, '#05070c');
      g.fillStyle = sky; g.fillRect(0, 0, 1024, 512);
      const spots = [
        [760, 170, 180, 'rgba(255, 224, 180, 0.95)'],
        [250, 140, 150, 'rgba(150, 195, 255, 0.75)'],
        [520, 205, 260, 'rgba(255, 160, 95, 0.65)'],
      ];
      for (const [cx, cy, rad, col] of spots) {
        const rg = g.createRadialGradient(cx, cy, 0, cx, cy, rad);
        rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
        g.fillStyle = rg; g.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
      }
      const tex = new THREE.CanvasTexture(c);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.encoding = THREE.sRGBEncoding;
      const pm = new THREE.PMREMGenerator(this.renderer);
      pm.compileEquirectangularShader();
      const rt = pm.fromEquirectangular(tex);
      tex.dispose();
      pm.dispose();
      this._weaponEnvRT = rt;
      return rt.texture;
    } catch (err) {
      return null;
    }
  }

  _updateScopeBreath() {
    if (!this._scopeBreathFill) return;
    this._scopeBreathFill.style.width = `${Math.round(clamp(this.breath, 0, 1) * 1000) / 10}%`;
    if (this._scopeBreathBox) {
      this._scopeBreathBox.classList.toggle('active', this.holdBreathActive);
      this._scopeBreathBox.classList.toggle('low', this.breath < 0.25);
    }
  }

  _placeBulletDecal(hit, dir) {
    if (!hit) return;
    if (!this.decalGeo) {
      this.decalGeo = new THREE.CircleGeometry(0.038, 10);
      this.decalMat = new THREE.MeshBasicMaterial({
        color: 0x0b0c0d, transparent: true, opacity: 0.86, side: THREE.DoubleSide,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      });
    }
    let nx = 0, ny = 1, nz = 0;
    if (hit.type === 'building' && hit.part && hit.part.box) {
      const b = hit.part.box;
      const d = [
        ['-x', hit.x - b.minX], ['+x', b.maxX - hit.x],
        ['-y', hit.y - b.minY], ['+y', b.maxY - hit.y],
        ['-z', hit.z - b.minZ], ['+z', b.maxZ - hit.z],
      ].sort((a, b2) => a[1] - b2[1])[0][0];
      if (d === '-x') nx = -1;
      else if (d === '+x') nx = 1;
      else if (d === '-y') ny = -1;
      else if (d === '+y') ny = 1;
      else if (d === '-z') nz = -1;
      else nz = 1;
    } else if (hit.type !== 'ground') {
      nx = -dir.x; ny = -dir.y; nz = -dir.z;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
    }
    let decal = this.bulletDecals[this.bulletDecalIdx % 48];
    if (!decal) {
      decal = new THREE.Mesh(this.decalGeo, this.decalMat);
      decal.frustumCulled = false;
      decal.renderOrder = 2;
      this.scene.add(decal);
      this.bulletDecals.push(decal);
    }
    this.bulletDecalIdx++;
    decal.position.set(hit.x + nx * 0.018, hit.y + ny * 0.018, hit.z + nz * 0.018);
    decal.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(nx, ny, nz));
    const s = 0.72 + Math.random() * 0.55;
    decal.scale.setScalar(s);
    decal.visible = true;
  }

  _buildRain() {
    const count = 650;
    const positions = new Float32Array(count * 6);
    const drops = new Array(count);
    for (let i = 0; i < count; i++) {
      const d = {
        x: (Math.random() - 0.5) * 48,
        y: 0.5 + Math.random() * 24,
        z: (Math.random() - 0.5) * 48,
      };
      drops[i] = d;
      const o = i * 6;
      positions[o] = d.x; positions[o + 1] = d.y; positions[o + 2] = d.z;
      positions[o + 3] = d.x + 0.2; positions[o + 4] = d.y - 0.46; positions[o + 5] = d.z + 0.05;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({ color: 0xb8d5e4, transparent: true, opacity: 0.26, depthWrite: false });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    lines.visible = false;
    this.scene.add(lines);
    this.rainLines = lines;
    this._rainDrops = drops;
  }

  _buildIntroRoute() {
    const shape = new THREE.Shape();
    shape.moveTo(0, 1.0); shape.lineTo(1.0, 0.18); shape.lineTo(1.0, -0.2); shape.lineTo(0, 0.62);
    shape.lineTo(-1.0, -0.2); shape.lineTo(-1.0, 0.18); shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    const group = new THREE.Group();
    this.introRouteMats = [];
    const spots = [238.5, 234.1, 229.7, 225.3, 220.9, 216.5];
    for (let i = 0; i < spots.length; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i === spots.length - 1 ? 0x62e2ff : 0xff9a2e,
        transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false,
        toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(GATE.x, 0.14, spots[i]);
      mesh.scale.setScalar(1.65);
      group.add(mesh);
      this.introRouteMats.push(mat);
    }
    group.visible = false;
    this.scene.add(group);
    this.introRouteGroup = group;
  }

  _buildCampusGateSign() {
    // 原 V3 校门匾额从校外看是镜像的背面朝向，这里在原位置上覆盖一块正确朝向的校名。
    const c = document.createElement('canvas');
    c.width = 2048; c.height = 336;
    const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, 0, 336);
    bg.addColorStop(0, '#ece6d8'); bg.addColorStop(0.55, '#e1d9c9'); bg.addColorStop(1, '#cfc6b4');
    g.fillStyle = bg; g.fillRect(0, 0, 2048, 336);
    g.fillStyle = 'rgba(60, 40, 20, 0.07)'; g.fillRect(0, 0, 2048, 9); g.fillRect(0, 327, 2048, 9);
    g.fillStyle = 'rgba(255, 255, 255, 0.08)'; g.fillRect(0, 9, 2048, 3);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 146px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
    g.fillStyle = '#7a1a16';
    g.shadowColor = 'rgba(70, 25, 12, 0.22)'; g.shadowBlur = 2; g.shadowOffsetY = 2;
    g.fillText('石家庄铁道大学', 1024, 138);
    g.shadowBlur = 0; g.shadowOffsetY = 0;
    g.font = '600 24px "Bahnschrift", "Arial", sans-serif';
    g.fillStyle = 'rgba(92, 32, 24, 0.62)';
    g.fillText('SHIJIAZHUANG TIEDAO UNIVERSITY', 1024, 264);
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = 4;
    const mat = new THREE.MeshStandardMaterial({
      map: tex, roughness: 0.86, metalness: 0.02,
      emissive: 0x2a160d, emissiveMap: tex, emissiveIntensity: 0.07,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(19.5, 3.2), mat);
    mesh.position.set(GATE.x, 7.5, 230.98);
    mesh.name = 'campus-gate-sign';
    this.scene.add(mesh);
    this.gateSign = mesh;
  }

  _showIntroCard() {
    const card = $('intro-card');
    if (!card) return;
    card.classList.remove('hidden', 'show');
    void card.offsetWidth;
    card.classList.add('show');
  }

  _hideIntroCard() {
    const card = $('intro-card');
    if (!card) return;
    card.classList.add('hidden');
    card.classList.remove('show');
  }

  _updateCampusIntro(dt) {
    if (!this.introActive) return;
    for (let i = 0; i < this.introRouteMats.length; i++) {
      this.introRouteMats[i].opacity = 0.55 + 0.32 * (0.5 + 0.5 * Math.sin(this.clock * 2.7 - i * 0.9));
    }
    if (this.player.pos.z < GATE.z - 1.5) this._beginCampusMission();
  }

  _beginCampusMission() {
    if (!this.introActive) return;
    this.introActive = false;
    this.hostiles.ceasefire = false;
    if (this.introRouteGroup) this.introRouteGroup.visible = false;
    this._hideIntroCard();
    this.locationName = '校门内侧';
    this.hud.banner('进入校园 · 任务开始', '红方驻军正在各区巡逻 · 启动三处应急电源后回正门撤离', 'gold', 4600);
    this._radio('已进入校园。红方巡逻队正在活动，先清场，再启动应急电源。', 4200);
  }

  _updateWeather(dt) {
    const rain = this.rainLines;
    if (!rain) return;
    const on = (this.settings.weather || 'clear') === 'rain';
    rain.visible = on;
    if (!on) return;
    const p = this.player ? this.player.pos : null;
    if (!p) return;
    rain.position.set(p.x, 0, p.z);
    const drops = this._rainDrops;
    const arr = rain.geometry.attributes.position.array;
    for (let i = 0; i < drops.length; i++) {
      const d = drops[i];
      d.y -= dt * 23;
      d.x += dt * 2.2;
      if (d.y < 0) {
        d.y += 24;
        d.x = (Math.random() - 0.5) * 48;
        d.z = (Math.random() - 0.5) * 48;
      }
      const o = i * 6;
      arr[o] = d.x; arr[o + 1] = d.y; arr[o + 2] = d.z;
      arr[o + 3] = d.x + 0.2; arr[o + 4] = d.y - 0.46; arr[o + 5] = d.z + 0.05;
    }
    rain.geometry.attributes.position.needsUpdate = true;
  }

  _difficultyDef() {
    return DIFFICULTIES[this.settings.difficulty] || DIFFICULTIES.veteran;
  }

  _applyDifficulty() {
    this.difficultyDef = this._difficultyDef();
    if (this.hostiles && this.hostiles.setDifficulty) this.hostiles.setDifficulty(this.difficultyDef);
  }

  _setDifficulty(id) {
    if (!DIFFICULTIES[id]) return;
    const changed = this.settings.difficulty !== id;
    this.settings.difficulty = id;
    if (changed) this._saveSettings();
    this._applyDifficulty();
    this._syncDifficultyUI();
  }

  _syncDifficultyUI() {
    const id = DIFFICULTIES[this.settings.difficulty] ? this.settings.difficulty : 'veteran';
    const def = DIFFICULTIES[id];
    document.querySelectorAll('#start-difficulty .sd-opt').forEach((btn) => {
      const active = btn.dataset.difficulty === id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });
    const desc = $('start-difficulty-desc');
    if (desc) desc.textContent = def.desc || '';
    const sel = $('set-difficulty');
    if (sel) sel.value = id;
  }

  _applyWeather() {
    const weather = this.settings.weather || 'clear';
    if (this.scene.fog && this._fogBase) {
      const near = this._fogBase.near, far = this._fogBase.far;
      if (weather === 'fog') {
        this.scene.fog.near = Math.max(20, near * 0.42);
        this.scene.fog.far = Math.max(200, far * 0.55);
      } else if (weather === 'rain') {
        this.scene.fog.near = Math.max(20, near * 0.72);
        this.scene.fog.far = Math.max(260, far * 0.8);
      } else {
        this.scene.fog.near = near;
        this.scene.fog.far = far;
      }
    }
    if (this.rainLines) this.rainLines.visible = weather === 'rain';
    if (this.hostiles && this.hostiles.setWeather) this.hostiles.setWeather(weather);
    if (this.audio && this.audio.setWeather) this.audio.setWeather(weather);
  }

  _radio(text, duration = 3000) {
    const el = $('radio-panel'), txt = $('radio-text');
    if (!el || !txt) return;
    if (this.clock - this._lastRadioAt < 0.35) return;
    this._lastRadioAt = this.clock;
    txt.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(this._radioTimer);
    this._radioTimer = setTimeout(() => el.classList.add('hidden'), duration);
    if (this.audio.radio) this.audio.radio();
    if (!this.settings.muted && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'zh-CN';
        u.rate = 1.12;
        u.pitch = 0.82;
        u.volume = clamp(this.settings.volume * 0.65, 0, 1);
        window.speechSynthesis.speak(u);
      } catch (err) { /* optional voice */ }
    }
  }

  _updateNodeVisuals() {
    const t = this.clock;
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (!n.visual) continue;
      const v = n.visual;
      const active = n.active;
      const c = active ? 0x55ecff : 0x2d91a5;
      v.ringMat.color.setHex(c);
      v.ringMat.opacity = active ? 0.68 : 0.45;
      v.ring.rotation.z = t * (active ? 0.55 : 0.22);
      v.inner.rotation.z = -t * 0.4;
    v.beamMat.color.setHex(c);
    v.beamMat.opacity = (active ? 0.25 : 0.12) + Math.sin(t * 2.2 + i * 1.7) * 0.03;
    // 第一人称贴近节点时隐藏光柱/光晕，避免巨大的透明光锥糊满视野。
    const fpClose = !!(this.firstPerson && this.state === 'playing' && this.player)
      && Math.hypot(n.def.x - this.player.pos.x, n.def.z - this.player.pos.z) < 10;
    v.ring.visible = !fpClose;
    v.inner.visible = !fpClose;
    v.beam.visible = !fpClose;
    v.glow.visible = !fpClose;
      v.coreMat.color.setHex(active ? 0xcefbff : 0x53bfd1);
      v.core.position.y = 5.2 + Math.sin(t * 1.7 + i * 1.7) * 0.18;
      v.core.rotation.y = t * 0.9 + i;
      v.core.rotation.x = 0.35;
      v.glow.position.y = v.core.position.y;
      const gs = active ? 4.8 : 3.6;
      v.glow.scale.set(gs, gs, 1);
      v.glowMat.color.setHex(active ? 0x62ecff : 0x3ba9bb);
      v.glowMat.opacity = active ? 0.82 : 0.48;
    }
    if (this.gateVisual) {
      const g = this.gateVisual;
      g.group.visible = this.extractionUnlocked;
    if (this.extractionUnlocked) {
      g.ring.rotation.z = t * 0.35;
      g.inner.rotation.z = -t * 0.5;
      g.beamMat.opacity = 0.22 + Math.sin(t * 2.5) * 0.05;
      const gateFpClose = !!(this.firstPerson && this.state === 'playing' && this.player)
        && Math.hypot(GATE.x - this.player.pos.x, GATE.z - this.player.pos.z) < 14;
      g.ring.visible = !gateFpClose;
      g.inner.visible = !gateFpClose;
      g.beam.visible = !gateFpClose;
      g.glow.visible = !gateFpClose;
      const s = 7 + Math.sin(t * 2.0) * 0.8;
        g.glow.scale.set(s, s, 1);
        g.glowMat.opacity = 0.55 + Math.sin(t * 2.0) * 0.12;
      }
    }
  }

  // ---------------- run state ----------------
  _blankRun() {
    return {
      time: 0, score: 0, kills: 0, shots: 0, hits: 0, headshots: 0,
      combo: 0, comboTimer: 0, maxCombo: 0,
    upgrades: {}, upgradeIds: [], activeOrder: [], deaths: 0,
    };
  }

  _activeCount() {
    let n = 0;
    for (const node of this.nodes) if (node.active) n++;
    return n;
  }

  _clearMissiles() {
    for (const m of this.missiles) {
      if (m.group) this.scene.remove(m.group);
    }
    this.missiles = [];
  }

  _resetRunState(startAtGate = false) {
    this.introActive = !!startAtGate;
    this.hostiles.ceasefire = !!startAtGate;
    this.tutorialActive = false;
    this._hideTutorialCoach();
    this._hideIntroCard();
    if (this.introRouteGroup) this.introRouteGroup.visible = !!startAtGate;
    for (const n of this.nodes) {
      n.active = false; n.triggered = false; n.progress = 0;
    }
    this.extractionUnlocked = false;
    this.extractionWaveSpawned = false;
    this.lastCheckpointNodeId = null;
    this.gateProgress = 0;
    this.currentPrompt = null;
    this.discovered.clear();
    this.locationName = '校门内侧';
    this.lastDiscoveryNotice = -10;
    this.heat = 0; this.overheat = false; this.overheatTimer = 0;
    this.fireTimer = 0; this.missileCooldown = 0;
    this.knifeCooldown = 0; this._footstepTimer = 0;
    this.mag = CFG.MAG_SIZE; this.reserve = CFG.AMMO_START_RESERVE; this.reloadTimer = 0; this.reloadTotal = CFG.RELOAD_TIME;
    this.recoilPitch = 0; this.recoilYaw = 0; this.bloom = 0; this.muzzleFlash = 0;
    if (this.muzzleLight) this.muzzleLight.intensity = 0;
    this.dustTimer = 0;
    this.timeSinceFire = 10; this.trailTimer = 0; this.boostNoiseTimer = 0;
    this.shake = 0; this.failKiller = null; this.failTimer = 0;
    this.run = this._blankRun();
    this._upgradeOffer = null;
    this._clearMissiles();
    this._clearDrops();
    this.hitstop = 0;
    this.lastDodgeAt = -10;
    this._lastInterruptNotice = -10;
    this.aimTimer = 0;
    if (this.aimMarker) this.aimMarker.group.visible = false;
    const spawn = startAtGate ? START_GATE : START;
    this.player.reset(spawn.x, spawn.y, spawn.z, spawn.yaw, spawn.pitch);
    this.hostiles.ambientEnabled = true;
    // 全部红方在开局一次性就位（含校门内侧的巡逻队），此后不再刷兵
    this.hostiles.reset(this.player.pos, { player: this.player });
    this.hostiles.ceasefire = !!startAtGate;
    this.locationName = startAtGate ? '正门外' : '校门内侧';
    this.camInit = false;
    this.currentFov = this.settings.fov;
    this.musicIntensity = -1;
    this.hud.flashLevel = 0;
    if (this.hud.dangerVignette) this.hud.dangerVignette.style.opacity = '0';
    if (this.hud.flashVignette) this.hud.flashVignette.style.opacity = '0';
    this.hud.setCrosshairFiring(false);
    if (this.hud.controlHint) this.hud.controlHint.classList.remove('fade');
    this._updateNodeVisuals();
  }

  enterMenu() {
    if (!this.splatRide && this._splatView) this._exitSplatView();
    if (this.splatRide && this._splatAerial) this._setSplatAerial(false);
    if (this.splatWorld && this.splatWorld.stopTour) this.splatWorld.stopTour();
    this.state = 'menu';
    this._applyDaylight();
    this._setLobbyLook(true);
    this.input.enabled = false;
    this.input.exitLock();
    this.input.clearKeys();
    this.input.endFrame();
    this.audio.stopMusic();
    if (this.audio.stopEngine) this.audio.stopEngine();
    this.audio.setIntensity(0);
    this.hud.hide();
    this._hideAllOverlays();
    this._show('start-screen');
    this._setLobbyTab('about');
    this._resetRunState();
    this.menuTime = 0;
    this._menuShotIndex = -1;
    if (MENU_SHOTS.length) this._setMenuFilmLabel(MENU_SHOTS[0], 0);
    this.camInit = false;
    if (this.aimMarker) this.aimMarker.group.visible = false;
    this._startLobbyMusic();
  }

  // ---------------- state transitions ----------------
  startRun() {
    this._setLobbyLook(false);
    this.audio.unlock();
    this._resetRunState(true);
    this._hideAllOverlays();
    this.hud.show();
    this.state = 'playing';
    this.input.enabled = true;
    this.input.clearKeys();
    this.input.endFrame();
    this.hud.setCrosshairFiring(false);
    if (!this.input.testMode) this.input.requestLock();
    this.currentFov = this.settings.fov;
    this.camInit = false;
    this.tutorialActive = this._forceTutorial || !this.settings.tutorialDone;
    this._forceTutorial = false;
    this.tutorialStep = 0;
    this._tutorialSig = '';
    if (this.tutorialActive) this._showTutorialCoach(); else this._hideTutorialCoach();
    this.viewKick = 0;
    this.viewRaise = this.firstPerson ? 0 : 1;
    this._updateCamera(0, true);
    this._startMusic();
    this.hud.controlHint.classList.remove('fade');
    if (this.introActive) {
      this._radio('铁骑-00，欢迎来到石家庄铁道大学校本部。红方尚未发现你，沿箭头穿过正门。', 5200);
      this._showIntroCard();
    } else {
      this.hud.banner('任务开始 · 应急电源', '跟随顶部箭头：启动 3 处应急电源（西操场 / 图书馆前 / 学二食堂）→ 回正门按住 E 撤离', 'gold', 5200);
      this._radio('铁骑-00，三处应急电源离线，逐个启动后回正门撤离。', 4200);
    }
    this.fx.glow(this._tmpV.set(this.player.pos.x, this.player.pos.y, this.player.pos.z), 0xff9a3c, 1.2, 5.5, 0.5, 0.75);
    this.audio.setIntensity(0);
  }

  startTour() {
    this.audio.unlock();
    this._resetRunState();
    this.hostiles.ambientEnabled = false;
    this.hostiles.clear();
    this.state = 'tour';
    this._hideAllOverlays();
    this.hud.hide();
    this.hud.setCrosshairFiring(false);
    this._show('tour-screen');
    this.input.enabled = true;
    this.input.clearKeys();
    this.input.endFrame();
    if (!this.input.testMode) this.input.requestLock();
    this.currentFov = this.settings.fov;
    this.camInit = false;
    this.aiming = false;
    this.player.ads = false;
    this.player.root.visible = true;
    this._setAiming(false);
    this._updateCamera(0, true);
    if (this.aimMarker) this.aimMarker.group.visible = false;
    this.audio.stopMusic();
    this._startLobbyMusic();
    const begin = () => {
      if (this.state !== 'tour') return;
      if (this.audio.startEngine) this.audio.startEngine();
      if (this.audio.setEngine) this.audio.setEngine(0, 0, false, false);
    };
    const p = this.audio.unlock();
    if (p && p.then) p.then(begin); else begin();
  }

  _tourSetDaylight(v) {
    this.settings.artPreset = 'custom';
    this.settings.daylight = clamp(v, 0, 1);
    this._saveSettings();
    this._applyDaylight();
    this._syncSettingsUI();
  }

  // 浏览器音频策略：首次指针/键盘手势时解锁；大厅在这一刻开始播放主题音乐。
  _bindAudioUnlock() {
    const wake = () => {
      window.removeEventListener('pointerdown', wake, true);
      window.removeEventListener('keydown', wake, true);
      const result = this.audio.unlock();
      const begin = () => { if (this.state === 'menu') this._startLobbyMusic(); };
      if (result && result.then) result.then(begin); else begin();
    };
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('keydown', wake, true);
  }

  // 大厅/暂停/巡览/结算的暖色主题；延迟用于给胜负短乐句留下尾音。
  _startLobbyMusic(delay = 0) {
    const begin = () => {
      if (!this.audio.ctx) return;
      if (!['menu', 'paused', 'tour', 'splatTour', 'map', 'result', 'failed'].includes(this.state)) return;
      this.audio.setVolume(this.settings.volume);
      this.audio.setMuted(this.settings.muted);
      this.audio.setIntensity(0);
      this.audio.startMusic('lobby');
    };
    if (delay > 0) setTimeout(begin, delay); else begin();
  }

  _startMusic() {
    const result = this.audio.unlock();
    const begin = () => {
      if (this.state !== 'playing') return;
      this.audio.setVolume(this.settings.volume);
      this.audio.setMuted(this.settings.muted);
      this.audio.startMusic();
      if (this.audio.startEngine) this.audio.startEngine();
      if (this.player.mode === 'foot') this.audio.setEngine(0, 0, false, false);
      else this.audio.setEngine(clamp(Math.abs(this.player.speed) / CFG.BOOST, 0, 1), this.player.throttle, this.player.boosting, this.player.overdrive > 0);
      this.audio.setIntensity(this._musicIntensity());
      this.musicIntensity = this._musicIntensity();
    };
    if (result && result.then) result.then(begin);
    else begin();
  }

  _onLockLost(reason) {
    if (this.state !== 'playing' || this.input.testMode) return;
    // 某些浏览器/鼠标驱动会在右键时误释放指针锁；此时不进入暂停，短暂重锁。
    if (reason !== 'error' && this.input.recentRightClick && this.input.recentRightClick(350)) {
      setTimeout(() => {
        if (this.state === 'playing' && !this.input.locked) this.input.requestLock();
      }, 0);
      return;
    }
    this.pause(reason === 'error' ? '浏览器未授予鼠标锁定。点击“继续任务”重试。' : '鼠标已释放，铁骑待机。');
  }

  pause(reason = '') {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.input.enabled = false;
    this.input.clearKeys();
    this.input.exitLock();
    this.audio.stopMusic();
    this.audio.pauseCue();
    if (this.audio.stopEngine) this.audio.stopEngine();
    this.hud.setCrosshairFiring(false);
    const hint = $('pause-hint');
    if (hint) hint.textContent = reason || '点击“继续任务”会重新锁定鼠标。';
    this._renderBuildSummary('pause-build');
    this._show('pause-screen');
    this._startLobbyMusic();
    requestAnimationFrame(() => {
      if (this.state !== 'paused') return;
      const resume = $('btn-resume');
      if (resume) resume.focus({ preventScroll: true });
    });
  }

  resume() {
    if (this.state !== 'paused') return;
    this._hide('pause-screen');
    this.state = 'playing';
    this.audio.resumeCue();
    this.input.enabled = true;
    this.input.clearKeys();
    this.input.endFrame();
    if (!this.input.testMode) this.input.requestLock();
    this._startMusic();
    this.audio.setIntensity(this._musicIntensity());
  }

  _handlePlayerHit(z, damage = 6, point = null) {
    if (this.state !== 'playing') return;
    const p = this.player;
    const dmg = Math.max(1, Math.round(damage));
    p.health = Math.max(0, p.health - dmg);
    p.lastHitAt = this.clock;
    if (p.onPlayerHit) p.onPlayerHit();
    if (this.audio.playerHit) this.audio.playerHit();
    // 受击方向弧：来源取开火佣兵的世界坐标；无来源（脚本/环境伤害）时不显示
    if (this.hud.hurtDirection) {
      if (z && z.pos) this.hud.hurtDirection(z.pos.x - p.pos.x, z.pos.z - p.pos.z, 1, 'hit');
      else if (point) this.hud.hurtDirection(point.x - p.pos.x, point.z - p.pos.z, 1, 'hit');
    }
    this.hud.flash(Math.min(0.36, 0.12 + dmg * 0.02), 'rgba(255, 38, 22, 0.55)');
    this.addShake(0.18 + dmg * 0.012);
    this.bloom = Math.min(1, this.bloom + 0.18);
    // V1.28：撤离读条期间受击即打断——「先清场或卡炮击间隙」从文案变成机制。
    if (CFG.EXTRACT_INTERRUPT && this.gateProgress > 0) {
      this.gateProgress = 0;
      if (this.clock - (this._lastInterruptNotice || -10) > 3) {
        this._lastInterruptNotice = this.clock;
        this.hud.banner('撤离被打断', '受击会打断撤离读条 · 先清出正门或卡炮击间隙', 'red', 2000);
      }
    }
    if (p.health <= 0) this._enterFailAnim(z);
  }

  _enterFailAnim(killer) {
    if (this.state !== 'playing') return;
    this.state = 'failAnim';
    this.failTimer = 0.88;
    this.failKiller = killer;
    this.input.enabled = false;
    this.input.clearKeys();
    this.audio.stopMusic();
    this.audio.defeat();
    if (this.audio.stopEngine) this.audio.stopEngine();
    this.audio.setIntensity(0);
    this.hud.setCrosshairFiring(false);
    this.hud.flash(1.0, 'rgba(255, 24, 16, 0.7)');
    const dv = $('danger-vignette');
    if (dv) dv.style.opacity = '0.95';
    this.shake = 1.6;
    this.currentPrompt = null;
    if (this.aimMarker) this.aimMarker.group.visible = false;
  }

  _enterFailed() {
    this.state = 'failed';
    this.input.enabled = false;
    this.input.exitLock();
    this.hud.hide();
    this.hud.flashLevel = 0;
    const dv = $('danger-vignette'); if (dv) dv.style.opacity = '0';
    const fv = $('flash-vignette'); if (fv) fv.style.opacity = '0';
    this.failKiller = null;
    const active = this._activeCount();
    $('fail-time').textContent = formatDuration(this.run.time);
    $('fail-kills').textContent = String(this.run.kills);
    $('fail-nodes').textContent = `${active} / 3`;
    $('btn-retry-checkpoint').textContent = active > 0 ? '从最近节点重试' : '从校门重来';
    const customReason = this.failReasonOverride;
    this.failReasonOverride = null;
    $('fail-reason').textContent = customReason || (active > 0
      ? '红方火力击倒了骑手，任务中断。下一次，先清掉停车点周围的枪手；保持横向移动也能让他们的射击更难命中。检查点保留已启动的节点。'
      : '红方火力击倒了骑手，任务中断。下一次，先清掉停车点周围的枪手；保持横向移动也能让他们的射击更难命中。');
    this._show('fail-screen');
    this._startLobbyMusic(900);
  }

  retryFromCheckpoint() {
    if (this.state !== 'failed') return;
    if (!this.lastCheckpointNodeId) { this.startRun(); return; }
    const active = this.nodes.filter((n) => n.active);
    if (!active.length) { this.startRun(); return; }
    const node = this.nodes.find((n) => n.def.id === this.lastCheckpointNodeId) || active[active.length - 1];
    this.audio.unlock();
    this._clearMissiles();
    this._clearDrops();
    this.fireTimer = 0; this.missileCooldown = 0;
    this.knifeCooldown = 0; this._footstepTimer = 0;
    this.heat = 0; this.overheat = false; this.overheatTimer = 0;
    this.mag = CFG.MAG_SIZE; this.reserve = CFG.AMMO_START_RESERVE; this.reloadTimer = 0; this.reloadTotal = CFG.RELOAD_TIME;
    this.recoilPitch = 0; this.recoilYaw = 0; this.bloom = 0; this.muzzleFlash = 0;
    if (this.muzzleLight) this.muzzleLight.intensity = 0;
    this.gateProgress = 0; this.shake = 0; this.timeSinceFire = 10;
    this.extractWindowActive = false; this.extractTimer = 0; this.failReasonOverride = null;
    this.currentPrompt = null;
    const upgrades = this.run.upgrades;
    const upgradeIds = [...(this.run.upgradeIds || [])];
    const activeOrder = [...(this.run.activeOrder || [])];
    const deaths = (this.run.deaths || 0) + 1;
    this.run = this._blankRun();
    this.run.upgrades = upgrades;
    this.run.upgradeIds = upgradeIds;
    // 路线与重试次数属于「本局」而非「本次生命」，检查点重置时必须保留，
    // 否则结算战报会在第一次死亡后丢失已启动节点顺序。
    this.run.activeOrder = activeOrder;
    this.run.deaths = deaths;
    // 保留已启动节点，重置未完成节点的增援触发
    for (const n of this.nodes) {
      if (!n.active) { n.triggered = false; n.progress = 0; }
    }
    this.extractionUnlocked = this._activeCount() >= 3;
    const nextNode = this.nodes.find((n) => !n.active);
    const targetX = nextNode ? nextNode.def.x : GATE.x;
    const targetZ = nextNode ? nextNode.def.z : GATE.z;
    const yaw = this._yawToward(node.def.x, node.def.z, targetX, targetZ);
    this.player.reset(node.def.x, START.y, node.def.z, yaw, -0.1);
    this.hostiles.ambientEnabled = true;
    this.hostiles.reset(this.player.pos);
    this.introActive = false;
    this.hostiles.ceasefire = false;
    this.tutorialActive = false;
    this._hideTutorialCoach();
    if (this.introRouteGroup) this.introRouteGroup.visible = false;
    this._hideIntroCard();
    if (this.extractionUnlocked) {
      // 指挥车与追击骑手已随 reset() 重新在车位待命，这里立即唤醒
      this.hostiles.activate('command');
      this.hostiles.activateRiders();
      // V1.28：三节点已完成后死亡，检查点恢复时重置突围倒计时（检查点语义即重置当前段压力）。
      this._startExtractWindow({ silent: true });
    }
    this.hud.flashLevel = 0;
    if (this.hud.dangerVignette) this.hud.dangerVignette.style.opacity = '0';
    if (this.hud.flashVignette) this.hud.flashVignette.style.opacity = '0';
    this.hud.setCrosshairFiring(false);
    this._hideAllOverlays();
    this.hud.show();
    this.state = 'playing';
    this.input.enabled = true;
    this.input.clearKeys();
    this.input.endFrame();
    if (!this.input.testMode) this.input.requestLock();
    this.currentFov = this.settings.fov;
    this.camInit = false;
    this._updateCamera(0, true);
    this._updateNodeVisuals();
    this._startMusic();
    this.hud.banner('检查点恢复',
      this.extractionUnlocked ? '已启动节点保留 · 本局分数清零 · 突围倒计时已重置' : '已启动节点保留 · 本局分数清零',
      'gold', 2400);
    this.audio.setIntensity(this._musicIntensity());
  }

  _completeMission() {
    if (this.state !== 'playing') return;
    const run = this.run;
    const accuracy = run.shots > 0 ? Math.round((run.hits / run.shots) * 100) : 0;
    let rank = RANKS[RANKS.length - 1];
    for (const r of RANKS) { if (run.score >= r.min) { rank = r; break; } }
    const prevBest = this.best;
    if (!prevBest || run.score > prevBest.score) {
      this.best = { score: run.score, rank: rank.label, time: run.time, date: Date.now() };
      this._saveBest(this.best);
    }
    this.state = 'result';
    this.input.enabled = false;
    this.input.exitLock();
    this.input.clearKeys();
    this.audio.stopMusic();
    if (this.audio.stopEngine) this.audio.stopEngine();
    this.audio.setIntensity(0);
    this.audio.victory();
    this.hud.hide();
    if (this.aimMarker) this.aimMarker.group.visible = false;
    const gx = GATE.x, gz = GATE.z;
    this.fx.ring(this._tmpV.set(gx, 1, gz), 0xffb25c, 1.5, 28, 0.7, 0.85);
    $('result-rank').textContent = rank.label;
    $('result-title').textContent = rank.title;
    $('result-score').textContent = String(run.score).padStart(6, '0');
    $('result-time').textContent = formatDuration(run.time);
    $('result-kills').textContent = String(run.kills);
    $('result-accuracy').textContent = `${accuracy}%`;
    $('result-headshots').textContent = String(run.headshots || 0);
    $('result-combo').textContent = String(run.maxCombo);
    $('result-landmarks').textContent = `${this.discovered.size} / ${CAMPUS.totalBuildings}`;
    const bestNew = !prevBest || run.score > prevBest.score;
    $('result-best').textContent = this.best
      ? `${bestNew ? '新纪录 · ' : '本地最佳 '}${String(this.best.score).padStart(6, '0')} · ${this.best.rank}`
      : '本地最佳 —';
    $('result-note').textContent = run.kills >= 60 && accuracy >= 35
      ? '三处应急电源上线，撤离通道确认。铁骑一路穿过红方封锁，车况良好。'
      : '三处应急电源上线，撤离通道确认。还有更大的校园可以继续探索。';
    // 结算展示本局决策，并把同一份数据写入战报：玩家下一局「换个路线 / 换个构筑」
    // 的动机来自能看见上一局做了什么；playtest 也从这里判断选择是否收敛。
    const routeIds = run.activeOrder || [];
    const buildIds = run.upgradeIds || [];
    const routeText = routeIds.map((id) => (NODES.find((n) => n.id === id) || {}).short || id).join(' → ') || '—';
    const buildText = buildIds.map((id) => (UPGRADES.find((u) => u.id === id) || {}).title || id).join(' / ') || '—';
    const routeEl = $('result-route'), buildEl = $('result-build'), deathsEl = $('result-deaths');
    if (routeEl) routeEl.textContent = routeText;
    if (buildEl) buildEl.textContent = buildText;
    if (deathsEl) deathsEl.textContent = String(run.deaths || 0);
    const bossAlive = (this.hostiles.hostiles || []).some((h) => h.kind === 'command' && h.state !== 'dead');
    this._saveRunLog({
      date: Date.now(), score: run.score, rank: rank.label, time: Math.round(run.time),
      kills: run.kills, accuracy, headshots: run.headshots || 0, maxCombo: run.maxCombo || 0,
      difficulty: this.settings.difficulty || 'veteran',
      route: routeIds, build: buildIds, deaths: run.deaths || 0, bossKilled: !bossAlive,
    });
    this._show('result-screen');
    this._startLobbyMusic(1500);
    this._updateNodeVisuals();
  }

  // ---------------- 全图：3D 俯视战术地图 ----------------
  _resetMapView() {
    const b = CAMPUS.bbox;
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this._mapHome = {
      cx: (b.minX + b.maxX) / 2,
      cz: (b.minZ + b.maxZ) / 2,
      targetY: 8,
      yaw: 0,
      pitch: 1.03,
      dist: clamp(1010 * Math.max(1, 1.6 / aspect), 300, 1900),
    };
    this._mapView = { ...this._mapHome };
  }

  _mapZoom(factor) {
    if (!this._mapView) return;
    this._mapView.dist = clamp(this._mapView.dist * factor, 280, 1900);
  }

  _mapPan(dx, dy) {
    const mv = this._mapView;
    if (!mv) return;
    const yaw = mv.yaw;
    const fwdX = -Math.sin(yaw), fwdZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
    const fovRad = (this.camera.fov || 42) * Math.PI / 180;
    const worldPerPx = (2 * mv.dist * Math.tan(fovRad / 2)) / Math.max(1, window.innerHeight);
    const b = CAMPUS.bbox;
    const pad = 140;
    mv.cx = clamp(mv.cx + (-rightX * dx + fwdX * dy) * worldPerPx, b.minX - pad, b.maxX + pad);
    mv.cz = clamp(mv.cz + (-rightZ * dx + fwdZ * dy) * worldPerPx, b.minZ - pad, b.maxZ + pad);
  }

  // ---------------- 3DGS 实景层：全图 / 实景航拍游览 / 可选实景骑行 ----------------
  isSplatViewActive() {
    return !!this.splatWorld && (this._splatView || this.splatRide);
  }

  // 3DGS 实景层异步载入完成后由 main.js 回填（不阻塞开局）
  attachSplatWorld(sw) {
    if (!sw) return;
    this.splatWorld = sw;
    const stBtn = $('btn-splat-tour');
    if (stBtn) stBtn.classList.remove('hidden');
  }

  _setSplatAerial(aerial) {
    const next = !!aerial;
    if (this._splatAerial === next) return;
    this._splatAerial = next;
    if (!this._splatView) return;
    if (next) {
      if (this.player && this.player.root) this.player.root.visible = false;
      if (this.weaponView) this.weaponView.visible = false;
      for (const h of this.hostiles.hostiles) h.root.visible = false;
      if (this.introRouteGroup) this.introRouteGroup.visible = false;
    } else {
      this._applyViewVisibility();
      for (const h of this.hostiles.hostiles) if (h.state !== 'dead') h.root.visible = true;
    }
  }

  _enterSplatView(aerial = false) {
    if (!this.splatWorld) return;
    if (!this._splatView) {
      this._splatView = true;
      document.body.classList.add('splat-view');
      if (this.world && this.world.setTransparent) this.world.setTransparent(true);
      if (this.renderer && this.renderer.setClearColor) this.renderer.setClearColor(0x000000, 0);
      for (const m of (this.world && this.world.staticMeshes) || []) m.visible = false;
      for (const m of (this.world && this.world.treeMeshes) || []) m.visible = false;
      if (this.world && this.world.beauty && this.world.beauty.group) this.world.beauty.group.visible = false;
      if (this.gateSign) this.gateSign.visible = false;
      if (this._orthoMap) this._orthoMap.visible = false;
      if (this.rainLines) this.rainLines.visible = false;
    }
    this._setSplatAerial(!!aerial);
  }

  _exitSplatView() {
    if (!this._splatView) return;
    const wasAerial = this._splatAerial;
    this._splatView = false;
    this._splatAerial = false;
    document.body.classList.remove('splat-view');
    if (this.renderer && this.renderer.setClearColor) this.renderer.setClearColor(0x000000, 1);
    if (this.world && this.world.setTransparent) this.world.setTransparent(false);
    for (const m of (this.world && this.world.staticMeshes) || []) m.visible = true;
    for (const m of (this.world && this.world.treeMeshes) || []) m.visible = true;
    if (this.world && this.world.beauty && this.world.beauty.group) this.world.beauty.group.visible = true;
    if (this.gateSign) this.gateSign.visible = true;
    if (this.rainLines) this.rainLines.visible = (this.settings.weather || 'clear') === 'rain';
    if (this.player && this.player.root) this.player.root.visible = !(this.aiming || (this.firstPerson && this.state === 'playing'));
    if (wasAerial) {
      for (const h of this.hostiles.hostiles) if (h.state !== 'dead') h.root.visible = true;
    }
  }

  startSplatTour() {
    if (!this.splatWorld || !this.splatWorld.ready) {
      this.hud.banner('实景航拍不可用', '当前环境未启用 3DGS 实景层（软件渲染或 ?splat=0 回退 V3）', 'gold', 2600);
      return;
    }
    this.audio.unlock();
    this.audio.ui();
    this.hostiles.ambientEnabled = false;
    this.hostiles.clear();
    this.state = 'splatTour';
    this.input.enabled = false;
    this.input.clearKeys();
    this.input.exitLock();
    this.hud.setCrosshairFiring(false);
    if (this.audio.stopMusic) this.audio.stopMusic();
    if (this.audio.stopEngine) this.audio.stopEngine();
    this.hud.hide();
    this._hideAllOverlays();
    if (this.aimMarker) this.aimMarker.group.visible = false;
    this._startLobbyMusic();
    this._enterSplatView(true);
    this.splatWorld.startTour();
    this.splatWorld.applyDaylight(this.settings.daylight);
    this._lastTourSpot = null;
    this._lastTourAuto = null;
    this._show('splat-tour-screen');
    this._syncTourUI(true);
    this.updateTourLabels();
  }

  _syncTourUI(auto) {
    const btn = $('splat-tour-auto');
    if (!btn) return;
    const on = auto === undefined ? (this.splatWorld ? this.splatWorld.getTour().auto : true) : !!auto;
    btn.textContent = `自动巡航：${on ? '开' : '关'}`;
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', String(on));
  }

  _tourGoTo(spot) {
    if (!this.splatWorld || this.state !== 'splatTour') return;
    this.splatWorld.tourGoTo(spot);
    this.audio.ui();
  }

  _tourToggleAuto() {
    if (!this.splatWorld || this.state !== 'splatTour') return;
    const on = this.splatWorld.tourSetAuto(!this.splatWorld.getTour().auto);
    this._syncTourUI(on);
    this.audio.ui();
  }

  updateTourLabels() {
    if (this.state !== 'splatTour' || !this.splatWorld) return;
    const t = this.splatWorld.getTour();
    if (t.spot !== this._lastTourSpot) {
      this._lastTourSpot = t.spot;
      for (const el of this._tourSpotEls || []) el.classList.toggle('is-active', el.dataset.tourSpot === t.spot);
    }
    if (t.auto !== this._lastTourAuto) {
      this._lastTourAuto = t.auto;
      this._syncTourUI(t.auto);
    }
    for (const el of this._tourPinEls || []) {
      const pr = this.splatWorld.projectTourPoint(Number(el.dataset.x), Number(el.dataset.y), Number(el.dataset.z));
      if (!pr) { el.classList.add('off'); continue; }
      el.classList.remove('off');
      el.style.transform = `translate3d(${pr.x.toFixed(1)}px, ${pr.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      el.style.opacity = pr.depth > 700 ? '0.42' : '1';
    }
  }

  endSplatTour() {
    if (this.state !== 'splatTour') return;
    this._hide('splat-tour-screen');
    if (this.splatWorld) this.splatWorld.stopTour();
    this.enterMenu();
  }

  _bindSplatTourControls() {
    const el = $('splat-tour-screen');
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      if (this.state !== 'splatTour' || !this.splatWorld) return;
      if (e.target && e.target.closest && e.target.closest('button')) return;
      const pan = e.button === 2 || (e.button === 0 && e.shiftKey);
      this._tourDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, mode: pan ? 'pan' : 'orbit' };
      if (this.splatWorld.setTourDragging) this.splatWorld.setTourDragging(true);
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      const d = this._tourDrag;
      if (!d || d.id !== e.pointerId || this.state !== 'splatTour' || !this.splatWorld) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      d.x = e.clientX; d.y = e.clientY;
      if (d.mode === 'pan') this.splatWorld.tourPan(dx, dy);
      else this.splatWorld.tourOrbit(dx, dy);
    });
    const endDrag = (e) => {
      if (!this._tourDrag || (e.pointerId !== undefined && this._tourDrag.id !== e.pointerId)) return;
      this._tourDrag = null;
      if (this.splatWorld && this.splatWorld.setTourDragging) this.splatWorld.setTourDragging(false);
      try { if (el.hasPointerCapture && el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener('wheel', (e) => {
      if (this.state !== 'splatTour' || !this.splatWorld) return;
      e.preventDefault();
      this.splatWorld.tourZoom(e.deltaY);
    }, { passive: false });
    el.addEventListener('contextmenu', (e) => { if (this.state === 'splatTour') e.preventDefault(); });
    for (const spotEl of document.querySelectorAll('#splat-tour-screen [data-tour-spot]')) {
      spotEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._tourGoTo(spotEl.dataset.tourSpot);
      });
    }
    const autoBtn = $('splat-tour-auto');
    if (autoBtn) autoBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this._tourToggleAuto(); });
  }

  openMap() {
    if (this.state !== 'playing' && this.state !== 'paused') return false;
    if (!$('tacmap')) return false;
    this._mapReturnState = this.state;
    // 先切状态再释放指针锁，避免 pointerlockchange 被当成“意外暂停”。
    this.state = 'map';
    this.input.enabled = false;
    this.input.clearKeys();
    this.input.exitLock();
    this.hud.setCrosshairFiring(false);
    if (this.audio.stopMusic) this.audio.stopMusic();
    this._startLobbyMusic();
    if (this.audio.stopEngine) this.audio.stopEngine();
    this.hud.hide();
    if (this.aimMarker) this.aimMarker.group.visible = false;
    if (this._mapReturnState === 'paused') this._hide('pause-screen');
    // 俯视时相机离地超过雾的 far，临时把雾推远，否则整座校园会被雾洗成一片白。
    if (!this._mapFogSaved && this.scene.fog) {
      this._mapFogSaved = { fog: this.scene.fog, near: this.scene.fog.near, far: this.scene.fog.far };
      this.scene.fog.near = 2400;
      this.scene.fog.far = 6500;
    }
    this._mapDrag = null;
    this._resetMapView();
    if (this.splatWorld && this.splatWorld.ready) {
      this._mapUsesSplat = true;
      this._enterSplatView(true);
    } else if (this._orthoMap) {
      this._orthoMap.visible = true;
    }
    const mapSub = $('tacmap-sub');
    if (mapSub) mapSub.textContent = this._mapUsesSplat ? '3DGS 实景渲染 · 拖动旋转 · 滚轮缩放' : '实景俯视 3D · 拖动旋转 · 滚轮缩放';
    this._show('tacmap');
    this._resizeMapCanvas();
    this._updateMapCamera(0);
    return true;
  }

  // 全图实景底图：由 3DGS 高斯泼溅航拍模型离线烘焙并旋转对齐到 V3 校园坐标系的
  // 正射影像，只用作全图俯视时的地面层；正常骑行仍使用 V3 网格，不影响碰撞与贴地观感。
  _loadOrthoMapLayer() {
    const loader = new THREE.TextureLoader();
    loader.load('assets/v3gs/campus_ortho.jpg', (tex) => {
      tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy ? this.renderer.capabilities.getMaxAnisotropy() : 4);
      tex.flipY = false;
      tex.needsUpdate = true;
      const w = BBOX.maxX - BBOX.minX, d = BBOX.maxZ - BBOX.minZ;
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({
        map: tex, roughness: 0.94, metalness: 0,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'ortho-map-layer';
      mesh.position.set((BBOX.minX + BBOX.maxX) / 2, 0.07, (BBOX.minZ + BBOX.maxZ) / 2);
      mesh.receiveShadow = true;
      mesh.renderOrder = 1;
      mesh.visible = this.state === 'map' && !this.splatWorld;
      this.scene.add(mesh);
      this._orthoMap = mesh;
    }, undefined, () => { /* 底图缺失时全图退回原有 V3 地面 */ });
  }

  closeMap() {
    if (this.state !== 'map') return false;
    this._hide('tacmap');
    this._mapDrag = null;
    if (this._mapUsesSplat) {
      this._mapUsesSplat = false;
      if (!this.splatRide) this._exitSplatView();
      else this._setSplatAerial(false);
    } else if (this._orthoMap) {
      this._orthoMap.visible = false;
    }
    if (this._mapFogSaved) {
      this._mapFogSaved.fog.near = this._mapFogSaved.near;
      this._mapFogSaved.fog.far = this._mapFogSaved.far;
      this._mapFogSaved = null;
    }
    const from = this._mapReturnState || 'playing';
    this._mapReturnState = null;
    this.currentFov = this.settings.fov;
    this.camInit = false;
    this._updateCamera(0, true);
    this.hud.show();
    if (from === 'paused') {
      this.state = 'paused';
      this.input.enabled = false;
      this._show('pause-screen');
      return true;
    }
    this.state = 'playing';
    this.input.enabled = true;
    this.input.clearKeys();
    this.input.endFrame();
    if (!this.input.testMode) this.input.requestLock();
    this._startMusic();
    this.audio.setIntensity(this._musicIntensity());
    return true;
  }

  _bindMapControls() {
    const el = $('tacmap');
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      if (this.state !== 'map') return;
      if (e.target && e.target.closest && e.target.closest('button')) return;
      const pan = e.button === 1 || (e.button === 0 && e.shiftKey);
      const rotate = e.button === 0 && !e.shiftKey;
      if (!pan && !rotate) return;
      this._mapDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, mode: pan ? 'pan' : 'rotate' };
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      const d = this._mapDrag;
      if (!d || d.id !== e.pointerId || this.state !== 'map') return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      d.x = e.clientX; d.y = e.clientY;
      if (!this._mapView) return;
      if (d.mode === 'pan') {
        this._mapPan(dx, dy);
        this._updateMapCamera();
        return;
      }
      this._mapView.yaw -= dx * 0.0042;
      this._mapView.pitch = clamp(this._mapView.pitch + dy * 0.003, 0.62, 1.45);
    });
    const endDrag = (e) => {
      if (!this._mapDrag || (e.pointerId !== undefined && this._mapDrag.id !== e.pointerId)) return;
      this._mapDrag = null;
      try {
        if (el.hasPointerCapture && el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      } catch (err) { /* ignore */ }
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener('wheel', (e) => {
      if (this.state !== 'map') return;
      e.preventDefault();
      this._mapZoom(e.deltaY > 0 ? 1.12 : 0.89);
    }, { passive: false });
    el.addEventListener('contextmenu', (e) => { if (this.state === 'map') e.preventDefault(); });
  }

  _resizeMapCanvas() {
    const canvas = this._mapCanvas || $('tacmap-markers');
    if (!canvas) return false;
    if (!this._mapCtx) this._mapCtx = canvas.getContext('2d');
    if (!this._mapCtx) return false;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    this._mapCanvasSize = { w, h, dpr };
    return true;
  }

  _updateMapCamera() {
    const mv = this._mapView;
    if (!mv) return;
    const cp = Math.cos(mv.pitch), sp = Math.sin(mv.pitch);
    const cam = this.camera;
    cam.position.set(
      mv.cx + Math.sin(mv.yaw) * cp * mv.dist,
      mv.targetY + sp * mv.dist,
      mv.cz + Math.cos(mv.yaw) * cp * mv.dist
    );
    cam.up.set(0, 1, 0);
    cam.lookAt(mv.cx, mv.targetY, mv.cz);
    if (Math.abs(cam.fov - 42) > 0.01) {
      cam.fov = 42;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld(true);
    this._drawTacmapOverlay();
  }

  _drawTacmapOverlay() {
    const canvas = this._mapCanvas || $('tacmap-markers');
    if (!canvas) return;
    const ctx = this._mapCtx || (this._mapCtx = canvas.getContext('2d'));
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    if (this._mapCanvasSize.w !== w || this._mapCanvasSize.h !== h || this._mapCanvasSize.dpr !== dpr
      || canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      this._resizeMapCanvas();
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const cam = this.camera;
    const tmp = this._mapTmp;
    const project = (x, y, z) => {
      tmp.set(x, y, z).project(cam);
      return { x: (tmp.x * 0.5 + 0.5) * w, y: (-tmp.y * 0.5 + 0.5) * h, ok: tmp.z > -1 && tmp.z < 1 };
    };
    const tag = (text, x, y, color) => {
      ctx.font = '600 12px "Microsoft YaHei", "Noto Sans SC", "Segoe UI", sans-serif';
      const tw = ctx.measureText(text).width;
      const twBox = tw + 22, th = 24;
      x = clamp(x, 10, Math.max(10, w - twBox - 10));
      y = clamp(y, 104, Math.max(104, h - 86 - th));
      ctx.fillStyle = 'rgba(3, 12, 20, 0.82)';
      ctx.fillRect(x, y, twBox, th);
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 3, th);
      ctx.fillStyle = 'rgba(240, 250, 255, 0.96)';
      ctx.fillText(text, x + 11, y + th / 2 + 1);
    };
    // 红方佣兵：保持小点，避免压住建筑与节点标签
    if (this.hostiles && this.hostiles.hostiles) {
      for (const hostile of this.hostiles.hostiles) {
        if (hostile.state === 'dead') continue;
        const a = project(hostile.pos.x, 1.2, hostile.pos.z);
        if (!a.ok) continue;
        ctx.beginPath();
        ctx.arc(a.x, a.y, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = '#ff6b5a';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255, 225, 215, 0.6)';
        ctx.stroke();
      }
    }
    // 应急电源节点
    for (const node of this.nodes) {
      const a = project(node.def.x, 1.2, node.def.z);
      if (!a.ok) continue;
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = node.active ? 'rgba(79, 231, 255, 0.55)' : 'rgba(4, 18, 28, 0.78)';
      ctx.strokeStyle = node.active ? '#b9f8ff' : '#4fe7ff';
      ctx.lineWidth = 2;
      ctx.fillRect(-6, -6, 12, 12);
      ctx.strokeRect(-6, -6, 12, 12);
      ctx.restore();
      tag(`${node.def.short} · ${node.active ? '已启动' : '未启动'}`, a.x + 14, a.y - 12, '#4fe7ff');
    }
    // 校门撤离点
    {
      const a = project(GATE.x, 1.2, GATE.z);
      if (a.ok) {
        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = this.extractionUnlocked ? 'rgba(255, 166, 86, 0.5)' : 'rgba(4, 18, 28, 0.78)';
        ctx.strokeStyle = '#ffb25c';
        ctx.lineWidth = 2;
        ctx.fillRect(-6, -6, 12, 12);
        ctx.strokeRect(-6, -6, 12, 12);
        ctx.restore();
        tag(`正门撤离 · ${this.extractionUnlocked ? '可撤离' : '未解锁'}`, a.x + 14, a.y + 4, '#ffb25c');
      }
    }
    // 玩家：方向箭头（方向随 yaw 与当前俯视相机旋转一起投影）
    {
      const p = this.player;
      const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
      const a = project(p.pos.x, 0.35, p.pos.z);
      const b = project(p.pos.x + fwdX * 5, 0.35, p.pos.z + fwdZ * 5);
      if (a.ok) {
        const angle = Math.atan2(b.y - a.y, b.x - a.x);
        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.rotate(angle + Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(0, -13);
        ctx.lineTo(9, 9);
        ctx.lineTo(0, 4);
        ctx.lineTo(-9, 9);
        ctx.closePath();
        ctx.fillStyle = '#ffd36a';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(25, 18, 4, 0.8)';
        ctx.stroke();
        ctx.restore();
        tag('铁骑-00', a.x + 16, a.y - 13, '#ffd36a');
      }
    }
  }

  // ---------------- camera ----------------
  _yawToward(fromX, fromZ, toX, toZ) {
    const dx = toX - fromX, dz = toZ - fromZ;
    return Math.atan2(-dx, -dz);
  }

  _toggleFirstPerson() {
    if (this.state !== 'playing') return;
    this.firstPerson = !this.firstPerson;
    this.settings.firstPerson = this.firstPerson;
    this._saveSettings();
    this.viewKick = 0;
    if (this.firstPerson) {
      this.viewRaise = 0;
      if (this.audio && this.audio.weaponRaise) this.audio.weaponRaise();
    } else if (this.audio && this.audio.weaponLower) {
      this.audio.weaponLower();
    }
    this._applyViewVisibility();
    this.camInit = false;
    const viewKey = this._formatKey(this.settings.keys.view || 'KeyF');
    this.hud.banner(
      this.firstPerson ? '第一人称视角' : '第三人称视角',
      `按 ${viewKey} 切换视角 · 按 V 开镜`,
      'cyan',
      1400
    );
  }

  _applyViewVisibility() {
    const fp = this.firstPerson && this.state === 'playing';
    const hideAerial = !!this._splatAerial;
    if (this.player) {
      this.player.ads = this.aiming;
      this.player.root.visible = !(this.aiming || fp || hideAerial);
    }
    const knifeMode = !!this.player && this.player.mode === 'foot' && this.player.footWeapon === 'knife';
    if (this.weaponView) this.weaponView.visible = (this.aiming || fp) && !hideAerial && !knifeMode;
    if (this.knifeView) this.knifeView.visible = fp && !hideAerial && knifeMode;
  }

  _setAiming(on) {
    const next = !!on && this.state === 'playing';
    const was = this.aiming;
    if (was === next) return;
    this.aiming = next;
    if (this.audio) {
      if (next && !was && this.audio.scopeIn) this.audio.scopeIn();
      else if (!next && was && this.audio.scopeOut) this.audio.scopeOut();
    }
    this._applyViewVisibility();
    const scope = this._scopeEl || $('scope-overlay');
    if (scope) scope.classList.toggle('hidden', !next);
    const hud = $('hud');
    if (hud) hud.classList.toggle('scoped', next);
    if (next) this.hud.setCrosshairFiring(false);
  }

  _updateMenuCamera(dt) {
    this.menuTime += dt;
    const shots = MENU_SHOTS;
    if (!shots || !shots.length) return;
    let total = 0;
    for (const s of shots) total += s.duration;
    let t = total > 0 ? this.menuTime % total : 0;
    let idx = 0;
    let shot = shots[0];
    for (; idx < shots.length; idx++) {
      shot = shots[idx];
      if (t < shot.duration) break;
      t -= shot.duration;
    }
    if (idx >= shots.length) { idx = 0; shot = shots[0]; t = 0; }
    const k = Math.max(0, Math.min(1, t / shot.duration));
    const p0 = shot.from, p1 = shot.to, l0 = shot.lookFrom, l1 = shot.lookTo;
    this.camera.position.set(
      p0[0] + (p1[0] - p0[0]) * k,
      p0[1] + (p1[1] - p0[1]) * k,
      p0[2] + (p1[2] - p0[2]) * k
    );
    this.camera.lookAt(
      l0[0] + (l1[0] - l0[0]) * k,
      l0[1] + (l1[1] - l0[1]) * k,
      l0[2] + (l1[2] - l0[2]) * k
    );
    if (Math.abs(this.camera.fov - shot.fov) > 0.05) {
      this.camera.fov = shot.fov;
      this.camera.updateProjectionMatrix();
    }
    if (this._menuShotIndex !== idx) {
      this._menuShotIndex = idx;
      this._setMenuFilmLabel(shot, idx);
    }
    this.camera.updateMatrixWorld();
  }

  _setMenuFilmLabel(shot, idx) {
    const label = $('menu-film-label');
    const index = $('menu-film-index');
    const slate = $('menu-film');
    if (label) label.textContent = shot.label;
    if (index) index.textContent = `${String(idx + 1).padStart(2, '0')} / ${String(MENU_SHOTS.length).padStart(2, '0')}`;
    if (slate) {
      slate.classList.remove('swap');
      void slate.offsetWidth;
      slate.classList.add('swap');
    }
    document.querySelectorAll('#menu-film-steps .film-step').forEach((step, i) => {
      const active = i === idx;
      step.classList.toggle('active', active);
      if (active) step.setAttribute('aria-current', 'true');
      else step.removeAttribute('aria-current');
    });
  }

  _menuFilmSelect(index) {
    if (!MENU_SHOTS.length) return;
    const n = MENU_SHOTS.length;
    const idx = ((index % n) + n) % n;
    let t = 0;
    for (let i = 0; i < idx; i++) t += MENU_SHOTS[i].duration;
    this.menuTime = t + 0.001;
    this._menuShotIndex = idx;
    this._setMenuFilmLabel(MENU_SHOTS[idx], idx);
  }

  _menuFilmJump(delta) {
    if (!MENU_SHOTS.length) return;
    const cur = this._menuShotIndex >= 0 ? this._menuShotIndex : 0;
    this._menuFilmSelect(cur + delta);
  }

  _updateCamera(dt, snap = false) {
    const p = this.player;
    const yaw = p.yaw;
    const backX = Math.sin(yaw), backZ = Math.cos(yaw);
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
    const ads = this.aiming;
    const fpNow = !!this.firstPerson && this.state === 'playing';
    const closeView = ads || fpNow;
    if (fpNow) this.viewRaise = damp(this.viewRaise, 1, 12, dt);
    this.viewKick = damp(this.viewKick, 0, 15, dt);
    // 第一人称转身惯性：枪身稍微滞后于鼠标转向，产生真实持枪重心感。
    if (fpNow && dt > 0) {
      if (!this._fpSwayReady) {
        this._fpPrevYaw = p.yaw;
        this._fpPrevPitch = p.pitch;
        this._fpSwayReady = true;
      }
      let dy = p.yaw - this._fpPrevYaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const dp = p.pitch - this._fpPrevPitch;
      this._fpPrevYaw = p.yaw;
      this._fpPrevPitch = p.pitch;
      const inv = 1 / Math.max(dt, 1 / 120);
      const tx = clamp(-dy * inv * 0.012, -0.032, 0.032);
      const ty = clamp(dp * inv * 0.009, -0.022, 0.022);
      this._fpSwayX = damp(this._fpSwayX, tx, 11, dt);
      this._fpSwayY = damp(this._fpSwayY, ty, 11, dt);
    } else {
      this._fpSwayX = damp(this._fpSwayX, 0, 9, dt);
      this._fpSwayY = damp(this._fpSwayY, 0, 9, dt);
      this._fpSwayReady = false;
    }
    const desired = this._camDesired;
    // V1.15：3DGS 实景模式下第三人称机位略微抬高拉远——航拍采集的高斯点在俯视角度下更清晰，
    // 也能避开树冠底部/贴脸墙面的大块虚化；开镜与第一人称仍保持原有低机位。
    const splatLift = this.splatActive && !fpNow && !ads;
    const onFoot = p.mode === 'foot';
    const camDist = CFG.CAMERA_DIST - (onFoot ? 1.15 : 0) + (p.boosting ? 0.35 : 0) + (splatLift ? 1.1 : 0);
    const camHeight = CFG.CAMERA_HEIGHT + (onFoot ? 0.22 : 0) + (splatLift ? 1.9 : 0);
    const camShoulder = onFoot ? 0.5 : CFG.CAMERA_SHOULDER;
    desired.set(
      p.pos.x + backX * camDist + rightX * camShoulder,
      p.pos.y + camHeight - (p.susp || 0) * 0.8,
      p.pos.z + backZ * camDist + rightZ * camShoulder
    );
    if (ads) {
      // 开镜：相机移到骑手视线高度，第一人称通过瞄准镜观察
      desired.set(
        p.pos.x - backX * 0.24 + rightX * 0.07,
        p.pos.y + 0.5 - (p.susp || 0) * 0.4,
        p.pos.z - backZ * 0.24 + rightZ * 0.07
      );
    } else if (fpNow) {
      // F 第一人称：贴近骑手视线，骑手和摩托模型隐藏，只保留第一人称枪模与 HUD。
      desired.set(
        p.pos.x - backX * 0.12 + rightX * 0.06,
        p.pos.y + 0.6 - (p.susp || 0) * 0.4,
        p.pos.z - backZ * 0.12 + rightZ * 0.06
      );
    }
    const ox = p.pos.x, oy = p.pos.y + 0.9, oz = p.pos.z;
    const dx = desired.x - ox, dy = desired.y - oy, dz = desired.z - oz;
    const dist = Math.hypot(dx, dy, dz);
    // 相机避障：命中建筑时立刻收近避免穿墙；离开遮挡后缓慢恢复，避免贴墙时来回弹跳抖动
    if (!closeView && dist > 0.01) {
      const dir = this._tmpDir.set(dx / dist, dy / dist, dz / dist);
      const hit = raycastWorld({ x: ox, y: oy, z: oz }, dir, dist, { includeGround: false });
      let camClamp = 1;
      if (hit && hit.type === 'building') {
        const allow = Math.max(1.35, hit.t - 0.38);
        camClamp = Math.min(1, allow / dist);
      }
      if (snap || !this.camInit) this._camClamp = camClamp;
      else if (camClamp < this._camClamp) this._camClamp = camClamp;
      else this._camClamp = damp(this._camClamp, camClamp, 3.2, dt);
      if (this._camClamp < 0.999) {
        const t = dist * this._camClamp;
        desired.set(ox + dir.x * t, oy + dir.y * t, oz + dir.z * t);
      }
    } else {
      this._camClamp = damp(this._camClamp, 1, 8, dt);
    }
    if (snap || !this.camInit) {
      this._camPos.copy(desired);
      this.camInit = true;
    } else {
      // 跟随更慢一拍，车重与加减速通过镜头延迟传递出来
      this._camPos.lerp(desired, 1 - Math.exp(-(closeView ? 20 : 6.5) * dt));
    }
    this.camera.position.copy(this._camPos);

    const shakeAmt = this.settings.cameraShake ? clamp(this.shake, 0, 1.6) : 0;
    const tt = this.clock;
    const scopeSway = ads
      ? ((0.0008 + Math.min(1, Math.abs(p.speed) / 22) * 0.0022) * (this.holdBreathActive ? 0.16 : 1))
      : 0;
    const swayPitch = Math.cos(tt * 1.3) * scopeSway * 0.8;
    const swayYaw = Math.sin(tt * 1.7) * scopeSway + Math.sin(tt * 0.63) * scopeSway * 0.45;
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(
      p.pitch + this.recoilPitch + Math.sin(tt * 61) * shakeAmt * 0.022 + swayPitch + (p.accelVis || 0) * 0.02,
      p.yaw + this.recoilYaw + Math.cos(tt * 53) * shakeAmt * 0.018 + swayYaw,
      -p.lean * (ads ? 0.07 : fpNow ? 0.12 : 0.26) + Math.sin(tt * 47) * shakeAmt * 0.012
    );
    this.shake = damp(this.shake, 0, 7.5, dt);

    const baseFov = clamp((this.settings.fov || CFG.BASE_FOV) + (p.boosting ? 8 : 0) + (p.overdrive > 0 ? 3 : 0), 50, 115);
    const targetFov = ads ? CFG.SCOPE_FOV : (fpNow ? clamp(baseFov - 4, 52, 110) : baseFov);
    this.currentFov = damp(this.currentFov, targetFov, ads ? 14 : fpNow ? 9 : 5.5, dt);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
    if (this.knifeView && this.knifeView.visible) {
      this.knifeView.position.copy(this.camera.position);
      this.knifeView.quaternion.copy(this.camera.quaternion);
      const kick = clamp(p.knifeKick || 0, 0, 1);
      const rig = this.knifeViewRig;
      if (rig) {
        rig.position.set(0.46 - kick * 0.26, -0.4 + kick * 0.035, -0.64 - kick * 0.12);
        rig.rotation.set(-0.22 - kick * 0.35, -0.18 - kick * 0.25, -0.64 + kick * 1.0);
      }
    }
    if (this.weaponView) {
      if ((ads || fpNow) && !(p.mode === 'foot' && p.footWeapon === 'knife')) {
        this.weaponView.visible = true;
        this.weaponView.position.copy(this.camera.position);
        this.weaponView.quaternion.copy(this.camera.quaternion);
        if (this.weaponViewGun && this.weaponViewBase) {
          const base = this.weaponViewBase;
          const g = this.weaponViewGun;
          const speedN = Math.min(1, Math.abs(p.speed) / 18);
          const kick = Math.min(2, this.recoilPitch / Math.max(CFG.RECOIL_PITCH, 0.001));
          const vkick = this.viewKick || 0;
          const hip = fpNow && !ads;
          const raise = fpNow ? Math.max(0, 1 - this.viewRaise) : 0;
          g.position.copy(base.pos);
          if (hip) {
            g.position.x += 0.035;
            g.position.y -= 0.025;
            g.position.z += 0.05;
          }
          if (raise > 0) {
            // 抬枪：从屏幕下方抬起，枪口同时上翻，配合视角切换播放。
            g.position.x += 0.05 * raise;
            g.position.y -= 0.38 * raise;
            g.position.z += 0.16 * raise;
          }
          const idle = hip ? 1 : 0.45;
          g.position.x += Math.sin(tt * 1.15) * 0.0035 * idle + Math.sin(tt * 73) * 0.006 * vkick;
          g.position.y += -0.012 * kick + 0.012 * vkick + Math.sin(tt * 2.1) * 0.0025 * idle + Math.sin(tt * 5.4) * 0.0025 * speedN;
          g.position.z += 0.02 * kick + 0.05 * vkick;
          g.rotation.x = base.rot.x - 0.018 * kick - 0.055 * vkick + Math.sin(tt * 1.6) * 0.003 - 0.58 * raise;
          g.rotation.z = base.rot.z + Math.sin(tt * 1.9) * (hip ? 0.012 : 0.004) + Math.sin(tt * 59) * 0.018 * vkick + p.lean * 0.04 + 0.14 * raise;
          g.rotation.y = base.rot.y;
          // 换弹：枪身下压倾斜，弹匣向下抽出再推回。
          const reloading = this.reloadTimer > 0 && this.reloadTotal > 0;
          const rl = reloading ? clamp(1 - this.reloadTimer / this.reloadTotal, 0, 1) : -1;
          if (rl >= 0) {
            const tilt = Math.sin(Math.PI * rl);
            g.position.x -= 0.032 * tilt;
            g.position.y -= 0.095 * tilt;
            g.position.z += 0.035 * tilt;
            g.rotation.x -= 0.16 * tilt;
            g.rotation.z += 0.3 * tilt;
          }
          if (this.magNode && this.magBase) {
            const dropT = rl >= 0 ? Math.sin(Math.PI * clamp((rl - 0.1) / 0.48, 0, 1)) : 0;
            this.magNode.position.copy(this.magBase.pos);
            this.magNode.rotation.copy(this.magBase.rot);
            if (dropT > 0.001) {
              this.magNode.position.y -= dropT * 0.58;
              this.magNode.position.z -= dropT * 0.08;
              this.magNode.rotation.x += dropT * 0.32;
            }
          }
          if (fpNow) {
            g.position.x += this._fpSwayX;
            g.position.y += this._fpSwayY;
            g.rotation.y += this._fpSwayX * 1.8;
            g.rotation.z -= this._fpSwayX * 1.4;
            g.rotation.x += this._fpSwayY * 1.4;
          }
        }
      } else {
        this.weaponView.visible = false;
      }
    }
    if (this.scopeParts) {
      for (const part of this.scopeParts) part.visible = !!ads;
    }
    if (this.weaponFlash) {
      const flashOn = (ads || fpNow) && this.muzzleFlash > 0.03;
      this.weaponFlash.visible = flashOn;
      if (flashOn) {
        this.weaponFlash.scale.setScalar(this._flashScale || 1);
        for (const s of this.weaponFlashSprites) {
          if (s.material) s.material.rotation = this._flashRot || 0;
        }
      }
    }
    this._applyViewVisibility();
  }

  addShake(amount) {
    this.shake = clamp(this.shake + amount, 0, 2.4);
  }

  // ---------------- aiming / weapons ----------------
  _scanTargetsCone(coneDeg, range, maxCount = Infinity) {
    const dir = this.camera.getWorldDirection(this._camDir);
    const origin = this.camera.position;
    const limit = coneDeg * DEG;
    const out = [];
    for (const h of this.hostiles.hostiles) {
      if (h.state === 'dead') continue;
      const tx = h.pos.x, ty = h.pos.y + 1.12 * h.scale, tz = h.pos.z;
      const dx = tx - origin.x, dy = ty - origin.y, dz = tz - origin.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < 0.8 || d > range) continue;
      const dot = dx * dir.x + dy * dir.y + dz * dir.z;
      if (dot <= 0) continue;
      const ang = Math.acos(clamp(dot / d, -1, 1));
      if (ang > limit) continue;
      if (!hasLineOfSight(origin.x, origin.y, origin.z, tx, ty, tz)) continue;
      out.push({ h, x: tx, y: ty, zz: tz, dist: d, ang });
    }
    out.sort((a, b) => a.ang - b.ang);
    return Number.isFinite(maxCount) ? out.slice(0, maxCount) : out;
  }

  // 无自瞄：沿准星射线对佣兵做精确求交（躯干圆柱 + 头部球体），返回最近命中
  _raycastHostile(origin, dir, maxDist = CFG.SHOT_RANGE) {
    let best = null;
    for (const h of this.hostiles.hostiles) {
      if (h.state === 'dead') continue;
      if (h.kind === 'command') {
        const t = rayVerticalCylinderT(origin, dir, h.pos.x, h.pos.z,
          2.15 * h.scale, h.pos.y - 0.05, h.pos.y + 3.3 * h.scale, maxDist);
        if (t < (best ? best.t : Infinity)) best = { h, t, headshot: false };
        continue;
      }
      const s = h.scale;
      // 头部球体
      const headT = raySphereT(origin, dir,
        h.pos.x, h.pos.y + CFG.HEADSHOT_HEIGHT * s, h.pos.z,
        CFG.HEADSHOT_RADIUS * s, maxDist);
      // 躯干圆柱（竖直，XZ 半径 BODY_RADIUS，高 0 ~ BODY_TOP）
      const bodyT = rayVerticalCylinderT(origin, dir,
        h.pos.x, h.pos.z, CFG.BODY_RADIUS * s,
        h.pos.y - 0.05, h.pos.y + CFG.BODY_TOP * s, maxDist);
      const bestT = best ? best.t : Infinity;
      if (headT < bodyT) {
        if (headT < bestT) best = { h, t: headT, headshot: true };
      } else if (bodyT < bestT) {
        best = { h, t: bodyT, headshot: false };
      }
    }
    return best;
  }

  // 子弹命中判定：优先准星射线；极近距离再补一条从骑手出发的短射线，
  // 抵消右肩相机 0.7m 横向视差（贴身敌人不再“打上去没反应”）。中远距离仍只用准星射线，无自瞄。
  _raycastShot(origin, dir, maxDist = CFG.SHOT_RANGE) {
    const primary = this._raycastHostile(origin, dir, maxDist);
    const p = this.player;
    const nearOrigin = this._nearOriginTmp.set(p.pos.x, p.pos.y + CFG.POINT_BLANK_HEIGHT, p.pos.z);
    const near = this._raycastHostile(nearOrigin, dir, CFG.POINT_BLANK_RANGE);
    if (!near) return primary || this._raycastPointBlankAssist(origin, dir, maxDist);
    // 骑手 → 相机在射线方向上的投影，把贴身射线的 t 换算到同一准星射线上
    const off = (origin.x - nearOrigin.x) * dir.x + (origin.y - nearOrigin.y) * dir.y + (origin.z - nearOrigin.z) * dir.z;
    const nearCamT = Math.max(0.05, near.t + off);
    if (primary && primary.t <= nearCamT) return primary;
    // 贴身目标同样受场景遮挡约束（低矮掩体后不能隔墙打中）
    const cover = raycastWorld(nearOrigin, dir, near.t);
    if (cover && cover.t < near.t) return primary;
    return { h: near.h, t: nearCamT, headshot: near.headshot };
  }

  // 贴身兜底：准星射线和贴身射线都因右肩视差/低头角度漏掉时，
  // 在 3.2m 内、18° 锥角内挑最近且视线通达的佣兵。中远距离仍只认准星射线。
  _raycastPointBlankAssist(origin, dir, maxDist = CFG.SHOT_RANGE) {
    const p = this.player;
    const ox = p.pos.x, oy = p.pos.y + CFG.POINT_BLANK_HEIGHT, oz = p.pos.z;
    const cosCone = Math.cos(CFG.POINT_BLANK_ASSIST_DEG * Math.PI / 180);
    let best = null;
    for (const h of this.hostiles.hostiles) {
      if (h.state === 'dead') continue;
      const command = h.kind === 'command';
      const centerY = h.pos.y + (command ? 1.65 : 1.02) * h.scale;
      const dx = h.pos.x - ox, dy = centerY - oy, dz = h.pos.z - oz;
      const d = Math.hypot(dx, dy, dz);
      const reach = CFG.POINT_BLANK_RANGE + (command ? 2.0 * h.scale : 0.35 * h.scale);
      if (d > reach) continue;
      // 已经贴到身上、或进入约 1.65m 的贴身圈时，只看水平朝向，不再被低头/抬头角度卡住。
      const hdx = h.pos.x - p.pos.x, hdz = h.pos.z - p.pos.z;
      const hdist = Math.hypot(hdx, hdz) || 1;
      const hdir = Math.hypot(dir.x, dir.z) || 1;
      const frontDot = (hdx * dir.x + hdz * dir.z) / (hdist * hdir);
      const overlapping = d < 0.85 || (d < 1.65 && frontDot > 0.25);
      const dot = d > 1e-4 ? (dx * dir.x + dy * dir.y + dz * dir.z) / d : 1;
      if (!overlapping && dot < cosCone) continue;
      if (!hasLineOfSight(ox, oy, oz, h.pos.x, centerY, h.pos.z)) continue;
      const t = (h.pos.x - origin.x) * dir.x + (centerY - origin.y) * dir.y + (h.pos.z - origin.z) * dir.z;
      if (t < 0.05 || t > maxDist) continue;
      const score = (overlapping ? 0 : (1 - dot) * 6) + d * 0.18;
      if (!best || score < best.score) best = { h, t, headshot: false, score };
    }
    return best ? { h: best.h, t: best.t, headshot: false } : null;
  }

  _toggleDismount() {
    if (this.state !== 'playing') return;
    const p = this.player;
    const k = this.settings.keys;
    const gKey = this._formatKey(k.dismount || 'KeyG');
    const zKey = this._formatKey(k.knife || 'KeyZ');
    if (p.mode !== 'foot') {
      if (Math.abs(p.speed) > CFG.FOOT_DISMOUNT_MAX_SPEED) {
        this.audio.deny();
        this.hud.banner('减速后下车', `车速降到 ${Math.round(CFG.FOOT_DISMOUNT_MAX_SPEED * 3.6)}km/h 以下再按 ${gKey}`, 'red', 1400);
        return;
      }
      this._setAiming(false);
      if (!p.dismount()) return;
      this.camInit = false;
      this.reloadTimer = 0;
      this.viewKick = 0;
      if (this.audio.weaponLower) this.audio.weaponLower();
      this.audio.ui();
      this.hud.banner('已下车 · 徒步模式', `WASD 移动 · Shift 快跑 · ${zKey} 切换战术刀 · ${gKey} 返回摩托`, 'cyan', 2400);
    } else {
      if (!p.canRemount()) {
        this.audio.deny();
        this.hud.banner('距离铁骑太远', `回到摩托旁 ${CFG.FOOT_REMOUNT_RADIUS.toFixed(0)}m 内再按 ${gKey} 上车`, 'red', 1600);
        return;
      }
      this._setAiming(false);
      p.remount();
      this.reloadTimer = 0;
      this.camInit = false;
      this.viewKick = 0;
      if (this.audio.weaponRaise) this.audio.weaponRaise();
      this.audio.ui();
      this.hud.banner('已上车 · 铁骑模式', `W/S 油门刹车 · A/D 转向 · Shift 冲刺 · ${gKey} 下车`, 'gold', 1800);
    }
    this._applyViewVisibility();
  }

  _toggleFootWeapon() {
    const p = this.player;
    if (p.mode !== 'foot') return;
    if (!p.toggleFootWeapon()) return;
    this._setAiming(false);
    this.reloadTimer = 0;
    this.hud.setCrosshairFiring(false);
    this.viewKick = 0;
    this._applyViewVisibility();
    if (p.footWeapon === 'knife') {
      if (this.audio.weaponLower) this.audio.weaponLower();
      this.hud.banner('战术刀 · 近战', '左键挥刀 · 无需换弹 · Z 切回 M4A1', 'gold', 1700);
    } else {
      if (this.audio.weaponRaise) this.audio.weaponRaise();
      this.hud.banner('M4A1', '左键开火 · R 换弹 · V 开镜 · Z 切回战术刀', 'cyan', 1700);
    }
    this.audio.ui();
  }

  _knifeAttack() {
    const p = this.player;
    if (p.mode !== 'foot' || p.footWeapon !== 'knife') return;
    this.knifeCooldown = CFG.KNIFE_COOLDOWN;
    p.knifeSwing();
    if (this.audio.knife) this.audio.knife();
    this.addShake(0.022);
    this.viewKick = Math.min(2, (this.viewKick || 0) + 0.25);
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    let best = null, bestScore = Infinity;
    for (const h of this.hostiles.hostiles) {
      if (h.state === 'dead' || h.kind === 'command') continue;
      const dx = h.pos.x - p.pos.x, dz = h.pos.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > CFG.KNIFE_RANGE + 0.3 * (h.scale || 1)) continue;
      const dot = d > 1e-4 ? (dx * fx + dz * fz) / d : 1;
      if (d > 0.8 && dot < Math.cos(CFG.KNIFE_ARC_DEG * Math.PI / 180)) continue;
      if (!hasLineOfSight(p.pos.x, p.pos.y + 0.75, p.pos.z, h.pos.x, h.pos.y + 1.05 * h.scale, h.pos.z)) continue;
      const score = d - dot * 0.6;
      if (score < bestScore) { bestScore = score; best = h; }
    }
    if (!best) return;
    const point = { x: best.pos.x, y: best.pos.y + 1.05 * best.scale, z: best.pos.z };
    const killed = this.hostiles.damage(best, CFG.KNIFE_DAMAGE, { source: 'knife', point });
    if (!killed) {
      this.hostiles.stun(best, 0.45, p.pos.x, p.pos.z);
      this.hud.hitmarker(false, false);
      this.hud.damageNumber(this.camera, point, CFG.KNIFE_DAMAGE, { kill: false, headshot: false });
      if (this.audio.hit) this.audio.hit();
    }
    this.fx.impact(this._tmpV.set(point.x, point.y, point.z), 0xffe1b0, null);
  }

  _updateWeapons(dt) {
    const p = this.player;
    const keys = this.settings.keys;
    if (this.input.consume(keys.dismount || 'KeyG')) this._toggleDismount();
    if (p.mode === 'foot' && this.input.consume(keys.knife || 'KeyZ')) this._toggleFootWeapon();
    if (this.input.consume(keys.view || 'KeyF')) this._toggleFirstPerson();
    this.fireTimer = Math.max(0, this.fireTimer - dt);
    this.missileCooldown = Math.max(0, this.missileCooldown - dt * (p.overdrive > 0 ? 2 : 1));
    this.knifeCooldown = Math.max(0, this.knifeCooldown - dt);
    this.timeSinceFire += dt;

    // 后坐力回正 / 准星扩散收敛 / 枪口闪光衰减
    this.recoilPitch = damp(this.recoilPitch, 0, CFG.RECOIL_RECOVER, dt);
    this.recoilYaw = damp(this.recoilYaw, 0, CFG.RECOIL_RECOVER, dt);
    this.bloom = Math.max(0, this.bloom - 2.8 * dt);
    this.muzzleFlash = Math.max(0, this.muzzleFlash - dt * 22);
    if (this.muzzleLight) this.muzzleLight.intensity = this.muzzleFlash * 4.2;

    // 换弹计时：从备弹补满弹匣（备弹有限）
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        const need = CFG.MAG_SIZE - this.mag;
        const take = Math.min(need, this.reserve);
        this.mag += take;
        this.reserve -= take;
        this.fireTimer = Math.max(this.fireTimer, 0.06);
      }
    }
    // R 手动换弹
    if (this.input.consume(keys.reload || 'KeyR') && this.reloadTimer <= 0 && this.mag < CFG.MAG_SIZE
      && !(p.mode === 'foot' && p.footWeapon === 'knife')) {
      this._startReload();
    }

    if (this.overheat) {
      this.overheatTimer -= dt;
      if (this.overheatTimer <= 0) { this.overheat = false; this.heat = 0; }
    } else if (this.timeSinceFire > CFG.HEAT_COOL_DELAY) {
      this.heat = Math.max(0, this.heat - CFG.HEAT_COOL_RATE * (p.overdrive > 0 ? 2 : 1) * dt);
    }

    // 氮气过载
    if (this.input.consume(keys.overdrive)) {
      if (p.mode === 'foot') {
        this.audio.deny();
        this.hud.banner('徒步不可用', '氮气过载需要回到铁骑上', 'red', 1100);
      } else if (p.triggerOverdrive()) {
        this.overheat = false;
        this.heat = 0;
        this.missileCooldown = 0;
        this.audio.overdrive();
        this.addShake(0.3);
        this.fx.ring(this._tmpV.copy(p.pos), 0x7dd6ff, 1, 18, 0.55, 0.9);
        this.fx.glow(this._tmpV.copy(p.pos), 0x7dd6ff, 2, 10, 0.45, 0.9);
        this.hud.banner('NITRO', '氮气过载 6.0 秒 · 步枪不过热 / 换弹加速 / 车载火箭瞬装', 'gold', 2200);
      } else {
        this.audio.deny();
      }
    }

    // 车载火箭（X 键）
    if (this.input.consume(keys.missile || 'KeyX')) {
      if (p.mode === 'foot') {
        this.audio.deny();
        this.hud.banner('徒步不可用', '车载火箭需要回到铁骑上', 'red', 1100);
      } else if (this.missileCooldown > 0) {
        this.audio.deny();
      } else {
        this._fireMissiles();
      }
    }

    const reloading = this.reloadTimer > 0;
    const knifeMode = p.mode === 'foot' && p.footWeapon === 'knife';
    const firing = !knifeMode && this.input.mouse.left && !this.overheat && !reloading && this.mag > 0;
    if (firing && this.fireTimer <= 0) {
      this._fireRifle();
      const interval = CFG.FIRE_INTERVAL / (p.overdrive > 0 ? CFG.OVERDRIVE_FIRE_MUL : 1);
      this.fireTimer = interval;
    }
    if (knifeMode) {
      if (this.input.mouse.left && this.knifeCooldown <= 0) this._knifeAttack();
    } else {
      if (this.input.mouse.left && !reloading && this.mag <= 0 && this.clock - this._lastEmptyClickAt > 0.24) {
        this._lastEmptyClickAt = this.clock;
        this.audio.empty();
      }
      // 弹匣与备弹都打空：扣扳机时只给提示，不会自动补充
      if (this.input.mouse.left && !reloading && this.mag <= 0 && this.reserve <= 0) {
        this._notifyOutOfAmmo();
      }
    }
    if (this.input.mouse.left && !knifeMode) this.timeSinceFire = 0;
    this.hud.setCrosshairFiring(firing || (knifeMode && this.input.mouse.left));
    if (this.hostiles.dangerLevel > 0.12 && this.clock - (this._lastLockWarn || -10) > 1.25) {
      this._lastLockWarn = this.clock;
      this.audio.lockWarning();
    }
  }

  // 摩托撞击：只有高速且朝目标方向冲撞才触发；命中后佣兵被抛飞并倒地。
  _updateBikeRam(dt) {
    const p = this.player;
    if (p.mode === 'foot') return;
    const speed = Math.hypot(p.vel.x, p.vel.z) || Math.abs(p.speed);
    if (speed < CFG.RAM_MIN_SPEED) return;
    const vx = p.vel.x / Math.max(0.001, speed), vz = p.vel.z / Math.max(0.001, speed);
    const reachBase = CFG.RAM_REACH;
    let hitCount = 0;
    for (const h of this.hostiles.hostiles) {
      if (h.state === 'dead') continue;
      const dx = h.pos.x - p.pos.x, dz = h.pos.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > reachBase + 0.38 * (h.scale || 1)) continue;
      // 目标在车头前方/侧前方才撞；已经贴在车身上时直接命中
      if (d > 0.5 && (dx * vx + dz * vz) / d < 0.12) continue;
      if (!this.hostiles.ram(h, speed, p)) continue;
      hitCount++;
      this.addShake(0.14 + Math.min(0.12, speed * 0.004));
      this.fx.impact(this._tmpV.set(h.pos.x, h.pos.y + 0.85, h.pos.z), 0xffb25c, null);
      if (this.audio.impact) this.audio.impact(clamp(speed / 14, 0.3, 1));
    }
    if (hitCount > 0) {
      this.hud.banner('铁骑撞飞', '摩托撞击 · 保持速度继续冲', 'gold', 950);
    }
  }

  _notifyOutOfAmmo() {
    if (this.clock - this._lastNoAmmoAt < 1.8) return;
    this._lastNoAmmoAt = this.clock;
    const tip = this.player.mode === 'foot' ? '按 Z 切换战术刀，或回到摩托上' : '车载火箭仍可用';
    this.hud.banner('弹药耗尽', `击倒红方佣兵拾取弹药包 · ${tip}`, 'red', 1800);
  }

  _startReload() {
    if (this.reloadTimer > 0 || this.mag >= CFG.MAG_SIZE) return;
    if (this.reserve <= 0) {
      this.audio.empty();
      this._notifyOutOfAmmo();
      return;
    }
    const fast = (this.player.overdrive > 0 ? 0.6 : 1) / (1 + (this.run.upgrades.reload || 0));
    this.reloadTotal = CFG.RELOAD_TIME * fast;
    this.reloadTimer = this.reloadTotal;
    if (this.audio.reload) this.audio.reload(this.reloadTotal);
    if (this.player.onReload) this.player.onReload();
    this.hud.setCrosshairFiring(false);
  }

  // 抛壳：从骑手右侧抛出黄铜弹壳
  _ejectShell(p) {
    const yaw = p.yaw;
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
    const backX = Math.sin(yaw), backZ = Math.cos(yaw);
    this._shellSide = -(this._shellSide || 1);
    const sx = p.pos.x + rightX * 0.42 + backX * 0.12;
    const sy = p.pos.y + 0.24;
    const sz = p.pos.z + rightZ * 0.42 + backZ * 0.12;
    const side = 1.7 + Math.random() * 0.6;
    const back = Math.random() * 0.7 - 0.15;
    this.fx.spawnParticle(
      sx, sy, sz,
      rightX * side + backX * back + p.vel.x * 0.55,
      1.5 + Math.random() * 0.7,
      rightZ * side + backZ * back + p.vel.z * 0.55,
      { life: 0.62, size: 0.13, r: 1.0, g: 0.80, b: 0.36, gravity: -9.5, drag: 0.35, alpha: 0.95 }
    );
    if (this.audio.shell) this.audio.shell();
  }

  // M4A1 单发：无自瞄，沿准星射线精确判定（取最近的佣兵或建筑/地面命中）
  _fireRifle() {
    const p = this.player;
    const origin = this.camera.position;
    this.camera.getWorldDirection(this._camDir);
    const dir = this._camDir;
    const fpShot = this.aiming || (this.firstPerson && this.state === 'playing');
    const enemyHit = this._raycastShot(origin, dir, CFG.SHOT_RANGE);
    const worldHit = raycastWorld(origin, dir, CFG.SHOT_RANGE);
    const blocked = worldHit && (!enemyHit || worldHit.t < enemyHit.t);
    const target = enemyHit && !blocked ? enemyHit : null;
    const headshot = !!target && target.headshot;
    let endPoint;
    if (target) {
      endPoint = {
        x: origin.x + dir.x * target.t,
        y: origin.y + dir.y * target.t,
        z: origin.z + dir.z * target.t,
      };
    } else if (worldHit) {
      endPoint = { x: worldHit.x, y: worldHit.y, z: worldHit.z };
    } else {
      endPoint = { x: origin.x + dir.x * CFG.SHOT_RANGE, y: origin.y + dir.y * CFG.SHOT_RANGE, z: origin.z + dir.z * CFG.SHOT_RANGE };
    }
    // 枪口取骑手骨骼上 MuzzleDeviceTip 的世界坐标；开镜时骑手隐藏，弹道从镜头前方出膛
    let muzzle;
    if (fpShot) {
      if (this.weaponView && this.weaponView.visible && this.weaponFlash) {
        this.weaponView.updateMatrixWorld(true);
        muzzle = this.weaponFlash.getWorldPosition(this._muzzleTmp);
      } else {
        muzzle = this._muzzleTmp.copy(origin).addScaledVector(dir, 0.62);
        muzzle.x += Math.cos(p.yaw) * 0.05;
        muzzle.y -= 0.08;
      }
    } else {
      muzzle = p.getMuzzleWorld(this.muzzleSide, this._muzzleTmp);
    }
    this.fx.muzzle(muzzle, 0xffc26a);
    this.fx.tracer(muzzle, endPoint, headshot ? 0xff7a4a : 0xffb25c, 1.15);
    if (fpShot) {
      // 第一人称枪口附加：火星 + 轻烟，让开火瞬间不只靠屏幕中央的贴图。
      const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
      for (let i = 0; i < 3; i++) {
        this.fx.spawnParticle(
          muzzle.x, muzzle.y, muzzle.z,
          dir.x * (7 + Math.random() * 6) + rx * (Math.random() - 0.5) * 3.2,
          0.6 + (Math.random() - 0.5) * 2.6 + dir.y * 5,
          dir.z * (7 + Math.random() * 6) + rz * (Math.random() - 0.5) * 3.2,
          { life: 0.12 + Math.random() * 0.16, size: 0.045 + Math.random() * 0.035, r: 1.0, g: 0.78, b: 0.36, gravity: -4.2, drag: 1.4, alpha: 0.95 }
        );
      }
      this.fx.spawnParticle(
        muzzle.x, muzzle.y, muzzle.z,
        dir.x * 1.8 + rx * 0.3, 0.55 + Math.random() * 0.3, dir.z * 1.8 + rz * 0.3,
        { life: 0.45 + Math.random() * 0.2, size: 0.18 + Math.random() * 0.12, r: 0.62, g: 0.63, b: 0.64, gravity: 0.2, drag: 1.8, alpha: 0.16 }
      );
    }
    if (this.muzzleLight) {
      this.muzzleLight.position.copy(muzzle);
      this.muzzleLight.intensity = 4.6;
    }
    this.muzzleFlash = 1;
    this._flashScale = 0.86 + Math.random() * 0.3;
    this._flashRot = Math.random() * Math.PI * 2;
    this.viewKick = Math.min(2, (this.viewKick || 0) + (fpShot ? 1 : 0));
    this._ejectShell(p);
    if (target) {
      this.fx.impact(this._tmpV.set(endPoint.x, endPoint.y, endPoint.z), headshot ? 0xff3b22 : 0xff5a32, null);
    } else if (worldHit) {
      this.fx.impact(this._tmpV.set(worldHit.x, worldHit.y, worldHit.z), 0xffb25c, worldHit.type);
      this._placeBulletDecal(worldHit, dir);
    }
    p.onFire();
    this.addShake(fpShot ? 0.085 : 0.045);
    this.audio.shoot();
    this.hostiles.emitNoise(p.pos, 60); // V1.40：枪声警报范围 42m → 60m，远距离点射也会惊动附近守军
    this.run.shots++;
    // 弹匣消耗 + 后坐力（镜头上跳 / 水平抖动）+ 准星扩散
    this.mag = Math.max(0, this.mag - 1);
    const recoilMul = this.aiming ? CFG.ADS_RECOIL_MULT : 1;
    this.recoilPitch += CFG.RECOIL_PITCH * (p.overdrive > 0 ? 0.85 : 1) * recoilMul;
    this.recoilYaw += (Math.random() * 2 - 1) * CFG.RECOIL_YAW * recoilMul;
    this.bloom = Math.min(1, this.bloom + CFG.CROSSHAIR_BLOOM * (this.aiming ? CFG.ADS_BLOOM_MULT : 1));
    if (target) {
      this.run.hits++;
      if (headshot) this.run.headshots++;
    const baseDmg = CFG.FIRE_DAMAGE * (p.overdrive > 0 ? CFG.OVERDRIVE_DAMAGE_MUL : 1)
      * (1 + (this.run.upgrades.damage || 0));
      const dmg = baseDmg * (headshot ? CFG.HEADSHOT_MULT : 1);
      const killed = this.hostiles.damage(target.h, dmg, { source: 'rifle', point: endPoint, headshot });
      if (!killed) {
        this.hud.hitmarker(false, headshot);
        this.hud.damageNumber(this.camera, endPoint, Math.round(dmg), { kill: false, headshot });
        if (headshot) {
          this.audio.headshot();
          this.addShake(0.018);
        } else {
          this.audio.hit();
        }
      }
    }
    if (p.overdrive <= 0) {
      const cooling = this.run.upgrades.cooling || 0;
      this.heat = clamp(this.heat + CFG.HEAT_PER_SHOT * (1 - cooling), 0, 1);
      if (this.heat >= 0.999) {
        this.overheat = true;
        this.overheatTimer = CFG.OVERHEAT_LOCK;
        this.audio.deny();
        this.hud.flash(0.22, 'rgba(255,120,40,.35)');
      }
    }
    if (this.mag <= 0) this._startReload();
  }

  _fireMissiles() {
    const p = this.player;
    const count = CFG.MISSILE_COUNT + (this.run.upgrades.missile || 0);
    const targets = this._scanTargetsCone(CFG.MISSILE_LOCK_DEG, CFG.MISSILE_LOCK_RANGE, count);
    const origin = this.camera.position;
    this.camera.getWorldDirection(this._camDir);
    const dir = this._camDir;
    let basePoint = null;
    if (!targets.length) {
      const hit = raycastWorld(origin, dir, CFG.SHOT_RANGE);
      if (hit) basePoint = new THREE.Vector3(hit.x, hit.y, hit.z);
      else basePoint = new THREE.Vector3(origin.x + dir.x * 50, origin.y + dir.y * 50, origin.z + dir.z * 50);
    }
    const yaw = p.yaw;
    const backX = Math.sin(yaw), backZ = Math.cos(yaw);
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
    for (let i = 0; i < count; i++) {
      const target = targets[i] ? targets[i].h : null;
      const targetPos = targets[i]
        ? new THREE.Vector3(targets[i].x, targets[i].y, targets[i].zz)
        : basePoint.clone();
      const side = i % 2 === 0 ? 1 : -1;
      const start = new THREE.Vector3(
        p.pos.x + rightX * side * 0.58 + backX * 0.1,
        p.pos.y + 0.35,
        p.pos.z + rightZ * side * 0.58 + backZ * 0.1
      );
      const group = new THREE.Group();
      const body = new THREE.Mesh(this.missileGeo, this.missileMat);
      group.add(body);
      const glowMat = new THREE.SpriteMaterial({
        map: getGlowTexture(), color: 0xffa24a, transparent: true, opacity: 0.85,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
      });
      const glow = new THREE.Sprite(glowMat);
      glow.scale.set(1.4, 1.4, 1);
      group.add(glow);
      group.position.copy(start);
      group.lookAt(targetPos);
      this.scene.add(group);
      const dx = targetPos.x - start.x, dy = targetPos.y - start.y, dz = targetPos.z - start.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      this.missiles.push({
        group, body, glow, glowMat,
        pos: start, target, targetPos,
        dir: new THREE.Vector3(dx / len, dy / len, dz / len),
        life: CFG.MISSILE_LIFE, trailTimer: 0, speed: CFG.MISSILE_SPEED,
      });
    }
    this.missileCooldown = CFG.MISSILE_COOLDOWN;
    this.addShake(0.1);
    this.audio.missile();
    this.hud.flash(0.08, 'rgba(255,150,60,.2)');
  }

  _updateMissiles(dt) {
    if (!this.missiles.length) return;
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.life -= dt;
      if (m.target && m.target.state !== 'dead') {
        m.targetPos.set(m.target.pos.x, m.target.pos.y + 1.03 * m.target.scale, m.target.pos.z);
      }
      const dx = m.targetPos.x - m.pos.x;
      const dy = m.targetPos.y - m.pos.y;
      const dz = m.targetPos.z - m.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      m.dir.set(dx, dy, dz).normalize();
      const step = Math.min(m.speed * dt, Math.max(0, dist - 0.4));
      m.pos.addScaledVector(m.dir, step);
      m.group.position.copy(m.pos);
      if (dist > 0.8) m.group.lookAt(m.targetPos);
      m.trailTimer -= dt;
      if (m.trailTimer <= 0) {
        m.trailTimer = 0.018;
        const px = m.pos.x - m.dir.x * 0.25, py = m.pos.y - m.dir.y * 0.25, pz = m.pos.z - m.dir.z * 0.25;
        this.fx.spawnParticle(px, py, pz, -m.dir.x * 4 + (Math.random() - 0.5), 0.3 + Math.random(), -m.dir.z * 4 + (Math.random() - 0.5), {
          life: 0.34, size: 0.3, r: 1, g: 0.55, b: 0.22, gravity: 0.4, drag: 1.2, alpha: 0.65,
        });
      }
      if (dist < 1.3 || m.life <= 0) {
        this._detonateMissile(m);
        this.missiles.splice(i, 1);
      }
    }
  }

  _detonateMissile(m) {
    const hitPos = m.targetPos.clone();
    const dmg = CFG.MISSILE_DAMAGE * (this.player.overdrive > 0 ? CFG.OVERDRIVE_DAMAGE_MUL : 1);
    const radius = CFG.MISSILE_RADIUS;
    let hits = 0;
    for (const h of [...this.hostiles.hostiles]) {
      if (h.state === 'dead') continue;
      const cx = h.pos.x, cy = h.pos.y + 1.0 * h.scale, cz = h.pos.z;
      if (Math.hypot(cx - hitPos.x, cy - hitPos.y, cz - hitPos.z) <= radius) {
        const killed = this.hostiles.damage(h, dmg, { source: 'missile', point: { x: cx, y: cy, z: cz } });
        if (!killed) this.hostiles.stun(h, CFG.STUN_TIME, hitPos.x, hitPos.z);
        hits++;
      }
    }
    this.fx.explosion(hitPos, radius, 0xff9a3c);
    this.audio.explosion();
    this.hostiles.emitNoise(hitPos, 92);
    this.addShake(0.4);
    if (hits > 0) this.hud.hitmarker(true);
    this.scene.remove(m.group);
    if (m.glowMat) m.glowMat.dispose();
  }

  // ---------------- kills / scoring ----------------
  _handleKill(h, info = {}) {
    if (this.state !== 'playing') return;
    const run = this.run;
    run.kills++;
    run.combo++;
    run.comboTimer = 3.0;
    if (run.combo > run.maxCombo) run.maxCombo = run.combo;
    // 连杀里程碑播报
    if (run.combo === 3) this.hud.banner('三连击', '连杀 ×3 · 得分倍率提升', 'gold', 1300);
    else if (run.combo === 5) this.hud.banner('五连杀', '压制全场 · 得分倍率继续提升', 'gold', 1400);
    else if (run.combo === 8) this.hud.banner('无人可挡 · 8 连杀', '红方阵线崩溃', 'gold', 1500);
    const comboMult = 1 + Math.min(run.combo - 1, 10) * 0.1;
    const headshot = !!info.headshot;
    let pts = h.stat.score * comboMult;
    if (headshot) pts *= CFG.HEADSHOT_SCORE_MUL;
    if (this.player.overdrive > 0) pts *= CFG.OVERDRIVE_SCORE_MUL;
    pts = Math.round(pts);
    run.score += pts;
    const styleMul = 1 + (run.upgrades.style || 0);
    let style = CFG.STYLE_KILL * styleMul;
    if (h.kind === 'elite') style += CFG.STYLE_ELITE * styleMul;
    this.player.addStyle(style);
    this.audio.kill();
    if (headshot && this.audio.headshot) this.audio.headshot();
    this.hud.hitmarker(true, headshot);
    const center = this._tmpV.set(h.pos.x, h.pos.y + 1.1 * h.scale, h.pos.z);
    this.hud.damageNumber(this.camera, center, pts, { kill: true, combo: run.combo, headshot });
    if (this.hud.killFeed) {
      const source = info && info.source;
      const weapon = source === 'missile' ? '车载火箭' : source === 'ram' ? '摩托撞击' : source === 'knife' ? '战术刀' : 'M4A1';
      this.hud.killFeed(weapon, h.stat.label || '佣兵', pts, run.combo, h.kind === 'elite', headshot);
    }
    const col = headshot
      ? { r: 1, g: 0.38, b: 0.26 }
      : h.kind === 'elite' ? { r: 1, g: 0.45, b: 0.7 } : h.kind === 'runner' ? { r: 1, g: 0.8, b: 0.3 } : { r: 0.6, g: 0.95, b: 0.6 };
    this.fx.burst(center, 8, col, 5.5, { life: 0.45, size: 0.3, gravity: -6 });
    this.fx.glow(center, 0xffb25c, 0.4, 1.6, 0.12, 0.6);
    this.hitstop = Math.min(this.hitstop + (headshot ? 0.036 : 0.022), headshot ? 0.075 : 0.055);
    if (h.kind === 'command') {
      this.hud.banner('装甲指挥车已击毁', `+${pts} 分 · 撤离窗口仍会倒计时 · 回正门完成撤离`, 'gold', 3200);
      this._radio('装甲指挥车已击毁，撤离路线恢复。回到正门完成撤离。', 3000);
      this.addShake(0.3);
    }
    this._spawnAmmoDrop(h);
    run.checkpointDirty = true;
  }

  // ---------------- 弹药包掉落 / 拾取 ----------------
  _buildDropAssets() {
    if (this._dropAssets) return this._dropAssets;
    const olive = new THREE.MeshStandardMaterial({ color: 0x39452a, roughness: 0.72, metalness: 0.35, emissive: 0x0c1206, emissiveIntensity: 0.4 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x161b12, roughness: 0.8, metalness: 0.25 });
    const band = new THREE.MeshStandardMaterial({ color: 0xffb23a, roughness: 0.45, metalness: 0.4, emissive: 0xff8a1e, emissiveIntensity: 0.9 });
    const boxGeo = new THREE.BoxGeometry(0.54, 0.3, 0.36);
    const lidGeo = new THREE.BoxGeometry(0.58, 0.07, 0.4);
    const bandGeo = new THREE.BoxGeometry(0.56, 0.07, 0.38);
    const handleGeo = new THREE.BoxGeometry(0.28, 0.05, 0.06);
    const ringGeo = new THREE.RingGeometry(0.62, 0.78, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const beamGeo = new THREE.CylinderGeometry(0.06, 0.16, 2.6, 8, 1, true);
    this._dropAssets = { olive, dark, band, boxGeo, lidGeo, bandGeo, handleGeo, ringGeo, beamGeo, glowTex: getGlowTexture() };
    return this._dropAssets;
  }

  // 敌人死亡掉落弹药包：骑过弹药包自动拾取并补充备弹
  _spawnAmmoDrop(h) {
    const A = this._buildDropAssets();
    const amount = h.stat.ammoDrop || 10;
    const ang = Math.random() * Math.PI * 2;
    const off = 0.35 + Math.random() * 0.45;
    let x = h.pos.x + Math.cos(ang) * off;
    let z = h.pos.z + Math.sin(ang) * off;
    if (!isGroundWalkable(x, z)) { x = h.pos.x; z = h.pos.z; }
    const group = new THREE.Group();
    const crate = new THREE.Group();
    const box = new THREE.Mesh(A.boxGeo, A.olive); box.castShadow = true;
    const lid = new THREE.Mesh(A.lidGeo, A.dark); lid.position.y = 0.185;
    const strap = new THREE.Mesh(A.bandGeo, A.band); strap.position.y = 0.02;
    const handle = new THREE.Mesh(A.handleGeo, A.dark); handle.position.y = 0.24;
    crate.add(box, lid, strap, handle);
    crate.position.y = 0.52;
    group.add(crate);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffc45c, transparent: true, opacity: 0.75, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const ring = new THREE.Mesh(A.ringGeo, ringMat);
    ring.position.y = 0.08;
    group.add(ring);
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xffc45c, transparent: true, opacity: 0.24, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const beam = new THREE.Mesh(A.beamGeo, beamMat);
    beam.position.y = 1.5;
    group.add(beam);
    const glowMat = new THREE.SpriteMaterial({ map: A.glowTex, color: 0xffcf6a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
    const glow = new THREE.Sprite(glowMat);
    glow.position.y = 0.62;
    glow.scale.set(1.5, 1.5, 1);
    group.add(glow);
    group.position.set(x, 0, z);
    this.scene.add(group);
    this.drops.push({ group, crate, ringMat, beamMat, glowMat, x, z, amount, age: 0, phase: Math.random() * Math.PI * 2 });
    if (this.drops.length > CFG.AMMO_DROP_MAX) this._removeDrop(0);
  }

  _removeDrop(index) {
    const d = this.drops[index];
    if (!d) return;
    this.scene.remove(d.group);
    d.ringMat.dispose();
    d.beamMat.dispose();
    d.glowMat.dispose();
    this.drops.splice(index, 1);
  }

  _clearDrops() {
    if (!this.drops) return;
    for (let i = this.drops.length - 1; i >= 0; i--) this._removeDrop(i);
  }

  _updateDrops(dt) {
    if (!this.drops.length) return;
    const p = this.player;
    const canPick = this.state === 'playing';
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.age += dt;
      d.crate.position.y = 0.52 + Math.sin(this.clock * 2.8 + d.phase) * 0.07;
      d.crate.rotation.y += dt * 1.1;
      const fade = Math.max(0, Math.min(1, (CFG.AMMO_DROP_LIFETIME - d.age) / 5));
      const pulse = 0.5 + 0.5 * Math.sin(this.clock * 5 + d.phase);
      d.ringMat.opacity = (0.35 + 0.45 * pulse) * fade;
      d.beamMat.opacity = (0.12 + 0.16 * pulse) * fade;
      d.glowMat.opacity = (0.35 + 0.25 * pulse) * fade;
      if (canPick) {
        const dist = Math.hypot(p.pos.x - d.x, p.pos.z - d.z);
        if (dist <= CFG.AMMO_PICKUP_RADIUS) {
          const room = CFG.AMMO_MAX_RESERVE - this.reserve;
          if (room > 0) {
            const gain = Math.min(d.amount, room);
            this.reserve += gain;
            this._removeDrop(i);
            if (this.audio.pickup) this.audio.pickup();
            this.hud.banner(`弹药补给 +${gain}`, `步枪备弹 ${this.reserve} / ${CFG.AMMO_MAX_RESERVE}`, 'cyan', 1400);
            this.fx.ring(this._tmpV.set(d.x, 0.25, d.z), 0xffc45c, 0.4, 2.4, 0.3, 0.7);
            this.fx.glow(this._tmpV.set(d.x, 0.7, d.z), 0xffd07a, 0.5, 1.8, 0.18, 0.7);
            continue;
          }
        }
      }
      if (d.age >= CFG.AMMO_DROP_LIFETIME) this._removeDrop(i);
    }
  }

  // 擦弹：落点贴近玩家的敌方子弹 → 破空声 + 淡方向提示；极近时判定「擦身而过」
  _handleNearMiss(z, info = {}) {
    if (this.state !== 'playing') return;
    if (this.audio.crack) this.audio.crack(info.pan || 0, info.volume ?? 0.2);
    const p = this.player;
    const hud = this.hud;
    if (hud.hurtDirection) {
      const sx = z && z.pos ? z.pos.x - p.pos.x : (info.x ?? p.pos.x) - p.pos.x;
      const sz = z && z.pos ? z.pos.z - p.pos.z : (info.z ?? p.pos.z) - p.pos.z;
      hud.hurtDirection(sx, sz, 0.65, 'near');
    }
    if ((info.dist ?? 99) <= CFG.NEAR_MISS_DODGE_DIST) this._handleDodge(z, info.dist);
  }

  _handleDodge(z, dist) {
    if (this.state !== 'playing') return;
    if (this.clock - this.lastDodgeAt < 0.85) return;
    this.lastDodgeAt = this.clock;
    const styleMul = 1 + (this.run.upgrades.style || 0);
    this.player.addStyle(CFG.STYLE_DODGE * styleMul);
    this.run.score += Math.round(150 * (this.player.overdrive > 0 ? CFG.OVERDRIVE_SCORE_MUL : 1));
    this.audio.pickup();
    this.addShake(0.04);
    this.hud.banner('JUST DODGE', '擦身而过 +150', 'gold', 1100);
  }

  // ---------------- interactions ----------------
  // 当前任务导航目标：最近未启动节点；全部启动后指向正门撤离点
  _nextTarget() {
    const p = this.player;
    if (this.extractionUnlocked) {
      return { kind: 'gate', x: GATE.x, z: GATE.z, name: '正门撤离点', short: '正门' };
    }
    let best = null, bd = Infinity;
    for (const n of this.nodes) {
      if (n.active) continue;
      const d = Math.hypot(n.def.x - p.pos.x, n.def.z - p.pos.z);
      if (d < bd) { bd = d; best = n; }
    }
    if (!best) return null;
    return { kind: 'node', id: best.def.id, x: best.def.x, z: best.def.z, name: best.def.name, short: best.def.short, triggered: !!best.triggered };
  }

  _updateInteractions(dt) {
    const p = this.player;
    const keys = this.settings.keys;
    const held = this.input.isDown(keys.interact);
    let prompt = null;

    // 进入节点区域：驻军开局就已守在这里，此时拉响警报（不封场，也不现场刷兵）
    for (const n of this.nodes) {
      if (!n.triggered && !n.active) {
        const d = Math.hypot(n.def.x - p.pos.x, n.def.z - p.pos.z);
        if (d < CFG.NODE_TRIGGER_RADIUS) {
          n.triggered = true;
        this.hostiles.alertArea(n.def.x, n.def.z, CFG.ALERT_RADIUS);
        if (n.def.riders) this.hostiles.activateRiders(n.def.riders);
        this.hud.banner(`红方驻军警戒 · ${n.def.short}`, `${n.def.tacticLabel || '红方驻军'} · 清场后停稳按住 E 启动节点`, 'red', 2600);
        this._radio(n.def.radio || '红方发现目标，压制火力！注意制高点狙击手。', 2800);
          if (this.audio.reinforce) this.audio.reinforce(0.24);
        }
      }
    }

    // 选最近的可交互节点
    let nearNode = null, nearDist = CFG.NODE_RADIUS;
    for (const n of this.nodes) {
      if (n.active) continue;
      const d = Math.hypot(n.def.x - p.pos.x, n.def.z - p.pos.z);
      if (d < nearDist) { nearNode = n; nearDist = d; }
    }
    for (const n of this.nodes) {
      if (n.active) continue;
      if (n !== nearNode) n.progress = Math.max(0, n.progress - dt * 1.25);
    }

    if (nearNode) {
      const n = nearNode;
      const inBand = Math.abs(p.speed) <= CFG.BIKE_INTERACT_SPEED;
      const canHold = inBand && !p.boosting;
      if (canHold && held) {
        n.progress += dt / CFG.NODE_HOLD;
      } else if (inBand) {
        n.progress = Math.max(0, n.progress - dt * (held ? 0.9 : 1.25));
      } else {
        n.progress = Math.max(0, n.progress - dt * 1.6);
      }
      if (n.progress >= 1) {
        this._activateNode(n);
        // 激活后不再显示此节点提示；如果同帧还满足校门，交给下面处理
      } else {
        const keyLabel = friendlyKey(keys.interact);
        if (inBand) {
          prompt = {
            key: keyLabel,
            text: held ? `正在启动 · ${n.def.short}` : `按住 ${keyLabel} 启动节点`,
            sub: held ? '保持停车 · 仍可开火' : '停稳车辆并按住 · 松开回退',
            progress: n.progress,
          };
        } else {
          prompt = {
            key: keyLabel,
            text: '减速停车后再启动',
            sub: `节点 · ${n.def.short} · 车速低于 5km/h`,
            progress: n.progress,
          };
        }
      }
    }

    // 校门撤离（可选）
    if (this.extractionUnlocked) {
      const gd = Math.hypot(GATE.x - p.pos.x, GATE.z - p.pos.z);
      if (gd <= CFG.GATE_RADIUS) {
        if (!this.extractWindowActive) this._startExtractWindow();
        const windowSec = Math.max(0, Math.ceil(this.extractTimer));
        const inBand = Math.abs(p.speed) <= CFG.BIKE_INTERACT_SPEED;
        const canHold = inBand && !p.boosting;
        if (canHold && held) this.gateProgress += dt / CFG.GATE_HOLD;
        else if (inBand) this.gateProgress = Math.max(0, this.gateProgress - dt * 1.2);
        else this.gateProgress = Math.max(0, this.gateProgress - dt * 1.6);
        if (this.gateProgress >= 1) {
          this._completeMission();
          return;
        }
        if (!prompt) {
          const keyLabel = friendlyKey(keys.interact);
          if (inBand) {
          prompt = {
            key: keyLabel,
            text: held ? '正在撤离…' : `按住 ${keyLabel} 撤离`,
            sub: `突围倒计时 ${windowSec}s · 停稳按住 ${keyLabel} · 受击会打断`,
            progress: this.gateProgress,
          };
          } else {
            prompt = {
            key: keyLabel,
            text: '减速停车后再撤离',
            sub: `突围倒计时 ${windowSec}s · 车速低于 5km/h`,
            progress: this.gateProgress,
            };
          }
        }
      } else {
        this.gateProgress = Math.max(0, this.gateProgress - dt * 1.5);
      }
    } else {
      this.gateProgress = 0;
    }

    this.currentPrompt = prompt;
  }

  _startExtractWindow({ silent = false } = {}) {
    if (this.extractWindowActive || !this.extractionUnlocked) return;
    this.extractWindowActive = true;
    this.extractTimer = CFG.EXTRACT_WINDOW;
    this.audio.alarm();
    if (this.audio.setIntensity) this.audio.setIntensity(2);
    this.addShake(0.15);
    // V1.28：正常流程在第三节点确认时由 _chooseUpgrade 发突围横幅，这里静默启动避免重复；
    // 非静默仅作兜底（如旧状态/异常路径直接到正门触发）。
    if (!silent) {
      this.hud.banner('突围开始', `${CFG.EXTRACT_WINDOW} 秒内抵达正门并停稳按住 E · 受击会打断撤离读条`, 'red', 3200);
      this._radio(`突围倒计时 ${CFG.EXTRACT_WINDOW} 秒。到正门后停稳按住 E 完成撤离，途中受击会打断读条。`, 3200);
    }
  }

  _updateExtractWindow(dt) {
    if (!this.extractWindowActive || this.state !== 'playing') return;
    const beforeSec = Math.ceil(this.extractTimer);
    this.extractTimer = Math.max(0, this.extractTimer - dt);
    const afterSec = Math.ceil(this.extractTimer);
    if (afterSec > 0 && afterSec !== beforeSec && afterSec <= 10) {
      this.audio.countdownTick(afterSec <= 3);
    }
    if (this.extractTimer <= 0) {
      this.failReasonOverride = '突围倒计时归零，红方装甲指挥车封锁了正门。下一次，第三节点确认后立刻向正门突围，途中被击中会打断撤离读条；检查点会保留已启动的节点并重置倒计时。';
      this._enterFailAnim(null);
    }
  }

  _updateBossPanel() {
    const panel = $('boss-panel');
    if (!panel) return;
    const boss = this.hostiles.hostiles.find((h) => h.kind === 'command' && h.state !== 'dead');
    const windowActive = this.extractWindowActive;
    const showState = this.state === 'playing' || this.state === 'paused' || this.state === 'upgrade';
    if (!showState || (!boss && !windowActive)) {
      panel.classList.add('hidden');
      return;
    }
    panel.classList.remove('hidden');
    const name = $('boss-name'), hpText = $('boss-hp-text'), fill = $('boss-hp-fill');
    const timer = $('boss-timer'), sub = $('boss-sub');
    if (boss) {
      const max = Math.max(1, boss.maxHp || 1);
      if (name) name.textContent = '红方 · 装甲指挥车';
      if (hpText) hpText.textContent = `${Math.max(0, Math.ceil(boss.hp))} / ${max}`;
      if (fill) fill.style.width = `${clamp(boss.hp / max, 0, 1) * 100}%`;
      if (sub) sub.textContent = '击毁 +2500 分 · 突围倒计时进行中 · 到正门停稳按住 E';
    } else {
      if (name) name.textContent = '装甲指挥车 · 已击毁';
      if (hpText) hpText.textContent = '0 / 0';
      if (fill) fill.style.width = '0%';
      if (sub) sub.textContent = '突围倒计时进行中 · 到正门停稳按住 E · 受击会打断';
    }
    if (timer) {
      timer.textContent = windowActive ? `突围倒计时 ${Math.max(0, Math.ceil(this.extractTimer))}s` : '前往正门撤离区';
      timer.classList.toggle('danger', windowActive && this.extractTimer <= 15);
    }
  }

  _activateNode(n) {
    if (n.active) return;
    const before = this._activeCount();
    n.active = true;
    n.triggered = true;
    n.progress = 1;
    this.run.activeOrder.push(n.def.id);
    this.lastCheckpointNodeId = n.def.id;
    this.run.score += Math.round(500 * (this.player.overdrive > 0 ? CFG.OVERDRIVE_SCORE_MUL : 1));
    const v = this._tmpV.set(n.def.x, 1.3, n.def.z);
    this.fx.ring(v, 0x4fe7ff, 1.2, 24, 0.6, 0.9);
    this.fx.glow(v, 0x4fe7ff, 1.5, 12, 0.5, 0.85);
    this.fx.ring(this._tmpV2.set(n.def.x, 0.35, n.def.z), 0x4fe7ff, 2, 15, 0.55, 0.6);
    this.audio.nodeActivate();
    this.addShake(0.12);
    const doneCount = before + 1;
    let nextHint = '';
    let nextIntel = null;
    if (doneCount < 3) {
      let nx = null, nd = Infinity;
      for (const m of this.nodes) {
        if (m.active) continue;
        const d = Math.hypot(m.def.x - n.def.x, m.def.z - n.def.z);
        if (d < nd) { nd = d; nx = m; }
      }
      nextHint = nx ? ` · 下一目标：${nx.def.short} ${Math.round(nd)}m` : '';
      if (nx) {
        nextIntel = {
          short: nx.def.short, dist: Math.round(nd),
          tactic: nx.def.tacticLabel || '', radio: nx.def.radio || '',
        };
      }
    }
    this.hud.flash(0.14, 'rgba(80,220,255,.28)');
    // 启动节点回血（PLAYER_HEALTH.NODE_HEAL = 20；V0.6 的 +25 为已废弃口径）
    if (this.player.health < this.player.maxHealth) {
      this.player.health = Math.min(this.player.maxHealth, this.player.health + PLAYER_HEALTH.NODE_HEAL);
      this.hud.flash(0.1, 'rgba(100,255,180,.2)');
    }
    this._updateNodeVisuals();
    this._openUpgradeChoice({ doneCount, nextHint, nextIntel });
  }

  _rollUpgradeChoices() {
    const chosen = new Set(this.run.upgradeIds || []);
    const pool = UPGRADES.filter((u) => !chosen.has(u.id));
    if (this.input.testMode) return pool.slice(0, 3);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    const picks = pool.slice(0, 3);
    if (picks.length < 3) {
      const extras = UPGRADES.filter((u) => !picks.includes(u));
      picks.push(...extras.slice(0, 3 - picks.length));
    }
    return picks;
  }

  _renderBuildSummary(elId, label = '节点模块') {
    const el = $(elId);
    if (!el) return;
    el.innerHTML = '';
    const ids = this.run.upgradeIds || [];
    const items = ids.map((uid) => UPGRADES.find((u) => u.id === uid)).filter(Boolean);
    if (!items.length) {
      const empty = document.createElement('span');
      empty.className = 'build-empty';
      empty.textContent = `${label}：尚未选择`;
      el.appendChild(empty);
      return;
    }
    const lab = document.createElement('span');
    lab.className = 'build-label';
    lab.textContent = label;
    el.appendChild(lab);
    for (const u of items) {
      const chip = document.createElement('span');
      chip.className = `build-chip tone-${u.tone || 'cyan'}`;
      chip.textContent = u.title;
      el.appendChild(chip);
    }
  }

  _openUpgradeChoice(ctx) {
    const choices = this._rollUpgradeChoices();
    this._upgradeOffer = { choices, ctx };
    const host = $('upgrade-cards');
    this._renderBuildSummary('upgrade-owned', '本局已获');
    // 选卡前给出下一节点的战术情报：把「随机抽三张数值卡」变成「针对下一场交火备战」的决策。
    // 不改动任何数值，只补信息层，因此不需要重新平衡。
    const intel = $('upgrade-intel');
    if (intel) {
      const nx = ctx.nextIntel;
      if (nx) {
        intel.innerHTML = `<span class="intel-label">下一节点情报</span><b>${nx.short} · ${nx.dist}m</b><span>${nx.tactic}</span><small>${nx.radio}</small>`;
      } else {
        intel.innerHTML = `<span class="intel-label">撤离阶段情报</span><b>正门突围 · ${CFG.EXTRACT_WINDOW} 秒倒计时</b><span>装甲指挥车出动 · 追击骑手逼近</span><small>选完模块倒计时立即开始；到正门停稳按住 E 撤离，受击会打断读条。击毁指挥车 +2500 分，但不影响撤离。</small>`;
      }
      intel.classList.remove('hidden');
    }
    if (host) {
      host.innerHTML = '';
      choices.forEach((u, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `upgrade-card tone-${u.tone || 'cyan'}`;
        btn.dataset.upgradeIndex = String(index);
        btn.innerHTML = `<span class="upgrade-index">${index + 1}</span><span class="upgrade-tag">${u.tag || '模块'}</span><strong>${u.title}</strong><span class="upgrade-sub">${u.subtitle || ''}</span><small>${u.desc || ''}</small>`;
        host.appendChild(btn);
      });
    }
    this.state = 'upgrade';
    this.input.enabled = false;
    this.input.clearKeys();
    this.input.exitLock();
    this.hud.setCrosshairFiring(false);
    if (this.audio.setEngine) this.audio.setEngine(0, 0, false, false);
    this.audio.ui();
    this.currentPrompt = null;
    this._show('upgrade-screen');
    const firstCard = host && host.querySelector('.upgrade-card');
    if (firstCard) {
      requestAnimationFrame(() => {
        if (this.state === 'upgrade') firstCard.focus({ preventScroll: true });
      });
    }
  }

  _chooseUpgrade(index) {
    if (this.state !== 'upgrade' || !this._upgradeOffer) return;
    const offer = this._upgradeOffer;
    const choice = offer.choices[index];
    if (!choice) return;
    const ctx = offer.ctx || {};
    this._upgradeOffer = null;
    if (choice.apply) choice.apply(this.run);
    if (!this.run.upgradeIds) this.run.upgradeIds = [];
    this.run.upgradeIds.push(choice.id);
    this._hide('upgrade-screen');
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    this.state = 'playing';
    this.input.enabled = true;
    this.input.clearKeys();
    this.input.endFrame();
    if (!this.input.testMode) this.input.requestLock();
    if (this.audio.upgrade) this.audio.upgrade();
    if (ctx.doneCount >= 3) {
      this.extractionUnlocked = true;
      this.extractionWaveSpawned = true;
      this.gateVisual.group.visible = true;
      // 指挥车与追击骑手从开局起就停在车位上，此刻驶出
      this.hostiles.activate('command');
      this.hostiles.activateRiders();
      this.hostiles.emitNoise(this.player.pos, 120);
      this.audio.alarm();
      // V1.28：倒计时从这里开始，不再等到正门——选完模块即刻进入突围段。
      this._startExtractWindow({ silent: true });
      this.hud.banner(`突围开始 · ${CFG.EXTRACT_WINDOW} 秒`, `${choice.title} · 装甲指挥车与追击骑手已出动 · 抵达正门停稳按住 E，受击会打断读条`, 'gold', 5600);
      this._radio(`三处电源上线。指挥车正从主干道逼近，${CFG.EXTRACT_WINDOW} 秒内抵达正门，途中受击会打断撤离。`, 4200);
      this.audio.setIntensity(2);
      this.addShake(0.25);
    } else {
      this.hud.banner(`节点上线 ${ctx.doneCount}/3`, `${choice.title} · ${choice.subtitle}${ctx.nextHint || ''}`, 'cyan', 3600);
    }
    this.currentPrompt = null;
  }

  // ---------------- discovery / trails ----------------
  _updateDiscovery() {
    const near = nearestBuilding(this.player.pos.x, this.player.pos.z, 56);
    const gateDist = Math.hypot(this.player.pos.x - GATE.x, this.player.pos.z - GATE.z);
    if (gateDist < 36) this.locationName = this.player.pos.z > GATE.z + 1 ? '正门外' : '校门内侧';
    else if (!near) { this.locationName = '校园道路'; return; }
    else this.locationName = near.building.short;
    if (!near) return;
    const reach = Math.max(CFG.DISCOVERY_DIST, near.building.extent * 0.36 + 4);
    if (near.distance < reach && !this.discovered.has(near.building.id)) {
      this.discovered.add(near.building.id);
      this.audio.pickup();
      if (this.clock - this.lastDiscoveryNotice > 0.85) {
        this.lastDiscoveryNotice = this.clock;
        this.hud.banner(`地标发现 · ${near.building.name}`, `${this.discovered.size} / ${CAMPUS.totalBuildings}`, 'cyan', 1100);
      }
    }
  }

  _updateThrusterTrail(dt) {
    const p = this.player;
    if (!p.boosting && p.overdrive <= 0 && p.speed < 10) return;
    this.trailTimer -= dt;
    if (this.trailTimer > 0) return;
    this.trailTimer = 0.02;
    const yaw = p.yaw;
    const backX = Math.sin(yaw), backZ = Math.cos(yaw);
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
    const hot = p.overdrive > 0;
    for (const side of [-1, 1]) {
      const x = p.pos.x + backX * 0.95 + rightX * side * 0.24;
      const y = p.pos.y - 1.0;
      const z = p.pos.z + backZ * 0.95 + rightZ * side * 0.24;
      this.fx.spawnParticle(x, y, z, -backX * 1.8 + (Math.random() - 0.5), 0.35 + Math.random() * 0.5, -backZ * 1.8 + (Math.random() - 0.5), {
        life: 0.34, size: 0.5, r: hot ? 0.45 : 0.75, g: hot ? 0.78 : 0.75, b: hot ? 1.0 : 0.72,
        gravity: -0.05, drag: 1.1, alpha: 0.42,
      });
    }
  }

  // 普通骑行时后轮扬起的尘土，给速度感
  // ---------------- 质感：空气浮尘 / 甩尾胎痕 ----------------
  _initMotes() {
    const n = 90;
    const positions = new Float32Array(n * 3);
    const vel = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      positions[i * 3] = START.x + (Math.random() - 0.5) * 40;
      positions[i * 3 + 1] = 0.4 + Math.random() * 6.4;
      positions[i * 3 + 2] = START.z + (Math.random() - 0.5) * 40;
      vel[i * 3] = (Math.random() - 0.5) * 0.55;
      vel[i * 3 + 1] = (Math.random() - 0.5) * 0.16;
      vel[i * 3 + 2] = (Math.random() - 0.5) * 0.55;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      map: getSoftDotTexture(), color: 0xfff0d2, size: 0.14, sizeAttenuation: true, transparent: true,
      opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    });
    const pts = new THREE.Points(geo, mat);
    pts.name = 'ambient-motes';
    pts.frustumCulled = false;
    this.scene.add(pts);
    this._motes = pts; this._motePos = positions; this._moteVel = vel; this._moteCount = n;
  }

  _updateMotes(dt) {
    if (!this._motes) return;
    const pos = this._motePos, vel = this._moteVel, n = this._moteCount;
    const cx = this.camera.position.x, cz = this.camera.position.z;
    for (let i = 0; i < n; i++) {
      let x = pos[i * 3] + vel[i * 3] * dt;
      let y = pos[i * 3 + 1] + vel[i * 3 + 1] * dt;
      let z = pos[i * 3 + 2] + vel[i * 3 + 2] * dt;
      if (x - cx > 20) x -= 40; else if (x - cx < -20) x += 40;
      if (z - cz > 20) z -= 40; else if (z - cz < -20) z += 40;
      if (y < 0.25) y = 6.6; else if (y > 6.8) y = 0.35;
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    }
    this._motes.geometry.attributes.position.needsUpdate = true;
    const dayN = Math.max(0, Math.min(1, Number(this.settings.daylight ?? 1)));
    const weather = this.settings.weather || 'clear';
    const target = (0.08 + 0.28 * dayN) * (weather === 'clear' ? 1 : 0.35);
    const mat = this._motes.material;
    mat.opacity = damp(mat.opacity, target, 2.2, dt);
  }

  _spawnSkid(x, z, yaw, strength) {
    if (!this._skidGeo) {
      this._skidGeo = new THREE.PlaneGeometry(0.15, 0.5);
      this._skidGeo.rotateX(-Math.PI / 2);
    }
    if (this._skids.length >= 120) {
      const old = this._skids.shift();
      this.scene.remove(old.mesh);
      old.mat.dispose();
    }
    const base = 0.34 * clamp(strength, 0.3, 1);
    const mat2 = new THREE.MeshBasicMaterial({
      color: 0x090b0b, transparent: true, opacity: base, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false,
    });
    const mesh = new THREE.Mesh(this._skidGeo, mat2);
    mesh.position.set(x, 0.165, z);
    mesh.rotation.y = yaw;
    this.scene.add(mesh);
    this._skids.push({ mesh, mat: mat2, age: 0, life: 11, base });
  }

  _updateSkids(dt) {
    for (let i = this._skids.length - 1; i >= 0; i--) {
      const sk = this._skids[i];
      sk.age += dt;
      const k = 1 - sk.age / sk.life;
      if (k <= 0) {
        this.scene.remove(sk.mesh);
        sk.mat.dispose();
        this._skids.splice(i, 1);
      } else {
        sk.mat.opacity = sk.base * Math.pow(k, 1.2);
      }
    }
  }

  _updateRideDust(dt) {
    const p = this.player;
    if (p.mode === 'foot') return;
    const sp = Math.abs(p.speed);
    const drifting = p.slip > 0.12 || (p.handbrake && sp > 2.5);
    if ((sp < 5 && !drifting) || ((p.boosting || p.overdrive > 0) && !drifting)) return;
    this.dustTimer -= dt;
    if (this.dustTimer > 0) return;
    this.dustTimer = drifting ? 0.03 : 0.055;
    const yaw = p.yaw;
    const backX = Math.sin(yaw), backZ = Math.cos(yaw);
    const amt = clamp(sp / 16, 0, 1);
    const count = drifting ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const rx = p.pos.x + backX * 0.85 + (Math.random() - 0.5) * 0.45;
      const rz = p.pos.z + backZ * 0.85 + (Math.random() - 0.5) * 0.45;
      this.fx.spawnParticle(
        rx, p.pos.y - 1.08, rz,
        backX * 0.8 + (Math.random() - 0.5) * 0.7,
        0.4 + Math.random() * 0.5,
        backZ * 0.8 + (Math.random() - 0.5) * 0.7,
        { life: 0.6, size: (drifting ? 0.5 : 0.34) + amt * 0.28, r: 0.72, g: 0.7, b: 0.66, alpha: (drifting ? 0.24 : 0.14) + amt * 0.12, gravity: 0.3, drag: 1.5 }
      );
    }
  }

  _musicIntensity() {
    if (this.extractionUnlocked) return 2;
    for (const h of this.hostiles.hostiles) {
      if (!h.aggro) continue;
      if (Math.hypot(h.pos.x - this.player.pos.x, h.pos.z - this.player.pos.z) < 55) return 1;
    }
    if (this.hostiles.dangerLevel > 0) return 1;
    return 0;
  }

  // ---------------- main tick ----------------
  tick(dt) {
    this.clock += dt;
    if (this.clock > 1e6) this.clock = 0;
    this._updateMotes(dt);
    const aimKey = this.settings.keys.aim || 'KeyV';
    const wantAim = this.state === 'playing'
      && this.input.isDown(aimKey)
      && this.reloadTimer <= 0
      && !(this.player.mode === 'foot' && this.player.footWeapon === 'knife');
    this._setAiming(wantAim);
    const breathKey = this.settings.keys.holdBreath || 'KeyC';
    const holding = wantAim && this.input.isDown(breathKey) && this.breath > 0.015;
    this.holdBreathActive = holding;
    if (holding) this.breath = Math.max(0, this.breath - dt / 3.2);
    else this.breath = Math.min(1, this.breath + dt / 4.8);
    if (holding && !this._wasHoldingBreath) {
      if (this.audio.breath) this.audio.breath(true);
    } else if (!holding && this._wasHoldingBreath) {
      if (this.audio.breath) this.audio.breath(false);
    }
    this._wasHoldingBreath = holding;
    if ((this.settings.weather || 'clear') === 'rain' && (this.state === 'playing' || this.state === 'tour')) {
      this._thunderTimer -= dt;
      if (this._thunderTimer <= 0) {
        this._thunderTimer = 9 + Math.random() * 10;
        if (this.audio.thunder) this.audio.thunder();
      }
    } else if ((this.settings.weather || 'clear') !== 'rain') {
      this._thunderTimer = 8 + Math.random() * 8;
    }
    this._updateScopeBreath();
    this._updateWeather(dt);
    this._updateBossPanel();
    this._updateTutorial(dt);
    this._applyViewVisibility();
    if (this.state === 'menu') {
      this._updateMenuCamera(dt);
      this._updateNodeVisuals();
      return;
    }
    if (this.state === 'failAnim') {
      this.failTimer -= dt;
      this.fx.update(dt * (this.settings.slowMo ? 0.35 : 1));
      const z = this.failKiller;
      if (z) {
        const ty = z.pos.y + 1.2 * z.scale;
        this.camera.lookAt(z.pos.x, ty, z.pos.z);
        this.currentFov = damp(this.currentFov, 48, 4.5, dt);
        if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
          this.camera.fov = this.currentFov;
          this.camera.updateProjectionMatrix();
        }
      }
      this._updateNodeVisuals();
      if (this.failTimer <= 0) this._enterFailed();
      return;
    }
    if (this.state === 'map') {
      this._updateMapCamera();
      return;
    }
    if (this.state === 'tour') {
      const p = this.player;
      p.update(dt, this.input, this.settings.keys, this.settings, this.run.upgrades);
      if (this.audio.setEngine) {
        if (p.mode === 'foot') this.audio.setEngine(0, 0, false, false);
        else this.audio.setEngine(clamp(Math.abs(p.speed) / CFG.BOOST, 0, 1), p.throttle, p.boosting, p.overdrive > 0);
      }
      this._updateCamera(dt);
      this._updateRideDust(dt);
      this._updateThrusterTrail(dt);
      this.fx.update(dt);
      return;
    }
    if (this.state !== 'playing') return;
    const hp = this.player.health;
    if (hp > 0 && hp < 32) {
      this._heartbeatTimer -= dt;
      if (this._heartbeatTimer <= 0) {
        const intensity = clamp(1 - hp / 32, 0.35, 1);
        this._heartbeatTimer = 0.92 - intensity * 0.36;
        if (this.audio.heartbeat) this.audio.heartbeat(intensity);
      }
    } else {
      this._heartbeatTimer = 0;
    }
    if (this.hitstop > 0) {
      this.hitstop -= dt;
      return;
    }

    const run = this.run;
    const p = this.player;
    const settings = this.settings;
    run.time += dt;
    if (run.time > 16) this.hud.fadeHint();
    if (run.comboTimer > 0) {
      run.comboTimer -= dt;
      if (run.comboTimer <= 0) run.combo = 0;
    }

    p.update(dt, this.input, settings.keys, settings, run.upgrades);
    if (this.audio.setEngine) {
      if (p.mode === 'foot') this.audio.setEngine(0, 0, false, false);
      else this.audio.setEngine(clamp(Math.abs(p.speed) / CFG.BOOST, 0, 1), p.throttle, p.boosting, p.overdrive > 0);
    }
    if (p.mode === 'foot') {
      if (p.speed > 0.6) {
        this._footstepTimer -= dt;
        if (this._footstepTimer <= 0) {
          this._footstepTimer = p.footSprinting ? 0.31 : 0.43;
          this.audio.footstep(p.footSprinting);
        }
      } else {
        this._footstepTimer = 0;
      }
    } else {
      this._footstepTimer = 0;
    }
    if (p.health < p.maxHealth && this.clock - p.lastHitAt > PLAYER_HEALTH.REGEN_DELAY) {
      const diff = this.difficultyDef || this._difficultyDef();
      const regenLv = run.upgrades.regen || 0;
      const regenCap = Math.min(p.maxHealth, (diff.regenCap ?? PLAYER_HEALTH.REGEN_CAP ?? p.maxHealth) + regenLv * 15);
      if (p.health < regenCap) {
        const regenRate = PLAYER_HEALTH.REGEN_RATE * (diff.regenMul ?? 1) * (1 + regenLv * 0.25);
        p.health = Math.min(regenCap, p.health + regenRate * dt);
      }
    }
    const bump = p.consumeBump ? p.consumeBump() : 0;
    if (bump > 0) {
      this.addShake(clamp(bump * 0.034, 0.06, 0.5));
      this.fx.impact(this._tmpV.set(p.pos.x, p.pos.y + 0.5, p.pos.z), 0xffb25c, null);
      if (this.audio.impact) this.audio.impact(clamp(bump / 14, 0.2, 1));
    }
    // 甩尾/手刹侧滑：轮胎摩擦声与尘土
    const skidding = (p.slip > 0.14 || (p.handbrake && Math.abs(p.speed) > 2.5)) && Math.abs(p.speed) > 3;
    if (skidding) {
      this.skidTimer -= dt;
      if (this.skidTimer <= 0 && this.audio.skid) {
        this.skidTimer = 0.14;
        this.audio.skid(clamp(p.slip * 1.6 + (p.handbrake ? 0.45 : 0.15), 0.15, 1));
      }
      // 甩尾/手刹刹车痕：后轮两侧留下逐渐淡出的黑色胎痕
      this._skidSpawnAcc += Math.abs(p.speed) * dt;
      if (this._skidSpawnAcc >= 0.28) {
        this._skidSpawnAcc = 0;
        const backX = Math.sin(p.yaw), backZ = Math.cos(p.yaw);
        const rightX = Math.cos(p.yaw), rightZ = -Math.sin(p.yaw);
        const strength = clamp(p.slip * 1.7 + (p.handbrake ? 0.55 : 0.2), 0.25, 1);
        for (const side of [-1, 1]) {
          this._spawnSkid(p.pos.x + backX * 0.7 + rightX * side * 0.13, p.pos.z + backZ * 0.7 + rightZ * side * 0.13, p.yaw, strength);
        }
      }
    } else {
      this.skidTimer = 0;
      this._skidSpawnAcc = 0;
    }
    this._updateSkids(dt);
    this._updateCamera(dt);
    this._updateAimMarker(dt);
    this._updateCampusIntro(dt);

    // 氮气槽：高速骑行充能
    const speed = Math.hypot(p.vel.x, p.vel.z);
    if (p.throttle > 0 && speed >= 10 && p.overdrive <= 0) {
      p.addStyle(CFG.STYLE_HIGH_SPEED * (1 + (run.upgrades.style || 0)) * dt);
    }

    if (p.boosting) {
      this.boostNoiseTimer -= dt;
      if (this.boostNoiseTimer <= 0) {
        this.boostNoiseTimer = 0.55;
        this.hostiles.emitNoise(p.pos, 30);
      }
    }

    this._updateWeapons(dt);
    this._updateInteractions(dt);
    if (this.state !== 'playing') return;
    this._updateExtractWindow(dt);
    if (this.state !== 'playing') return;

  this._updateDrops(dt);
  this._updateMissiles(dt);
  this.hostiles.update(dt, p, true);
  this._updateBikeRam(dt);
    if (this.state !== 'playing') return;

    this._updateDiscovery();
    this._updateThrusterTrail(dt);
    this._updateRideDust(dt);
    this._updateNodeVisuals();

    const intensity = this._musicIntensity();
    if (intensity !== this.musicIntensity) {
      this.musicIntensity = intensity;
      this.audio.setIntensity(intensity);
    }

    this.hud.update(dt, {
      player: p,
      camera: this.camera,
      nodes: this.nodes,
      gateUnlocked: this.extractionUnlocked,
      hostiles: this.hostiles.hostiles,
      score: run.score,
      time: run.time,
      heat: this.heat,
      speed,
      danger: this.hostiles.dangerLevel,
      prompt: this.currentPrompt,
      guide: this.introActive
        ? { kind: 'intro', x: GATE.x, z: GATE.z, name: '正门', short: '正门' }
        : this._nextTarget(),
      location: this.locationName,
      landmarkCount: this.discovered.size,
      ammo: this.mag,
      reserve: this.reserve,
      reserveMax: CFG.AMMO_MAX_RESERVE,
      drops: this.drops,
      magSize: CFG.MAG_SIZE,
  reloading: this.reloadTimer > 0,
  reloadTimer: this.reloadTimer,
  reloadTotal: this.reloadTotal || CFG.RELOAD_TIME,
  overheat: this.overheat,
  overheatTimer: this.overheatTimer,
  overheatTotal: CFG.OVERHEAT_LOCK,
  mode: p.mode || 'ride',
  footWeapon: p.footWeapon || 'rifle',
  bloom: this.bloom,
    });
    this.fx.update(dt);
  }

  // ---------------- UI ----------------
  startTutorialRun() {
    this._forceTutorial = true;
    this.startRun();
  }

  _showTutorialCoach() {
    const el = $('tutorial-coach');
    if (!el) return;
    this.tutorialStep = 0;
    this._tutorialSig = '';
    el.classList.remove('hidden');
    this._renderTutorial(0);
  }

  _hideTutorialCoach() {
    const el = $('tutorial-coach');
    if (el) el.classList.add('hidden');
  }

  _tutorialContent(step) {
    const key = (name, fallback) => this._formatKey(this.settings.keys[name] || fallback);
    const k = (name, fallback) => `<kbd>${key(name, fallback)}</kbd>`;
    const forward = key('forward', 'KeyW');
    const brake = key('back', 'KeyS');
    const handbrake = key('up', 'Space');
    const aim = key('aim', 'KeyV');
    const view = key('view', 'KeyF');
    const reload = key('reload', 'KeyR');
    const interact = key('interact', 'KeyE');
    if (step === 0) {
      return {
        keys: `${k('forward', 'KeyW')}<kbd>鼠标</kbd>`,
        title: `按住 ${forward} 前进，穿过校门`,
        desc: '沿地面箭头进入校园 · 鼠标控制方向 · 红方尚未发现你',
      };
    }
    if (step === 1) {
      return {
        keys: `<kbd>鼠标左键</kbd>${k('aim', 'KeyV')}${k('view', 'KeyF')}`,
        title: '对准红方佣兵，按住鼠标左键开火',
        desc: `按住 ${aim} 用瞄准镜 · ${view} 切换第一/第三人称 · ${reload} 换弹`,
      };
    }
    if (step === 2) {
      const nxt = this._nextTarget();
      const where = nxt && nxt.short ? nxt.short : '电源节点';
      return {
        keys: `${k('back', 'KeyS')}${k('up', 'Space')}${k('interact', 'KeyE')}`,
        title: `前往 ${where}，停稳后按住 ${interact} 启动`,
        desc: `按 ${brake} 刹车 / ${handbrake} 手刹把车速降到 5km/h 以下 · 按住 ${interact} 两秒`,
      };
    }
    const active = this._activeCount();
    if (this.extractionUnlocked) {
      return {
        keys: k('interact', 'KeyE'),
        title: `三处电源已上线 · 回正门停稳按住 ${interact} 撤离`,
        desc: '跟着箭头返回正门 · 撤离窗口开启后别停太久',
      };
    }
    const nxt = this._nextTarget();
    const nextName = nxt && nxt.short ? nxt.short : '剩余电源';
    return {
      keys: `<kbd>M</kbd>${k('interact', 'KeyE')}`,
      title: `还剩 ${Math.max(0, 3 - active)} 处 · 下一处 ${nextName}`,
      desc: `按 M 打开校园全图找位置 · 靠近 ${nextName} 后停稳按住 ${interact}`,
    };
  }

  _renderTutorial(step) {
    const c = this._tutorialContent(step);
    const title = $('tut-title');
    const desc = $('tut-desc');
    const keys = $('tut-keys');
    const stepEl = $('tut-step');
    if (title) title.textContent = c.title;
    if (desc) desc.textContent = c.desc;
    if (keys) keys.innerHTML = c.keys;
    if (stepEl) stepEl.textContent = `${String(step + 1).padStart(2, '0')} / 04`;
    const dots = $('tut-dots');
    if (dots) {
      for (let i = 0; i < dots.children.length; i++) {
        dots.children[i].classList.toggle('done', i < step);
        dots.children[i].classList.toggle('cur', i === step);
      }
    }
  }

  _finishTutorial(skipped = false, silent = false) {
    if (!this.tutorialActive) {
      this._hideTutorialCoach();
      return;
    }
    this.tutorialActive = false;
    this.settings.tutorialDone = true;
    this._saveSettings();
    this._hideTutorialCoach();
    if (!silent && this.hud) {
      if (skipped) this.hud.banner('已跳过新手引导', '可在主菜单点「新手引导」重新查看', 'cyan', 2400);
      else this.hud.banner('新手引导完成', '继续启动剩余电源，最后回正门撤离', 'gold', 2400);
    }
  }

  _updateTutorial(dt) {
    if (!this.tutorialActive) return;
    if (this.state === 'result' || this.state === 'failed' || this.state === 'failAnim') {
      this._finishTutorial(false, true);
      return;
    }
    if (this.state !== 'playing') return;
    if (this.input.consume('KeyK')) {
      this._finishTutorial(true);
      return;
    }
    let step = this.tutorialStep;
    if (step === 0 && !this.introActive) step = 1;
    else if (step === 1 && this.run.shots > 0) step = 2;
    else if (step === 2 && this._activeCount() >= 1) step = 3;
    this.tutorialStep = step;
    // 走过前三个基础步骤后即视为完成基础引导，避免中途退出后重复从头开始。
    if (step === 3 && !this.settings.tutorialDone) {
      this.settings.tutorialDone = true;
      this._saveSettings();
    }
    const nxt = step >= 2 ? this._nextTarget() : null;
    const sig = `${step}|${this._activeCount()}|${this.extractionUnlocked ? 1 : 0}|${nxt ? nxt.short : ''}`;
    if (sig !== this._tutorialSig) {
      this._tutorialSig = sig;
      this._renderTutorial(step);
    }
  }

  _setLobbyTab(name) {
    const tabs = Array.from(document.querySelectorAll('.lobby-tab'));
    if (!tabs.length) return;
    const wanted = tabs.some((tab) => tab.dataset.lobbyTab === name) ? name : 'about';
    for (const tab of tabs) {
      const active = tab.dataset.lobbyTab === wanted;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.tabIndex = active ? 0 : -1;
    }
    for (const panel of document.querySelectorAll('.lobby-tab-panel')) {
      const active = panel.id === `lobby-panel-${wanted}`;
      panel.classList.toggle('hidden', !active);
      if (active) panel.removeAttribute('hidden');
      else panel.setAttribute('hidden', '');
    }
  }

  _show(id) { const el = $(id); if (el) el.classList.remove('hidden'); }
  _hide(id) { const el = $(id); if (el) el.classList.add('hidden'); }
  _hideAllOverlays() {
    for (const id of ['start-screen', 'pause-screen', 'fail-screen', 'result-screen', 'howto-screen', 'keyguide-screen', 'settings-screen', 'upgrade-screen', 'fatal-screen', 'tacmap', 'tour-screen', 'splat-tour-screen']) {
      this._hide(id);
    }
  }

  openKeyGuide() {
    if (!this._isHidden('keyguide-screen')) return;
    if (this.state !== 'playing' && this.state !== 'paused') return;
    if (!this._isHidden('settings-screen') || !this._isHidden('howto-screen') || !this._isHidden('tacmap')) return;
    this._keyguideFromPlay = this.state === 'playing';
    if (this.state === 'playing') this.pause();
    this._hide('pause-screen');
    this._renderKeyguide();
    this._show('keyguide-screen');
    requestAnimationFrame(() => {
      const closeBtn = $('btn-keyguide-close');
      if (closeBtn) closeBtn.focus({ preventScroll: true });
    });
  }

  closeKeyGuide({ resume = false, viaEsc = false } = {}) {
    if (this._isHidden('keyguide-screen')) return;
    this._hide('keyguide-screen');
    const fromPlay = this._keyguideFromPlay;
    this._keyguideFromPlay = false;
    if (resume || (fromPlay && !viaEsc)) {
      if (this.state === 'paused') this.resume();
      return;
    }
    if (this.state === 'paused') {
      this._show('pause-screen');
      requestAnimationFrame(() => {
        const btn = $('btn-resume');
        if (btn) btn.focus({ preventScroll: true });
      });
    }
  }

  _renderKeyguide() {
    const grid = $('keyguide-grid');
    if (!grid) return;
    const key = (action) => this._formatKey(this.settings.keys[action]);
    const groups = [
      {
        title: '骑行', en: 'RIDE', items: [
          { keys: [key('forward')], label: '油门', note: '按住前进' },
          { keys: [key('back')], label: '刹车 / 倒车' },
      { keys: [key('left'), key('right')], label: '左右转向 / 步战横移' },
      { keys: [key('up')], label: '手刹' },
      { keys: [key('boost')], label: '冲刺', note: '消耗推进槽' },
      { keys: [key('dismount')], label: '下车 / 上车', note: '停稳后靠近摩托' },
        ],
      },
      {
        title: '火力', en: 'FIREPOWER', items: [
      { keys: ['鼠标左键'], label: '开火 / 挥刀', note: '按住连射 · 刀战单击' },
      { keys: [key('reload')], label: '换弹' },
      { keys: [key('knife')], label: '步战步枪 / 战术刀', note: '仅下车后' },
          { keys: [key('aim')], label: '3× 瞄准镜', note: '按住' },
          { keys: [key('holdBreath')], label: '屏息', note: '开镜时按住' },
          { keys: [key('missile')], label: '车载火箭' },
          { keys: [key('overdrive')], label: '氮气过载', note: '氮气槽满后' },
        ],
      },
      {
        title: '战术与界面', en: 'FIELD', items: [
          { keys: [key('interact')], label: '交互 / 启动 / 撤离', note: '停稳后按住' },
          { keys: [key('view')], label: '第一 / 第三人称' },
          { keys: ['M', 'Tab'], label: '校园全图' },
          { keys: ['H'], label: '键位速查', note: '本面板' },
          { keys: ['Esc'], label: '暂停 / 返回' },
        ],
      },
    ];
    grid.textContent = '';
    for (const group of groups) {
      const section = document.createElement('section');
      section.className = 'keyguide-group';
      const head = document.createElement('h3');
      const title = document.createElement('span');
      title.textContent = group.title;
      const en = document.createElement('small');
      en.textContent = group.en;
      head.append(title, en);
      section.appendChild(head);
      const rows = document.createElement('div');
      rows.className = 'keyguide-rows';
      for (const item of group.items) {
        const row = document.createElement('div');
        row.className = 'keyguide-row';
        const keysWrap = document.createElement('span');
        keysWrap.className = 'keyguide-keys';
        for (const k of item.keys) {
          const kbd = document.createElement('kbd');
          kbd.textContent = k;
          if (k.length > 2) kbd.classList.add('wide');
          keysWrap.appendChild(kbd);
        }
        const copy = document.createElement('span');
        copy.className = 'keyguide-copy';
        const label = document.createElement('b');
        label.textContent = item.label;
        copy.appendChild(label);
        if (item.note) {
          const note = document.createElement('small');
          note.textContent = item.note;
          copy.appendChild(note);
        }
        row.append(keysWrap, copy);
        rows.appendChild(row);
      }
      section.appendChild(rows);
      grid.appendChild(section);
    }
    const returnEl = $('keyguide-return');
    if (returnEl) {
      returnEl.textContent = this._keyguideFromPlay
        ? 'H / × 返回骑行 · Esc 暂停'
        : 'H / × / Esc 返回暂停菜单';
    }
  }

  _bindLobbyFX() {
    const start = $('start-screen');
    if (!start) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const panel = start.querySelector('.start-brief');
    let raf = 0, px = 0, py = 0;
    const paint = () => {
      raf = 0;
      const r = start.getBoundingClientRect();
      start.style.setProperty('--mx', `${(px - r.left).toFixed(1)}px`);
      start.style.setProperty('--my', `${(py - r.top).toFixed(1)}px`);
    };
    start.addEventListener('pointermove', (e) => {
      px = e.clientX; py = e.clientY;
      if (!raf) raf = requestAnimationFrame(paint);
      if (panel) {
        const r = panel.getBoundingClientRect();
        const inside = px >= r.left && px <= r.right && py >= r.top && py <= r.bottom;
        const nx = Math.max(-1, Math.min(1, ((px - r.left) / Math.max(1, r.width)) * 2 - 1));
        const ny = Math.max(-1, Math.min(1, ((py - r.top) / Math.max(1, r.height)) * 2 - 1));
        panel.style.setProperty('--panel-px', inside ? nx.toFixed(3) : '0');
        panel.style.setProperty('--panel-py', inside ? ny.toFixed(3) : '0');
      }
    });
    start.addEventListener('pointerleave', () => {
      start.style.setProperty('--mx', '50%');
      start.style.setProperty('--my', '38%');
      if (panel) {
        panel.style.setProperty('--panel-px', '0');
        panel.style.setProperty('--panel-py', '0');
      }
    });
    start.querySelectorAll('.start-actions .btn').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        const r = btn.getBoundingClientRect();
        const size = Math.max(r.width, r.height) * 1.45;
        const ripple = document.createElement('span');
        ripple.className = 'btn-ripple';
        ripple.style.width = `${size}px`;
        ripple.style.height = `${size}px`;
        ripple.style.left = `${e.clientX - r.left}px`;
        ripple.style.top = `${e.clientY - r.top}px`;
        btn.appendChild(ripple);
        const removeRipple = () => { if (ripple.isConnected) ripple.remove(); };
        ripple.addEventListener('animationend', removeRipple, { once: true });
        setTimeout(removeRipple, 700);
      });
    });
  }

  _bindUI() {
    const click = (id, fn) => {
      const el = $(id);
      if (el) el.addEventListener('click', (e) => {
        this.audio.ui();
        fn(e);
      });
    };
    const filmSteps = $('menu-film-steps');
    if (filmSteps) {
      filmSteps.innerHTML = '';
      MENU_SHOTS.forEach((shot, idx) => {
        const step = document.createElement('button');
        step.type = 'button';
        step.className = 'film-step';
        step.dataset.filmStep = String(idx);
        step.title = shot.label;
        step.setAttribute('aria-label', `镜头 ${idx + 1}：${shot.label}`);
        step.addEventListener('click', (e) => {
          e.stopPropagation();
          this.audio.ui();
          this._menuFilmSelect(idx);
        });
        filmSteps.appendChild(step);
      });
    }
    click('menu-film-prev', () => this._menuFilmJump(-1));
    click('menu-film-next', () => this._menuFilmJump(1));
    click('btn-start', () => this.startRun());
    const diffBtns = Array.from(document.querySelectorAll('#start-difficulty .sd-opt'));
    diffBtns.forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        this.audio.ui();
        this._setDifficulty(btn.dataset.difficulty);
      });
      btn.addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.code)) return;
        e.preventDefault();
        let next = idx;
        if (e.code === 'ArrowLeft' || e.code === 'ArrowUp') next = (idx - 1 + diffBtns.length) % diffBtns.length;
        else if (e.code === 'ArrowRight' || e.code === 'ArrowDown') next = (idx + 1) % diffBtns.length;
        else if (e.code === 'Home') next = 0;
        else next = diffBtns.length - 1;
        diffBtns[next].focus();
        this.audio.ui();
        this._setDifficulty(diffBtns[next].dataset.difficulty);
      });
    });
    this._syncDifficultyUI();
    click('btn-tutorial', () => this.startTutorialRun());
    click('btn-tour', () => this.startTour());
    click('btn-splat-tour', () => this.startSplatTour());
    click('splat-tour-exit', () => this.endSplatTour());
    const lobbyTabs = Array.from(document.querySelectorAll('.lobby-tab'));
    lobbyTabs.forEach((tab, idx) => {
      tab.addEventListener('click', (e) => {
        this.audio.ui();
        this._setLobbyTab(tab.dataset.lobbyTab);
        if (e.detail > 0) tab.blur();
      });
      tab.addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.code)) return;
        e.preventDefault();
        let next = idx;
        if (e.code === 'ArrowLeft') next = (idx - 1 + lobbyTabs.length) % lobbyTabs.length;
        else if (e.code === 'ArrowRight') next = (idx + 1) % lobbyTabs.length;
        else if (e.code === 'Home') next = 0;
        else next = lobbyTabs.length - 1;
        lobbyTabs[next].focus();
        lobbyTabs[next].click();
      });
    });
    const upgradeCards = $('upgrade-cards');
    if (upgradeCards) {
      upgradeCards.addEventListener('click', (e) => {
        const card = e.target && e.target.closest ? e.target.closest('[data-upgrade-index]') : null;
        if (!card) return;
        this._chooseUpgrade(Number(card.dataset.upgradeIndex));
      });
    }
    click('btn-howto', () => this._show('howto-screen'));
    click('btn-settings-start', () => this._openSettings());
    const tutSkip = $('tut-skip');
    if (tutSkip) tutSkip.addEventListener('click', () => {
      this.audio.ui();
      this._finishTutorial(true);
    });
    click('btn-resume', () => this.resume());
    click('btn-pause-keyguide', () => this.openKeyGuide());
    click('btn-keyguide-hud', () => this.openKeyGuide());
    click('btn-keyguide-close', () => this.closeKeyGuide());
    click('btn-keyguide-resume', () => this.closeKeyGuide({ resume: true }));
    click('btn-pause-map', () => this.openMap());
    click('btn-pause-settings', () => this._openSettings());
    click('btn-pause-restart', () => this.startRun());
    click('btn-pause-menu', () => this.enterMenu());
    click('btn-retry-checkpoint', () => this.retryFromCheckpoint());
    click('btn-retry-full', () => this.startRun());
    click('btn-again', () => this.startRun());
    click('btn-menu', () => this.enterMenu());
    click('btn-settings-close', () => this._closeSettings());
    click('tacmap-close', () => this.closeMap());
    click('tacmap-zoom-in', () => this._mapZoom(0.86));
    click('tacmap-zoom-out', () => this._mapZoom(1.16));
    click('tacmap-reset', () => {
      if (this.state !== 'map') return;
      this._resetMapView();
      this._updateMapCamera();
    });
    const miniPanel = $('minimap-panel');
    if (miniPanel) {
      miniPanel.addEventListener('click', () => {
        if (this.state !== 'playing' && this.state !== 'paused') return;
        this.audio.ui();
        this.openMap();
      });
      miniPanel.addEventListener('keydown', (e) => {
        if (e.code !== 'Enter' && e.code !== 'Space') return;
        if (this.state !== 'playing' && this.state !== 'paused') return;
        e.preventDefault();
        this.openMap();
      });
    }
    click('btn-settings-reset', () => {
      this.settings = deepCopy(SETTINGS_DEFAULT);
      this._saveSettings();
      this._syncSettingsUI();
      this._applyAudioSettings();
      this._applyDaylight();
      this._applyDifficulty();
      this._applyWeather();
    });
    click('btn-key-reset', () => {
      this.settings.keys = { ...KEYMAP_DEFAULT };
      this.keyListening = null;
      this._saveSettings();
      this._syncSettingsUI();
    });
    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => {
        this.audio.ui();
        this._hide(el.getAttribute('data-close'));
      });
    });

    const bindRange = (id, key, outId, fmt) => {
      const el = $(id), out = $(outId);
      if (!el) return;
      el.addEventListener('input', () => {
        this.settings[key] = parseFloat(el.value);
        if (out) out.textContent = fmt(this.settings[key]);
        this._saveSettings();
      });
    };
    bindRange('set-sensitivity', 'sensitivity', 'out-sensitivity', (v) => `${Number(v).toFixed(2)}×`);
    bindRange('set-fov', 'fov', 'out-fov', (v) => `${Math.round(v)}°`);
    bindRange('set-volume', 'volume', 'out-volume', (v) => `${Math.round(v * 100)}%`);
    bindRange('set-daylight', 'daylight', 'out-daylight', daylightLabel);
    const daylightEl = $('set-daylight');
    if (daylightEl) daylightEl.addEventListener('input', () => {
      this.settings.artPreset = 'custom';
      this._saveSettings();
      this._syncArtPresetUI();
      this._applyDaylight();
    });
    document.querySelectorAll('.art-preset').forEach((el) => {
      el.addEventListener('click', () => {
        this.audio.ui();
        this._setArtPreset(el.dataset.artPreset);
      });
    });
    const bindToggle = (id, key, cb) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('change', () => {
        this.settings[key] = el.checked;
        this._saveSettings();
        if (cb) cb(el.checked);
      });
    };
    bindToggle('set-invert-y', 'invertY');
    bindToggle('set-shake', 'cameraShake');
    bindToggle('set-slowmo', 'slowMo');
    bindToggle('set-mute', 'muted', (v) => this.audio.setMuted(v));
  const diffEl = $('set-difficulty');
  if (diffEl) diffEl.addEventListener('change', () => {
    this._setDifficulty(diffEl.value);
  });
    const weatherEl = $('set-weather');
    if (weatherEl) weatherEl.addEventListener('change', () => {
      this.settings.weather = weatherEl.value;
      this._saveSettings();
      this._applyWeather();
    });
    const vol = $('set-volume');
    if (vol) vol.addEventListener('input', () => { this.audio.setVolume(this.settings.volume); });
  }

  _bindGlobalKeys() {
    window.addEventListener('keydown', (e) => {
    if (this.keyListening) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.code === 'Escape') {
          this.keyListening = null;
          this._renderKeybindings();
          return;
        }
        const action = this.keyListening;
        const old = this.settings.keys[action];
        const code = e.code;
        if (code === 'Escape') return;
        for (const [other, val] of Object.entries(this.settings.keys)) {
          if (other !== action && val === code) this.settings.keys[other] = old;
        }
        this.settings.keys[action] = code;
        this.keyListening = null;
        this._saveSettings();
      this._renderKeybindings();
      this.audio.ui();
      return;
    }
    if (!this._isHidden('keyguide-screen')) {
      if (e.code === 'KeyH' || e.code === 'Escape') {
        e.preventDefault();
        if (e.repeat) return;
        this.audio.ui();
        this.closeKeyGuide({ viaEsc: e.code === 'Escape' });
        return;
      }
      return;
    }
    if (this.state === 'menu') {
      const modalOpen = !this._isHidden('settings-screen') || !this._isHidden('howto-screen');
      if (!modalOpen) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.code === 'KeyT') { e.preventDefault(); this.startTour(); return; }
        if (e.code === 'KeyH') { e.preventDefault(); this._show('howto-screen'); return; }
        if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
          e.preventDefault();
          this._menuFilmJump(e.code === 'BracketRight' ? 1 : -1);
          return;
        }
        const ae = document.activeElement;
        const tag = ae ? ae.tagName : '';
        const interactive = tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'A';
        if (!interactive && (e.code === 'Enter' || e.code === 'NumpadEnter')) {
          e.preventDefault();
          this.startRun();
        }
        return;
      }
      if (e.code !== 'Escape') return;
    }
    if (this.state === 'upgrade') {
      const digit = /^(?:Digit|Numpad)([123])$/.exec(e.code);
      if (digit) {
        e.preventDefault();
        this._chooseUpgrade(Number(digit[1]) - 1);
        return;
      }
      if (e.code === 'Escape') {
        e.preventDefault();
        return;
      }
      const cards = Array.from(document.querySelectorAll('#upgrade-cards .upgrade-card'));
      const current = cards.indexOf(document.activeElement);
      if (e.code === 'Tab') {
        e.preventDefault();
        if (!cards.length) return;
        let next = current < 0 ? (e.shiftKey ? cards.length - 1 : 0) : current + (e.shiftKey ? -1 : 1);
        next = (next + cards.length) % cards.length;
        cards[next].focus();
        return;
      }
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowUp' || e.code === 'ArrowDown') {
        e.preventDefault();
        if (!cards.length) return;
        const forward = e.code === 'ArrowRight' || e.code === 'ArrowDown';
        let next = current < 0 ? (forward ? 0 : cards.length - 1) : current + (forward ? 1 : -1);
        next = (next + cards.length) % cards.length;
        cards[next].focus();
        return;
      }
      if ((e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') && cards.length) {
        e.preventDefault();
        this._chooseUpgrade(current >= 0 ? current : 0);
        return;
      }
      return;
    }
    if (this.state === 'splatTour') {
        if (e.code === 'Escape') { e.preventDefault(); this.endSplatTour(); return; }
        if (e.code === 'Space') { e.preventDefault(); this._tourToggleAuto(); return; }
        if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
          e.preventDefault();
          this._tourSetDaylight(this.settings.daylight + (e.code === 'BracketRight' ? 0.05 : -0.05));
          return;
        }
        if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
          e.preventDefault();
          this._setArtPreset(e.code === 'Digit1' ? 'night' : e.code === 'Digit2' ? 'dusk' : 'noon');
          return;
        }
        return;
      }
    if (this.state === 'tour') {
        if (e.code === 'Escape') { e.preventDefault(); this.enterMenu(); return; }
        if (e.code === 'KeyH') {
          e.preventDefault();
          const el = $('tour-screen');
          if (el) el.classList.toggle('hidden');
          return;
        }
        if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
          e.preventDefault();
          this._tourSetDaylight(this.settings.daylight + (e.code === 'BracketRight' ? 0.05 : -0.05));
          return;
        }
    if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
      e.preventDefault();
      this._setArtPreset(e.code === 'Digit1' ? 'night' : e.code === 'Digit2' ? 'dusk' : 'noon');
      return;
    }
        return;
      }
      if (this.state === 'map') {
        if (e.code === 'Escape' || e.code === 'KeyM' || e.code === 'Tab') {
          e.preventDefault();
          this.closeMap();
          return;
        }
        if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowUp' || e.code === 'ArrowDown') {
          e.preventDefault();
          const step = 48;
          const dx = e.code === 'ArrowLeft' ? step : e.code === 'ArrowRight' ? -step : 0;
          const dy = e.code === 'ArrowUp' ? step : e.code === 'ArrowDown' ? -step : 0;
          this._mapPan(dx, dy);
          this._updateMapCamera();
          return;
        }
        if (e.code === 'Equal' || e.code === 'NumpadAdd') { this._mapZoom(0.88); return; }
        if (e.code === 'Minus' || e.code === 'NumpadSubtract') { this._mapZoom(1.14); return; }
        if (e.code === 'KeyR' || e.code === 'Digit0') {
          this._resetMapView();
          this._updateMapCamera();
          return;
        }
        return;
      }
      if (e.code === 'KeyH' && (this.state === 'playing' || this.state === 'paused')
        && this._isHidden('settings-screen') && this._isHidden('howto-screen') && this._isHidden('tacmap')) {
        e.preventDefault();
        if (e.repeat) return;
        this.audio.ui();
        this.openKeyGuide();
        return;
      }
      if ((e.code === 'KeyM' || e.code === 'Tab') && (this.state === 'playing' || this.state === 'paused')) {
        if (this._isHidden('settings-screen') && this._isHidden('howto-screen')) {
          e.preventDefault();
          this.openMap();
          return;
        }
      }
      if (e.code === 'Escape') {
        if (!this._isHidden('settings-screen')) {
          e.preventDefault();
          this._closeSettings();
          return;
        }
        if (!this._isHidden('howto-screen')) {
          e.preventDefault();
          this._hide('howto-screen');
          return;
        }
        if (this.state === 'playing') {
          this.pause();
        }
      }
    }, true);
  }

  _isHidden(id) {
    const el = $(id);
    return !el || el.classList.contains('hidden');
  }

  _openSettings() {
    this.keyListening = null;
    this._syncSettingsUI();
    this._show('settings-screen');
  }

  _closeSettings() {
    this.keyListening = null;
    this._renderKeybindings();
    this._hide('settings-screen');
  }

  _formatKey(code) {
    return friendlyKey(code);
  }

  _renderKeybindings() {
    const grid = $('keybind-grid');
    if (!grid) return;
    grid.textContent = '';
    for (const action of Object.keys(KEY_LABELS)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key-btn';
      if (this.keyListening === action) btn.classList.add('listening');
      const label = document.createElement('span');
      label.textContent = KEY_LABELS[action];
      const key = document.createElement('b');
      key.textContent = this.keyListening === action ? '按新键…' : this._formatKey(this.settings.keys[action]);
      btn.append(label, key);
      btn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.ui();
        this.keyListening = action;
        this._renderKeybindings();
      });
      grid.appendChild(btn);
    }
  }

  _syncSettingsUI() {
    const s = this.settings;
    const sens = $('set-sensitivity'); if (sens) sens.value = String(s.sensitivity);
    const fov = $('set-fov'); if (fov) fov.value = String(s.fov);
    const vol = $('set-volume'); if (vol) vol.value = String(s.volume);
    const outSens = $('out-sensitivity'); if (outSens) outSens.textContent = `${Number(s.sensitivity).toFixed(2)}×`;
    const outFov = $('out-fov'); if (outFov) outFov.textContent = `${Math.round(s.fov)}°`;
    const outVol = $('out-volume'); if (outVol) outVol.textContent = `${Math.round(s.volume * 100)}%`;
    const diffEl = $('set-difficulty'); if (diffEl) diffEl.value = s.difficulty || 'veteran';
    const weatherEl = $('set-weather'); if (weatherEl) weatherEl.value = s.weather || 'clear';
    const setChecked = (id, key) => { const el = $(id); if (el) el.checked = !!s[key]; };
    setChecked('set-invert-y', 'invertY');
    const daylight = $('set-daylight'); if (daylight) daylight.value = String(s.daylight);
    const outDaylight = $('out-daylight'); if (outDaylight) outDaylight.textContent = daylightLabel(s.daylight);
    setChecked('set-shake', 'cameraShake');
    setChecked('set-slowmo', 'slowMo');
    setChecked('set-mute', 'muted');
    this._syncArtPresetUI();
    this._renderKeybindings();
    this._syncDifficultyUI();
  }
}
