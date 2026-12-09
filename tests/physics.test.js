import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONSTANTS, makeField, fieldAt, simulateParticle, stateAt, orbitMetrics,
  helixMetrics, helixStateAt, orbitStudySeries, circularMagneticFocus, circularMagneticDivergence, resolveSceneFieldId,
} from '../src/physics.js';

const close=(a,b,rel=1e-6)=>{const tol=Math.abs(b)<1e-20?1e-12:Math.max(Math.abs(a),Math.abs(b),1e-30)*rel;assert.ok(Math.abs(a-b)<=tol,`${a} not close to ${b}`);};

test('uniform B gives an exact circle with conserved speed and kinetic energy',()=>{
  const field=makeField('plane',{B:1,direction:'out'});
  const p={x:0,y:0,vx:1,vy:0,m:1,q:1};
  const tr=simulateParticle(p,[field],Math.PI*2);
  assert.equal(tr.segments.length,1);
  const end=stateAt(tr,Math.PI*2);
  close(end.x,0,1e-8);close(end.y,0,1e-8);close(end.vx,1,1e-8);close(end.vy,0,1e-8);
  close(Math.hypot(end.vx,end.vy),1,1e-10);
  const met=orbitMetrics(p,1);close(met.radius,1);close(met.period,Math.PI*2);
});

test('piecewise field boundary is crossed at the exact position with continuous velocity',()=>{
  const half=makeField('halfplane',{x:0,y:0,angle:-90,B:.5,direction:'out'});
  const p={x:-1,y:0,vx:1,vy:0,m:1,q:1};
  const tr=simulateParticle(p,[half],2.5);
  assert.equal(tr.segments.length,2);
  close(tr.segments[0].duration,1,1e-8);
  close(tr.segments[1].x,0,1e-8);
  close(tr.segments[1].y,0,1e-8);
  close(tr.segments[1].vx,1,1e-8);
  close(tr.segments[1].vy,0,1e-8);
  const after=stateAt(tr,1.1);
  close(Math.hypot(after.vx,after.vy),1,1e-9);
  assert.ok(after.omega>0);
});

test('neutral particle is not deflected by a magnetic field',()=>{
  const f=makeField('circle',{x:0,y:0,r:10,B:4,direction:'out'});
  const tr=simulateParticle({x:0,y:0,vx:3,vy:4,m:2,q:0},[f],2);
  const end=stateAt(tr,2);close(end.x,6);close(end.y,8);close(end.vx,3);close(end.vy,4);
});

test('helix metrics split velocity into parallel and perpendicular components',()=>{
  const m=helixMetrics({m:2,q:1,B:2,v:10,angleDeg:60});
  close(m.vParallel,5);close(m.vPerp,Math.sqrt(75));close(m.period,2*Math.PI);
  close(m.pitch,10*Math.PI);
});

test('reversing the charge reverses the curvature direction',()=>{
  const field=makeField('plane',{B:.5,direction:'out'});
  const positive=stateAt(simulateParticle({x:0,y:0,vx:1,vy:0,m:1,q:1},[field],.1),.1);
  const negative=stateAt(simulateParticle({x:0,y:0,vx:1,vy:0,m:1,q:-1},[field],.1),.1);
  assert.ok(positive.vy<0);
  assert.ok(negative.vy>0);
});

test('circle boundary entry and exit are detected; a tangent trajectory does not spuriously enter',()=>{
  const circle=makeField('circle',{x:0,y:0,r:.5,B:1,direction:'out'});
  const crossing=simulateParticle({x:-1,y:0,vx:1,vy:0,m:1,q:0},[circle],2);
  assert.equal(crossing.segments.length,3);
  close(crossing.segments[0].duration,.5,1e-8);
  close(crossing.segments[1].duration,1,1e-8);
  const tangent=simulateParticle({x:-1,y:.5,vx:1,vy:0,m:1,q:0},[circle],2);
  assert.equal(tangent.segments.length,1);
});

test('overlapping magnetic regions add their signed field components',()=>{
  const a=makeField('plane',{B:.3,direction:'out'});
  const b=makeField('rect',{x:-1,y:-1,w:2,h:2,B:.1,direction:'in'});
  const c=makeField('circle',{x:0,y:0,r:.5,B:.2,direction:'out'});
  close(fieldAt({x:0,y:0},[a,b,c]),.4,1e-10);
});

test('orbit study r-v relation is directly proportional',()=>{
  const s=orbitStudySeries({kind:'radius-speed',m:2,q:3,v:4,B:5});
  const a=s.points.find(p=>p.factor===1),b=s.points.find(p=>p.factor===2);
  close(b.y/a.y,2,1e-10);
});

test('orbit study r-B and T-B relations are inversely proportional',()=>{
  const r=orbitStudySeries({kind:'radius-field',m:2,q:3,v:4,B:5});
  const t=orbitStudySeries({kind:'period-field',m:2,q:3,v:4,B:5});
  close(r.points.find(p=>p.factor===2).y/r.points.find(p=>p.factor===1).y,.5,1e-10);
  close(t.points.find(p=>p.factor===2).y/t.points.find(p=>p.factor===1).y,.5,1e-10);
});

test('orbit study r-m and r-|q| relations use the expected proportionalities',()=>{
  const m=orbitStudySeries({kind:'radius-mass',m:2,q:3,v:4,B:5});
  const q=orbitStudySeries({kind:'radius-charge',m:2,q:3,v:4,B:5});
  close(m.points.find(p=>p.factor===2).y/m.points.find(p=>p.factor===1).y,2,1e-10);
  close(q.points.find(p=>p.factor===2).y/q.points.find(p=>p.factor===1).y,.5,1e-10);
});

test('orbit study rejects neutral particles and zero field',()=>{
  assert.throws(()=>orbitStudySeries({kind:'radius-speed',m:1,q:0,v:1,B:1}),RangeError);
  assert.throws(()=>orbitStudySeries({kind:'period-field',m:1,q:1,v:0,B:0}),RangeError);
});

test('same q/m particles with different initial directions return to one point after one period in a uniform field',()=>{
  const m=2,q=3,B=.4,T=2*Math.PI*m/(Math.abs(q)*B),source={x:.2,y:-.1};
  for(const angle of [-35,-20,0,20,35]){
    const rad=angle*Math.PI/180;
    const p={...source,vx:5*Math.cos(rad),vy:5*Math.sin(rad),m,q};
    const tr=simulateParticle(p,[makeField('plane',{B,direction:'out'})],T);
    const end=stateAt(tr,T);
    close(end.x,source.x,1e-8);close(end.y,source.y,1e-8);
  }
});

test('circular magnetic focusing target lies on the field boundary and follows Lorentz-force direction',()=>{
  const out=circularMagneticFocus({center:{x:2,y:3},R:4,m:1,q:1,v:2,B:1,direction:'out'});
  const into=circularMagneticFocus({center:{x:2,y:3},R:4,m:1,q:1,v:2,B:1,direction:'in'});
  close(out.focusPoint.x,2);close(out.focusPoint.y,-1);
  close(into.focusPoint.x,2);close(into.focusPoint.y,7);
  assert.equal(out.matches,false);
  const negative=circularMagneticFocus({R:1,m:1,q:-1,v:1,B:1,direction:'out'});
  close(negative.focusPoint.y,1);
});

test('parallel equal-speed particles with r=R exit a circular magnetic field at one boundary focus',()=>{
  const R=1,m=1,q=1,v=1,B=1,field=makeField('circle',{x:0,y:0,r:R,B,direction:'out'});
  const target={x:0,y:-R};
  for(const y of [-.6,-.3,0,.3,.6]){
    const x=-Math.sqrt(R*R-y*y);
    const trajectory=simulateParticle({x,y,vx:v,vy:0,m,q},[field],Math.PI);
    const inside=trajectory.segments.filter(segment=>Math.abs(segment.B)>0);
    assert.ok(inside.length>0);
    const last=inside[inside.length-1];
    const exit=stateAt(trajectory,last.startTime+last.duration);
    close(exit.x,target.x,1e-7);
    close(exit.y,target.y,1e-7);
  }
});

test('circular magnetic focusing condition is r equals field radius',()=>{
  const exact=circularMagneticFocus({R:.05,m:1,q:2,v:4,B:40,direction:'out'});
  assert.equal(exact.matches,true);
  close(exact.ratio,1);
  const off=circularMagneticFocus({R:.05,m:1,q:2,v:4,B:20,direction:'out'});
  assert.equal(off.matches,false);
  close(off.ratio,2);
});

test('magnetic divergence: boundary point source gives parallel +x exits for either sign of qB',()=>{
  const R=.055,m=CONSTANTS.mp,v=2e5,center={x:.012,y:-.008};
  for(const q of [CONSTANTS.e,-CONSTANTS.e])for(const direction of ['out','in']){
    const B=m*v/(Math.abs(q)*R),field=makeField('circle',{...center,r:R,B,direction});
    for(const angleOffset of [-70,-30,0,30,70]){
      const model=circularMagneticDivergence({center,R,m,q,v,B,direction,angleOffset});
      const a=model.angle*Math.PI/180;
      close(Math.hypot(model.source.x-center.x,model.source.y-center.y),R);
      const traj=simulateParticle({...model.source,m,q,vx:v*Math.cos(a),vy:v*Math.sin(a)},[field],model.period*.55);
      assert.ok(traj.segments.length>=2);
      const end=stateAt(traj,traj.duration);assert.equal(end.B,0);
      close(end.vx,v,1e-7);assert.ok(Math.abs(end.vy)<v*1e-7);
      close(Math.hypot(end.vx,end.vy),v);
    }
  }
});
test('magnetic divergence with r unequal to R does not artificially force parallel exit',()=>{
  const R=.055,m=CONSTANTS.mp,q=CONSTANTS.e,v=2e5,B=m*v/(q*R)*.8;
  const field=makeField('circle',{x:0,y:0,r:R,B,direction:'out'});
  const angles=[-30,0,30].map(angleOffset=>{
    const model=circularMagneticDivergence({R,m,q,v,B,angleOffset});
    assert.equal(model.matches,false);
    const a=model.angle*Math.PI/180;
    const traj=simulateParticle({...model.source,m,q,vx:v*Math.cos(a),vy:v*Math.sin(a)},[field],model.period*.55);
    const end=stateAt(traj,traj.duration);assert.equal(end.B,0);
    return Math.atan2(end.vy,end.vx);
  });
  assert.ok(Math.max(...angles)-Math.min(...angles)>.01);
});


test('3D helix follows the Lorentz-force direction for a positive charge in +z field',()=>{
  const s=helixStateAt({m:1,q:1,B:2,v:3,angleDeg:90,t:0.01});
  close(s.vx,3*Math.cos(.02),1e-10);
  close(s.vy,-3*Math.sin(.02),1e-10);
  assert.ok(s.vy<0,'positive charge must initially accelerate toward -y');
  close(Math.hypot(s.vx,s.vy),3,1e-10);
});

test('3D helix reverses handedness for a negative charge',()=>{
  const s=helixStateAt({m:1,q:-1,B:2,v:3,angleDeg:90,t:0.01});
  assert.ok(s.vy>0,'negative charge must initially accelerate toward +y');
  close(Math.hypot(s.vx,s.vy),3,1e-10);
});

test('3D helix advances uniformly along B and preserves perpendicular speed',()=>{
  const s=helixStateAt({m:2,q:1,B:.5,v:10,angleDeg:60,t:.2});
  close(s.z,10*Math.cos(Math.PI/3)*.2,1e-10);
  close(Math.hypot(s.vx,s.vy),10*Math.sin(Math.PI/3),1e-10);
  close(s.vz,5,1e-10);
});

test('neutral particle or zero field gives a straight 3D path',()=>{
  const s=helixStateAt({m:1,q:0,B:5,v:4,angleDeg:30,t:2});
  close(s.x,4*Math.sin(Math.PI/6)*2);
  close(s.y,0);
  close(s.z,4*Math.cos(Math.PI/6)*2);
});

test('quarter-circle arc field builds an editable sector polygon for particle simulation',()=>{
  const sector=makeField('polygon',{B:.2,direction:'in',r:.04,arc:{cx:0,cy:0,startAngle:0,endAngle:90,clockwise:false,closure:'sector'}});
  assert.equal(sector.arc.startAngle,0);
  assert.ok(sector.points.length>=14);
  close(sector.points[0].x,0);close(sector.points[0].y,0);
  close(sector.points[1].x,.04);close(sector.points[1].y,0);
  close(sector.points.at(-1).x,0);close(sector.points.at(-1).y,.04);
  close(fieldAt({x:.02,y:.02},[sector]),-.2);
  close(fieldAt({x:-.02,y:.02},[sector]),0);
});


test('quarter-circle corner field occupies the quadrant outside the arc, not a filled sector',()=>{
  const field=makeField('arcCorner',{x:0,y:0,r:1,B:.2,direction:'in',quadrant:'NE'});
  close(fieldAt({x:2,y:.1},[field]),-.2);
  assert.equal(fieldAt({x:.2,y:.2},[field]),0,'inside the quarter-circle cutout must be field-free');
  assert.equal(fieldAt({x:-.2,y:2},[field]),0,'the opposite side of the vertical boundary must be field-free');
  close(fieldAt({x:.2,y:2},[field]),-.2);
  assert.equal(fieldAt({x:.5,y:0},[field]),0,'the horizontal boundary segment inside the arc radius is not magnetic field');
});

test('positive charge enters the NE arc-corner field and exits through its quarter-circle boundary',()=>{
  const field=makeField('arcCorner',{x:0,y:0,r:1,B:1,direction:'in',quadrant:'NE'});
  const trajectory=simulateParticle({x:2,y:0,vx:0,vy:1,m:1,q:1},[field],4,10);
  assert.ok(trajectory.segments.length>=2,'the particle should have an in-field segment and an exit segment');
  const first=trajectory.segments[0];
  close(first.B,-1);
  const exit=stateAt(trajectory,first.duration);
  close(exit.x*exit.x+exit.y*exit.y,1,1e-8);
  assert.ok(exit.x>0&&exit.y>0,'the particle should exit through the NE quarter arc');
  assert.equal(stateAt(trajectory,first.duration+1e-6).B,0);
});

test('arc-corner boundary intersections respect ray direction and quadrant',()=>{
  const field=makeField('arcCorner',{x:0,y:0,r:1,B:.1,direction:'out',quadrant:'NW'});
  close(fieldAt({x:-2,y:.1},[field]),.1);
  assert.equal(fieldAt({x:-.2,y:.2},[field]),0);
  assert.equal(fieldAt({x:2,y:.1},[field]),0);
});

test('opposite magnetic fields on both sides of a 45-degree boundary are modeled independently',()=>{
  const upperRight=makeField('halfplane',{x:0,y:0,angle:-45,B:1,direction:'out'});
  const lowerLeft=makeField('halfplane',{x:0,y:0,angle:135,B:1,direction:'in'});
  const fields=[upperRight,lowerLeft];
  assert.equal(fieldAt({x:1,y:0},fields),1);
  assert.equal(fieldAt({x:-1,y:0},fields),-1);
  const tr=simulateParticle({x:0,y:0,vx:1,vy:0,m:1,q:1},fields,4);
  assert.ok(tr.segments.length>=2,'particle should cross from the first magnetic region into the opposite one');
  assert.ok(tr.segments.some(segment=>segment.B>0));
  assert.ok(tr.segments.some(segment=>segment.B<0));
});


test('AI scene particle anchors resolve to the generated runtime field rather than the selected field',()=>{
  const sceneFieldToRuntimeId=new Map([['circle-scene-id','ai-field-generated-2']]);
  const existingRuntimeIds=new Set(['field-existing','ai-field-generated-2']);
  assert.equal(resolveSceneFieldId('circle-scene-id',sceneFieldToRuntimeId,existingRuntimeIds),'ai-field-generated-2');
  assert.equal(resolveSceneFieldId('field-existing',new Map(),existingRuntimeIds),'field-existing');
  assert.equal(resolveSceneFieldId('missing-scene-field',sceneFieldToRuntimeId,existingRuntimeIds),null);
  assert.equal(resolveSceneFieldId(null,sceneFieldToRuntimeId,existingRuntimeIds),null);
});


test('open stepped magnetic field includes its notch and has no artificial closing edges',()=>{
 const f=makeField('polyline',{B:1,direction:'out',side:'above',points:[{x:0,y:0},{x:2,y:0},{x:2,y:-1},{x:4,y:-1},{x:4,y:0}]});
 assert.equal(fieldAt({x:3,y:-.5},[f]),1);assert.equal(fieldAt({x:1,y:-.5},[f]),0);assert.equal(fieldAt({x:5,y:2},[f]),1);assert.equal(fieldAt({x:-20,y:10},[f]),1);assert.equal(fieldAt({x:3,y:-2},[f]),0);
 const tr=simulateParticle({x:3,y:-2,vx:0,vy:1,m:1,q:1},[f],1.2);assert.equal(tr.segments[0].B,0);close(tr.segments[0].duration,1);assert.equal(tr.segments[1].B,1);
});
