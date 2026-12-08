import test from 'node:test';
import assert from 'node:assert/strict';
import {orbit,critical,speed} from '../src/dynamic-circle-physics.js';
const base={r:2,theta:-Math.PI/6,y:0,W:10,H:8};
test('scale tangency is reachable, with a later left exit',()=>{
 const c=critical('scale',base);assert.ok(c);assert.ok(Math.abs(c.p.r-4/(1+Math.sqrt(3)/2))<1e-10);
 const o=orbit(c.p);assert.equal(o.exit.edge,'左');assert.ok(o.touches.some(t=>t.edge==='上'));
 assert.equal(orbit({...c.p,r:c.p.r*.9}).exit.edge,'左');
 assert.equal(orbit({...c.p,r:c.p.r*1.1}).exit.edge,'上');
});
test('rotation varies angle, radius fixed',()=>{
 const c=critical('rotate',{...base,r:3});assert.ok(c);assert.equal(c.p.r,3);
 assert.ok(Math.abs(c.p.theta+Math.acos(1/3))<1e-10);
});
test('translation varies only source position',()=>{
 const c=critical('translate',base);assert.ok(c);
 assert.ok(Math.abs(c.p.y-(4-2*(1+Math.sqrt(3)/2)))<1e-10);
 assert.equal(c.p.r,base.r);assert.equal(c.p.theta,base.theta);
});
test('speed is proportional to radius',()=>assert.ok(Math.abs(speed(4)/speed(2)-2)<1e-12));
test('reject tangency after earlier exit',()=>assert.equal(critical('scale',{...base,W:.1}),null));
