import test from 'node:test';
import assert from 'node:assert/strict';
import { getFieldReferenceMeasures, solveOrbitRadiusRatio } from '../src/constraints.js';
import { makeField, CONSTANTS } from '../src/physics.js';

const close=(a,b,rel=1e-10)=>assert.ok(Math.abs(a-b)<=Math.max(Math.abs(a),Math.abs(b),1e-30)*rel, `${a} not close to ${b}`);

const proton={preset:'proton',m:CONSTANTS.mp,q:CONSTANTS.e,v:2e5,angle:0,vx:2e5,vy:0};

test('circle reference radius creates an exact 3:1 orbit ratio by adjusting speed',()=>{
 const field=makeField('circle',{r:.04,B:.05});
 const result=solveOrbitRadiusRatio({field,particle:proton,measureKey:'radius',ratio:3,adjust:'speed'});
 close(result.targetRadius,.12);
 close(result.actualRadius,.12);
 close(result.particle.v,.12*CONSTANTS.e*.05/CONSTANTS.mp);
 assert.equal(result.field.B,.05);
});

test('rectangle exposes width, height and diagonal as independent reference lengths',()=>{
 const measures=getFieldReferenceMeasures(makeField('rect',{w:.03,h:.04}));
 assert.deepEqual(measures.map(x=>x.key),['width','height','diagonal']);
 close(measures[2].value,.05);
});

test('triangle and polygon expose actual side lengths, not rounded guesses',()=>{
 const triangle=makeField('triangle',{points:[{x:0,y:0},{x:3,y:0},{x:0,y:4}]});
 const measures=getFieldReferenceMeasures(triangle);
 close(measures.find(x=>x.key==='sideAB').value,3);
 close(measures.find(x=>x.key==='sideBC').value,5);
 close(measures.find(x=>x.key==='sideCA').value,4);
});

test('arc and strip geometries expose their natural reference lengths',()=>{
 const arc=makeField('polygon',{r:.06,arc:{cx:0,cy:0,startAngle:0,endAngle:90}});
 assert.equal(getFieldReferenceMeasures(arc)[0].key,'arcRadius');
 close(getFieldReferenceMeasures(arc)[0].value,.06);
 const strip=makeField('strip',{width:.08});
 close(getFieldReferenceMeasures(strip)[0].value,.08);
});

test('ratio can instead be satisfied by adjusting B while keeping speed unchanged',()=>{
 const field=makeField('circle',{r:.04,B:.05});
 const result=solveOrbitRadiusRatio({field,particle:proton,measureKey:'radius',ratio:3,adjust:'field'});
 close(result.actualRadius,.12);
 assert.equal(result.particle.v,proton.v);
 assert.ok(result.field.B<field.B);
});

test('rejects neutral particles, zero field for speed adjustment, and invalid ratios',()=>{
 const field=makeField('circle',{r:.04,B:.05});
 assert.throws(()=>solveOrbitRadiusRatio({field,particle:{...proton,q:0},measureKey:'radius',ratio:3}),/中性粒子/);
 assert.throws(()=>solveOrbitRadiusRatio({field:{...field,B:0},particle:proton,measureKey:'radius',ratio:3}),/B 为 0/);
 assert.throws(()=>solveOrbitRadiusRatio({field,particle:proton,measureKey:'radius',ratio:0}),/比例必须/);
});

test('fixed speed and field are checked without being modified',()=>{
 const field=makeField('circle',{r:.04,B:.05});
 const particle={...proton,v:.04*3*CONSTANTS.e*.05/CONSTANTS.mp};
 const result=solveOrbitRadiusRatio({field,particle,measureKey:'radius',ratio:3,adjust:'none'});
 close(result.actualRadius,.12);
 assert.equal(result.field.B,.05);
 assert.equal(result.particle.v,particle.v);
});

test('fixed physical values that conflict with the requested ratio are not silently changed',()=>{
 const field=makeField('circle',{r:.04,B:.05});
 assert.throws(()=>solveOrbitRadiusRatio({field,particle:proton,measureKey:'radius',ratio:3,adjust:'none'}),/速度和磁感应强度与目标比例不一致/);
});

test('quarter-circle exterior corner exposes its arc radius as a ratio reference',()=>{
 const field=makeField('arcCorner',{x:0,y:0,r:.045,B:.05,direction:'in',quadrant:'NE'});
 const measure=getFieldReferenceMeasures(field).find(item=>item.key==='arcRadius');
 assert.ok(measure);
 close(measure.value,.045);
});
