// 战斗角色与武器资源：现代战术士兵（BAMEN Military Soldier, CC BY 4.0）+ M4A1（Firewarden, CC BY 4.0）
// 动画剪辑来自 Quaternius Universal Animation Library（CC0），由 cktang88/3d-fps 整理。
const MODEL_SOLDIER = 'assets/models/soldier.glb';
const MODEL_GUN = 'assets/models/m4a1.glb';
const MODEL_HANDS = 'assets/models/tactical_hands.glb';
// Tactical Gloved FPS Hands：Summer Engine / Ern aren，CC0；见 assets/models/NOTICE-tactical-hands.txt

function loadGltf(loader, url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, (err) => reject(new Error(`模型加载失败：${url} (${err && err.message ? err.message : err})`)));
  });
}

function prepareSkinned(root) {
  root.traverse((o) => {
    if (o.isSkinnedMesh) {
      o.frustumCulled = false;
    }
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  return root;
}

const PLAYER_PALETTE = {
  Soldier_Clothes: 0x1c222c,
  Soldier_Fabric: 0x5a2118,
  Soldier_Armor: 0x252c35,
  Soldier_Iron: 0x49545f,
  Soldier_Metal: 0x8b98a2,
  Soldier_Elements: 0x0c1016,
  Soldier_Glass: 0x06131c,
  Soldier_Shoes: 0x0a0c0f,
  Soldier_Boots: 0x0a0c0f,
};

const ENEMY_PALETTE = {
  Soldier_Clothes: 0x4a1612,
  Soldier_Fabric: 0x7c2c16,
  Soldier_Armor: 0x2d1513,
  Soldier_Iron: 0x4b2a27,
  Soldier_Metal: 0x7c4a43,
  Soldier_Elements: 0x160c0b,
  Soldier_Glass: 0x1d0907,
  Soldier_Shoes: 0x100909,
  Soldier_Boots: 0x100909,
};

function paint(root, palette, glassEmissive, emissiveIntensity) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (Array.isArray(o.material)) o.material.forEach((m) => paintMaterial(m, palette, glassEmissive, emissiveIntensity));
    else paintMaterial(o.material, palette, glassEmissive, emissiveIntensity);
  });
}

function paintMaterial(m, palette, glassEmissive, emissiveIntensity) {
  if (!m) return;
  const hex = palette[m.name];
  if (hex !== undefined && m.color) m.color.setHex(hex);
  if (m.name === 'Soldier_Glass' && m.emissive) {
    m.emissive.setHex(glassEmissive);
    m.emissiveIntensity = emissiveIntensity;
  }
  m.needsUpdate = true;
}

// 敌方模板：用同款战术士兵，但把材质调成红方配色并克隆材质，避免和玩家共享。
function makeEnemyTemplate(source) {
  const clone = THREE.SkeletonUtils.clone(source);
  const cache = new Map();
  const cloneMat = (mat) => {
    if (!mat) return mat;
    if (cache.has(mat.uuid)) return cache.get(mat.uuid);
    const m = mat.clone();
    cache.set(mat.uuid, m);
    return m;
  };
  clone.traverse((o) => {
    if (!o.isMesh) return;
    if (Array.isArray(o.material)) o.material = o.material.map(cloneMat);
    else o.material = cloneMat(o.material);
  });
  paint(clone, ENEMY_PALETTE, 0xff3b23, 0.8);
  return prepareSkinned(clone);
}

function makePlayerTemplate(source) {
  paint(source, PLAYER_PALETTE, 0x49d6f2, 0.55);
  return prepareSkinned(source);
}

export async function loadCombatAssets(onProgress = null) {
  if (!THREE.GLTFLoader) throw new Error('GLTFLoader 未加载：请确认 vendor/three-examples/GLTFLoader.js 在 main.js 之前加载');
  if (!THREE.SkeletonUtils) throw new Error('SkeletonUtils 未加载：请确认 vendor/three-examples/SkeletonUtils.js 在 main.js 之前加载');
  const loader = new THREE.GLTFLoader();
  if (onProgress) onProgress(0.05, '正在加载战术士兵与武器资源…');
  const [soldier, gun, hands] = await Promise.all([
    loadGltf(loader, MODEL_SOLDIER),
    loadGltf(loader, MODEL_GUN),
    loadGltf(loader, MODEL_HANDS).catch(() => null),
  ]);
  if (onProgress) onProgress(0.45, '正在准备骑手与红方佣兵模型…');
  makePlayerTemplate(soldier.scene);
  prepareSkinned(gun.scene);
  const enemyTemplate = makeEnemyTemplate(soldier.scene);
  const clips = soldier.animations || [];
  const enemyClips = clips;
  return {
    soldier, gun,
    enemyTemplate,
    enemyClips,
    playerTemplate: soldier.scene,
    playerClips: clips,
    gunTemplate: gun.scene,
    gunClips: gun.animations || [],
    handsTemplate: hands ? hands.scene : null,
    handsClips: hands ? hands.animations || [] : [],
  };
}
