// 接触阴影：贴在地面上的柔光暗斑，替代昂贵的实时阴影，让人物/车辆“落地”。
// 返回一个平放在 XZ 平面的 Mesh；调用方把它挂到主体的 root 下，并把 y 设到地面高度。
import { getShadowTexture } from './textures.js';

const NIGHT_OPACITY = 0.28;   // 夜间环境光弱，阴影本身也不该太黑
const DAY_OPACITY = 0.62;

const geo = new THREE.PlaneGeometry(1, 1);
geo.rotateX(-Math.PI / 2);

export function makeContactShadow(width, depth, strength = 1) {
  const mat = new THREE.MeshBasicMaterial({
    map: getShadowTexture(),
    color: 0x000000,
    transparent: true,
    opacity: DAY_OPACITY * strength,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.set(width, 1, depth);
  mesh.renderOrder = 1;
  mesh.userData.strength = strength;
  mesh.userData.isContactShadow = true;
  return mesh;
}

// daylight: 0 夜晚 … 1 白天
export function setShadowDaylight(mesh, daylight) {
  if (!mesh || !mesh.userData.isContactShadow) return;
  const t = Math.max(0, Math.min(1, daylight));
  mesh.material.opacity = (NIGHT_OPACITY + (DAY_OPACITY - NIGHT_OPACITY) * t) * mesh.userData.strength;
}
