import { makeField, fieldAt, fieldBz, containsPoint, simulateParticle, stateAt } from './physics.js';

const TAU = Math.PI * 2;
const EPS = 1e-12;
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = (v, digits = 3) => Number.isFinite(v) ? Number(v).toPrecision(digits) : '—';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function pointOnSegment(seg, t) {
  const w = seg.omega || 0;
  if (Math.abs(w) < 1e-18) return { x: seg.x + seg.vx * t, y: seg.y + seg.vy * t };
  const s = Math.sin(w * t), c = Math.cos(w * t);
  return { x: seg.x + (seg.vx * s + seg.vy * (1 - c)) / w, y: seg.y + (seg.vy * s - seg.vx * (1 - c)) / w };
}
function velocityOnSegment(seg, t) {
  const w = seg.omega || 0;
  if (Math.abs(w) < 1e-18) return { x: seg.vx, y: seg.vy };
  const c = Math.cos(w * t), s = Math.sin(w * t);
  return { x: seg.vx * c + seg.vy * s, y: seg.vy * c - seg.vx * s };
}
function unit(v) {
  const n = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / n, y: v.y / n };
}
function nearestBoundaryTangent(point, fields) {
  let best = null;
  const consider = (distance, tangent, name) => {
    if (!best || distance < best.distance) best = { distance, tangent: unit(tangent), name };
  };
  for (const f of fields || []) {
    if (!f.enabled || f.shape === 'plane') continue;
    if (f.shape === 'circle') {
      const dx = point.x - f.x, dy = point.y - f.y, rho = Math.hypot(dx, dy);
      consider(Math.abs(rho - f.r), { x: -dy, y: dx }, f.name || '圆形边界');
      continue;
    }
    if (f.shape === 'halfplane' || f.shape === 'strip') {
      const a = (Number(f.angle) || 0) * Math.PI / 180;
      const tangent = { x: Math.cos(a), y: Math.sin(a) };
      const normal = { x: -tangent.y, y: tangent.x };
      const d = (point.x - f.x) * normal.x + (point.y - f.y) * normal.y;
      consider(Math.abs(d), tangent, f.name || '直线边界');
      if (f.shape === 'strip') consider(Math.abs(d - f.width), tangent, (f.name || '双边界') + '（另一侧）');
      continue;
    }
    const pts = f.shape === 'rect'
      ? [{x:f.x,y:f.y},{x:f.x+f.w,y:f.y},{x:f.x+f.w,y:f.y+f.h},{x:f.x,y:f.y+f.h}]
      : (f.points || []);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const dx = b.x - a.x, dy = b.y - a.y, den = dx * dx + dy * dy || 1;
      const t = clamp(((point.x-a.x)*dx + (point.y-a.y)*dy) / den, 0, 1);
      const q = { x: a.x + t * dx, y: a.y + t * dy };
      consider(Math.hypot(point.x-q.x, point.y-q.y), {x:dx,y:dy}, f.name || '多边形边界');
    }
  }
  return best;
}

/** Classify a horizontal ray's intersection with a circular magnetic-field boundary. */
export function classifyCircularImpact(R, impactParameter, tolerance = 1e-6) {
  const radius = Number(R), b = Number(impactParameter);
  if (!(radius > 0) || !Number.isFinite(radius) || !Number.isFinite(b)) {
    throw new RangeError('圆形磁场半径必须为正数，碰撞参数必须是有限数值');
  }
  const ratio = b / radius;
  if (Math.abs(Math.abs(b) - radius) <= Math.max(radius * tolerance, 1e-12)) {
    return { type: 'tangent', ratio, impactParameter: b, entryX: 0, entryY: Math.sign(b || 1) * radius, chordHalfLength: 0 };
  }
  if (Math.abs(b) > radius) {
    return { type: 'miss', ratio, impactParameter: b, clearance: Math.abs(b) - radius, chordHalfLength: 0 };
  }
  const half = Math.sqrt(Math.max(0, radius * radius - b * b));
  return { type: 'crossing', ratio, impactParameter: b, entryX: -half, exitX: half, entryY: b, chordHalfLength: half };
}

/** Convert exact trajectory segments into a classroom-friendly region/event table. */
export function summarizeTrajectory(trajectory, particle, fields = []) {
  const segments = trajectory?.segments || [];
  const mass = Math.max(Number(particle?.m) || 0, 1e-40);
  const charge = Math.abs(Number(particle?.q) || 0);
  return segments.map((seg, index) => {
    const end = pointOnSegment(seg, seg.duration);
    const velocity = velocityOnSegment(seg, seg.duration);
    const speed = Math.hypot(velocity.x, velocity.y);
    const next = segments[index + 1] || null;
    const b0 = Number(seg.B) || 0, b1 = Number(next?.B) || 0;
    let event = '模拟终点';
    if (next) {
      if (Math.abs(b0) < EPS && Math.abs(b1) >= EPS) event = '进入磁场';
      else if (Math.abs(b0) >= EPS && Math.abs(b1) < EPS) event = '离开磁场';
      else if (b0 * b1 < 0) event = '合磁场方向反转';
      else event = '合磁场强度改变';
    }
    const boundary = next ? nearestBoundaryTangent(end, fields) : null;
    const tangentAngle = boundary && speed > 0
      ? Math.atan2(Math.abs(velocity.x * boundary.tangent.y - velocity.y * boundary.tangent.x),
          Math.abs(velocity.x * boundary.tangent.x + velocity.y * boundary.tangent.y)) * 180 / Math.PI
      : null;
    const radius = charge > 0 && Math.abs(b0) > EPS ? mass * speed / (charge * Math.abs(b0)) : Infinity;
    return {
      index: index + 1, startTime: seg.startTime, duration: seg.duration,
      endTime: seg.startTime + seg.duration, B: b0, radius,
      arcAngle: Math.abs((seg.omega || 0) * seg.duration) * 180 / Math.PI,
      end, event, boundaryName: boundary?.name || '', boundaryDistance: boundary?.distance ?? null,
      tangentAngle
    };
  });
}

function chooseCircle(state, getSelectedField) {
  const selected = getSelectedField();
  if (selected?.shape === 'circle' && selected.enabled) return selected;
  return (state.fields || []).find(f => f.shape === 'circle' && f.enabled) || null;
}
function makeCriticalScenario(field, particle, ratio) {
  const R = Number(field.r), B = Math.abs(Number(field.B)), b = ratio * R;
  const impact = classifyCircularImpact(R, b);
  const isolatedField = makeField('circle', { id:'v12-critical-field', name:'临界实验圆形磁场', x:0, y:0, r:R, B, direction:field.direction });
  const m = Math.max(Number(particle.m) || 0, 1e-40), q = Number(particle.q) || 0;
  const speed = Math.max(0, Number(particle.v) || Math.hypot(particle.vx || 0, particle.vy || 0));
  const margin = .65 * R;
  const source = { x: -R - margin, y: b };
  const testParticle = { x:source.x, y:source.y, vx:speed, vy:0, m, q, v:speed, angle:0 };
  const omega = B > 0 ? Math.abs(q) * B / m : 0;
  const duration = omega > 0 ? TAU / omega * 1.15 : Math.max(1e-9, 4 * (R + margin) / Math.max(speed, 1));
  const raw = simulateParticle(testParticle, [isolatedField], duration);
  const firstInside = raw.segments.findIndex(s => Math.abs(s.B) > EPS);
  let trajectory = raw, entry = null, exit = null;
  if (firstInside >= 0) {
    const inside = raw.segments[firstInside];
    entry = { x:inside.x, y:inside.y };
    const exitIndex = raw.segments.findIndex((s, i) => i > firstInside && Math.abs(s.B) < EPS);
    if (exitIndex > firstInside) {
      const lastInside = raw.segments[exitIndex - 1];
      const exitTime = lastInside.startTime + lastInside.duration;
      exit = pointOnSegment(lastInside, lastInside.duration);
      const kept = raw.segments.slice(0, exitIndex);
      kept.push({ ...raw.segments[exitIndex], duration:0 });
      trajectory = { ...raw, segments:kept, duration:exitTime };
    }
  }
  const type = impact.type;
  let title = '', description = '';
  if (type === 'miss') {
    title = '未进入磁场';
    description = '|b| > R：入射直线与圆形磁场区域没有交点，粒子不受该磁场的洛伦兹力。';
  } else if (type === 'tangent') {
    title = '临界相切';
    description = '|b| = R：入射直线与圆形边界只有一个公共点，粒子沿切线掠过边界，不进入磁场区域。';
  } else if (firstInside >= 0) {
    title = '穿入磁场';
    description = '|b| < R：入射直线与圆形边界有两个交点，粒子进入有界磁场后按洛伦兹力方向偏转。';
  } else {
    title = '几何上可入射，但未检测到磁场段';
    description = '请检查磁场强度、区域位置和粒子初始条件。';
  }
  if (type === 'crossing' && firstInside >= 0 && !exit) description += ' 当前演示时长内尚未检测到首次出射。';
  return { R, B, b, ratio, impact, field:isolatedField, particle:testParticle, trajectory, entry, exit, title, description, radius:omega > 0 ? m * speed / (Math.abs(q) * B) : Infinity };
}

function drawCriticalCanvas(canvas, scenario) {
  if (!canvas || !scenario) return;
  const rect = canvas.getBoundingClientRect();
  // Do not create a 1×1 or negative-scale critical diagram while its tab is hidden.
  if (rect.width < 80 || rect.height < 60) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(rect.width * dpr)), h = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0);
  const W = rect.width, H = rect.height, R = scenario.R;
  ctx.fillStyle = '#f8fafc'; ctx.fillRect(0,0,W,H);
  const scale = Math.min((W-70)/(3.25*R), (H-50)/(2.9*R));
  const cx = W*.57, cy = H*.53;
  const to = p => ({ x:cx + p.x*scale, y:cy - p.y*scale });
  const radius = R*scale;
  ctx.save();
  ctx.fillStyle = 'rgba(22,141,141,.10)'; ctx.strokeStyle = 'rgba(22,141,141,.76)'; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.arc(cx,cy,radius,0,TAU); ctx.fill(); ctx.stroke();
  ctx.clip();
  for (let x=cx-radius+14; x<cx+radius; x+=24) for (let y=cy-radius+14; y<cy+radius; y+=24) {
    if (Math.hypot(x-cx,y-cy)>radius-5) continue;
    ctx.fillStyle = scenario.field.direction === 'out' ? 'rgba(22,141,141,.66)' : 'rgba(200,92,104,.72)';
    if (scenario.field.direction === 'out') { ctx.beginPath(); ctx.arc(x,y,1.6,0,TAU); ctx.fill(); }
    else { ctx.strokeStyle='rgba(200,92,104,.72)'; ctx.lineWidth=1.2; ctx.beginPath(); ctx.moveTo(x-3,y-3); ctx.lineTo(x+3,y+3); ctx.moveTo(x-3,y+3); ctx.lineTo(x+3,y-3); ctx.stroke(); }
  }
  ctx.restore();
  const source = to(scenario.particle), top = to({x:0,y:scenario.b});
  ctx.save();
  ctx.strokeStyle = 'rgba(201,133,44,.78)'; ctx.lineWidth = 1.3; ctx.setLineDash([5,4]);
  ctx.beginPath(); ctx.moveTo(14,source.y); ctx.lineTo(W-14,source.y); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#a96c1d'; ctx.font = '10px DM Mono, monospace'; ctx.fillText('b = ' + (scenario.b*100).toFixed(2) + ' cm', 16, source.y-8);
  ctx.fillStyle = '#147f80'; ctx.fillText('R = ' + (R*100).toFixed(2) + ' cm', cx+radius+8, cy+4);
  ctx.fillStyle = '#a96c1d'; ctx.beginPath(); ctx.arc(source.x,source.y,4,0,TAU); ctx.fill();
  ctx.fillText('S',source.x-4,source.y-10);
  ctx.restore();
  const colors = ['#667f98','#168d8d','#c9852c'];
  scenario.trajectory.segments.forEach((seg,index) => {
    const n = Math.max(12,Math.min(220,Math.ceil(Math.abs((seg.omega||0)*seg.duration)/(Math.PI/50))+12));
    ctx.save(); ctx.beginPath();
    for (let i=0;i<=n;i++) {
      const p = to(pointOnSegment(seg,seg.duration*i/n));
      if (i===0) ctx.moveTo(p.x,p.y); else ctx.lineTo(p.x,p.y);
    }
    ctx.strokeStyle = Math.abs(seg.B)>EPS ? colors[1] : colors[0]; ctx.lineWidth = 2.4;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore();
  });
  if (scenario.entry) {
    const p = to(scenario.entry); ctx.fillStyle='#168d8d'; ctx.beginPath(); ctx.arc(p.x,p.y,3.8,0,TAU); ctx.fill();
    ctx.fillStyle='#147f80'; ctx.font='9px DM Mono'; ctx.fillText('入场',p.x+7,p.y-7);
  }
  if (scenario.exit) {
    const p = to(scenario.exit); ctx.fillStyle='#c9852c'; ctx.beginPath(); ctx.arc(p.x,p.y,3.8,0,TAU); ctx.fill();
    ctx.fillStyle='#a66a21'; ctx.font='9px DM Mono'; ctx.fillText('出场',p.x+7,p.y-7);
  }
  const endSeg = scenario.trajectory.segments.at(-1);
  if (endSeg) {
    const p = to(pointOnSegment(endSeg,endSeg.duration));
    ctx.fillStyle='#425b72'; ctx.beginPath(); ctx.arc(p.x,p.y,3.2,0,TAU); ctx.fill();
  }
  ctx.restore();
}

export function bindV12(api) {
  const refresh = () => {
    const state = api.getState(), particle = api.getSelectedParticle();
    if (!state || !particle) {
      $('v12SuperpositionList').textContent = '请先添加带电粒子。';
      $('v12TrajectoryEvents').textContent = '暂无轨迹数据。';
      renderCritical();
      return;
    }
    const point = { x:particle.x, y:particle.y };
    const contributions = (state.fields || []).filter(f => f.enabled).map(f => ({
      name:f.name, inside:containsPoint(f,point), value:containsPoint(f,point) ? fieldBz(f) : 0
    }));
    const total = fieldAt(point,state.fields || []);
    $('v12SuperpositionList').innerHTML = contributions.map(c =>
      '<div class="v12-field-row"><span>' + esc(c.name) + '</span><b>' +
      (c.inside ? (c.value>=0?'+':'') + fmt(c.value) + ' T' : '0 T（区域外）') +
      '</b></div>'
    ).join('') || '<div class="v12-muted">当前没有启用的磁场区域。</div>';
    $('v12SuperpositionTotal').textContent = fmt(total) + ' T';
    $('v12SuperpositionDirection').textContent = Math.abs(total)<EPS ? '合磁场为零' : (total>0?'⊙ 垂直纸面向外':'⊗ 垂直纸面向里');
    const index = state.particles.findIndex(p=>p.id===particle.id);
    const trajectory = state.trajectories?.[index];
    const rows = summarizeTrajectory(trajectory,particle,state.fields || []);
    $('v12TrajectorySummary').textContent = '当前粒子：' + (particle.label || '自定义粒子') + '；轨迹分为 ' + rows.length + ' 段，检测到 ' + Math.max(0,rows.length-1) + ' 次磁场区域切换。';
    $('v12TrajectoryEvents').innerHTML = rows.map(row =>
      '<div class="v12-event-row"><div><b>区域段 ' + row.index + '</b><small>' +
      (row.B===0?'无磁场':(row.B>0?'B ⊙ ':'B ⊗ ') + fmt(Math.abs(row.B)) + ' T') +
      '</small></div><div><b>' + (Number.isFinite(row.radius)?fmt(row.radius*100)+' cm':'直线') +
      '</b><small>转过 ' + row.arcAngle.toFixed(1) + '°</small></div><div><b>' + row.event + '</b><small>' +
      (row.tangentAngle==null?'—':'与边界切线夹角 ' + row.tangentAngle.toFixed(1) + '°') +
      '</small></div></div>'
    ).join('') || '<div class="v12-muted">尚未生成轨迹，请先运行二维实验。</div>';
    renderCritical();
  };
  const renderCritical = () => {
    const state = api.getState(), field = chooseCircle(state,api.getSelectedField), particle = api.getSelectedParticle();
    const canvas = $('criticalCanvas');
    if (!field || !particle) {
      $('criticalStatus').textContent = '请先选择一个已启用的圆形磁场区域和一个粒子；也可以加载临界预设。';
      $('criticalMetrics').innerHTML = '';
      if (canvas) { const r=canvas.getBoundingClientRect(),d=Math.min(window.devicePixelRatio||1,2);canvas.width=Math.max(1,Math.round(r.width*d));canvas.height=Math.max(1,Math.round(r.height*d));const c=canvas.getContext('2d');c.fillStyle='#f8fafc';c.fillRect(0,0,canvas.width,canvas.height); }
      return;
    }
    const ratio = Number($('criticalImpactRatio').value);
    $('criticalImpactOut').textContent = (ratio>=0?'+':'') + ratio.toFixed(2) + ' R';
    const scenario = makeCriticalScenario(field,particle,ratio);
    $('criticalStatus').innerHTML = '<b>' + scenario.title + '</b><span>' + scenario.description + '</span>';
    const qB = Math.abs(particle.q * field.B);
    const metrics = [
      ['碰撞参数 b/R',ratio.toFixed(3)],
      ['轨道半径 r',Number.isFinite(scenario.radius)?fmt(scenario.radius*100)+' cm':'∞'],
      ['半径比 r/R',Number.isFinite(scenario.radius)?(scenario.radius/scenario.R).toFixed(4):'∞'],
      ['首次入场',scenario.entry?'已进入':'未进入'],
      ['首次出场',scenario.exit?'已出射':'未检测到']
    ];
    $('criticalMetrics').innerHTML = metrics.map(m=>'<div class="metric-card"><span>'+m[0]+'</span><strong>'+m[1]+'</strong></div>').join('');
    $('criticalFormula').textContent = '|b| > R：未进入；|b| = R：临界相切；|b| < R：穿入磁场。当前 B=' + fmt(Math.abs(field.B)) + ' T，方向 ' + (field.direction==='out'?'⊙':'⊗') + '。';
    drawCriticalCanvas(canvas,scenario);
  };
  $('criticalImpactRatio').addEventListener('input',renderCritical);
  $('criticalLoadPreset').addEventListener('click',()=>{
    $('criticalImpactRatio').value='1';
    api.loadMagnetPreset('critical');
    refresh();
  });
  $('criticalReset').addEventListener('click',()=>{$('criticalImpactRatio').value='1';renderCritical();});
  window.addEventListener('resize',renderCritical);
  refresh();
  return refresh;
}
