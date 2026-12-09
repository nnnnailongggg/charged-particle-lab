/* Exact 2-D motion in piecewise-uniform magnetic fields. SI units throughout. */
export const CONSTANTS = {
  e: 1.602176634e-19,
  me: 9.1093837015e-31,
  mp: 1.67262192369e-27,
  amu: 1.66053906660e-27,
};

export const PARTICLE_PRESETS = {
  electron: { label: '电子', m: CONSTANTS.me, q: -CONSTANTS.e, color: '#c9852c' },
  proton: { label: '质子', m: CONSTANTS.mp, q: CONSTANTS.e, color: '#2878b9' },
  alpha: { label: 'α 粒子', m: 4 * CONSTANTS.amu, q: 2 * CONSTANTS.e, color: '#8061b2' },
  neutron: { label: '中子（不偏转）', m: CONSTANTS.amu, q: 0, color: '#667c91' },
};

const TAU = Math.PI * 2;
const EPS = 1e-10;
const mod = (a, n) => ((a % n) + n) % n;
const dot = (a, b) => a.x * b.x + a.y * b.y;
const cross = (a, b) => a.x * b.y - a.y * b.x;
const norm = (a) => Math.hypot(a.x, a.y);
const unit = (a) => { const n = norm(a) || 1; return { x: a.x / n, y: a.y / n }; };

export function makeArcSectorPoints(arc = {}, radiusFallback = 0.045) {
  const cx = Number.isFinite(Number(arc.cx)) ? Number(arc.cx) : 0;
  const cy = Number.isFinite(Number(arc.cy)) ? Number(arc.cy) : 0;
  const radius = Number.isFinite(Number(arc.radius)) && Number(arc.radius) > 0
    ? Number(arc.radius)
    : (Number.isFinite(Number(radiusFallback)) && Number(radiusFallback) > 0 ? Number(radiusFallback) : 0.045);
  const start = arc.startAngle !== null && arc.startAngle !== undefined && Number.isFinite(Number(arc.startAngle)) ? Number(arc.startAngle) : 90;
  const end = arc.endAngle !== null && arc.endAngle !== undefined && Number.isFinite(Number(arc.endAngle)) ? Number(arc.endAngle) : 180;
  const clockwise = arc.clockwise === true;
  let delta = end - start;
  if (clockwise) {
    while (delta >= 0) delta -= 360;
  } else {
    while (delta <= 0) delta += 360;
  }
  if (Math.abs(delta) > 360) delta = Math.sign(delta) * 360;
  const segments = Math.max(12, Math.min(90, Math.ceil(Math.abs(delta) / 4)));
  const points = arc.closure === 'segment' ? [] : [{ x: cx, y: cy }];
  for (let i = 0; i <= segments; i++) {
    const angle = (start + delta * i / segments) * Math.PI / 180;
    points.push({ x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) });
  }
  return points;
}

export function resolveSceneFieldId(sceneFieldId, sceneFieldToRuntimeId, existingRuntimeIds = new Set()) {
  if (!sceneFieldId) return null;
  const mapped = sceneFieldToRuntimeId?.get(sceneFieldId);
  if (mapped) return mapped;
  return existingRuntimeIds.has(sceneFieldId) ? sceneFieldId : null;
}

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
    side: values.side === 'below' ? 'below' : 'above',
    arc: values.arc && typeof values.arc === 'object' ? { ...values.arc } : null,
    quadrant: ['NE','NW','SW','SE'].includes(values.quadrant) ? values.quadrant : 'NE',
    markers: Array.isArray(values.markers) ? values.markers.slice(0,12).map(marker=>({label:String(marker?.label??'').slice(0,8),positionAngle:Number(marker?.positionAngle)})).filter(marker=>marker.label&&Number.isFinite(marker.positionAngle)) : [],
    demoB: values.demoB === true,
    demoGeometry: values.demoGeometry === true,
    enabled: values.enabled ?? true,
  };
  if (shape === 'triangle' && !base.points) {
    base.points = [{x:base.x,y:base.y},{x:base.x+base.w,y:base.y},{x:base.x+base.w/2,y:base.y+base.h}];
  }
  if (shape === 'polygon' && base.arc && !base.points) {
    base.points = makeArcSectorPoints({ ...base.arc, radius: base.arc.radius ?? base.r });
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
    case 'polyline': {
      const pts=field.points||[];if(pts.length<2)return false;
      const thresholds=[];
      if(p.x<=pts[0].x+1e-12)thresholds.push(pts[0].y);
      if(p.x>=pts.at(-1).x-1e-12)thresholds.push(pts.at(-1).y);
      for(let i=1;i<pts.length;i++){const a=pts[i-1],b=pts[i];if(p.x<a.x-1e-12||p.x>b.x+1e-12)continue;if(a.x===b.x)thresholds.push(a.y,b.y);else thresholds.push(a.y+(b.y-a.y)*(p.x-a.x)/(b.x-a.x));}
      if(!thresholds.length)return false;
      return field.side==='below'?p.y<=Math.max(...thresholds)+1e-12:p.y>=Math.min(...thresholds)-1e-12;
    }
    case 'circle': return (p.x-field.x)**2+(p.y-field.y)**2 <= field.r**2 + 1e-18;
    case 'arcCorner': {
      const sx=field.quadrant==='NW'||field.quadrant==='SW'?-1:1;
      const sy=field.quadrant==='SW'||field.quadrant==='SE'?-1:1;
      const dx=p.x-field.x,dy=p.y-field.y;
      return sx*dx>=-1e-12 && sy*dy>=-1e-12 && dx*dx+dy*dy>=field.r*field.r-1e-12;
    }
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
    } else if (f.shape === 'arcCorner') {
      const sx=f.quadrant==='NW'||f.quadrant==='SW'?-1:1;
      const sy=f.quadrant==='SW'||f.quadrant==='SE'?-1:1;
      out.push({kind:'ray',p:{x:f.x+sx*f.r,y:f.y},d:{x:sx,y:0},field:f});
      out.push({kind:'ray',p:{x:f.x,y:f.y+sy*f.r},d:{x:0,y:sy},field:f});
      out.push({kind:'arc',c:{x:f.x,y:f.y},r:f.r,sx,sy,field:f});
    } else if (f.shape === 'polyline') {
      const pts=f.points||[];if(pts.length<2)continue;
      out.push({kind:'ray',p:pts[0],d:{x:-1,y:0},field:f});
      for(let i=1;i<pts.length;i++)out.push({kind:'segment',p:pts[i-1],q:pts[i],field:f});
      out.push({kind:'ray',p:pts.at(-1),d:{x:1,y:0},field:f});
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

function pointOnBoundaryFeature(point,boundary){
  if(boundary.kind==='ray'){
    const along=(point.x-boundary.p.x)*boundary.d.x+(point.y-boundary.p.y)*boundary.d.y;
    return along>=-1e-10;
  }
  if(boundary.kind==='arc'){
    return boundary.sx*(point.x-boundary.c.x)>=-1e-10 && boundary.sy*(point.y-boundary.c.y)>=-1e-10;
  }
  return true;
}
function boundaryCandidates(seg, boundary) {
  const {x,y,vx,vy,omega}=seg;
  if (Math.abs(omega)<1e-18) {
    if (boundary.kind==='segment') {
      const hit=raySegmentIntersection({x,y},{x:vx,y:vy},boundary.p,boundary.q);
      return hit?[hit]:[];
    }
    if (boundary.kind==='line'||boundary.kind==='ray') {
      const hit=rayLineIntersection({x,y},{x:vx,y:vy},boundary.p,boundary.d);
      return hit&&pointOnBoundaryFeature(hit.point,boundary)?[hit]:[];
    }
    return rayCircleIntersections({x,y},{x:vx,y:vy},boundary.c,boundary.r)
      .filter(hit=>pointOnBoundaryFeature(hit.point,boundary));
  }
  const cx=x+vy/omega, cy=y-vx/omega, r=Math.hypot(vx,vy)/Math.abs(omega);
  const c={x:cx,y:cy};
  let points=[];
  if (boundary.kind==='segment') points=lineCircleIntersections(c,r,boundary.p,{x:boundary.q.x-boundary.p.x,y:boundary.q.y-boundary.p.y},true);
  else if (boundary.kind==='line'||boundary.kind==='ray') points=lineCircleIntersections(c,r,boundary.p,boundary.d,false);
  else points=circleCircleIntersections(c,r,boundary.c,boundary.r);
  return points.filter(point=>pointOnBoundaryFeature(point,boundary))
    .map(point=>({t:timeForArcPoint(seg,point),point})).filter(hit=>hit.t>1e-10);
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

// Pick the local circular orbit belonging to the current magnetic segment.
 // In field-free flight, preview the next curved segment (or retain the last one after exit).
export function trajectoryCircle(trajectory,time=0) {
  const segments=trajectory?.segments||[];
  const curved=seg=>Number.isFinite(seg.omega)&&Math.abs(seg.omega)>1e-18&&Math.hypot(seg.vx,seg.vy)>0;
  const t=Number.isFinite(time)?time:0;
  const active=segments.find(seg=>t>=seg.startTime-1e-14&&t<seg.startTime+seg.duration-1e-14);
  const seg=(active&&curved(active)?active:null)
    ||segments.find(s=>curved(s)&&s.startTime>=t-1e-14)
    ||segments.slice().reverse().find(s=>curved(s)&&s.startTime<=t+1e-14);
  if(!seg)return null;
  const x=seg.x+seg.vy/seg.omega,y=seg.y-seg.vx/seg.omega,r=Math.hypot(seg.vx,seg.vy)/Math.abs(seg.omega);
  if(![x,y,r].every(Number.isFinite)||r<=0)return null;
  return {x,y,r,entry:{x:seg.x,y:seg.y},startTime:seg.startTime,B:seg.B};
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

/**
 * Exact 3-D helical state in a uniform magnetic field B = B z-hat.
 * At t=0 the perpendicular velocity points along +x and the parallel
 * component points along +z. The signed angular frequency qB/m preserves
 * the Lorentz-force handedness for both positive and negative charges.
 */
export function helixStateAt({m,q,B,v,angleDeg=0,t=0}={}) {
  const mass=Number(m),charge=Number(q),field=Number(B),speed=Number(v);
  const angle=Number(angleDeg)*Math.PI/180,time=Number(t);
  if(!(mass>0)||!Number.isFinite(mass)||!Number.isFinite(charge)||
     !Number.isFinite(field)||!(speed>=0)||!Number.isFinite(speed)||
     !Number.isFinite(angle)||!Number.isFinite(time)) {
    throw new RangeError('螺旋运动参数必须为有限数值，且质量为正');
  }
  const vParallel=speed*Math.cos(angle),vPerp=speed*Math.sin(angle);
  const omega=charge*field/mass;
  if(Math.abs(omega)<1e-18) {
    return {x:vPerp*time,y:0,z:vParallel*time,vx:vPerp,vy:0,vz:vParallel,omega,phase:0};
  }
  const phase=omega*time,signedRadius=vPerp/omega;
  return {
    x:signedRadius*Math.sin(phase),
    y:signedRadius*(Math.cos(phase)-1),
    z:vParallel*time,
    vx:vPerp*Math.cos(phase),
    vy:-vPerp*Math.sin(phase),
    vz:vParallel,
    omega,phase
  };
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
