// 环境反射：用程序化天空生成 PMREM 环境贴图，让金属 / 车漆 / 玻璃有东西可反射。
// 不依赖外部 HDR 文件；日照变化时按阈值重新生成（拖动滑杆不会每帧重建）。
const SKY = {
  zenith: [0x1a2438, 0x4a4a6e, 0x5f93c4],   // 夜 · 黄昏 · 白天
  horizon: [0x0c1620, 0xe09a62, 0xc9dde6],
  ground: [0x0a0f12, 0x3a3230, 0x6b6a5e],
  sunColor: [0x8fa6d8, 0xffb070, 0xfff2dc],
  sunPower: [0.6, 2.6, 3.2],
};

const vertexShader = `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const fragmentShader = `
  uniform vec3 zenith;
  uniform vec3 horizon;
  uniform vec3 ground;
  uniform vec3 sunColor;
  uniform vec3 sunDir;
  uniform float sunPower;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col;
    if (h >= 0.0) {
      col = mix(horizon, zenith, pow(clamp(h, 0.0, 1.0), 0.55));
    } else {
      col = mix(horizon, ground, clamp(-h * 3.0, 0.0, 1.0));
    }
    float s = max(dot(d, normalize(sunDir)), 0.0);
    col += sunColor * pow(s, 180.0) * sunPower;      // 太阳盘
    col += sunColor * pow(s, 8.0) * sunPower * 0.12; // 太阳周围的光晕
    gl_FragColor = vec4(col, 1.0);
  }
`;

function mix3(stops, t, out) {
  const a = new THREE.Color(stops[0]);
  const b = new THREE.Color(stops[1]);
  const c = new THREE.Color(stops[2]);
  if (t < 0.5) return out.copy(a).lerp(b, t * 2);
  return out.copy(b).lerp(c, (t - 0.5) * 2);
}

export class Environment {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileCubemapShader();
    this.skyScene = new THREE.Scene();
    this.uniforms = {
      zenith: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      ground: { value: new THREE.Color() },
      sunColor: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(-0.52, 0.8, 0.6).normalize() },
      sunPower: { value: 3.2 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.skyScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), mat));
    this.texture = null;
    this.lastT = -1;
  }

  // daylight: 0 夜 … 1 白天；force 为 true 时无视阈值强制重建
  update(daylight, force = false) {
    const t = Math.max(0, Math.min(1, Number(daylight) || 0));
    if (!force && this.texture && Math.abs(t - this.lastT) < 0.08) return;
    this.lastT = t;
    mix3(SKY.zenith, t, this.uniforms.zenith.value);
    mix3(SKY.horizon, t, this.uniforms.horizon.value);
    mix3(SKY.ground, t, this.uniforms.ground.value);
    mix3(SKY.sunColor, t, this.uniforms.sunColor.value);
    this.uniforms.sunPower.value = t < 0.5
      ? SKY.sunPower[0] + (SKY.sunPower[1] - SKY.sunPower[0]) * t * 2
      : SKY.sunPower[1] + (SKY.sunPower[2] - SKY.sunPower[1]) * (t - 0.5) * 2;
    // 太阳高度跟随场景太阳：黄昏压低
    const sunY = t < 0.5 ? 800 - (800 - 240) * t * 2 : 240 + (800 - 240) * (t - 0.5) * 2;
    this.uniforms.sunDir.value.set(-520, sunY, 600).normalize();

    const next = this.pmrem.fromScene(this.skyScene, 0, 0.1, 100).texture;
    const old = this.texture;
    this.texture = next;
    this.scene.environment = next;
    if (old) old.dispose();
  }

  dispose() {
    if (this.texture) this.texture.dispose();
    this.pmrem.dispose();
  }
}
