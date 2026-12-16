import assert from 'node:assert/strict';
import {
  clamp, pointInPolygon, polygonSignedArea, polygonEdgeDistance, polygonBounds,
  rayAABB, circleOverlapsRing, mulberry32, formatDuration,
} from '../src/geom.js';

const square = [[-10, -10], [10, -10], [10, 10], [-10, 10]];

assert.equal(pointInPolygon(square, 0, 0), true);
assert.equal(pointInPolygon(square, 11, 0), false);
assert.equal(pointInPolygon(square, -10, 0), true, '边界点按射线法稳定处理');
assert.ok(Math.abs(polygonSignedArea(square)) === 400);
assert.equal(polygonEdgeDistance(square, 0, 0), 10);
assert.equal(polygonEdgeDistance(square, 12, 0), 2);
assert.deepEqual(polygonBounds(square), { minX: -10, maxX: 10, minZ: -10, maxZ: 10, w: 20, d: 20 });
assert.equal(circleOverlapsRing(square, 0, 0, 0.5), true, '圆心在内部视为相交');
assert.equal(circleOverlapsRing(square, 10.4, 0, 0.5), true, '圆与边相交');
assert.equal(circleOverlapsRing(square, 10.6, 0, 0.5), false);
assert.equal(clamp(12, 0, 10), 10);
assert.equal(formatDuration(125), '02:05');

const box = { minX: 0, maxX: 10, minY: 0, maxY: 10, minZ: 0, maxZ: 10 };
assert.equal(rayAABB(-5, 5, 5, 1, 0, 0, box), 5);
assert.equal(rayAABB(5, 5, 5, 1, 0, 0, box), 0, '起点在盒内返回 0');
assert.equal(rayAABB(-5, 11, 5, 1, 0, 0, box), null);
assert.equal(rayAABB(-5, 12, -5, 1, 0, 1, box), null, '从盒顶上方越过不命中');
// 斜射线 x=0 时进入盒子：t=5 -> (0,5,5)
assert.ok(Math.abs(rayAABB(-5, 0, 0, 1, 1, 1, box) - 5) < 1e-9);
// 边界点 y=10 命中盒顶
assert.equal(rayAABB(-5, 5, -5, 1, 1, 1, box), 5);

const r1 = mulberry32(42), r2 = mulberry32(42);
assert.equal(r1(), r2());
assert.equal(r1(), r2());

console.log('geom tests passed');
