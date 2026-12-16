// 写实校园沙盘的运行时减负：
// 1) 原始场景为展示优化，1152 个静态 Mesh 共用约 110 个材质，draw call 很高；
//    按材质合并成约 110 个大 Mesh（几何体烘焙到世界坐标）。
// 2) 静态节点矩阵冻结，避免每帧重算。
// 树冠几何在 campus-scene.js 里直接用低面数 stylized 树冠生成，这里不再二次降面。
// 只处理已存在的原始场景节点，不触碰之后加入的玩家 / 佣兵 / 节点等动态对象。

export function optimizeCampusScene(scene) {
  const started = performance.now();
  const stats = { meshesBefore: 0, materialBuckets: 0, mergedVertices: 0, hiddenOriginal: 0 };

  scene.updateMatrixWorld(true);

  function visibleChain(o) {
    let p = o;
    while (p) {
      if (p.visible === false) return false;
      p = p.parent;
    }
    return true;
  }

  // 按材质合并原始静态网格。
  const buckets = new Map();
  const originals = [];
  scene.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh) return;
    if (!visibleChain(o)) return;
    const mat = o.material;
    if (!mat || Array.isArray(mat) || !o.geometry || mat.isShadowMaterial) return;
    stats.meshesBefore++;
    originals.push(o);
    let bucket = buckets.get(mat.uuid);
    if (!bucket) {
      bucket = { material: mat, meshes: [], castShadow: false, receiveShadow: false };
      buckets.set(mat.uuid, bucket);
    }
    if (o.castShadow) bucket.castShadow = true;
    if (o.receiveShadow) bucket.receiveShadow = true;
    bucket.meshes.push(o);
  });

  for (const bucket of buckets.values()) {
    let total = 0;
    let hasUv = false;
    const prepared = [];
    for (const mesh of bucket.meshes) {
      let g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      g.applyMatrix4(mesh.matrixWorld);
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.position) { g.dispose(); continue; }
      const count = g.attributes.position.count;
      const uv = g.attributes.uv ? g.attributes.uv.array : null;
      if (uv) hasUv = true;
      prepared.push({ g, count, uv });
      total += count;
    }
    if (!prepared.length || !total) continue;

    const positions = new Float32Array(total * 3);
    const normals = new Float32Array(total * 3);
    const uvs = hasUv ? new Float32Array(total * 2) : null;
    let offset = 0;
    for (const p of prepared) {
      positions.set(p.g.attributes.position.array, offset * 3);
      normals.set(p.g.attributes.normal.array, offset * 3);
      if (uvs) {
        if (p.uv) uvs.set(p.uv, offset * 2);
      }
      offset += p.count;
      p.g.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    if (uvs) geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();

    const merged = new THREE.Mesh(geo, bucket.material);
    merged.name = `merged-campus-${stats.materialBuckets}`;
    merged.castShadow = bucket.castShadow;
    merged.receiveShadow = bucket.receiveShadow;
    merged.matrixAutoUpdate = false;
    merged.updateMatrix();
    merged.frustumCulled = true;
    scene.add(merged);
    stats.materialBuckets++;
    stats.mergedVertices += total;

    for (const mesh of bucket.meshes) {
      if (mesh.visible) {
        mesh.visible = false;
        stats.hiddenOriginal++;
      }
    }
  }

  // 静止节点：矩阵只算一次。
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (o === scene) return;
    if (o.matrixAutoUpdate) {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    }
  });

  stats.ms = Math.round(performance.now() - started);
  return stats;
}
