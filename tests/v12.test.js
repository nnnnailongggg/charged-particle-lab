import test from 'node:test';
import assert from 'node:assert/strict';
import { makeField } from '../src/physics.js';
import { classifyCircularImpact, summarizeTrajectory } from '../src/v12.js';

test('circular boundary impact distinguishes miss, tangent and crossing', () => {
  assert.equal(classifyCircularImpact(2, 2.4).type, 'miss');
  assert.equal(classifyCircularImpact(2, 2).type, 'tangent');
  assert.equal(classifyCircularImpact(2, -2).type, 'tangent');
  assert.equal(classifyCircularImpact(2, 1.2).type, 'crossing');
  assert.equal(classifyCircularImpact(2, -1.2).type, 'crossing');
});

test('circular boundary impact returns the correct chord geometry', () => {
  const result = classifyCircularImpact(5, 3);
  assert.equal(result.type, 'crossing');
  assert.equal(result.ratio, 0.6);
  assert.ok(Math.abs(result.chordHalfLength - 4) < 1e-12);
  assert.equal(result.entryX, -4);
  assert.equal(result.exitX, 4);
});

test('circular boundary impact validates invalid geometry', () => {
  assert.throws(() => classifyCircularImpact(0, 0), RangeError);
  assert.throws(() => classifyCircularImpact(-1, 0), RangeError);
  assert.throws(() => classifyCircularImpact(1, Infinity), RangeError);
});

test('trajectory summary reports field entry and exit and local curvature', () => {
  const field = makeField('halfplane', { x:0, y:0, angle:-90, B:.5, direction:'out' });
  const trajectory = { segments:[
    {x:-1,y:0,vx:1,vy:0,omega:0,startTime:0,duration:1,B:0},
    {x:0,y:0,vx:1,vy:0,omega:.5,startTime:1,duration:1,B:.5},
    {x:0.8,y:-0.2,vx:0.8,vy:-0.6,omega:0,startTime:2,duration:1,B:0}
  ]};
  const rows = summarizeTrajectory(trajectory,{m:1,q:1},[field]);
  assert.equal(rows.length,3);
  assert.equal(rows[0].event,'进入磁场');
  assert.equal(rows[1].event,'离开磁场');
  assert.equal(rows[2].event,'模拟终点');
  assert.equal(rows[0].tangentAngle,90);
  assert.ok(Math.abs(rows[1].radius - 2) < 1e-12);
  assert.ok(rows[1].arcAngle > 0);
});
