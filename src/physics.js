/* Exact 2-D motion in piecewise-uniform magnetic fields. SI units throughout. */
export const CONSTANTS = {
  e: 1.602176634e-19,
  me: 9.1093837015e-31,
  mp: 1.67262192369e-27,
  c: 299792458,
  amu: 1.66053906660e-27,
};

export const PARTICLE_PRESETS = {
  electron: { label: '电子', m: CONSTANTS.me, q: -CONSTANTS.e, color: '#ffbd66' },
  proton: { label: '质子', m: CONSTANTS.mp, q: CONSTANTS.e, color: '#66c7ff' },
  alpha: { label: 'α 粒子', m: 4 * CONSTANTS.amu, q: 2 * CONSTANTS.e, color: '#b89cff' },
  neutron: { label: '中子（不偏转）', m: CONSTANTS.amu, q: 0, color: '#aab6c8' },
};

const TAU = Math.PI * 2;
const EPS = 1e-10;
const mod = (a, n) => ((a % n) + n) % n;
const dot = (a, b) => a.x * b.x + a.y * b.y;
const cross = (a, b) => a.x * b.y - a.y * b.x;
const norm = (a) => Math.hypot(a.x, a.y);
const unit = (a) => { const n = norm(a) || 1; return { x: a.x / n, y: a.y / n }; };

export function makeField(shape = 'rect', values = {}) {
  const base = {
    id: values.id ?? `f-${Math.random().toString(36).slice(2, 8)}`,
    name: values.name ?? '匀强磁场', shape,
    B: values.B ?? 0.05,
    direction: values.direction ?? 'out',
    x: values.x ?? -0.045, y: values.y ?? -0.035,
    w: values.w ?? 0.09, h: values.h ?? 0.07,
    r: values.r ?? 0.045,
    angle: values.angle ?? 0,
    width: values.width ?? 0.06,
    points: values.points ?? null,
    enabled: values.enabled ?? true,
  };
  if (shape === 'triangle' && !base.points) {
    base.points = [{x:base.x,y:base.y},{x:base.x+base.w,y:base.y},{x:base.x+base.w/2,y:base.y+base.h}];
  }
  if (shape === 'polygon' && !base.points) {
    base.points = Array.from({length:5},(_,i)=>({x:base.x+base.w/2+Math.cos(-Math.PI/2+i*TAU/5)*base.w/2,y:base.y+base.h/2+Math.sin(-Math.PI/2+i*TAU/5)*base.h/2}));
  }
  return base;
}

export function fieldBz(field) {
  if (!field?.enabled) return 0;
  return (field.direction === 'out' ? 1 : -1) * Number(field.B || 0);
}

function polygonContains(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    const hit = ((a.y > p.y) !== (b.y > p.y)) &&
      (p.x < (b.x - a.x) * (p.y - a.y) / ((b.y - a.y) || 1e-30) + a.x);
    if (hit) inside = !inside;
  }
  return inside;
}

function lineFrame(field) {
  const a = (Number(field.angle) || 0) * Math.PI / 180;
  const tangent = {x: Math.cos(a), y: Math.sin(a)};
  const normal = {x: -Math.sin(a), y: Math.cos(a)};
  return { tangent, normal, origin: {x:Number(field.x)||0, y:Number(field.y)||0} };
}

export function containsPoint(field, p) {
  if (!field?.enabled) return false;
  switch (field.shape) {
    case 'plane': return true;
    case 'halfplane': {
      const {normal,origin}=lineFrame(field);
      return dot({x:p.x-origin.x,y:p.y-origin.y},normal) >= -1e-12;
    }
    case 'strip': {
      const {normal,origin}=lineFrame(field);
      const d=dot({x:p.x-origin.x,y:p.y-origin.y},normal);
      return d >= -1e-12 && d <= Number(field.width)+1e-12;
    }
    case 'circle': return (p.x-field.x)**2+(p.y-field.y)**2 <= field.r**2 + 1e-18;
    case 'rect': return p.x >= field.x-1e-12 && p.x <= field.x+field.w+1e-12 && p.y >= field.y-1e-12 && p.y <= field.y+field.h+1e-12;
    case 'triangle':
    case 'polygon': return polygonContains(p, field.points || []);
    default: return false;
  }
}

export function fieldAt(p, fields) {
  let Bz=0;
  for (const f of fields) if (containsPoint(f,p)) Bz += fieldBz(f);
  return Bz;
}

function getBoundaries(fields) {
  const out=[];
  for (const f of fields) {
    if (!f.enabled || f.shape === 'plane') continue;
    if (f.shape === 'circle') {
      out.push({kind:'circle',c:{x:f.x,y:f.y},r:f.r,field:f});
    } else if (f.shape === 'halfplane' || f.shape === 'strip') {
      const {tangent,normal,origin}=lineFrame(f);
      out.push({kind:'line',p:origin,d:tangent,field:f});
      if (f.shape === 'strip') out.push({kind:'line',p:{x:origin.x+normal.x*f.width,y:origin.y+normal.y*f.width},d:tangent,field:f});
    } else {
      const pts = f.shape === 'rect'
        ? [{x:f.x,y:f.y},{x:f.x+f.w,y:f.y},{x:f.x+f.w,y:f.y+f.h},{x:f.x,y:f.y+f.h}]
        : (f.points || []);
      for (let i=0;i<pts.length;i++) out.push({kind:'segment',p:pts[i],q:pts[(i+1)%pts.length],field:f});
    }
  }
  return out;
}

function lineCircleIntersections(c, r, p, d, segment=false, q=null) {
  const dd=dot(d,d), f={x:p.x-c.x,y:p.y-c.y};
  const t0=-dot(f,d)/dd;
  const closest={x:p.x+d.x*t0,y:p.y+d.y*t0};
  const h2=r*r-((closest.x-c.x)**2+(closest.y-c.y)**2);
  if (h2 < -1e-14) return [];
  const h=Math.sqrt(Math.max(0,h2)/dd);
  const ts = h < 1e-12 ? [t0] : [t0-h,t0+h];
  return ts.filter(t=>!segment || (t>=-1e-10 && t<=1+1e-10)).map(t=>({x:p.x+d.x*t,y:p.y+d.y*t}));
}

function circleCircleIntersections(c0,r0,c1,r1) {
  const dx=c1.x-c0.x,dy=c1.y-c0.y,d=Math.hypot(dx,dy);
  if (d < 1e-14 || d > r0+r1+1e-12 || d < Math.abs(r0-r1)-1e-12) return [];
  const a=(r0*r0-r1*r1+d*d)/(2*d);
  const h2=r0*r0-a*a;
  if (h2 < -1e-12) return [];
  const h=Math.sqrt(Math.max(0,h2));
  const xm=c0.x+a*dx/d, ym=c0.y+a*dy/d;
  const rx=-dy*(h/d), ry=dx*(h/d);
  if (h < 1e-12) return [{x:xm,y:ym}];
  return [{x:xm+rx,y:ym+ry},{x:xm-rx,y:ym-ry}];
}

function raySegmentIntersection(p,v,a,b) {
  const s={x:b.x-a.x,y:b.y-a.y};
  const den=cross(v,s);
  if (Math.abs(den)<1e-14) return null;
  const ap={x:a.x-p.x,y:a.y-p.y};
  const t=cross(ap,s)/den, u=cross(ap,v)/den;
  return t>1e-10 && u>=-1e-10 && u<=1+1e-10 ? {t,point:{x:p.x+v.x*t,y:p.y+v.y*t}} : null;
}

function rayLineIntersection(p,v,a,d) {
  const den=cross(v,d);
  if (Math.abs(den)<1e-14) return null;
  const ap={x:a.x-p.x,y:a.y-p.y};
  const t=cross(ap,d)/den;
  return t>1e-10 ? {t,point:{x:p.x+v.x*t,y:p.y+v.y*t}} : null;
}

function rayCircleIntersections(p,v,c,r) {
  const f={x:p.x-c.x,y:p.y-c.y};
  const a=dot(v,v), b=2*dot(f,v), cc=dot(f,f)-r*r;
  const disc=b*b-4*a*cc;
  if (disc < 0) return [];
  const root=Math.sqrt(Math.max(0,disc));
  return [(-b-root)/(2*a),(-b+root)/(2*a)].filter(t=>t>1e-10).map(t=>({t,point:{x:p.x+v.x*t,y:p.y+v.y*t}}));
}

function stateOnSegment(seg, dt) {
  const {x:x0,y:y0,vx,vy,omega}=seg;
  if (Math.abs(omega)<1e-18) return {x:x0+vx*dt,y:y0+vy*dt,vx,vy};
  const c=Math.cos(omega*dt), s=Math.sin(omega*dt);
  return {
    x:x0+(vx*s+vy*(1-c))/omega,
    y:y0+(vy*s-vx*(1-c))/omega,
    vx:vx*c+vy*s,
    vy:vy*c-vx*s,
  };
}

function timeForArcPoint(seg, point) {
  const {x,y,vx,vy,omega}=seg;
  const cx=x+vy/omega, cy=y-vx/omega;
  const a0=Math.atan2(y-cy,x-cx), a1=Math.atan2(point.y-cy,point.x-cx);
  const delta=omega>0 ? mod(a0-a1,TAU) : mod(a1-a0,TAU);
  return delta/Math.abs(omega);
}

function boundaryCandidates(seg, boundary) {
  const {x,y,vx,vy,omega}=seg;
  if (Math.abs(omega)<1e-18) {
    if (boundary.kind==='segment') {
      const hit=raySegmentIntersection({x,y},{x:vx,y:vy},boundary.p,boundary.q);
      return hit?[hit]:[];
    }
    if (boundary.kind==='line') {
      const hit=rayLineIntersection({x,y},{x:vx,y:vy},boundary.p,boundary.d);
      return hit?[hit]:[];
    }
    return rayCircleIntersections({x,y},{x:vx,y:vy},boundary.c,boundary.r);
  }
  const cx=x+vy/omega, cy=y-vx/omega, r=Math.hypot(vx,vy)/Math.abs(omega);
  const c={x:cx,y:cy};
  let points=[];
  if (boundary.kind==='segment') points=lineCircleIntersections(c,r,boundary.p,{x:boundary.q.x-boundary.p.x,y:boundary.q.y-boundary.p.y},true);
  else if (boundary.kind==='line') points=lineCircleIntersections(c,r,boundary.p,boundary.d,false);
  else points=circleCircleIntersections(c,r,boundary.c,boundary.r);
  return points.map(point=>({t:timeForArcPoint(seg,point),point})).filter(hit=>hit.t>1e-10);
}

/** Return the first true field-change event along an exact straight/circular segment. */
export function nextBoundaryEvent(particle, fields, maxTime) {
  const speed=Math.hypot(particle.vx,particle.vy);
  if (speed<1e-20 || maxTime<=0) return null;
  const seg={x:particle.x,y:particle.y,vx:particle.vx,vy:particle.vy,omega:particle.omega||0};
  const boundaries=getBoundaries(fields);
  let best=null;
  const eps=Math.max(1e-9,Math.min(1e-6,speed*1e-7));
  for (const boundary of boundaries) {
    for (const hit of boundaryCandidates(seg,boundary)) {
      if (hit.t<=1e-10 || hit.t>maxTime+1e-10 || (best && hit.t>=best.t-1e-10)) continue;
      const at=stateOnSegment(seg,hit.t);
      const dir=unit({x:at.vx,y:at.vy});
      const before={x:hit.point.x-dir.x*eps,y:hit.point.y-dir.y*eps};
      const after={x:hit.point.x+dir.x*eps,y:hit.point.y+dir.y*eps};
      const b0=fieldAt(before,fields), b1=fieldAt(after,fields);
      if (Math.abs(b0-b1)>1e-12) best={t:hit.t,point:hit.point,velocity:{x:at.vx,y:at.vy},Bbefore:b0,Bafter:b1};
    }
  }
  return best;
}

/** Piecewise analytic trajectory. Every segment is an exact line or circular arc. */
export function simulateParticle(particle, fields, duration, maxSegments=300) {
  let p={x:Number(particle.x)||0,y:Number(particle.y)||0};
  let v={x:Number(particle.vx)||0,y:Number(particle.vy)||0};
  const q=Number(particle.q)||0, m=Math.max(Number(particle.m)||0,1e-40);
  let t=0, segments=[];
  const speed0=norm(v);
  if (speed0<1e-18 || duration<=0) return {segments, duration:0, speed:speed0};
  for (let i=0;i<maxSegments && t<duration-1e-15;i++) {
    const probe=unit(v);
    const B=fieldAt({x:p.x+probe.x*1e-8,y:p.y+probe.y*1e-8},fields);
    const omega=q*B/m;
    const remaining=duration-t;
    const seg={x:p.x,y:p.y,vx:v.x,vy:v.y,omega,startTime:t,duration:remaining,B};
    const event=nextBoundaryEvent(seg,fields,remaining);
    if (!event) {
      segments.push(seg);
      t=duration;
      break;
    }
    seg.duration=event.t;
    segments.push(seg);
    p={...event.point};
    v={...event.velocity};
    t+=event.t;
    // The exact event point is retained; the next field is selected using a forward probe.
    if (event.t<1e-14) break;
  }
  return {segments,duration:t,speed:speed0};
}

export function stateAt(trajectory, time) {
  const segs=trajectory?.segments||[];
  if (!segs.length) return null;
  const t=Math.max(0,Math.min(time,trajectory.duration));
  let seg=segs[segs.length-1];
  for (const s of segs) if (t<=s.startTime+s.duration+1e-14) { seg=s; break; }
  return {...stateOnSegment(seg,Math.max(0,Math.min(seg.duration,t-seg.startTime))),B:seg.B,omega:seg.omega};
}

export function orbitMetrics(particle,B) {
  const q=Math.abs(Number(particle.q)||0), m=Math.max(Number(particle.m)||0,1e-40), v=Math.hypot(particle.vx||0,particle.vy||0), b=Math.abs(B||0);
  if (q===0 || b===0) return {radius:Infinity,period:Infinity,frequency:0,force:0};
  return {radius:m*v/(q*b),period:TAU*m/(q*b),frequency:q*b/(TAU*m),force:q*v*b};
}

export function helixMetrics({m,q,B,v,angleDeg}) {
  const angle=(angleDeg||0)*Math.PI/180;
  const vp=v*Math.cos(angle), vt=v*Math.sin(angle), qb=Math.abs(q*B);
  const T=qb>0?TAU*m/qb:Infinity;
  return {vParallel:vp,vPerp:vt,radius:qb>0?m*vt/qb:Infinity,period:T,pitch:Number.isFinite(T)?vp*T:Infinity,frequency:Number.isFinite(T)?1/T:0};
}

export function massSpectrometerIon({m,q,U,B,vInput=null}) {
  const qm=Math.abs(q);
  if (!(m>0) || !(qm>0) || !(Math.abs(B)>0)) return {valid:false,reason:'质量、电荷量和偏转磁场必须非零'};
  const energy=qm*Math.abs(U);
  const v=vInput==null?Math.sqrt(2*energy/m):Math.abs(vInput);
  return {valid:true,v,kineticEnergy:vInput==null?energy:0.5*m*v*v,radius:m*v/(qm*Math.abs(B)),qmRatio:qm/m,massToCharge:m/qm,detectorOffset:2*m*v/(qm*Math.abs(B))};
}

export function selectorPasses(v,E,B,tolerance=0.025) {
  if (!(B>0)) return false;
  const target=Math.abs(E/B);
  return target===0 ? Math.abs(v)<1e-12 : Math.abs(v-target)/target<=tolerance;
}

/** Exact trajectory in an ideal uniform crossed-field velocity selector (E along +y, B along +z). */
export function selectorTrajectory({m,q,v,E,B,length=0.12,gap=0.06,samples=240}) {
  m=Math.max(Math.abs(Number(m))||0,1e-40);q=Number(q)||0;v=Math.max(0,Number(v)||0);E=Number(E)||0;B=Number(B)||0;
  const omega=q*B/m,drift=B!==0?E/B:0;
  const at=(t)=>{
    if(Math.abs(omega)<1e-18)return {x:v*t,y:.5*q*E/m*t*t};
    const u=v-drift;
    return {x:drift*t+u*Math.sin(omega*t)/omega,y:-u*(1-Math.cos(omega*t))/omega};
  };
  const characteristicSpeed=Math.max(v,Math.abs(drift),Math.sqrt(Math.abs(q*E*length/m)),1e-6);
  if(v<1e-15&&Math.abs(q*E)<1e-30)return {points:[{x:0,y:0}],time:0,reachedExit:false,hitPlate:false,exitX:0,exitY:0,driftVelocity:drift,omega};
  const tMax=10*length/characteristicSpeed,N=Math.max(80,samples);
  let tEnd=tMax,reachedExit=false,hitPlate=false,prevT=0,prev=at(0);
  for(let i=1;i<=N;i++){
    const t=tMax*i/N,p=at(t),wallReached=Math.abs(p.y)>=gap/2,exitReached=p.x>=length;
    if(wallReached||exitReached){
      let wallTime=Infinity,exitTime=Infinity;
      if(wallReached){let lo=prevT,hi=t;for(let k=0;k<45;k++){const mid=(lo+hi)/2;if(Math.abs(at(mid).y)>=gap/2)hi=mid;else lo=mid;}wallTime=hi;}
      if(exitReached){let lo=prevT,hi=t;for(let k=0;k<45;k++){const mid=(lo+hi)/2;if(at(mid).x>=length)hi=mid;else lo=mid;}exitTime=hi;}
      if(wallTime<=exitTime){tEnd=wallTime;hitPlate=true;}else{tEnd=exitTime;reachedExit=true;}
      break;
    }
    prevT=t;prev=p;
  }
  const points=Array.from({length:Math.max(2,Math.floor(N*(tEnd/tMax))+1)},(_,i)=>at(tEnd*i/(Math.max(2,Math.floor(N*(tEnd/tMax))))));
  const end=at(tEnd);
  return {points,time:tEnd,reachedExit,hitPlate,exitX:end.x,exitY:end.y,driftVelocity:drift,omega};
}

/** Non-relativistic/relativistic half-turn cyclotron model with gap kicks. */
export function simulateCyclotron({m,q,B,U,rfFrequency,phaseDeg=90,boxRadius=0.12,initialSpeed=1e4,relativistic=false,maxCrossings=80}) {
  m=Math.max(Math.abs(m)||0,1e-40); q=Number(q)||0; B=Number(B)||0; U=Math.abs(Number(U)||0);
  const qAbs=Math.abs(q), BAbs=Math.abs(B), Rmax=boxRadius/2;
  if (!qAbs || !BAbs) return {arcs:[],crossings:[],stopped:'无电荷或无磁场，不能形成回旋轨道',maxRadius:Rmax};
  let K=0.5*m*initialSpeed*initialSpeed, t=0;
  const arcs=[],crossings=[];
  const omegaSign=Math.sign(q*B);
  let p={x:0,y:0},v={x:initialSpeed,y:0};
  let stopped='达到演示步数上限';
  for(let n=0;n<maxCrossings;n++) {
    const gamma=relativistic?1+K/(m*CONSTANTS.c**2):1;
    const omega=q*B/(gamma*m);
    const speed=relativistic?CONSTANTS.c*Math.sqrt(1-1/(gamma*gamma)):Math.sqrt(2*K/m);
    if (!Number.isFinite(speed) || speed<1e-4) { stopped='粒子动能耗尽'; break; }
    const radius=speed/Math.abs(omega);
    const halfPeriod=Math.PI/Math.abs(omega);
    const seg={x:p.x,y:p.y,vx:v.x,vy:v.y,omega,startTime:t,duration:halfPeriod,B};
    const center={x:p.x+v.y/omega,y:p.y-v.x/omega};
    const wallHits=circleCircleIntersections(center,radius,{x:0,y:0},boxRadius)
      .map(point=>({point,time:timeForArcPoint(seg,point)}))
      .filter(hit=>hit.time>1e-10&&hit.time<halfPeriod-1e-10)
      .filter(hit=>{const at=stateOnSegment(seg,hit.time);return hit.point.x*at.vx+hit.point.y*at.vy>0;})
      .sort((a,b)=>a.time-b.time);
    const exitHit=wallHits[0]||null;
    const arcDuration=exitHit?exitHit.time:halfPeriod;
    seg.duration=arcDuration;
    arcs.push({...seg,radius,kineticEnergy:K,turn:n,exit:!!exitHit});
    const end=stateOnSegment(seg,arcDuration);
    p={x:end.x,y:end.y}; v={x:end.vx,y:end.vy}; t+=arcDuration;
    if (exitHit) { stopped='粒子到达 D 形盒边缘并被引出'; break; }
    const phase=(Number(phaseDeg)||0)*Math.PI/180;
    const voltage=U*Math.sin(TAU*(Number(rfFrequency)||0)*t+phase);
    const orientation=(n%2===0)?1:-1;
    const deltaK=q*voltage*orientation;
    K=Math.max(0,K+deltaK);
    crossings.push({time:t,voltage,deltaK,kineticEnergy:K,radius:speed/Math.abs(omega),frequency:Math.abs(omega)/TAU});
    if (K<=1e-30) { stopped='电场在狭缝处使粒子减速至停止'; break; }
    // Numerical symmetry: the ideal orbit returns to the gap. Keep the exact computed velocity.
    if (n===maxCrossings-1) stopped='达到演示步数上限';
  }
  const gammaEnd=relativistic?1+K/(m*CONSTANTS.c**2):1;
  const vmax=relativistic?CONSTANTS.c*Math.sqrt(1-1/(gammaEnd*gammaEnd)):Math.sqrt(2*K/m);
  const kMax=relativistic?(Math.sqrt(1+(qAbs*BAbs*Rmax/(m*CONSTANTS.c))**2)-1)*m*CONSTANTS.c**2:(qAbs*qAbs*BAbs*BAbs*Rmax*Rmax)/(2*m);
  return {arcs,crossings,stopped,maxRadius:Rmax,finalTime:t,finalK:K,finalSpeed:vmax,cyclotronFrequency:qAbs*BAbs/(TAU*m),idealFrequency:qAbs*BAbs/(TAU*m),maxKineticEnergy:kMax};
}

export function formatSI(value, unit='', digits=3) {
  if (!Number.isFinite(value)) return '—';
  if (value===0) return `0${unit?` ${unit}`:''}`;
  const abs=Math.abs(value), exp=Math.floor(Math.log10(abs)/3)*3;
  const prefixes={'-12':'p','-9':'n','-6':'μ','-3':'m','0':'','3':'k','6':'M','9':'G'};
  if (exp>=-12 && exp<=9) return `${(value/10**exp).toPrecision(digits)} ${prefixes[exp]}${unit}`.trim();
  return `${value.toExponential(digits-1)}${unit?` ${unit}`:''}`;
}

const ORBIT_STUDY_FACTORS = [0.25, 0.4, 0.55, 0.7, 0.85, 1, 1.15, 1.3, 1.5, 1.75, 2];

/** Calculate a one-variable-at-a-time relation series for classroom exploration. */
export function orbitStudySeries({kind='radius-speed',m,q,v,B}={}) {
  const mass=Number(m),charge=Math.abs(Number(q)),speed=Math.abs(Number(v)),field=Math.abs(Number(B));
  if (!(mass>0) || !(charge>0) || !(field>0) || (kind!=='period-field' && !(speed>0))) {
    throw new RangeError('圆周运动规律探究要求 m、|q|、B 非零；半径关系还要求 v 非零');
  }
  const definitions={
    'radius-speed':{xLabel:'速度 v（m/s）',yLabel:'轨道半径 r（m）',formula:'r = mv / (|q|B)',conclusion:'保持 m、|q|、B 不变，轨道半径 r 与速度 v 成正比。',base:speed,value:x=>orbitMetrics({m:mass,q:charge,vx:x,vy:0},field).radius},
    'radius-field':{xLabel:'磁感应强度 B（T）',yLabel:'轨道半径 r（m）',formula:'r = mv / (|q|B)',conclusion:'保持 m、|q|、v 不变，轨道半径 r 与磁感应强度 B 成反比。',base:field,value:x=>orbitMetrics({m:mass,q:charge,vx:speed,vy:0},x).radius},
    'period-field':{xLabel:'磁感应强度 B（T）',yLabel:'周期 T（s）',formula:'T = 2πm / (|q|B)',conclusion:'保持 m、|q| 不变，回旋周期 T 与磁感应强度 B 成反比，与速度无关。',base:field,value:x=>orbitMetrics({m:mass,q:charge,vx:0,vy:0},x).period},
    'radius-mass':{xLabel:'质量 m（kg）',yLabel:'轨道半径 r（m）',formula:'r = mv / (|q|B)',conclusion:'保持 v、|q|、B 不变，轨道半径 r 与质量 m 成正比。',base:mass,value:x=>orbitMetrics({m:x,q:charge,vx:speed,vy:0},field).radius},
    'radius-charge':{xLabel:'电荷量绝对值 |q|（C）',yLabel:'轨道半径 r（m）',formula:'r = mv / (|q|B)',conclusion:'保持 m、v、B 不变，轨道半径 r 与电荷量绝对值 |q| 成反比。',base:charge,value:x=>orbitMetrics({m:mass,q:x,vx:speed,vy:0},field).radius}
  };
  const definition=definitions[kind];
  if(!definition)throw new RangeError('未知的规律探究类型');
  const points=ORBIT_STUDY_FACTORS.map(factor=>{const x=definition.base*factor;return{x,y:definition.value(x),factor};});
  return {...definition,kind,points,baseValue:definition.value(definition.base),parameters:{m:mass,q:charge,v:speed,B:field}};
}


/**
 * Ideal magnetic focusing for a parallel monoenergetic beam entering a
 * circular uniform-field region from its left boundary.
 * With orbit radius r = mv/(|q|B) equal to field radius R, every trajectory
 * exits at the same boundary point. For +x incidence, the focus side follows
 * the Lorentz-force direction F_y = -q v_x B_z.
 */
export function circularMagneticFocus({center={x:0,y:0},R,m,q,v,B,direction='out',tolerance=1e-6}={}) {
  const radius=Number(R),mass=Number(m),charge=Number(q),speed=Math.abs(Number(v)),field=Math.abs(Number(B));
  if(!(radius>0)||!(mass>0)||charge===0||!Number.isFinite(charge)||!(speed>0)||!(field>0)) {
    throw new RangeError('磁聚焦要求 R、m、v、B 为正值且 q 不为零');
  }
  const bz=direction==='in'?-field:field;
  const orbitRadius=mass*speed/(Math.abs(charge)*field);
  const period=2*Math.PI*mass/(Math.abs(charge)*field);
  const side=-Math.sign(charge*bz);
  return {
    orbitRadius,
    fieldRadius:radius,
    period,
    ratio:orbitRadius/radius,
    matches:Math.abs(orbitRadius-radius)<=Math.max(radius*tolerance,1e-12),
    focusPoint:{x:Number(center.x)||0,y:(Number(center.y)||0)+side*radius},
    direction:direction==='in'?'in':'out'
  };
}


/** Magnetic divergence (collimation): a boundary point source launches into a
 * circular field. For r = R every ray exits with velocity along +x, regardless
 * of its inward launch angle. The source side mirrors with sign(q Bz).
 * Angles are measured relative to the inward radial direction, in degrees.
 */
export function circularMagneticDivergence({angleOffset=0,...params}={}) {
  const ideal=circularMagneticFocus(params);
  const offset=Number(angleOffset);
  if(!Number.isFinite(offset)||Math.abs(offset)>=90) {
    throw new RangeError('发射角必须指向圆形磁场内部');
  }
  const side=Math.sign(Number(params.q)*(ideal.direction==='in'?-1:1));
  return {...ideal,source:ideal.focusPoint,angle:side*90+offset};
}
