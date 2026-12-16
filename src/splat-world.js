// 3DGS 实景世界层（V1.15）
// 复用 SuperSplat / PlayCanvas gsplat 渲染管线（vendor/supersplat-viewer.js，MIT）在独立画布上绘制
// 300 万高斯点校园实景；Three.js 画布保持透明，只叠加载具 / 佣兵 / 特效等动态对象。
// 坐标：V3 游戏世界（x 东、y 上、z 南）→ 3DGS 查看器世界（对角 9.85° 旋转 + 1.005 缩放 + 平移，
// 由 V3 建筑轮廓与 3DGS 屋顶掩膜匹配得到），与 V3 碰撞 / 导航 / 标记保持对齐。
import { main as startViewer } from '../vendor/supersplat-viewer.js';

const DEG = Math.PI / 180;
// 以建筑轮廓掩膜匹配得到的精确对齐参数：V3 世界 → 3DGS 查看器世界（纯旋转 + 等比缩放 + 平移）
const ALIGN = {
  alpha: 9.85 * DEG,
  scale: 1.005,
  cV3: { x: -10.0, z: -20.0 },
  cView: { x: 500.0, z: 238.0 },
};
const CA = Math.cos(ALIGN.alpha);
const SA = Math.sin(ALIGN.alpha);
const DEFAULT_GROUND_Y = -14.0;

const SPLAT_SETTINGS = {
  version: 2,
  tonemapping: 'none',
  highPrecisionRendering: false,
  background: { color: [0, 0, 0] },
  postEffectSettings: {
    sharpness: { enabled: false, amount: 0 },
    bloom: { enabled: false, intensity: 1, blurLevel: 2 },
    grading: { enabled: false, brightness: 1, contrast: 1, saturation: 1, tint: [1, 1, 1] },
    vignette: { enabled: false, intensity: 0.5, inner: 0.3, outer: 0.75, curvature: 1 },
    fringing: { enabled: false, intensity: 0.5 },
  },
  animTracks: [],
  cameras: [],
  annotations: [],
  startMode: 'default',
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function quatFromBasis(r, u, b) {
  // 旋转矩阵列向量：本地 X=right，Y=up，Z=back（-forward）
  const m00 = r[0], m10 = r[1], m20 = r[2];
  const m01 = u[0], m11 = u[1], m21 = u[2];
  const m02 = b[0], m12 = b[1], m22 = b[2];
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = 0.25 * s; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  return [x, y, z, w];
}

// V3 世界点 → 3DGS 查看器世界点（K 为当前位置的地面高度，使 V3 y=0 落在实景地面上）
function mapPos(x, y, z, K, out) {
  const dx = x - ALIGN.cV3.x;
  const dz = z - ALIGN.cV3.z;
  out[0] = ALIGN.cView.x + ALIGN.scale * (CA * dx - SA * dz);
  out[1] = y + K;
  out[2] = ALIGN.cView.z + ALIGN.scale * (SA * dx + CA * dz);
  return out;
}

// V3 方向向量 → 查看器世界方向向量（线性部分）
function mapDir(x, y, z, out) {
  out[0] = ALIGN.scale * (CA * x - SA * z);
  out[1] = y;
  out[2] = ALIGN.scale * (SA * x + CA * z);
  return out;
}

export async function createSplatWorld({ canvas, tintEl = null, onProgress = () => {}, groundUrl = './assets/v3gs/ground.json', contentUrl = './assets/v3gs/scene.sog' }) {
  let ground = null;
  try {
    const res = await fetch(groundUrl, { cache: 'no-cache' });
    if (res.ok) ground = await res.json();
  } catch (err) { /* 地面高度表缺失时退回默认平地偏移 */ }

  const sampleGround = (x, z) => {
    if (!ground || !ground.values) return DEFAULT_GROUND_Y;
    const fx = (x - ground.x0) / ground.step;
    const fz = (z - ground.z0) / ground.step;
    const cols = ground.cols - 1, rows = ground.rows - 1;
    if (fx < 0 || fz < 0 || fx >= cols || fz >= rows) return ground.default ?? DEFAULT_GROUND_Y;
    const ix = Math.floor(fx), iz = Math.floor(fz);
    const tx = fx - ix, tz = fz - iz;
    const v = ground.values;
    const a = v[iz * cols + ix] ?? DEFAULT_GROUND_Y;
    const b = v[iz * cols + ix + 1] ?? a;
    const c = v[(iz + 1) * cols + ix] ?? a;
    const d = v[(iz + 1) * cols + ix + 1] ?? c;
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  };

  onProgress(0.08, '正在连接 3DGS 实景渲染器…');
  const viewer = await startViewer(canvas, SPLAT_SETTINGS, {
    contentUrl,
    renderer: 'webgl',
    embed: true,
    noui: true,
    noanim: true,
    aa: true,
  });
  const g = viewer.global;
  const state = g.state;

  // 等待全部高斯点加载并完成第一帧可渲染准备
  await new Promise((resolve, reject) => {
    const started = performance.now();
    const iv = setInterval(() => {
      if (state.readyToRender) { clearInterval(iv); resolve(); return; }
      const p = clamp((state.progress || 0) / 100, 0, 1);
      onProgress(0.12 + p * 0.82, `正在载入 3DGS 实景校园… ${Math.round(p * 100)}%`);
      if (performance.now() - started > 45000) { clearInterval(iv); reject(new Error('3DGS 实景加载超时')); }
    }, 120);
  });
  onProgress(0.97, '正在校准 3DGS 实景视角…');

  const cam = g.camera;
  const cc = cam.camera;
  cc.clearColor.r = 0; cc.clearColor.g = 0; cc.clearColor.b = 0; cc.clearColor.a = 0;
  cc.horizontalFov = false;
  cc.nearClip = 0.15;
  cc.farClip = 5000;
  g.app.renderNextFrame = true;

  // 复用临时数组，避免每帧分配
  const posV = [0, 0, 0];
  const fwdV = [0, 0, 0];
  const upV = [0, 0, 0];
  const rV = [0, 0, 0];
  const uV = [0, 0, 0];
  const bV = [0, 0, 0];
  const last = { x: 1e9, y: 1e9, z: 1e9, qx: 0, qy: 0, qz: 0, qw: 0, fov: 0, k: 0 };
  let hold = 90; // 初始与相机跳变后强制连续渲染，等待 gsplat 完成 LOD/排序
  let firstSync = true;
  let lastDaylight = -1;

  const norm3 = (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    a[0] /= l; a[1] /= l; a[2] /= l;
    return a;
  };
  const cross3 = (a, b, out) => {
    out[0] = a[1] * b[2] - a[2] * b[1];
    out[1] = a[2] * b[0] - a[0] * b[2];
    out[2] = a[0] * b[1] - a[1] * b[0];
    return out;
  };

  function sync(cameraThree, daylight = 1) {
    if (!cameraThree) return;
    cameraThree.updateMatrixWorld();
    const e = cameraThree.matrixWorld.elements;
    const px = e[12], py = e[13], pz = e[14];
    // Three 相机本地 -Z 为前方，+Y 为上，+X 为右
    const fx = -e[8], fy = -e[9], fz = -e[10];
    const ux = e[4], uy = e[5], uz = e[6];
    const K = sampleGround(px, pz);
    mapPos(px, py, pz, K, posV);
    mapDir(fx, fy, fz, fwdV);
    mapDir(ux, uy, uz, upV);
    norm3(fwdV);
    norm3(upV);
    cross3(fwdV, upV, rV);
    norm3(rV);
    cross3(rV, fwdV, uV);
    norm3(uV);
    bV[0] = -fwdV[0]; bV[1] = -fwdV[1]; bV[2] = -fwdV[2];
    const q = quatFromBasis(rV, uV, bV);
    const fov = cameraThree.fov;
    const moved = firstSync
      || Math.abs(posV[0] - last.x) > 0.004 || Math.abs(posV[1] - last.y) > 0.004 || Math.abs(posV[2] - last.z) > 0.004
      || Math.abs(q[0] - last.qx) > 1e-5 || Math.abs(q[1] - last.qy) > 1e-5 || Math.abs(q[2] - last.qz) > 1e-5 || Math.abs(q[3] - last.qw) > 1e-5
      || Math.abs(fov - last.fov) > 0.02;
    if (moved) {
      cam.setPosition(posV[0], posV[1], posV[2]);
      cam.setRotation(q[0], q[1], q[2], q[3]);
      if (Math.abs(fov - last.fov) > 0.02) {
        cc.fov = fov;
        cc.horizontalFov = false;
      }
      const jump = firstSync || Math.hypot(posV[0] - last.x, posV[2] - last.z) > 12 || Math.abs(fov - last.fov) > 12;
      hold = Math.max(hold, jump ? 70 : 14);
      last.x = posV[0]; last.y = posV[1]; last.z = posV[2];
      last.qx = q[0]; last.qy = q[1]; last.qz = q[2]; last.qw = q[3];
      last.fov = fov;
      firstSync = false;
    }
    if (Math.abs(daylight - lastDaylight) > 0.004) {
      lastDaylight = daylight;
      applyDaylight(daylight);
    }
    if (moved || hold > 0) {
      if (hold > 0) hold--;
      g.app.renderNextFrame = true;
    }
  }

  function applyDaylight(t) {
    t = clamp(Number(t) || 0, 0, 1);
    let bright, sat, sepia, overlay;
    if (t >= 0.5) {
      // 白天 → 黄昏：压暗并加暖色
      const k = (t - 0.5) * 2; // 0=黄昏, 1=白天
      bright = 0.74 + 0.32 * k;
      sat = 0.88 + 0.16 * k;
      sepia = 0.20 * (1 - k);
      overlay = k < 0.999 ? `rgba(255, 138, 66, ${(0.17 * (1 - k)).toFixed(3)})` : 'rgba(0, 0, 0, 0)';
    } else {
      // 黄昏 → 夜晚：冷色压暗
      const k = t * 2; // 0=夜, 1=黄昏
      bright = 0.33 + 0.41 * k;
      sat = 0.48 + 0.40 * k;
      sepia = 0.04 * k;
      overlay = `rgba(8, 22, 62, ${(0.16 + 0.34 * (1 - k)).toFixed(3)})`;
    }
    if (canvas && canvas.style) {
      canvas.style.filter = `url(#splat-sharpen) brightness(${bright.toFixed(3)}) saturate(${sat.toFixed(3)}) sepia(${sepia.toFixed(3)})`;
    }
    if (tintEl && tintEl.style) tintEl.style.background = overlay;
  }

  // ---- 实景航拍游览相机（围绕 V3 世界目标点的轨道相机，直接映射到查看器世界） ----
  const TOUR_SPOTS = [
    { id: 'overview', name: '校园全景', target: [-20, 6, -10], yaw: 0.80, pitch: 0.74, dist: 380 },
    { id: 'west', name: '西操场', target: [-415, 2, -43], yaw: 0.85, pitch: 0.62, dist: 175 },
    { id: 'lib', name: '图书馆', target: [-187, 4, 20], yaw: 0.55, pitch: 0.66, dist: 165 },
    { id: 'canteen', name: '学二食堂', target: [281, 2, -18], yaw: 0.65, pitch: 0.64, dist: 165 },
    { id: 'gate', name: '正门', target: [-167, 4, 217], yaw: 0.12, pitch: 0.56, dist: 190 },
    { id: 'teach', name: '教学楼群', target: [-120, 4, -70], yaw: -0.35, pitch: 0.68, dist: 235 },
  ];
  const tour = {
    active: false, target: [-20, 6, -10], yaw: 0.80, pitch: 0.74, dist: 380, fov: 54,
    spot: 'overview', auto: true, autoTimer: 0, autoIndex: 0, idle: 0,
    dragging: false, transition: null,
  };
  const tPos = [0, 0, 0], tFwd = [0, 0, 0], tUp = [0, 1, 0], tR = [0, 0, 0], tU = [0, 0, 0], tB = [0, 0, 0];
  const tPt = [0, 0, 0];
  let lastTourCam = null;

  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  function startTour(opts = {}) {
    tour.active = true;
    const base = TOUR_SPOTS[0];
    tour.target = base.target.slice();
    tour.yaw = base.yaw; tour.pitch = base.pitch; tour.dist = base.dist;
    tour.spot = 'overview'; tour.auto = true; tour.autoTimer = 0; tour.autoIndex = 0; tour.idle = 0;
    tour.dragging = false; tour.transition = null;
    if (Number.isFinite(opts.fov)) tour.fov = opts.fov;
    if (Array.isArray(opts.target)) tour.target = opts.target.slice();
    if (Number.isFinite(opts.yaw)) tour.yaw = opts.yaw;
    if (Number.isFinite(opts.pitch)) tour.pitch = opts.pitch;
    if (Number.isFinite(opts.dist)) tour.dist = opts.dist;
    firstSync = true;
    hold = Math.max(hold, 100);
    if (canvas && canvas.classList) canvas.classList.add('is-ready');
    g.app.renderNextFrame = true;
  }
  function stopTour() { tour.active = false; tour.dragging = false; tour.transition = null; }
  function tourSetDragging(on) { tour.dragging = !!on; tour.idle = 0; if (on) tour.transition = null; }
  function tourSetAuto(on) { tour.auto = !!on; tour.autoTimer = 0; tour.idle = 0; return tour.auto; }

  function tourGoTo(which, dur = 1.7) {
    const spot = typeof which === 'number' ? TOUR_SPOTS[which] : TOUR_SPOTS.find((sp) => sp.id === which);
    if (!spot) return false;
    tour.spot = spot.id;
    tour.autoIndex = Math.max(0, TOUR_SPOTS.indexOf(spot));
    tour.autoTimer = 0;
    tour.idle = 0;
    if (tour.target.length === 3 && Math.abs(tour.target[0] - spot.target[0]) < 0.01
      && Math.abs(tour.target[2] - spot.target[2]) < 0.01 && Math.abs(tour.yaw - spot.yaw) < 0.002) {
      return true;
    }
    tour.transition = {
      elapsed: 0, dur,
      from: { target: tour.target.slice(), yaw: tour.yaw, pitch: tour.pitch, dist: tour.dist },
      to: { target: spot.target.slice(), yaw: spot.yaw, pitch: spot.pitch, dist: spot.dist },
    };
    hold = Math.max(hold, 80);
    return true;
  }

  function tourOrbit(dx, dy) {
    tour.transition = null;
    tour.yaw -= dx * 0.0046;
    tour.pitch = clamp(tour.pitch + dy * 0.0034, 0.20, 1.30);
    tour.idle = 0; tour.autoTimer = -5;
    hold = Math.max(hold, 30);
  }
  function tourPan(dx, dy) {
    tour.transition = null;
    const k = tour.dist * 0.00105;
    const sinY = Math.sin(tour.yaw), cosY = Math.cos(tour.yaw);
    const rx = cosY, rz = -sinY;
    const fx = -sinY, fz = -cosY;
    tour.target[0] = clamp(tour.target[0] - dx * k * rx + dy * k * fx, -470, 440);
    tour.target[2] = clamp(tour.target[2] - dx * k * rz + dy * k * fz, -265, 245);
    tour.idle = 0; tour.autoTimer = -5;
    hold = Math.max(hold, 30);
  }
  function tourZoom(deltaY) {
    tour.transition = null;
    tour.dist = clamp(tour.dist * (deltaY < 0 ? 0.90 : 1.11), 85, 760);
    tour.idle = 0; tour.autoTimer = -5;
    hold = Math.max(hold, 30);
  }

  function updateTour(dt, daylight = 1) {
    if (!tour.active) return;
    if (tour.transition) {
      const tr = tour.transition;
      tr.elapsed += dt;
      const k = clamp(tr.elapsed / tr.dur, 0, 1);
      const e = easeInOutCubic(k);
      let dyaw = tr.to.yaw - tr.from.yaw;
      dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
      tour.target[0] = tr.from.target[0] + (tr.to.target[0] - tr.from.target[0]) * e;
      tour.target[1] = tr.from.target[1] + (tr.to.target[1] - tr.from.target[1]) * e;
      tour.target[2] = tr.from.target[2] + (tr.to.target[2] - tr.from.target[2]) * e;
      tour.yaw = tr.from.yaw + dyaw * e;
      tour.pitch = tr.from.pitch + (tr.to.pitch - tr.from.pitch) * e;
      tour.dist = tr.from.dist + (tr.to.dist - tr.from.dist) * e;
      if (k >= 1) tour.transition = null;
    } else if (!tour.dragging) {
      tour.idle += dt;
      if (tour.auto) {
        tour.autoTimer += dt;
        if (tour.autoTimer > 9) {
          tour.autoTimer = 0;
          tour.autoIndex = (tour.autoIndex + 1) % TOUR_SPOTS.length;
          tourGoTo(tour.autoIndex, 2.6);
        }
      } else if (tour.idle > 5) {
        tour.yaw += dt * 0.018;
      }
    }
    const cp = Math.cos(tour.pitch), sp = Math.sin(tour.pitch);
    const ex = tour.target[0] + tour.dist * cp * Math.sin(tour.yaw);
    const ey = tour.target[1] + tour.dist * sp;
    const ez = tour.target[2] + tour.dist * cp * Math.cos(tour.yaw);
    const K = sampleGround(tour.target[0], tour.target[2]);
    mapPos(ex, ey, ez, K, tPos);
    tFwd[0] = tour.target[0] - ex; tFwd[1] = tour.target[1] - ey; tFwd[2] = tour.target[2] - ez;
    mapDir(tFwd[0], tFwd[1], tFwd[2], tFwd);
    mapDir(0, 1, 0, tUp);
    norm3(tFwd); norm3(tUp);
    cross3(tFwd, tUp, tR); norm3(tR);
    cross3(tR, tFwd, tU); norm3(tU);
    tB[0] = -tFwd[0]; tB[1] = -tFwd[1]; tB[2] = -tFwd[2];
    const q = quatFromBasis(tR, tU, tB);
    cam.setPosition(tPos[0], tPos[1], tPos[2]);
    cam.setRotation(q[0], q[1], q[2], q[3]);
    if (Math.abs(cc.fov - tour.fov) > 0.02) { cc.fov = tour.fov; cc.horizontalFov = false; }
    if (Math.abs(daylight - lastDaylight) > 0.004) { lastDaylight = daylight; applyDaylight(daylight); }
    const vw = (typeof window !== 'undefined' && window.innerWidth) || 1440;
    const vh = (typeof window !== 'undefined' && window.innerHeight) || 900;
    lastTourCam = {
      pos: tPos.slice(), r: tR.slice(), u: tU.slice(), f: tFwd.slice(),
      fov: tour.fov, aspect: vw / Math.max(1, vh), width: vw, height: vh, K,
    };
    g.app.renderNextFrame = true;
    firstSync = false;
  }

  // 把 V3 世界坐标点按当前游览相机投影到屏幕 CSS 像素，用于景点标签定位
  function projectTourPoint(x, y, z) {
    if (!lastTourCam) return null;
    mapPos(x, y, z, lastTourCam.K, tPt);
    const rx = tPt[0] - lastTourCam.pos[0], ry = tPt[1] - lastTourCam.pos[1], rz = tPt[2] - lastTourCam.pos[2];
    const xc = rx * lastTourCam.r[0] + ry * lastTourCam.r[1] + rz * lastTourCam.r[2];
    const yc = rx * lastTourCam.u[0] + ry * lastTourCam.u[1] + rz * lastTourCam.u[2];
    const zc = rx * lastTourCam.f[0] + ry * lastTourCam.f[1] + rz * lastTourCam.f[2];
    if (zc <= 1) return null;
    const tanV = Math.tan((lastTourCam.fov * DEG) / 2);
    const nx = (xc / zc) / (tanV * lastTourCam.aspect);
    const ny = (yc / zc) / tanV;
    if (Math.abs(nx) > 1.08 || Math.abs(ny) > 1.08) return null;
    return {
      x: (nx * 0.5 + 0.5) * lastTourCam.width,
      y: (0.5 - ny * 0.5) * lastTourCam.height,
      depth: zc,
    };
  }

  return {
    viewer,
    ready: true,
    sync,
    applyDaylight,
    startTour, stopTour, updateTour, tourOrbit, tourPan, tourZoom,
    tourGoTo, tourSetAuto, tourSetDragging, projectTourPoint,
    getTourSpots: () => TOUR_SPOTS.map((sp) => ({ id: sp.id, name: sp.name })),
    getTour: () => ({ active: tour.active, target: tour.target.slice(), yaw: tour.yaw, pitch: tour.pitch, dist: tour.dist, fov: tour.fov, spot: tour.spot, auto: tour.auto, transitioning: !!tour.transition }),
    sampleGround,
    setVisible(flag) { canvas.style.display = flag ? 'block' : 'none'; },
    markReady() { if (canvas && canvas.classList) canvas.classList.add('is-ready'); },
    getCamera: () => cam,
    getApp: () => g.app,
  };
}
