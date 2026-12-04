import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceParticle,
  cyclotronPeriod,
  cyclotronRadius,
  createParticle,
  lorentzForce,
  magneticFieldAt,
  moveInUniformField,
  pointInRegion
} from '../src/physics.js';

const close = (a, b, rel = 1e-8, abs = 1e-12) => assert.ok(Math.abs(a - b) <= Math.max(abs, Math.abs(b) * rel), `${a} != ${b}`);

test('uniform-field analytic step conserves speed', () => {
  const v = { x: 3, y: 4 };
  const result = moveInUniformField({ x: 0, y: 0 }, v, 2, 1, 0.7, 1.23);
  close(Math.hypot(result.velocity.x, result.velocity.y), 5);
});

test('zero magnetic field gives straight-line motion', () => {
  const result = moveInUniformField({ x: 1, y: -2 }, { x: 3, y: 4 }, 2, 1, 0, 0.5);
  close(result.position.x, 2.5);
  close(result.position.y, 0);
  close(result.velocity.x, 3);
  close(result.velocity.y, 4);
});

test('radius and period follow the textbook relations', () => {
  const m = 2, q = 3, v = 4, B = 5;
  close(cyclotronRadius(m, q, v, B), m * v / (q * B));
  close(cyclotronPeriod(m, q, B), 2 * Math.PI * m / (q * B));
});

test('reversing charge reverses Lorentz force direction', () => {
  const p = { vx: 2, vy: 0, q: 1 };
  const a = lorentzForce(p, 1);
  const b = lorentzForce({ ...p, q: -1 }, 1);
  assert.equal(a.y, -2);
  assert.equal(b.y, 2);
});

test('rectangle, circle and polygon hit testing', () => {
  assert.equal(pointInRegion({ x: 0.5, y: 0.5 }, { type: 'rect', x: 0, y: 0, w: 1, h: 1 }), true);
  assert.equal(pointInRegion({ x: 2, y: 2 }, { type: 'circle', cx: 0, cy: 0, r: 1 }), false);
  assert.equal(pointInRegion({ x: 0.2, y: 0.2 }, { type: 'polygon', points: [{x:0,y:0},{x:1,y:0},{x:0,y:1}] }), true);
});

test('overlapping magnetic regions superpose algebraically', () => {
  const regions = [
    { type: 'rect', x: 0, y: 0, w: 2, h: 2, bz: 0.4 },
    { type: 'circle', cx: 1, cy: 1, r: 0.5, bz: -0.1 }
  ];
  close(magneticFieldAt({ x: 1, y: 1 }, regions), 0.3);
  close(magneticFieldAt({ x: 0.2, y: 0.2 }, regions), 0.4);
});

test('particle advances in a uniform field without changing kinetic energy', () => {
  const p = createParticle({ m: 2, q: 1, vx: 3, vy: 4, x: 0, y: 0 });
  const before = p.vx ** 2 + p.vy ** 2;
  advanceParticle(p, [{ type: 'rect', x: -100, y: -100, w: 200, h: 200, bz: 0.5 }], 0.2);
  close(p.vx ** 2 + p.vy ** 2, before, 1e-8);
  assert.ok(p.trail.length > 0);
});

test('particle travels in a straight line outside all magnetic regions', () => {
  const p = createParticle({ m: 2, q: 1, vx: 3, vy: 4, x: 4, y: 5 });
  advanceParticle(p, [{ type: 'rect', x: -1, y: -1, w: 2, h: 2, bz: 1 }], 0.5);
  close(p.x, 5.5);
  close(p.y, 7);
});

test('exact boundary event: particle enters a uniform magnetic rectangle', () => {
  const p = createParticle({ m: 1, q: 1, x: -1, y: 0, vx: 1, vy: 0 });
  advanceParticle(p, [{ type: 'rect', x: 0, y: -1, w: 10, h: 2, bz: 1 }], 2);
  close(p.x, Math.sin(1), 1e-7);
  close(p.y, Math.cos(1) - 1, 1e-7);
  close(Math.hypot(p.vx, p.vy), 1, 1e-8);
});

test('particle exits a finite magnetic region and continues straight', () => {
  const p = createParticle({ m: 1, q: 1, x: -1, y: 0, vx: 1, vy: 0 });
  const field = [{ type: 'rect', x: 0, y: -0.2, w: 1, h: 0.4, bz: 1 }];
  advanceParticle(p, field, 4);
  close(Math.hypot(p.vx, p.vy), 1, 1e-8);
  assert.ok(p.x > 1, 'particle should have exited through the right boundary');
  assert.ok(p.y < 0, 'particle should have curved downward inside the field');
});

test('zero-charge particle is unaffected by magnetic fields', () => {
  const p = createParticle({ m: 1, q: 0, x: 0, y: 0, vx: 2, vy: -1 });
  advanceParticle(p, [{ type: 'rect', x: -1, y: -1, w: 2, h: 2, bz: 5 }], 0.5);
  close(p.x, 1);
  close(p.y, -0.5);
  close(p.vx, 2);
  close(p.vy, -1);
});

test('particle enters and exits a circular magnetic region', () => {
  const p = createParticle({ m: 1, q: 1, x: -2, y: 0, vx: 1, vy: 0 });
  advanceParticle(p, [{ type: 'circle', cx: 0, cy: 0, r: 1, bz: 1 }], 3);
  close(p.x, 0, 1e-7, 1e-8);
  close(p.y, -1.429203673, 1e-7);
  close(Math.hypot(p.vx, p.vy), 1, 1e-8);
});

test('particle crosses a polygon magnetic boundary', () => {
  const p = createParticle({ m: 1, q: 1, x: -2, y: 0, vx: 1, vy: 0 });
  const diamond = [{ type: 'polygon', points: [{x:0,y:-1},{x:1,y:0},{x:0,y:1},{x:-1,y:0}], bz: 1 }];
  advanceParticle(p, diamond, 3);
  close(p.y, -1.429203673, 1e-7);
  close(Math.hypot(p.vx, p.vy), 1, 1e-8);
});
