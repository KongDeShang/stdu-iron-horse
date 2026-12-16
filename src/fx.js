// 低开销光效：粒子池、曳光、光斑、爆炸环
import { getGlowTexture } from './textures.js';

const MAX_PARTICLES = 1100;

export class FX {
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    this.time = 0;

    this._initParticles();
    this._initTracers();
    this._initGlows();
    this._initRings();
    this._initFlashes();
    this._initLights();
  }

  // 十字星枪口焰贴图：中心亮核 + 四道尖刺（比圆形光斑更像真实枪焰）
  _makeStarTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const cx = 64, cy = 64;
    g.clearRect(0, 0, 128, 128);
    const core = g.createRadialGradient(cx, cy, 0, cx, cy, 26);
    core.addColorStop(0, 'rgba(255,255,255,1)');
    core.addColorStop(0.5, 'rgba(255,230,170,0.85)');
    core.addColorStop(1, 'rgba(255,160,60,0)');
    g.fillStyle = core;
    g.fillRect(0, 0, 128, 128);
    const spike = (ang, len, w) => {
      g.save();
      g.translate(cx, cy);
      g.rotate(ang);
      const lg = g.createLinearGradient(0, 0, len, 0);
      lg.addColorStop(0, 'rgba(255,245,220,0.95)');
      lg.addColorStop(1, 'rgba(255,150,40,0)');
      g.fillStyle = lg;
      g.beginPath();
      g.moveTo(0, -w);
      g.lineTo(len, 0);
      g.lineTo(0, w);
      g.closePath();
      g.fill();
      g.restore();
    };
    for (let i = 0; i < 4; i++) spike(i * Math.PI / 2, 62, 7);
    for (let i = 0; i < 4; i++) spike(i * Math.PI / 2 + Math.PI / 4, 30, 4);
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  _initFlashes() {
    const map = this._makeStarTexture();
    this.flashPool = [];
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.SpriteMaterial({
        map, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      this.flashPool.push({ sprite, life: 0, maxLife: 0.06, size: 1 });
    }
    this.flashCursor = 0;
  }

  _initLights() {
    this.lightPool = [];
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xffa050, 0, 18, 2);
      light.visible = false;
      this.scene.add(light);
      this.lightPool.push({ light, life: 0, maxLife: 0.2, peak: 0 });
    }
    this.lightCursor = 0;
  }

  _initParticles() {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(MAX_PARTICLES * 3);
    const colors = new Float32Array(MAX_PARTICLES * 4);
    const sizes = new Float32Array(MAX_PARTICLES);
    for (let i = 0; i < MAX_PARTICLES; i++) pos[i * 3 + 1] = -9999;
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: getGlowTexture() } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute float aSize;
        attribute vec4 aColor;
        varying vec4 vColor;
        void main() {
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * (420.0 / max(0.1, -mv.z)), 1.0, 110.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform sampler2D map;
        varying vec4 vColor;
        void main() {
          vec4 t = texture2D(map, gl_PointCoord);
          gl_FragColor = vec4(vColor.rgb * t.rgb, vColor.a * t.a);
        }
      `,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 8;
    this.scene.add(points);
    this.particleGeo = geo;
    this.particlePos = pos;
    this.particleColors = colors;
    this.particleSizes = sizes;
    this.particles = [];
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1, size: 0.5, r: 1, g: 1, b: 1, gravity: 0, drag: 0, alpha: 1,
      });
    }
    this.particleCursor = 0;
  }

  _initTracers() {
    this.tracerGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 5, 1, true);
    this.tracerPool = [];
    for (let i = 0; i < 28; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
        depthWrite: false, toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.tracerGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.tracerPool.push({ mesh, life: 0, maxLife: 0.08 });
    }
    this.tracerCursor = 0;
  }

  _initGlows() {
    this.glowPool = [];
    for (let i = 0; i < 26; i++) {
      const mat = new THREE.SpriteMaterial({
        map: getGlowTexture(), color: 0xffffff, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.scale.set(1, 1, 1);
      this.scene.add(sprite);
      this.glowPool.push({ sprite, life: 0, maxLife: 0.1, from: 0.4, to: 2.2, alpha: 1 });
    }
    this.glowCursor = 0;
  }

  _initRings() {
    this.ringGeo = new THREE.RingGeometry(0.78, 1.0, 40);
    this.ringPool = [];
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.ringGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.ringPool.push({ mesh, life: 0, maxLife: 0.35, from: 0.4, to: 4, alpha: 0.8 });
    }
    this.ringCursor = 0;
  }

  spawnParticle(x, y, z, vx, vy, vz, opts = {}) {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.life = opts.life ?? 0.4;
    p.maxLife = p.life;
    p.size = opts.size ?? 0.35;
    p.r = opts.r ?? 1; p.g = opts.g ?? 0.7; p.b = opts.b ?? 0.3;
    p.alpha = opts.alpha ?? 1;
    p.gravity = opts.gravity ?? 0;
    p.drag = opts.drag ?? 0.6;
  }

  burst(pos, count, color, speed = 6, opts = {}) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const b = Math.random() * Math.PI - Math.PI / 2;
      const s = speed * (0.35 + Math.random() * 0.85);
      this.spawnParticle(
        pos.x, pos.y, pos.z,
        Math.cos(a) * Math.cos(b) * s,
        Math.sin(b) * s + (opts.up || 0),
        Math.sin(a) * Math.cos(b) * s,
        {
          life: (opts.life ?? 0.5) * (0.5 + Math.random() * 0.8),
          size: (opts.size ?? 0.3) * (0.65 + Math.random() * 0.7),
          r: color.r, g: color.g, b: color.b,
          gravity: opts.gravity ?? -5,
          drag: opts.drag ?? 0.8,
          alpha: opts.alpha ?? 1,
        }
      );
    }
  }

  spark(pos, color, count = 8, speed = 6) {
    this.burst(pos, count, color, speed, { life: 0.4, size: 0.22, gravity: -8, up: 1.5 });
  }

  tracer(start, end, color = 0xffb25c, width = 1) {
    const t = this.tracerPool[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % this.tracerPool.length;
    const dx = end.x - start.x, dy = end.y - start.y, dz = end.z - start.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.15) return;
    const mesh = t.mesh;
    mesh.position.set((start.x + end.x) / 2, (start.y + end.y) / 2, (start.z + end.z) / 2);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / len, dy / len, dz / len));
    mesh.scale.set(width, len, width);
    mesh.material.color.setHex(color);
    mesh.material.opacity = 1;
    mesh.visible = true;
    t.life = 0.075;
    t.maxLife = 0.075;
  }

  glow(pos, color = 0xffb25c, fromScale = 0.5, toScale = 2.5, life = 0.12, alpha = 1) {
    const g = this.glowPool[this.glowCursor];
    this.glowCursor = (this.glowCursor + 1) % this.glowPool.length;
    g.sprite.position.copy(pos);
    g.sprite.material.color.setHex(color);
    g.sprite.material.opacity = alpha;
    g.sprite.scale.set(fromScale, fromScale, 1);
    g.sprite.visible = true;
    g.life = life;
    g.maxLife = life;
    g.from = fromScale;
    g.to = toScale;
    g.alpha = alpha;
  }

  ring(pos, color = 0xffb25c, from = 0.4, to = 6, life = 0.35, alpha = 0.85) {
    const r = this.ringPool[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.ringPool.length;
    r.mesh.position.copy(pos);
    r.mesh.quaternion.copy(this.camera.quaternion);
    r.mesh.material.color.setHex(color);
    r.mesh.material.opacity = alpha;
    r.mesh.scale.set(from, from, from);
    r.mesh.visible = true;
    r.life = life;
    r.maxLife = life;
    r.from = from;
    r.to = to;
    r.alpha = alpha;
  }

  muzzle(pos, color = 0xffa347) {
    this.glow(pos, color, 0.35, 1.15, 0.07, 0.9);
    this.burst(pos, 2, { r: 1, g: 0.7, b: 0.35 }, 3.2, { life: 0.15, size: 0.14, gravity: -2 });
    // 十字星枪焰：每次随机旋转、随机大小，60ms 内收缩消失
    const f = this.flashPool[this.flashCursor];
    this.flashCursor = (this.flashCursor + 1) % this.flashPool.length;
    f.sprite.position.copy(pos);
    f.sprite.material.color.setHex(color);
    f.sprite.material.rotation = Math.random() * Math.PI;
    f.size = 0.9 + Math.random() * 0.5;
    f.sprite.scale.set(f.size, f.size, 1);
    f.sprite.material.opacity = 1;
    f.sprite.visible = true;
    f.life = f.maxLife = 0.055 + Math.random() * 0.02;
  }

  // 地面冲击波：水平放置、快速扩张后淡出的环（爆炸/落地用）
  groundRing(pos, color = 0xffb060, from = 0.6, to = 9, life = 0.45, alpha = 0.75) {
    const r = this.ringPool[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.ringPool.length;
    r.mesh.position.set(pos.x, Math.max(0.06, pos.y - 0.6), pos.z);
    r.mesh.quaternion.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
    r.mesh.material.color.setHex(color);
    r.mesh.material.opacity = alpha;
    r.mesh.scale.set(from, from, from);
    r.mesh.visible = true;
    r.life = r.maxLife = life;
    r.from = from;
    r.to = to;
    r.alpha = alpha;
  }

  // 瞬时点光：枪口 / 爆炸时照亮周围墙面与地面
  lightFlash(pos, color = 0xffa050, intensity = 6, life = 0.18) {
    const l = this.lightPool[this.lightCursor];
    this.lightCursor = (this.lightCursor + 1) % this.lightPool.length;
    l.light.position.copy(pos);
    l.light.color.setHex(color);
    l.light.intensity = intensity;
    l.light.visible = true;
    l.life = l.maxLife = life;
    l.peak = intensity;
  }

  impact(pos, color = 0xffb25c, surface = null) {
    this.glow(pos, color, 0.25, 0.85, 0.1, 0.85);
    this.spark(pos, color, 6, 5);
    if (surface) this.burst(pos, 3, { r: 0.6, g: 0.67, b: 0.72 }, 1.4, { life: 0.35, size: 0.28, gravity: -1.5, alpha: 0.5 });
    // 命中点小尘团：短寿命灰色软粒子，避免只有火花没有"打进去"的感觉
    this.burst(pos, 2, { r: 0.45, g: 0.45, b: 0.45 }, 0.9, { life: 0.3, size: 0.3, gravity: 0.4, drag: 2.2, alpha: 0.28 });
  }

  explosion(pos, radius = 5, color = 0xff9a3c) {
    this.glow(pos, color, radius * 0.35, radius * 1.1, 0.22, 1);
    this.glow(pos, 0xfff2d0, radius * 0.2, radius * 0.6, 0.1, 1);
    this.ring(pos, color, 0.6, radius * 0.85, 0.32, 0.8);
    this.groundRing(pos, 0xffc070, 0.8, radius * 1.6, 0.5, 0.7);
    this.lightFlash(pos, 0xffa050, 14, 0.28);
    this.burst(pos, 26, { r: 1, g: 0.58, b: 0.22 }, 12, { life: 0.55, size: 0.42, gravity: -7 });
    this.burst(pos, 10, { r: 0.8, g: 0.8, b: 0.85 }, 7, { life: 0.4, size: 0.4, gravity: -2, alpha: 0.6 });
    // 火团：向上翻滚的橙红大粒子
    this.burst(pos, 14, { r: 1, g: 0.45, b: 0.12 }, 4.5, { life: 0.7, size: 0.9, gravity: 2.5, up: 2.5, drag: 1.6, alpha: 0.55 });
    // 烟柱：深灰、慢速上升、寿命长
    this.burst(pos, 18, { r: 0.18, g: 0.17, b: 0.16 }, 2.2, { life: 1.6, size: 1.3, gravity: 1.2, up: 2.8, drag: 1.4, alpha: 0.42 });
    // 碎屑：深色小块、强重力、落地弹跳
    this.burst(pos, 16, { r: 0.12, g: 0.11, b: 0.1 }, 9, { life: 0.9, size: 0.16, gravity: -14, up: 5, drag: 0.5, alpha: 0.95 });
  }

  update(dt) {
    this.time += dt;
    // particles
    let any = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (p.active) {
        any = true;
        p.life -= dt;
        if (p.life <= 0) {
          p.active = false;
          this.particleSizes[i] = 0;
          this.particleColors[i * 4 + 3] = 0;
        } else {
          const damp = Math.exp(-p.drag * dt);
          p.vx *= damp; p.vz *= damp;
          p.vy = p.vy * damp + p.gravity * dt;
          p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          if (p.y < 0.05) { p.y = 0.05; p.vy *= -0.25; p.vx *= 0.7; p.vz *= 0.7; }
          const k = Math.max(0, p.life / p.maxLife);
          this.particlePos[i * 3] = p.x;
          this.particlePos[i * 3 + 1] = p.y;
          this.particlePos[i * 3 + 2] = p.z;
          this.particleColors[i * 4] = p.r;
          this.particleColors[i * 4 + 1] = p.g;
          this.particleColors[i * 4 + 2] = p.b;
          this.particleColors[i * 4 + 3] = p.alpha * k;
          this.particleSizes[i] = p.size * (0.4 + 0.6 * k);
        }
      }
    }
    this.particleGeo.attributes.position.needsUpdate = true;
    this.particleGeo.attributes.aColor.needsUpdate = true;
    this.particleGeo.attributes.aSize.needsUpdate = true;

    for (const t of this.tracerPool) {
      if (t.life > 0) {
        t.life -= dt;
        t.mesh.material.opacity = Math.max(0, t.life / t.maxLife);
        if (t.life <= 0) t.mesh.visible = false;
      }
    }
    for (const g of this.glowPool) {
      if (g.life > 0) {
        g.life -= dt;
        const k = Math.max(0, g.life / g.maxLife);
        const s = g.to + (g.from - g.to) * k;
        g.sprite.scale.set(s, s, 1);
        g.sprite.material.opacity = g.alpha * k;
        if (g.life <= 0) g.sprite.visible = false;
      }
    }
    for (const r of this.ringPool) {
      if (r.life > 0) {
        r.life -= dt;
        const k = Math.max(0, r.life / r.maxLife);
        const s = r.from + (r.to - r.from) * (1 - k);
        r.mesh.scale.set(s, s, s);
        r.mesh.material.opacity = r.alpha * k;
        if (r.life <= 0) r.mesh.visible = false;
      }
    }
    for (const f of this.flashPool) {
      if (f.life > 0) {
        f.life -= dt;
        const k = Math.max(0, f.life / f.maxLife);
        const s = f.size * (0.55 + 0.45 * k);
        f.sprite.scale.set(s, s, 1);
        f.sprite.material.opacity = k;
        if (f.life <= 0) f.sprite.visible = false;
      }
    }
    for (const l of this.lightPool) {
      if (l.life > 0) {
        l.life -= dt;
        const k = Math.max(0, l.life / l.maxLife);
        l.light.intensity = l.peak * k * k;
        if (l.life <= 0) l.light.visible = false;
      }
    }
  }
}
