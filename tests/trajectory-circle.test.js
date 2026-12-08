import test from 'node:test';
import assert from 'node:assert/strict';
import {trajectoryCircle,simulateParticle,makeField,CONSTANTS} from '../src/physics.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9, a+' != '+b);
const field=makeField('rect',{x:-.045,y:-.035,w:.09,h:.07,B:.05,direction:'out'});
const base={x:-.075,y:0,vx:2e5,vy:0,m:CONSTANTS.mp,q:CONSTANTS.e};
test('preview the real upcoming magnetic segment before the particle enters',()=>{
 const tr=simulateParticle(base,[field],4e-6);
 const c=trajectoryCircle(tr,0);
 assert.ok(c);near(c.entry.x,-.045);near(c.r,CONSTANTS.mp*2e5/(CONSTANTS.e*.05));near(c.x,-.045);assert.ok(c.y<0);
 const later=trajectoryCircle(tr,c.startTime+1e-9);near(later.r,c.r);near(later.x,c.x);
});
test('speed, field and translated input update the circle',()=>{
 const run=(part,fields=[field])=>trajectoryCircle(simulateParticle(part,fields,4e-6),0);
 const c=run(base),faster=run({...base,vx:4e5}),moved=run({...base,y:.005}),stronger=run(base,[{...field,B:.1}]);
 near(faster.r,2*c.r);near(moved.y,c.y+.005);near(stronger.r,c.r/2);
 const angled=run({...base,vx:2e5*Math.cos(.1),vy:2e5*Math.sin(.1)});assert.ok(angled);near(angled.r,c.r);assert.notEqual(angled.x,c.x);
});
test('no circle for no field, missed field or neutral particle',()=>{
 for(const [part,fields] of [[base,[]],[{...base,y:.2},[field]],[{...base,q:0},[field]]])assert.equal(trajectoryCircle(simulateParticle(part,fields,4e-6),0),null);
});
