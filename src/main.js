// 启动入口：铁大铁骑。使用 STDU V3 写实校园模型（campus-v3.js）作为游戏世界。
import { FX } from './fx.js';
import { AudioEngine } from './audio.js';
import { Input } from './input.js';
import { HUD } from './hud.js';
import { Game } from './game.js';
import { createCampusV3 } from './campus-v3.js';
import { createSplatWorld } from './splat-world.js';
import { getGlowTexture } from './textures.js';
import { setTreeColliders, hasLineOfSight } from './map.js';
import { loadCombatAssets } from './assets.js';
import { Environment } from './environment.js';

const $ = (id) => document.getElementById(id);
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setBoot(progress, message) {
  const bar = $('boot-progress');
  const status = $('boot-status');
  if (bar) bar.style.width = `${Math.max(0, Math.min(100, progress))}%`;
  if (status && message) status.textContent = message;
}

function detectHardwareGL() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
    try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch (e) { /* ignore */ }
    return !/swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch (err) {
    return false;
  }
}

function showFatal(error) {
  console.error(error);
  window.__GAME_FATAL__ = error && error.message ? error.message : String(error || '未知错误');
  const boot = $('boot');
  if (boot) { boot.classList.add('is-done'); boot.classList.add('hidden'); }
  const screen = $('fatal-screen');
  const msg = $('fatal-message');
  if (msg) msg.textContent = `启动时出现错误：${window.__GAME_FATAL__}`;
  if (screen) screen.classList.remove('hidden');
}

function addNightAtmosphere(scene) {
  // 星空与月亮：夜间抬头更有层次。
  const count = 360;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(0.08 + Math.random() * 0.92);
    const r = 1500;
    positions[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
    positions[i * 3 + 1] = Math.cos(phi) * r;
    positions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const stars = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xbcd6ff, size: 2.6, sizeAttenuation: true, transparent: true,
    opacity: 0.72, depthWrite: false, fog: false, toneMapped: false,
  }));
  stars.name = 'game-stars';
  stars.frustumCulled = false;
  scene.add(stars);

  const moonMat = new THREE.SpriteMaterial({
    map: getGlowTexture(), color: 0xc7d8ff, transparent: true, opacity: 0.78,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
  });
  const moon = new THREE.Sprite(moonMat);
  moon.name = 'game-moon';
  moon.position.set(560, 640, -980);
  moon.scale.set(150, 150, 1);
  scene.add(moon);
}

async function boot() {
  const params = new URLSearchParams(window.location.search);
  const testMode = params.has('test');
  const splatParam = params.get('splat');
  const splatRide = splatParam === 'ride';
  // V1.19 融合版：3DGS 默认只负责实景航拍（全图 / 大厅「实景航拍」游览 / 小地图），
  // 骑行玩法保持 V3 清晰网格与原有碰撞/昼夜；?splat=ride 可切换为全 3DGS 实景骑行（实验）。
  const wantSplat = splatRide || splatParam === '1' || (splatParam !== '0' && !testMode && detectHardwareGL());
  const skyCanvas = $('sky-backdrop');
  const skyCtx = skyCanvas ? skyCanvas.getContext('2d') : null;
  const onBackground = (bg) => {
    if (!skyCtx || !bg) return;
    try { skyCtx.clearRect(0, 0, 512, 512); skyCtx.drawImage(bg, 0, 0, 512, 512); } catch (err) { /* ignore */ }
  };

  setBoot(8, '正在载入 V3 写实校园模型…');
  await nextFrame();

  const canvas = $('scene');
  let app;
  try {
    app = await createCampusV3({
      canvas,
      transparent: false,
      onBackground,
      onProgress: (p, msg) => setBoot(8 + p * 58, msg),
    });
  } catch (err) {
    showFatal(err);
    return;
  }
  window.__CAMPUS_APP__ = app;
  const renderer = app.renderer;
  const scene = app.scene;
  addNightAtmosphere(scene);
  setTreeColliders(app.treeColliders);
  console.info('[campus] V3 scene ready · tree colliders', app.treeColliders.length);

  // V1.20：3DGS 实景航拍层。默认不阻塞开局——先以 V3 清晰世界进入大厅，再在后台异步载入
  // 3DGS（全图 / 实景航拍游览使用）；只有 ?splat=ride 全实景骑行才需要开局前同步等待。
  let splatWorld = null;
  let splatLoading = false;
  if (wantSplat && splatRide) {
    setBoot(68, '正在载入 3DGS 高斯泼溅实景校园…');
    await nextFrame();
    try {
      splatWorld = await createSplatWorld({
        canvas: $('splat-canvas'),
        tintEl: $('splat-tint'),
        onProgress: (p, msg) => setBoot(68 + p * 22, msg),
      });
      splatWorld.markReady();
    } catch (err) {
      console.warn('[splat] 3DGS 实景载入失败，回退 V3 场景', err);
      splatWorld = null;
    }
  }
  window.__SPLAT__ = splatWorld;

  // 游戏使用自己的第三人称相机与近裁剪面。
  const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.18, 4000);
  camera.position.set(300, 78, 260);
  camera.lookAt(0, 22, 0);

  const engineBase = splatWorld ? 93 : 72;
  setBoot(engineBase, '正在发动 IRON HORSE 引擎…');
  await nextFrame();

  let assets;
  try {
    assets = await loadCombatAssets((progress, message) => {
      setBoot(engineBase + 4 + progress * (97 - engineBase - 4), message);
    });
  } catch (err) {
    showFatal(err);
    return;
  }
  setBoot(97, '正在启动战斗系统…');

  const fx = new FX(scene, camera);
  const audio = new AudioEngine();
  const input = new Input(canvas);
  const hud = new HUD();

  let game;
  try {
    game = new Game({ scene, renderer, camera, world: app, input, hud, fx, audio, assets, testMode, splatWorld, splatRide });
  } catch (err) {
    showFatal(err);
    return;
  }
  window.__GAME__ = game;
  window.__GAME_READY__ = true;
  // 全局环境反射：金属 / 车漆 / 玻璃有东西可反射。日照变化时由 game._applyDaylight 刷新。
  try {
    game.environment = new Environment(renderer, scene);
    game.environment.update(game.settings.daylight, true);
  } catch (err) {
    console.warn('环境反射初始化失败', err);
  }
  if (!splatWorld) {
    const stBtn = $('btn-splat-tour');
    if (stBtn) {
      // 后台会载入 3DGS 时，入口先占位显示「载入中」，避免载入完成后入口行宽度跳动；不可用时才隐藏
      if (wantSplat && !splatRide) stBtn.classList.add('is-loading');
      else stBtn.classList.add('hidden');
    }
  }

  game.enterMenu();
  setBoot(100, '链路就绪');
  await sleep(180);
  const bootEl = $('boot');
  if (bootEl) {
    bootEl.classList.add('is-done');
    // 淡出结束后强制隐藏，避免后台/无动画环境下启动层继续遮挡大厅。
    setTimeout(() => bootEl.classList.add('hidden'), 520);
  }

  if (params.has('autostart')) {
    // 测试/自动演示模式：不要求指针锁定，仍可用键鼠事件操作。
    input.testMode = true;
    game.testMode = true;
    game.input.testMode = true;
    game.startRun();
  }

  function startSplatLayer() {
    if (!wantSplat || splatRide || splatWorld || splatLoading) return;
    splatLoading = true;
    window.__SPLAT_LOADING__ = true;
    createSplatWorld({
      canvas: $('splat-canvas'),
      tintEl: $('splat-tint'),
      onProgress: (p, msg) => { window.__SPLAT_PROGRESS__ = { p, msg }; },
    }).then((sw) => {
      splatLoading = false;
      window.__SPLAT_LOADING__ = false;
      sw.markReady();
      splatWorld = sw;
      window.__SPLAT__ = sw;
      { const b = $('btn-splat-tour'); if (b) b.classList.remove('is-loading'); }
      if (game && game.attachSplatWorld) game.attachSplatWorld(sw);
      else { const b = $('btn-splat-tour'); if (b) b.classList.remove('hidden'); }
      console.info('[splat] 3DGS aerial layer ready');
    }).catch((err) => {
      splatLoading = false;
      window.__SPLAT_LOADING__ = false;
      console.warn('[splat] 3DGS 实景载入失败，全图/游览回退 V3 场景', err);
      { const b = $('btn-splat-tour'); if (b) { b.classList.remove('is-loading'); b.classList.add('hidden'); } }
    });
  }
  // 大厅出现后再在后台载入 3DGS，避免阻塞开局（约 3 秒后大厅「实景航拍」按钮自动就绪）
  if (wantSplat && !splatRide) {
    const kick = () => startSplatLayer();
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(kick, { timeout: 600 });
    else setTimeout(kick, 60);
  }

  window.addEventListener('resize', () => {
    const w = window.innerWidth, h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(w, h, false);
  });

  let last = performance.now();
  let fpsAcc = 0, fpsFrames = 0;
  game.fps = 0;
  function loop(now) {
    const rawDt = (now - last) / 1000;
    last = now;
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    try {
      game.tick(dt);
      if (splatWorld) {
        if (game.state === 'splatTour') {
          splatWorld.updateTour(dt, game.settings.daylight);
          if (game.updateTourLabels) game.updateTourLabels();
        } else if (game.isSplatViewActive()) {
          // 全 3DGS 实景骑行模式下 Three 动态层永远叠在高斯画布之上：被建筑挡住视线的敌人先隐藏。
          if (game.state === 'playing' && game.splatRide && game.hostiles) {
            const eye = camera.position;
            for (const h of game.hostiles.hostiles) {
              if (h.state === 'dead') continue;
              const vis = hasLineOfSight(eye.x, eye.y, eye.z, h.pos.x, h.pos.y + 1.05 * h.scale, h.pos.z);
              if (h.root.visible !== vis) h.root.visible = vis;
            }
          }
          splatWorld.sync(camera, game.settings.daylight);
        }
      }
      renderer.render(scene, camera);
    } catch (err) {
      // 运行期错误不打断游戏循环，但把错误暴露在控制台与调试对象上。
      console.error(err);
      window.__GAME_LAST_ERROR__ = String((err && err.stack) || err);
      if (game.state === 'playing') game.pause('运行期异常，已暂停。请查看控制台。');
    }
    fpsAcc += rawDt;
    fpsFrames++;
    if (fpsAcc >= 0.5) {
      game.fps = Math.round(fpsFrames / fpsAcc);
      fpsAcc = 0; fpsFrames = 0;
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

boot().catch((err) => showFatal(err));
