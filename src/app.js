import {
  CONSTANTS, PARTICLE_PRESETS, makeField, fieldBz, fieldAt, containsPoint,
  simulateParticle, stateAt, orbitMetrics, helixMetrics,
  massSpectrometerIon, selectorPasses, selectorTrajectory, simulateCyclotron, formatSI, orbitStudySeries, circularMagneticFocus, circularMagneticDivergence,
} from './physics.js';
import { bindV12 } from './v12.js';

const $ = (id) => document.getElementById(id);
const TAU = Math.PI * 2;
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const fmt = (v,n=3)=>Number.isFinite(v)?Number(v).toPrecision(n):'—';
const expFmt = (v,n=3)=>Number.isFinite(v)?Number(v).toExponential(n-1):'—';
const secFmt = (s)=>Number.isFinite(s)?`${(s*1e6).toFixed(3)} μs`:'—';
const massFmt = (kg)=>`${(kg/CONSTANTS.amu).toFixed(2)} u`;
const colorSet=['#65c8ff','#ffbd66','#b89cff','#7be0c1','#ff8291','#f2d46e','#a8b6ff','#f59bd7','#94d7e7'];

const state={
  module:'magnet',magnetMode:'plane',fields:[makeField('rect',{id:'field-1',name:'矩形匀强磁场',x:-0.045,y:-0.035,w:0.09,h:0.07,B:0.05,direction:'out'})],
  particles:[{id:'p-1',label:'质子',preset:'proton',m:CONSTANTS.mp,q:CONSTANTS.e,x:-0.075,y:0,v:2e5,angle:0,vx:2e5,vy:0,color:PARTICLE_PRESETS.proton.color}],
  selectedField:'field-1',selectedParticle:'p-1',trajectories:[],history:[],simTime:0,duration:0,playing:false,playback:1,addMode:false,
  showGrid:true,showVectors:true,showCircle:false,showCenters:true,showEntry:true,showForce:true,showLabels:true,overlay:false,
  beamParticles:[],beamTrajectories:[],beamFields:[],beamTime:0,beamDuration:0,beamRunning:false,beamMode:null,beamSource:null,beamFocusPoint:null,beamReferencePeriod:0,beamFocusValid:false,beamOrbitRadius:0,beamFieldRadius:0,
};
let refreshV12=()=>{};
let planeView={cx:0,cy:0,scale:3100};
let helixState={B:.05,v:3e5,angle:55,preset:'proton',time:0,playing:false,yaw:-.55,pitch:.55,drag:null};
let cyState={simulation:null,time:0,playing:false,lastStamp:0};
let massState={basicProgress:1,selectorProgress:1,playing:false,selectorPlaying:false,basicSelected:0,selectorSelected:0};

function createParticle(preset='proton',values={}){
  const base=preset==='custom'?{label:'自定义粒子',m:CONSTANTS.mp,q:CONSTANTS.e,color:'#9ed8a8'}:(PARTICLE_PRESETS[preset]||PARTICLE_PRESETS.proton);
  const m=values.m??base.m,q=values.q??base.q,v=values.v??2e5,angle=values.angle??0;
  return {id:values.id??`p-${Date.now()}-${Math.random().toString(36).slice(2,5)}`,label:values.label??base.label,preset,m,q,x:values.x??-.075,y:values.y??0,v,angle,vx:v*Math.cos(angle*Math.PI/180),vy:v*Math.sin(angle*Math.PI/180),color:values.color??base.color};
}
function getSelectedParticle(){return state.particles.find(p=>p.id===state.selectedParticle)||state.particles[0]||null;}
function getSelectedField(){return state.fields.find(f=>f.id===state.selectedField)||state.fields[0]||null;}
function canvasCtx(canvas){const rect=canvas.getBoundingClientRect();const dpr=Math.min(window.devicePixelRatio||1,2);const w=Math.max(1,Math.round(rect.width*dpr)),h=Math.max(1,Math.round(rect.height*dpr));if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);return {ctx,w:rect.width,h:rect.height};}
function worldToScreen(p,view,w,h){return {x:w/2+(p.x-view.cx)*view.scale,y:h/2-(p.y-view.cy)*view.scale};}
function screenToWorld(p,view,w,h){return {x:(p.x-w/2)/view.scale+view.cx,y:-(p.y-h/2)/view.scale+view.cy};}
function screenArrow(ctx,a,b,color,width=2){ctx.save();ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=width;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();const ang=Math.atan2(b.y-a.y,b.x-a.x),len=7;ctx.beginPath();ctx.moveTo(b.x,b.y);ctx.lineTo(b.x-len*Math.cos(ang-.45),b.y-len*Math.sin(ang-.45));ctx.lineTo(b.x-len*Math.cos(ang+.45),b.y-len*Math.sin(ang+.45));ctx.closePath();ctx.fill();ctx.restore();}
function worldLine(ctx,a,b,view,w,h,color,width=1,dash=[]){const p=worldToScreen(a,view,w,h),q=worldToScreen(b,view,w,h);ctx.save();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke();ctx.restore();}
function drawGrid(ctx,view,w,h){
  if(!state.showGrid)return;
  const step=view.scale>4000?.01:view.scale>2200?.02:view.scale>1100?.05:.1;
  const left=view.cx-w/(2*view.scale),right=view.cx+w/(2*view.scale),bottom=view.cy-h/(2*view.scale),top=view.cy+h/(2*view.scale);
  const x0=Math.floor(left/step)*step,y0=Math.floor(bottom/step)*step;
  ctx.save();ctx.lineWidth=1;
  for(let x=x0;x<=right+step;x+=step){const sx=worldToScreen({x,y:0},view,w,h).x;ctx.strokeStyle=Math.abs(x)<step/4?'rgba(133,165,196,.45)':'rgba(107,136,166,.11)';ctx.beginPath();ctx.moveTo(sx,0);ctx.lineTo(sx,h);ctx.stroke();}
  for(let y=y0;y<=top+step;y+=step){const sy=worldToScreen({x:0,y},view,w,h).y;ctx.strokeStyle=Math.abs(y)<step/4?'rgba(133,165,196,.45)':'rgba(107,136,166,.11)';ctx.beginPath();ctx.moveTo(0,sy);ctx.lineTo(w,sy);ctx.stroke();}
  ctx.fillStyle='rgba(154,178,204,.55)';ctx.font='9px DM Mono, monospace';ctx.fillText('x / m',w-42,h/2-8);ctx.fillText('y / m',w/2+8,13);ctx.restore();
}
function fieldPath(ctx,f,view,w,h){
  const to=(p)=>worldToScreen(p,view,w,h);ctx.beginPath();
  if(f.shape==='plane'){ctx.rect(0,0,w,h);return;}
  if(f.shape==='circle'){const c=to({x:f.x,y:f.y});ctx.arc(c.x,c.y,Math.abs(f.r*view.scale),0,TAU);return;}
  if(f.shape==='halfplane'||f.shape==='strip'){
    const a=f.angle*Math.PI/180,t={x:Math.cos(a),y:Math.sin(a)},n={x:-Math.sin(a),y:Math.cos(a)},o={x:f.x,y:f.y};const L=2*Math.max(w,h)/view.scale;
    const pts=f.shape==='halfplane'?[{x:o.x-t.x*L,y:o.y-t.y*L},{x:o.x+t.x*L,y:o.y+t.y*L},{x:o.x+t.x*L+n.x*L*2,y:o.y+t.y*L+n.y*L*2},{x:o.x-t.x*L+n.x*L*2,y:o.y-t.y*L+n.y*L*2}]:[{x:o.x-t.x*L,y:o.y-t.y*L},{x:o.x+t.x*L,y:o.y+t.y*L},{x:o.x+t.x*L+n.x*f.width,y:o.y+t.y*L+n.y*f.width},{x:o.x-t.x*L+n.x*f.width,y:o.y-t.y*L+n.y*f.width}];
    pts.forEach((p,i)=>{const s=to(p);if(i===0)ctx.moveTo(s.x,s.y);else ctx.lineTo(s.x,s.y)});ctx.closePath();return;
  }
  let pts=[];
  if(f.shape==='rect')pts=[{x:f.x,y:f.y},{x:f.x+f.w,y:f.y},{x:f.x+f.w,y:f.y+f.h},{x:f.x,y:f.y+f.h}];else pts=f.points||[];
  pts.forEach((p,i)=>{const s=to(p);if(i===0)ctx.moveTo(s.x,s.y);else ctx.lineTo(s.x,s.y)});ctx.closePath();
}
function drawField(ctx,f,view,w,h,index=0){
  if(!f.enabled)return;
  const outward=f.direction==='out';const tint=outward?'rgba(70,177,170,.15)':'rgba(229,112,128,.13)';const stroke=outward?'rgba(91,220,203,.72)':'rgba(255,143,153,.72)';
  ctx.save();fieldPath(ctx,f,view,w,h);ctx.fillStyle=tint;ctx.fill();ctx.strokeStyle=stroke;ctx.lineWidth=1.2;ctx.setLineDash(f.shape==='halfplane'||f.shape==='strip'?[5,4]:[]);ctx.stroke();ctx.setLineDash([]);ctx.clip();
  const step=Math.max(22,Math.min(42,view.scale*.012));ctx.fillStyle=outward?'rgba(111,229,212,.75)':'rgba(255,145,156,.8)';ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=1.25;
  for(let x=step/2;x<w;x+=step){for(let y=step/2;y<h;y+=step){
    const p=screenToWorld({x,y},view,w,h);if(!containsPoint(f,p))continue;
    if(outward){ctx.beginPath();ctx.arc(x,y,1.7,0,TAU);ctx.fill();}else{ctx.beginPath();ctx.moveTo(x-3,y-3);ctx.lineTo(x+3,y+3);ctx.moveTo(x-3,y+3);ctx.lineTo(x+3,y-3);ctx.stroke();}
  }}
  ctx.restore();
  const labelPos=f.shape==='circle'?{x:f.x,y:f.y}:{x:f.x+(f.w||0)/2,y:f.y+(f.h||0)/2};const s=toLabel(labelPos,view,w,h);
  ctx.save();ctx.font='10px DM Mono, monospace';ctx.fillStyle=outward?'#8ce8d8':'#ffb2bb';ctx.fillText(`B = ${Math.abs(f.B).toFixed(3)} T`,s.x+6,s.y-7);ctx.restore();
}
function toLabel(p,view,w,h){return worldToScreen(p,view,w,h)}
function segmentPoint(seg,t){const {x,y,vx,vy,omega}=seg;if(Math.abs(omega)<1e-18)return{x:x+vx*t,y:y+vy*t};const s=Math.sin(omega*t),c=Math.cos(omega*t);return{x:x+(vx*s+vy*(1-c))/omega,y:y+(vy*s-vx*(1-c))/omega};}
function segmentVelocity(seg,t){const {vx,vy,omega}=seg;if(Math.abs(omega)<1e-18)return{x:vx,y:vy};const c=Math.cos(omega*t),s=Math.sin(omega*t);return{x:vx*c+vy*s,y:vy*c-vx*s};}
function drawTrajectory(ctx,traj,upto,view,w,h,color,alpha=1,width=2){
  if(!traj?.segments?.length)return;ctx.save();ctx.globalAlpha=alpha;ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();let started=false;
  for(const seg of traj.segments){if(upto<seg.startTime)break;const t=clamp(upto-seg.startTime,0,seg.duration);const angle=Math.abs(seg.omega*t);const n=Math.max(2,Math.min(180,Math.ceil(angle/(Math.PI/28))+2));for(let i=0;i<=n;i++){const ti=t*i/n,p=worldToScreen(segmentPoint(seg,ti),view,w,h);if(!started){ctx.moveTo(p.x,p.y);started=true;}else ctx.lineTo(p.x,p.y);}if(t<seg.duration)break;}
  ctx.stroke();ctx.restore();
}
function drawCircle(ctx,c,r,view,w,h,color,dash=[4,4],width=1){const p=worldToScreen(c,view,w,h);ctx.save();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.beginPath();ctx.arc(p.x,p.y,Math.abs(r*view.scale),0,TAU);ctx.stroke();ctx.restore();}
function drawParticle(ctx,p,ps,view,w,h,selected){const s=worldToScreen(p,view,w,h);ctx.save();ctx.shadowColor=ps.color;ctx.shadowBlur=selected?14:7;ctx.fillStyle=ps.color;ctx.beginPath();ctx.arc(s.x,s.y,selected?5.8:4.2,0,TAU);ctx.fill();ctx.shadowBlur=0;ctx.strokeStyle='#081321';ctx.lineWidth=1.5;ctx.stroke();if(selected){ctx.strokeStyle=ps.color+'88';ctx.setLineDash([3,4]);ctx.beginPath();ctx.arc(s.x,s.y,11,0,TAU);ctx.stroke();ctx.setLineDash([]);}if(state.showLabels){ctx.fillStyle='#eaf1fa';ctx.font='10px DM Mono, monospace';ctx.fillText(ps.label,s.x+9,s.y-8);}ctx.restore();}
function drawVector(ctx,origin,vec,view,w,h,color,label,scaleWorld){const a=worldToScreen(origin,view,w,h);const mag=Math.hypot(vec.x,vec.y);if(mag<1e-20)return;const n={x:vec.x/mag,y:vec.y/mag};const len=scaleWorld*view.scale;const b={x:a.x+n.x*len,y:a.y-n.y*len};screenArrow(ctx,a,b,color,2);ctx.save();ctx.font='10px DM Mono, monospace';ctx.fillStyle=color;ctx.fillText(label,b.x+5,b.y-5);ctx.restore();}
function drawPlane(){
  const canvas=$('planeCanvas');if(!canvas)return;const {ctx,w,h}=canvasCtx(canvas);ctx.clearRect(0,0,w,h);const grad=ctx.createLinearGradient(0,0,w,h);grad.addColorStop(0,'#0a1828');grad.addColorStop(1,'#091321');ctx.fillStyle=grad;ctx.fillRect(0,0,w,h);
  drawGrid(ctx,planeView,w,h);state.fields.forEach((f,i)=>drawField(ctx,f,planeView,w,h,i));
  const selectedField=getSelectedField();if(selectedField){ctx.save();ctx.fillStyle='#ffcf78';ctx.strokeStyle='#091321';ctx.lineWidth=1.5;if(selectedField.points){selectedField.points.forEach(pt=>{const sp=worldToScreen(pt,planeView,w,h);ctx.beginPath();ctx.arc(sp.x,sp.y,5,0,TAU);ctx.fill();ctx.stroke();});}else if(selectedField.shape==='circle'){const sp=worldToScreen({x:selectedField.x+selectedField.r,y:selectedField.y},planeView,w,h);ctx.beginPath();ctx.arc(sp.x,sp.y,5,0,TAU);ctx.fill();ctx.stroke();}else if(selectedField.shape==='rect'){const sp=worldToScreen({x:selectedField.x+selectedField.w,y:selectedField.y+selectedField.h},planeView,w,h);ctx.beginPath();ctx.arc(sp.x,sp.y,5,0,TAU);ctx.fill();ctx.stroke();}ctx.restore();}
  if(state.overlay){state.history.forEach((item)=>item.trajectories.forEach((t,i)=>drawTrajectory(ctx,t,t.duration,planeView,w,h,colorSet[(i+4)%colorSet.length],.23,1.3)));}
  state.particles.forEach((p,i)=>{const traj=state.trajectories[i];if(!traj)return;drawTrajectory(ctx,traj,state.simTime,planeView,w,h,p.color,.9,2);if(state.showEntry){traj.segments.slice(1).forEach(seg=>{const a=worldToScreen({x:seg.x,y:seg.y},planeView,w,h);ctx.fillStyle='#e9f2fa';ctx.beginPath();ctx.arc(a.x,a.y,2.7,0,TAU);ctx.fill();});}
    const st=stateAt(traj,state.simTime);if(!st)return;drawParticle(ctx,p,st,planeView,w,h,p.id===state.selectedParticle);
    if(p.id===state.selectedParticle){const B=fieldAt({x:st.x+st.vx/(Math.hypot(st.vx,st.vy)||1)*1e-8,y:st.y+st.vy/(Math.hypot(st.vx,st.vy)||1)*1e-8},state.fields);if(state.showVectors){drawVector(ctx,{x:st.x,y:st.y},{x:st.vx,y:st.vy},planeView,w,h,'#73c5ff','v',.018);if(state.showForce){const F={x:p.q*st.vy*B,y:-p.q*st.vx*B};drawVector(ctx,{x:st.x,y:st.y},F,planeView,w,h,'#ffbd66','F洛',.013);}}
      if(state.showCircle&&Math.abs(st.omega)>1e-18){const c={x:st.x+st.vy/st.omega,y:st.y-st.vx/st.omega};const r=Math.hypot(st.vx,st.vy)/Math.abs(st.omega);drawCircle(ctx,c,r,planeView,w,h,'rgba(255,189,102,.8)',[3,4],1.3);}
      if(state.showCenters&&Math.abs(st.omega)>1e-18){const c={x:st.x+st.vy/st.omega,y:st.y-st.vx/st.omega};const sc=worldToScreen(c,planeView,w,h);ctx.fillStyle='#ffbd66';ctx.beginPath();ctx.arc(sc.x,sc.y,3,0,TAU);ctx.fill();ctx.fillStyle='#ffcf91';ctx.font='9px DM Mono, monospace';ctx.fillText('O',sc.x+6,sc.y-5);const p0=worldToScreen({x:st.x,y:st.y},planeView,w,h);worldLine(ctx,c,{x:st.x,y:st.y},planeView,w,h,'rgba(255,189,102,.7)',1,[3,3]);}
    }
  });
  if(state.particles.length===0){ctx.fillStyle='rgba(180,199,220,.6)';ctx.font='12px Noto Sans SC';ctx.textAlign='center';ctx.fillText('添加一个带电粒子，开始实验',w/2,h/2);ctx.textAlign='left';}
  const sel=getSelectedParticle(),traj=state.trajectories[state.particles.findIndex(p=>p.id===sel?.id)];const st=sel&&traj?stateAt(traj,state.simTime):null;
  if(st){const s=worldToScreen({x:st.x,y:st.y},planeView,w,h);$('canvasReadout').textContent=`x：${(st.x*100).toFixed(2)} cm　y：${(st.y*100).toFixed(2)} cm`;}
}
function updateDuration(){
  const periods=state.particles.map(p=>{const B=Math.max(...state.fields.filter(f=>f.enabled).map(f=>Math.abs(f.B)),0);return p.q&&B?TAU*p.m/(Math.abs(p.q)*B):0;}).filter(v=>v>0&&Number.isFinite(v));
  state.duration=periods.length?clamp(Math.max(...periods)*3,1e-10,1e-3):4e-6;
  state.simTime=clamp(state.simTime,0,state.duration);
  $('timeSlider').max=1000;$('durationLabel').textContent=`演示时长 ${(state.duration*1e6).toFixed(2)} μs`;$('timeEndLabel').textContent=`${(state.duration*1e6).toFixed(2)} μs`;
}
function rebuildTrajectories(keepHistory=false){
  if(keepHistory&&state.overlay&&state.trajectories.length)state.history.push({trajectories:state.trajectories.map(t=>({...t,segments:t.segments.map(s=>({...s}))}))});
  updateDuration();state.trajectories=state.particles.map(p=>simulateParticle(p,state.fields,state.duration));state.simTime=0;$('timeSlider').value=0;updateMetrics();drawPlane();drawOrbitStudy();refreshV12();
}
function updateMetrics(){
  const p=getSelectedParticle();if(!p){$('selectedInfo').innerHTML='<div><b>未添加粒子</b><small>请先添加粒子</small></div>';return;}
  const i=state.particles.findIndex(x=>x.id===p.id),traj=state.trajectories[i],st=traj?stateAt(traj,state.simTime):null;
  const speed=st?Math.hypot(st.vx,st.vy):p.v, B=st?fieldAt({x:st.x+st.vx/(speed||1)*1e-8,y:st.y+st.vy/(speed||1)*1e-8},state.fields):fieldAt({x:p.x,y:p.y},state.fields),met=orbitMetrics({m:p.m,q:p.q,vx:speed,vy:0},B),energy=.5*p.m*speed*speed;
  const label=p.label||'自定义粒子';$('selectedInfo').innerHTML=`<span class="particle-avatar" style="color:${p.color}">${p.q<0?'e⁻':p.q>0?'p⁺':'0'}</span><div><b>${label}</b><small>${p.q<0?'负电':p.q>0?'正电':'不带电'} · 当前选中</small></div>`;
  $('metricSpeed').textContent=expFmt(speed);$('metricRadius').textContent=Number.isFinite(met.radius)?(met.radius*100).toFixed(3):'∞';$('metricPeriod').textContent=Number.isFinite(met.period)?(met.period*1e6).toFixed(3):'—';$('metricEnergy').textContent=expFmt(energy);
  const rel=Math.abs(speed-p.v)/Math.max(p.v,1);$('energyCheck').textContent=`当前速率相对初值变化 ${(rel*100).toExponential(1)}%；纯磁场中理论值为 0。`;
  $('simTimeLabel').textContent=`${(state.simTime*1e6).toFixed(3)} μs`;$('timeSlider').value=Math.round(state.simTime/state.duration*1000||0);
}
function drawOrbitStudy(){
  const panel=$('orbitStudyPanel'),canvas=$('orbitStudyChart');if(!panel?.open||!canvas)return;
  const p=getSelectedParticle();if(!p){$('orbitStudyBase').textContent='请先添加粒子';$('orbitStudyConclusion').textContent='当前没有选中粒子。';return;}
  const B=Math.abs(fieldAt({x:p.x,y:p.y},state.fields)),kind=$('orbitStudyType').value;
  let series;
  try{series=orbitStudySeries({kind,m:p.m,q:p.q,v:p.v,B});}
  catch(err){$('orbitStudyBase').textContent=p.label+' · B='+expFmt(B)+' T';$('orbitStudyConclusion').textContent=err.message;const {ctx,w,h}=canvasCtx(canvas);ctx.clearRect(0,0,w,h);return;}
  $('orbitStudyBase').textContent=p.label+' · m='+expFmt(p.m)+' kg · |q|='+expFmt(Math.abs(p.q))+' C · v='+expFmt(p.v)+' m/s · B='+expFmt(B)+' T';
  $('orbitStudyConclusion').textContent=series.conclusion+'  '+series.formula;
  const {ctx,w,h}=canvasCtx(canvas);if(w<80||h<80)return;ctx.fillStyle='#081421';ctx.fillRect(0,0,w,h);
  const pad={left:78,right:20,top:22,bottom:48},pw=w-pad.left-pad.right,ph=h-pad.top-pad.bottom;
  const xs=series.points.map(x=>x.x),ys=series.points.map(x=>x.y),xmin=Math.min(...xs),xmax=Math.max(...xs),ymin0=Math.min(...ys),ymax0=Math.max(...ys);
  const yp=(ymax0-ymin0)*.12||Math.max(Math.abs(ymax0)*.12,1e-30),ymin=Math.max(0,ymin0-yp),ymax=ymax0+yp;
  const sx=x=>pad.left+(x-xmin)/(xmax-xmin||1)*pw,sy=y=>pad.top+(ymax-y)/(ymax-ymin||1)*ph;
  ctx.font='10px DM Mono, monospace';ctx.textAlign='right';ctx.textBaseline='middle';
  for(let i=0;i<=4;i++){const value=ymin+(ymax-ymin)*i/4,yy=sy(value);ctx.strokeStyle='rgba(104,137,170,.18)';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(pad.left,yy);ctx.lineTo(w-pad.right,yy);ctx.stroke();ctx.fillStyle='#8299b0';ctx.fillText(expFmt(value,2),pad.left-8,yy);}
  ctx.textAlign='center';ctx.textBaseline='top';[0,.5,1].forEach(f=>{const value=xmin+(xmax-xmin)*f,xx=sx(value);ctx.strokeStyle='rgba(104,137,170,.12)';ctx.beginPath();ctx.moveTo(xx,pad.top);ctx.lineTo(xx,pad.top+ph);ctx.stroke();ctx.fillStyle='#8299b0';ctx.fillText(expFmt(value,2),xx,pad.top+ph+7);});
  ctx.strokeStyle='#6d8cab';ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(pad.left,pad.top);ctx.lineTo(pad.left,pad.top+ph);ctx.lineTo(w-pad.right,pad.top+ph);ctx.stroke();
  ctx.beginPath();series.points.forEach((pt,i)=>i?ctx.lineTo(sx(pt.x),sy(pt.y)):ctx.moveTo(sx(pt.x),sy(pt.y)));ctx.strokeStyle='#68cfc8';ctx.lineWidth=2.5;ctx.shadowColor='rgba(104,207,200,.3)';ctx.shadowBlur=8;ctx.stroke();ctx.shadowBlur=0;
  series.points.forEach(pt=>{ctx.beginPath();ctx.arc(sx(pt.x),sy(pt.y),pt.factor===1?4.8:2.8,0,TAU);ctx.fillStyle=pt.factor===1?'#f5c76b':'#8dded8';ctx.fill();});
  ctx.fillStyle='#9eb4c9';ctx.textAlign='center';ctx.textBaseline='bottom';ctx.fillText(series.yLabel,pad.left+pw/2,14);ctx.textBaseline='top';ctx.fillText(series.xLabel,pad.left+pw/2,h-17);
}

function renderFieldList(){
  $('fieldCount').textContent=`${state.fields.length} 个区域`;
  $('fieldList').innerHTML=state.fields.map(f=>`<button class="field-row ${f.id===state.selectedField?'active':''}" data-field-id="${f.id}"><i class="field-color" style="background:${f.direction==='out'?'#59d8c5':'#ff8996'}"></i><span>${f.name}</span><small>${f.B.toFixed(3)} T</small></button>`).join('');
  $('fieldList').querySelectorAll('[data-field-id]').forEach(b=>b.addEventListener('click',()=>{state.selectedField=b.dataset.fieldId;renderFieldList();renderFieldEditor();drawPlane();drawOrbitStudy();refreshV12();}));renderFieldEditor();
}
function editorInput(label,key,value,unit='',step='0.001',wide=false){return `<div class="editor-field ${wide?'wide':''}"><label>${label}</label><input type="number" data-field-key="${key}" value="${Number(value).toPrecision(5)}" step="${step}"><span class="editor-unit">${unit}</span></div>`;}
function renderFieldEditor(){
  const f=getSelectedField(),box=$('fieldEditor');if(!f){box.innerHTML='';return;}
  let html=editorInput('磁感应强度 B','B',f.B,'T','0.001')+`<div class="editor-field"><label>磁场方向</label><select data-field-key="direction"><option value="out" ${f.direction==='out'?'selected':''}>⊙ 垂直纸面向外</option><option value="in" ${f.direction==='in'?'selected':''}>⊗ 垂直纸面向里</option></select></div>`;
  html+=editorInput('参考点 x','x',f.x,'m','0.001')+editorInput('参考点 y','y',f.y,'m','0.001');
  if(f.shape==='rect')html+=editorInput('宽度 w','w',f.w,'m','0.001')+editorInput('高度 h','h',f.h,'m','0.001');
  if(f.shape==='circle')html+=editorInput('半径 r','r',f.r,'m','0.001');
  if(f.shape==='halfplane'||f.shape==='strip'){html+=editorInput('边界方向角','angle',f.angle,'°','1');if(f.shape==='strip')html+=editorInput('两边界间距','width',f.width,'m','0.001');}
  if(f.shape==='triangle'||f.shape==='polygon')html+=`<div class="editor-field wide"><label>顶点坐标（x,y；单位 m）</label><textarea data-field-key="points" rows="3" style="width:100%;background:#0b1728;color:#dce8f5;border:1px solid var(--line);border-radius:7px;padding:7px;font:9px 'DM Mono'">${(f.points||[]).map(p=>`${p.x.toFixed(3)}, ${p.y.toFixed(3)}`).join('\n')}</textarea></div>`;
  html+=`<div class="editor-field wide"><label>区域名称</label><input data-field-key="name" type="text" value="${f.name}"></div><div class="editor-field wide"><button class="btn btn-quiet" id="deleteField" type="button">删除当前磁场区域</button></div>`;
  box.innerHTML=html;
  box.querySelectorAll('[data-field-key]').forEach(input=>input.addEventListener('change',()=>{
    const key=input.dataset.fieldKey;if(key==='points'){const pts=input.value.split('\n').map(s=>s.trim()).filter(Boolean).map(s=>s.split(/[，,\s]+/).map(Number)).filter(a=>a.length>=2&&a.every(Number.isFinite)).map(a=>({x:a[0],y:a[1]}));if(pts.length>=3)f.points=pts;}
    else if(key==='direction'||key==='name')f[key]=input.value;else f[key]=Number(input.value);
    rebuildTrajectories(true);renderFieldList();
  }));
  $('deleteField').addEventListener('click',()=>{state.fields=state.fields.filter(x=>x.id!==f.id);state.selectedField=state.fields[0]?.id||null;renderFieldList();rebuildTrajectories(true);});
}
function renderParticleList(){
  $('particleCount').textContent=`${state.particles.length} 个粒子`;
  $('particleList').innerHTML=state.particles.map(p=>`<button class="particle-row ${p.id===state.selectedParticle?'active':''}" data-particle-id="${p.id}"><i class="particle-color" style="background:${p.color}"></i><span>${p.label}</span><small>${p.q<0?'−':p.q>0?'+':'0'}</small></button>`).join('');
  $('particleList').querySelectorAll('[data-particle-id]').forEach(b=>b.addEventListener('click',()=>{state.selectedParticle=b.dataset.particleId;renderParticleList();renderParticleEditor();updateMetrics();drawPlane();drawOrbitStudy();refreshV12();}));renderParticleEditor();
}
function renderParticleEditor(){
  const p=getSelectedParticle(),box=$('particleEditor');if(!p){box.innerHTML='';return;}
  box.innerHTML=`<div class="editor-field"><label>质量 m（kg）</label><input type="number" data-particle-key="m" value="${p.m}" step="1e-30" min="1e-40"></div><div class="editor-field"><label>电荷量 q（C）</label><input type="number" data-particle-key="q" value="${p.q}" step="1e-20"></div><div class="editor-field"><label>初始位置 x（cm）</label><input type="number" data-particle-key="xcm" value="${(p.x*100).toFixed(3)}" step="0.1"></div><div class="editor-field"><label>初始位置 y（cm）</label><input type="number" data-particle-key="ycm" value="${(p.y*100).toFixed(3)}" step="0.1"></div><div class="editor-field"><label>初速度大小 v（m/s）</label><input type="number" data-particle-key="v" value="${p.v}" step="1000" min="0"></div><div class="editor-field"><label>初速度方向 θ</label><input type="number" data-particle-key="angle" value="${p.angle.toFixed(2)}" step="1"></div><div class="editor-field"><label>初始动能（eV）</label><input type="number" data-particle-key="energyEV" value="${(.5*p.m*p.v*p.v/CONSTANTS.e).toPrecision(5)}" step="1" min="0"></div><div class="editor-field"><label>电荷符号可正可负</label><span style="font-size:9px;color:var(--dim)">${p.q<0?'负电荷':p.q>0?'正电荷':'中性粒子'}</span></div><div class="editor-field wide"><label>粒子名称</label><input type="text" data-particle-key="label" value="${p.label}"></div><div class="editor-field wide"><button class="btn btn-quiet" id="deleteParticle" type="button">删除当前粒子</button></div>`;
  box.querySelectorAll('[data-particle-key]').forEach(input=>input.addEventListener('change',()=>{
    const k=input.dataset.particleKey,v=input.type==='text'?input.value:Number(input.value);
    if(k==='xcm')p.x=v/100;else if(k==='ycm')p.y=v/100;else if(k==='energyEV')p.v=Math.sqrt(Math.max(0,2*v*CONSTANTS.e/p.m));else p[k]=v;
    if(k==='m')p.m=Math.max(1e-40,p.m);
    if(['v','angle','energyEV','m'].includes(k)){p.v=Math.max(0,p.v);p.vx=p.v*Math.cos(p.angle*Math.PI/180);p.vy=p.v*Math.sin(p.angle*Math.PI/180);}
    rebuildTrajectories(true);renderParticleList();
  }));
  $('deleteParticle').addEventListener('click',()=>{state.particles=state.particles.filter(x=>x.id!==p.id);state.selectedParticle=state.particles[0]?.id||null;renderParticleList();rebuildTrajectories(true);});
}
function addField(shape){
  const names={plane:'无限大匀强磁场',halfplane:'单边界磁场',strip:'双边界磁场',rect:'矩形磁场',circle:'圆形磁场',triangle:'三角形磁场',polygon:'多边形磁场'};
  const f=makeField(shape,{id:`field-${Date.now()}`,name:names[shape]||'磁场区域',x:-.04,y:-.03,B:.05,direction:'out'});state.fields.push(f);state.selectedField=f.id;renderFieldList();rebuildTrajectories(true);
}
function addParticle(preset='proton',x=-.075,y=0){const p=createParticle(preset,{x,y,color:colorSet[state.particles.length%colorSet.length]});state.particles.push(p);state.selectedParticle=p.id;renderParticleList();rebuildTrajectories(true);}
function setParticlesFromPreset(items){state.particles=items.map((p,i)=>createParticle(p.preset||'proton',{...p,id:`p-${Date.now()}-${i}`,color:p.color||colorSet[i%colorSet.length]}));state.selectedParticle=state.particles[0]?.id||null;renderParticleList();}
function loadMagnetPreset(name){
  state.history=[];state.overlay=false;$('overlayTrails').checked=false;
  const baseParticle={preset:'proton',x:-.075,y:0,v:2e5,angle:0};
  switch(name){
    case 'single':state.fields=[makeField('halfplane',{id:'field-1',name:'单直线边界',x:0,y:0,angle:90,B:.05,direction:'out'})];setParticlesFromPreset([baseParticle]);break;
    case 'double':state.fields=[makeField('strip',{id:'field-1',name:'平行双边界区域',x:-.03,y:-.07,angle:0,width:.14,B:.05,direction:'out'})];setParticlesFromPreset([baseParticle]);break;
    case 'rectangle':state.fields=[makeField('rect',{id:'field-1',name:'矩形磁场',x:-.045,y:-.04,w:.09,h:.08,B:.05,direction:'out'})];setParticlesFromPreset([baseParticle]);break;
    case 'circle':state.fields=[makeField('circle',{id:'field-1',name:'圆形磁场',x:0,y:0,r:.05,B:.05,direction:'out'})];setParticlesFromPreset([{...baseParticle,x:-.08,y:0}]);break;
    case 'critical':state.fields=[makeField('circle',{id:'field-1',name:'临界圆形磁场',x:0,y:0,r:.04,B:.05,direction:'out'})];setParticlesFromPreset([{...baseParticle,x:-.09,y:.04,v:2e5,angle:0}]);break;
    case 'shrink':state.fields=[makeField('circle',{id:'field-1',name:'放缩圆演示磁场',x:0,y:0,r:.06,B:.05,direction:'out'})];setParticlesFromPreset([{...baseParticle,x:-.08,y:0,v:1.5e5}]);break;
    case 'rotate':state.fields=[makeField('circle',{id:'field-1',name:'旋转圆演示磁场',x:0,y:0,r:.06,B:.05,direction:'out'})];setParticlesFromPreset([{...baseParticle,x:-.08,y:0,v:2e5,angle:25}]);break;
    case 'translate':state.fields=[makeField('circle',{id:'field-1',name:'平移圆演示磁场',x:0,y:0,r:.055,B:.05,direction:'out'})];setParticlesFromPreset([{...baseParticle,x:-.08,y:.012}]);break;
    case 'reverse':state.fields=[makeField('rect',{id:'field-1',name:'正向磁场',x:-.055,y:-.045,w:.055,h:.09,B:.05,direction:'out'}),makeField('rect',{id:'field-2',name:'反向磁场',x:0,y:-.045,w:.055,h:.09,B:.08,direction:'in'})];setParticlesFromPreset([baseParticle]);break;
    case 'focus':case 'converge':{
      state.fields=[makeField('circle',{id:'field-1',name:'粒子束圆形磁场',x:0,y:0,r:.055,B:.05,direction:'out'})];
      const count=13;setParticlesFromPreset(Array.from({length:count},(_,i)=>({preset:'proton',x:-.075,y:(i-(count-1)/2)*.0016,v:2e5,angle:name==='focus'?0:(i-(count-1)/2)*.7})));
      break;
    }
  }
  state.selectedField=state.fields[0]?.id||null;state.simTime=0;renderFieldList();rebuildTrajectories();
}
function syncRangeNumber(rangeId,numId,callback){const r=$(rangeId),n=$(numId);if(!r||!n)return;const apply=(v,from)=>{const val=Number(v);if(!Number.isFinite(val))return;if(from!=='range')r.value=val;if(from!=='number')n.value=val;callback(val);};r.addEventListener('input',()=>apply(r.value,'range'));n.addEventListener('change',()=>apply(n.value,'number'));}

// Canvas interactions: drag particles, velocity arrows and fields; wheel zoom; drag blank canvas to pan.
let planeDrag=null;
function setupPlaneInteractions(){
  const c=$('planeCanvas');
  c.addEventListener('pointerdown',e=>{
    const rect=c.getBoundingClientRect(),s={x:e.clientX-rect.left,y:e.clientY-rect.top},w=rect.width,h=rect.height,p=screenToWorld(s,planeView,w,h);
    if(state.addMode){addParticle($('newParticlePreset').value,p.x,p.y);state.addMode=false;$('addModeToggle').classList.remove('active');c.style.cursor='default';return;}
    const sel=getSelectedParticle(),idx=state.particles.findIndex(x=>x.id===sel?.id),tr=state.trajectories[idx],st=tr?stateAt(tr,state.simTime):null;
    if(sel&&st){const sp=worldToScreen({x:st.x,y:st.y},planeView,w,h);const speed=Math.hypot(st.vx,st.vy)||1;const tip=worldToScreen({x:st.x+st.vx/speed*.018,y:st.y+st.vy/speed*.018},planeView,w,h);
      if(Math.hypot(s.x-tip.x,s.y-tip.y)<18){planeDrag={kind:'velocity',id:sel.id,pointerId:e.pointerId};c.setPointerCapture(e.pointerId);return;}
      if(Math.hypot(s.x-sp.x,s.y-sp.y)<18){planeDrag={kind:'particle',id:sel.id,pointerId:e.pointerId};c.setPointerCapture(e.pointerId);return;}
    }
    const f=getSelectedField();if(f){
      if(f.points){for(let k=0;k<f.points.length;k++){const sp=worldToScreen(f.points[k],planeView,w,h);if(Math.hypot(s.x-sp.x,s.y-sp.y)<12){planeDrag={kind:'vertex',id:f.id,index:k,pointerId:e.pointerId};c.setPointerCapture(e.pointerId);return;}}}
      if(f.shape==='circle'){const sp=worldToScreen({x:f.x+f.r,y:f.y},planeView,w,h);if(Math.hypot(s.x-sp.x,s.y-sp.y)<12){planeDrag={kind:'radius',id:f.id,pointerId:e.pointerId};c.setPointerCapture(e.pointerId);return;}}
      if(f.shape==='rect'){const sp=worldToScreen({x:f.x+f.w,y:f.y+f.h},planeView,w,h);if(Math.hypot(s.x-sp.x,s.y-sp.y)<12){planeDrag={kind:'resize',id:f.id,pointerId:e.pointerId};c.setPointerCapture(e.pointerId);return;}}
      const center=f.shape==='circle'?{x:f.x,y:f.y}:{x:f.x+(f.w||0)/2,y:f.y+(f.h||0)/2};const sc=worldToScreen(center,planeView,w,h);if(Math.hypot(s.x-sc.x,s.y-sc.y)<24){planeDrag={kind:'field',id:f.id,last:p,pointerId:e.pointerId};c.setPointerCapture(e.pointerId);return;}}
    planeDrag={kind:'pan',last:s,pointerId:e.pointerId};c.setPointerCapture(e.pointerId);c.style.cursor='grabbing';
  });
  c.addEventListener('pointermove',e=>{
    const rect=c.getBoundingClientRect(),s={x:e.clientX-rect.left,y:e.clientY-rect.top},w=rect.width,h=rect.height,p=screenToWorld(s,planeView,w,h);
    if(!planeDrag){const sel=getSelectedParticle(),idx=state.particles.findIndex(x=>x.id===sel?.id),tr=state.trajectories[idx],st=tr?stateAt(tr,state.simTime):null;let near=false;if(st){const sp=worldToScreen(st,planeView,w,h);near=Math.hypot(s.x-sp.x,s.y-sp.y)<18;}c.style.cursor=near?'grab':'crosshair';return;}
    if(planeDrag.kind==='particle'){const part=state.particles.find(x=>x.id===planeDrag.id);if(part){part.x=p.x;part.y=p.y;rebuildTrajectories(true);}}
    else if(planeDrag.kind==='velocity'){const part=state.particles.find(x=>x.id===planeDrag.id);const idx=state.particles.findIndex(x=>x.id===part?.id),st=stateAt(state.trajectories[idx],state.simTime);if(part&&st){const dx=p.x-st.x,dy=p.y-st.y;part.v=Math.hypot(dx,dy)/.018*2e5;part.angle=Math.atan2(dy,dx)*180/Math.PI;part.vx=part.v*Math.cos(part.angle*Math.PI/180);part.vy=part.v*Math.sin(part.angle*Math.PI/180);rebuildTrajectories(true);}}
    else if(planeDrag.kind==='field'){const f=state.fields.find(x=>x.id===planeDrag.id);if(f){const dx=p.x-planeDrag.last.x,dy=p.y-planeDrag.last.y;f.x+=dx;f.y+=dy;if(f.points)f.points=f.points.map(pt=>({x:pt.x+dx,y:pt.y+dy}));planeDrag.last=p;rebuildTrajectories(true);renderFieldEditor();}}
    else if(planeDrag.kind==='vertex'){const f=state.fields.find(x=>x.id===planeDrag.id);if(f?.points?.[planeDrag.index]){f.points[planeDrag.index]={x:p.x,y:p.y};rebuildTrajectories(true);renderFieldEditor();}}
    else if(planeDrag.kind==='radius'){const f=state.fields.find(x=>x.id===planeDrag.id);if(f){f.r=Math.max(.001,Math.hypot(p.x-f.x,p.y-f.y));rebuildTrajectories(true);renderFieldEditor();}}
    else if(planeDrag.kind==='resize'){const f=state.fields.find(x=>x.id===planeDrag.id);if(f){f.w=Math.max(.001,p.x-f.x);f.h=Math.max(.001,p.y-f.y);rebuildTrajectories(true);renderFieldEditor();}}
    else if(planeDrag.kind==='pan'){const dx=s.x-planeDrag.last.x,dy=s.y-planeDrag.last.y;planeView.cx-=dx/planeView.scale;planeView.cy+=dy/planeView.scale;planeDrag.last=s;drawPlane();}
  });
  const end=()=>{planeDrag=null;c.style.cursor='crosshair';};c.addEventListener('pointerup',end);c.addEventListener('pointercancel',end);
  c.addEventListener('wheel',e=>{e.preventDefault();const rect=c.getBoundingClientRect(),s={x:e.clientX-rect.left,y:e.clientY-rect.top},before=screenToWorld(s,planeView,rect.width,rect.height);planeView.scale=clamp(planeView.scale*Math.exp(-e.deltaY*.001),700,14000);const after=screenToWorld(s,planeView,rect.width,rect.height);planeView.cx+=before.x-after.x;planeView.cy+=before.y-after.y;drawPlane();},{passive:false});
}
function bindPlaneControls(){
  $('addField').addEventListener('click',()=>addField($('newFieldShape').value));$('addParticle').addEventListener('click',()=>addParticle($('newParticlePreset').value));
  $('loadMagnetPreset').addEventListener('click',()=>loadMagnetPreset($('magnetPreset').value));
  $('gridToggle').addEventListener('click',()=>{state.showGrid=!state.showGrid;$('gridToggle').classList.toggle('active',state.showGrid);drawPlane();});
  $('vectorToggle').addEventListener('click',()=>{state.showVectors=!state.showVectors;$('vectorToggle').classList.toggle('active',state.showVectors);drawPlane();});
  $('circleToggle').addEventListener('click',()=>{state.showCircle=!state.showCircle;$('circleToggle').classList.toggle('active',state.showCircle);drawPlane();});
  $('addModeToggle').addEventListener('click',()=>{state.addMode=!state.addMode;$('addModeToggle').classList.toggle('active',state.addMode);$('planeCanvas').style.cursor=state.addMode?'copy':'default';});
  $('resetView').addEventListener('click',()=>{planeView={cx:0,cy:0,scale:3100};drawPlane();});
  $('playBtn').addEventListener('click',()=>{state.playing=!state.playing;$('playBtn').textContent=state.playing?'Ⅱ':'▶';if(state.playing)requestAnimationFrame(animatePlane);});
  $('stepBtn').addEventListener('click',()=>{state.playing=false;$('playBtn').textContent='▶';state.simTime=Math.min(state.duration,state.simTime+state.duration/120);updateMetrics();drawPlane();});
  $('resetBtn').addEventListener('click',()=>{state.playing=false;$('playBtn').textContent='▶';state.simTime=0;updateMetrics();drawPlane();});
  $('clearTrailsBtn').addEventListener('click',()=>{state.history=[];state.overlay=false;state.simTime=0;$('overlayTrails').checked=false;updateMetrics();drawPlane();});
  $('timeSlider').addEventListener('input',()=>{state.playing=false;$('playBtn').textContent='▶';state.simTime=Number($('timeSlider').value)/1000*state.duration;updateMetrics();drawPlane();});
  $('playbackSpeed').addEventListener('change',()=>state.playback=Number($('playbackSpeed').value));
  $('showCenters').addEventListener('change',e=>{state.showCenters=e.target.checked;drawPlane();});$('showEntry').addEventListener('change',e=>{state.showEntry=e.target.checked;drawPlane();});$('showForce').addEventListener('change',e=>{state.showForce=e.target.checked;drawPlane();});$('showLabels').addEventListener('change',e=>{state.showLabels=e.target.checked;drawPlane();});$('overlayTrails').addEventListener('change',e=>{state.overlay=e.target.checked;if(!state.overlay)state.history=[];drawPlane();});
  $('orbitStudyType').addEventListener('change',drawOrbitStudy);$('orbitStudyPanel').addEventListener('toggle',()=>requestAnimationFrame(drawOrbitStudy));
  setupPlaneInteractions();
}
let planeLast=0;
function animatePlane(stamp){if(!state.playing)return;if(!planeLast)planeLast=stamp;const dt=Math.min(50,stamp-planeLast);planeLast=stamp;state.simTime+=dt/1000*state.duration/12*state.playback;if(state.simTime>=state.duration){state.simTime=state.duration;state.playing=false;$('playBtn').textContent='▶';}updateMetrics();drawPlane();if(state.playing)requestAnimationFrame(animatePlane);else planeLast=0;}

// 3-D helix view (orthographic projection; exact helical kinematics).
function helixProject(p,w,h,scale){const cy=Math.cos(helixState.yaw),sy=Math.sin(helixState.yaw),cp=Math.cos(helixState.pitch),sp=Math.sin(helixState.pitch);const x=p.x*cy-p.y*sy,y=p.x*sy+p.y*cy,z=p.z;const yy=y*cp-z*sp,zz=y*sp+z*cp;return{x:w/2+x*scale,y:h*.55-yy*scale,depth:zz};}
function drawHelix(){const c=$('helixCanvas');if(!c)return;const {ctx,w,h}=canvasCtx(c);ctx.clearRect(0,0,w,h);ctx.fillStyle='#091321';ctx.fillRect(0,0,w,h);const p=PARTICLE_PRESETS[helixState.preset],met=helixMetrics({m:p.m,q:p.q,B:helixState.B,v:helixState.v,angleDeg:helixState.angle});const T=met.period,span=Number.isFinite(T)?T*4:4e-6,omega=p.q*helixState.B/p.m,r=Number.isFinite(met.radius)?met.radius:0;
  // floor grid
  ctx.save();ctx.strokeStyle='rgba(111,143,176,.12)';ctx.lineWidth=1;for(let i=-6;i<=6;i++){ctx.beginPath();ctx.moveTo(w/2+i*34,h*.68-90);ctx.lineTo(w/2+i*34,h*.68+90);ctx.stroke();ctx.beginPath();ctx.moveTo(w/2-210,h*.68+i*15);ctx.lineTo(w/2+210,h*.68+i*15);ctx.stroke();}ctx.restore();
  const maxT=Math.max(span,1e-9),maxExtent=Math.max(Number.isFinite(r)?r:0,Number.isFinite(met.pitch)?Math.abs(met.pitch*4):0,.03),scale=Math.min((w*.32)/maxExtent,(h*.38)/maxExtent);
  const origin=helixProject({x:0,y:0,z:0},w,h,scale);const axisZ=Number.isFinite(met.pitch)?Math.max(.08,met.pitch*2.5):.08;const axisEnd=helixProject({x:0,y:0,z:axisZ},w,h,scale);ctx.save();if(helixState.B!==0)screenArrow(ctx,origin,axisEnd,'#59d8c5',2);ctx.fillStyle='#59d8c5';ctx.font='10px DM Mono';ctx.fillText('B / z',axisEnd.x+8,axisEnd.y);ctx.restore();let prev=null;ctx.save();ctx.strokeStyle='#70b9ff';ctx.lineWidth=2.5;ctx.beginPath();const N=450;for(let i=0;i<=N;i++){const t=helixState.time===0?span*i/N:Math.min(helixState.time,span)*i/N;const a=omega*t;const pt=Math.abs(omega)<1e-18?helixProject({x:met.vPerp*t,y:0,z:met.vParallel*t},w,h,scale):helixProject({x:r*Math.cos(a),y:r*Math.sin(a),z:met.vParallel*t},w,h,scale);if(i===0)ctx.moveTo(pt.x,pt.y);else ctx.lineTo(pt.x,pt.y);prev=pt;}ctx.stroke();ctx.restore();
  const tNow=helixState.time||0,a=omega*tNow,point=Math.abs(omega)<1e-18?{x:met.vPerp*tNow,y:0,z:met.vParallel*tNow}:{x:r*Math.cos(a),y:r*Math.sin(a),z:met.vParallel*tNow},screen=helixProject(point,w,h,scale);ctx.fillStyle='#ffbd66';ctx.beginPath();ctx.arc(screen.x,screen.y,5,0,TAU);ctx.fill();
  // velocity components projected near the particle
  const base=screen,par=helixProject({x:point.x,y:point.y,z:point.z+met.vParallel*1e-7},w,h,scale),per=helixProject(Math.abs(omega)<1e-18?{x:point.x+met.vPerp*1e-7,y:point.y,z:point.z}:{x:point.x-Math.sin(a)*met.vPerp*1e-7,y:point.y+Math.cos(a)*met.vPerp*1e-7,z:point.z},w,h,scale);screenArrow(ctx,base,par,'#59d8c5',2);screenArrow(ctx,base,per,'#ffbd66',2);
  ctx.fillStyle='#dce8f5';ctx.font='11px Noto Sans SC';ctx.fillText('v∥',par.x+5,par.y);ctx.fillStyle='#ffbd66';ctx.fillText('v⊥',per.x+5,per.y);ctx.fillStyle='#9eafc5';ctx.font='10px DM Mono';ctx.fillText(`θ = ${helixState.angle}°`,18,24);ctx.fillText(`r = ${Number.isFinite(met.radius)?(met.radius*100).toFixed(2)+' cm':'∞'}   h = ${Number.isFinite(met.pitch)?(met.pitch*100).toFixed(2)+' cm':'—'}`,18,42);
  $('helixTime').textContent=`t = ${(tNow*1e6).toFixed(2)} μs`;
  $('helixVpar').textContent=expFmt(met.vParallel);$('helixVperp').textContent=expFmt(met.vPerp);$('helixRadius').textContent=Number.isFinite(met.radius)?(met.radius*100).toFixed(3):'∞';$('helixPitch').textContent=Number.isFinite(met.pitch)?(met.pitch*100).toFixed(3):'—';$('helixPeriod').textContent=Number.isFinite(T)?(T*1e6).toFixed(3):'—';$('helixFreq').textContent=Number.isFinite(T)?(1/T/1e6).toFixed(3):'—';
}
function syncHelix(){helixState.B=Number($('helixBNum').value);helixState.v=Number($('helixVNum').value);helixState.angle=Number($('helixAngleNum').value);helixState.preset=$('helixParticle').value;helixState.time=0;drawHelix();}
function bindHelix(){
  syncRangeNumber('helixB','helixBNum',()=>syncHelix());syncRangeNumber('helixV','helixVNum',()=>syncHelix());syncRangeNumber('helixAngle','helixAngleNum',()=>syncHelix());$('helixParticle').addEventListener('change',syncHelix);
  $('helixPlay').addEventListener('click',()=>{helixState.playing=!helixState.playing;$('helixPlay').textContent=helixState.playing?'Ⅱ 暂停':'▶ 播放';if(helixState.playing)requestAnimationFrame(animateHelix);});$('helixReset').addEventListener('click',()=>{helixState.time=0;drawHelix();});
  const c=$('helixCanvas');c.addEventListener('pointerdown',e=>{helixState.drag={x:e.clientX,y:e.clientY};c.setPointerCapture(e.pointerId);});c.addEventListener('pointermove',e=>{if(!helixState.drag)return;helixState.yaw+=(e.clientX-helixState.drag.x)*.008;helixState.pitch=clamp(helixState.pitch+(e.clientY-helixState.drag.y)*.008,-1.2,1.2);helixState.drag={x:e.clientX,y:e.clientY};drawHelix();});c.addEventListener('pointerup',()=>helixState.drag=null);c.addEventListener('pointercancel',()=>helixState.drag=null);
}
let helixLast=0;function animateHelix(stamp){if(!helixState.playing)return;if(!helixLast)helixLast=stamp;const p=PARTICLE_PRESETS[helixState.preset],m=helixMetrics({m:p.m,q:p.q,B:helixState.B,v:helixState.v,angleDeg:helixState.angle}),duration=Number.isFinite(m.period)?m.period*4:4e-6;helixState.time+=Math.min(50,stamp-helixLast)/1000*duration/8;helixLast=stamp;if(helixState.time>=duration){helixState.time=duration;helixState.playing=false;$('helixPlay').textContent='▶ 播放';helixLast=0;}drawHelix();if(helixState.playing)requestAnimationFrame(animateHelix);}

// Particle beam experiment. The trajectories are precomputed with the exact field solver; the time bar scrubs physical time.
function updateBeamTransport(){
  if(!$('beamTimeSlider'))return;
  const duration=state.beamDuration||0,time=clamp(state.beamTime,0,duration||0),progress=duration>0?time/duration:0;
  $('beamTimeSlider').value=Math.round(progress*1000);
  $('beamTimeLabel').textContent=(time*1e6).toFixed(3)+' μs';
  $('beamDurationLabel').textContent='演示时长 '+(duration*1e6).toFixed(3)+' μs';
  $('beamEndLabel').textContent=(duration*1e6).toFixed(3)+' μs';
  $('beamPlay').textContent=state.beamRunning?'Ⅱ':'▶';
}
function launchBeam(){
  const count=Number($('beamCount').value),spread=Math.max(0,Number($('beamSpread').value)/100),angleSpread=Number($('beamAngle').value),speedSpread=Number($('beamSpeedSpread').value)/100,kind=$('beamPreset').value;
  const selectedBase=getSelectedParticle()||createParticle('proton');
  const base={...selectedBase,m:Math.max(1e-40,Number($('beamMass').value)||selectedBase.m),q:Number($('beamCharge').value),v:Number($('beamV').value)};
  const center={x:Number($('beamSourceX').value)/100,y:Number($('beamSourceY').value)/100};
  const R=Math.max(.005,Number($('beamRadius').value)/100||.055);
  const enabledFields=state.fields.filter(f=>f.enabled),localB=fieldAt(center,state.fields);
  const baseB=Math.max(Math.abs(localB),...enabledFields.map(f=>Math.abs(f.B)),.05);
  const baseDir=localB<0?'in':(localB>0?'out':(enabledFields[0]?.direction||'out'));
  let B=baseB,direction=baseDir;
  if(kind==='focus'||kind==='diverge'){
    direction=$('beamDirection').value;
    if(!Number.isFinite(base.q)||base.q===0||!(base.v>0)||!Number.isFinite(base.v)){$('beamReadout').textContent='请设置非零电荷量和有效的正速率。';return;}
    B=$('beamAutoB').checked?base.m*base.v/(Math.abs(base.q)*R):Math.abs(Number($('beamB').value));
    if(!(B>0)||!Number.isFinite(B)){$('beamReadout').textContent='请设置有效的磁感应强度 B。';return;}
    $('beamB').value=B.toPrecision(6);
  }
  if(!(base.v>0)||!Number.isFinite(base.v)){$('beamReadout').textContent='请设置有效的正速率。';return;}
  state.beamMode=kind;state.beamRunning=false;beamLast=0;state.beamTime=0;state.beamFocusPoint=null;state.beamSource=null;
  state.beamFields=kind==='sameqm'
    ?[makeField('plane',{id:'beam-plane',name:'全空间匀强磁场',B:baseB,direction:baseDir})]
    :[makeField('circle',{id:'beam-circle',name:'圆形有界匀强磁场',x:center.x,y:center.y,r:R,B,direction})];

  $('beamFormulaTitle').textContent=kind==='diverge'?'磁发散（平行出射）的成立条件':'磁聚焦的成立条件';
  $('beamFormulaText').textContent=kind==='diverge'?'同种、同速率粒子从圆形有界匀强磁场边界上的同一点 S 向磁场内部沿不同方向发射。当轨道半径 r = mv/(|q|B) 等于磁场半径 R 时，粒子离开磁场后沿平行于 S 点切线的方向运动。改变 B 或速度，可观察出射方向不再平行。':'同种粒子以相同速率平行入射圆形有界匀强磁场，且轨道半径 r = mv/(|q|B) 与磁场区域半径 R 相等。粒子从边界不同位置进入，最终汇聚于边界上的同一点。';
  if(kind==='diverge'){
    const ideal=circularMagneticDivergence({center,R,m:base.m,q:base.q,v:base.v,B,direction});
    state.beamSource=ideal.source;
    state.beamParticles=Array.from({length:count},(_,i)=>{
      const u=(i/(count-1)-.5)*2;
      return createParticle(base.preset,{...ideal.source,v:base.v*(1+u*speedSpread),angle:ideal.angle+u*angleSpread,m:base.m,q:base.q,color:colorSet[i%colorSet.length],label:'发散粒子 '+(i+1)});
    });
    state.beamReferencePeriod=ideal.period;
    state.beamOrbitRadius=ideal.orbitRadius;
    state.beamFieldRadius=R;
    state.beamFocusValid=ideal.matches&&speedSpread===0;
    state.beamDuration=ideal.period*.55;
    $('beamFocusInfo').textContent='r = '+expFmt(ideal.orbitRadius)+' m；R = '+expFmt(R)+' m；r/R = '+ideal.ratio.toFixed(5)+(state.beamFocusValid?'。理想平行出射条件满足。':'。条件存在偏差，观察出射角变化。');
    $('beamReadout').textContent='磁发散：边界点源 S → 方向不同的圆弧 → 平行出射';
  }else if(kind==='focus'){
    const halfWidth=Math.min(spread,.85*R);
    state.beamParticles=Array.from({length:count},(_,i)=>{
      const u=count===1?0:(i/(count-1)-.5)*2;
      const dy=u*halfWidth,y=center.y+dy;
      const x=center.x-Math.sqrt(Math.max(0,R*R-dy*dy));
      const v=base.v*(1+u*speedSpread),angle=u*angleSpread;
      return createParticle(base.preset,{x,y,v,angle,m:base.m,q:base.q,color:colorSet[i%colorSet.length],label:'入射粒子 '+(i+1)});
    });
    const ideal=circularMagneticFocus({center,R,m:base.m,q:base.q,v:base.v,B,direction});
    state.beamFocusPoint=ideal.focusPoint;
    state.beamReferencePeriod=ideal.period;
    state.beamOrbitRadius=ideal.orbitRadius;
    state.beamFieldRadius=R;
    state.beamFocusValid=ideal.matches&&angleSpread===0&&speedSpread===0;
    state.beamDuration=ideal.period*.55;
    $('beamFocusInfo').textContent='r = '+expFmt(ideal.orbitRadius)+' m；R = '+expFmt(R)+' m；r/R = '+ideal.ratio.toFixed(5)+(state.beamFocusValid?'。理想磁聚焦条件满足。':'。条件存在偏差，观察聚焦点展宽。');
    $('beamReadout').textContent=state.beamFocusValid?'磁聚焦：同种粒子、同速率、平行入射，r = R；所有轨迹在圆形磁场边界上的 F 点汇聚。':'当前参数偏离理想磁聚焦条件；金色 F 点表示 r = R 时的理论聚焦位置。';
  }else{
    const entryX=center.x-R-.025;
    state.beamSource={x:entryX,y:center.y};
    state.beamParticles=Array.from({length:count},(_,i)=>{
      const u=count===1?0:(i/(count-1)-.5)*2;
      let x=entryX,y=center.y+u*spread,angle=0,v=base.v;
      if(kind==='samepoint'){y=center.y;angle=u*angleSpread;}
      else if(kind==='samev'){y=center.y;v=base.v*(1+u*speedSpread);}
      else if(kind==='sameqm'){y=center.y;angle=u*angleSpread;}
      return createParticle(base.preset,{x,y,v,angle,m:base.m,q:base.q,color:colorSet[i%colorSet.length],label:'粒子 '+(i+1)});
    });
    const T=Math.abs(base.q)>0?TAU*base.m/(Math.abs(base.q)*baseB):4e-6;
    state.beamReferencePeriod=T;state.beamFocusValid=false;state.beamOrbitRadius=0;state.beamFieldRadius=R;
    state.beamDuration=kind==='sameqm'&&Math.abs(base.q)>0?T:clamp(T*2.5,1e-9,1e-3);
    $('beamFocusInfo').textContent=kind==='sameqm'?'这是匀强磁场中的完整回旋对照，不属于圆形有界磁场的磁聚焦。':'观察不同入射条件下粒子束的轨迹，不满足时不会自动产生聚焦。';
    $('beamReadout').textContent=kind==='sameqm'?'完整回旋对照：经过一个周期返回出发点（不是磁聚焦）。':'当前束流按实际入射位置、方向和速度计算。';
  }
  state.beamTrajectories=state.beamParticles.map(p=>simulateParticle(p,state.beamFields,state.beamDuration));
  updateBeamTransport();drawBeam();
}
let beamLast=0;
function animateBeam(stamp){
  if(!state.beamRunning){beamLast=0;return;}
  if(!beamLast)beamLast=stamp;
  const dt=Math.min(50,stamp-beamLast)/1000;beamLast=stamp;
  state.beamTime+=dt*state.beamDuration/5*Number($('beamPlayback').value||1);
  if(state.beamTime>=state.beamDuration){state.beamTime=state.beamDuration;state.beamRunning=false;}
  updateBeamTransport();drawBeam();
  if(state.beamRunning)requestAnimationFrame(animateBeam);else beamLast=0;
}
function segmentIntersection(a,b,c,d){const r={x:b.x-a.x,y:b.y-a.y},s={x:d.x-c.x,y:d.y-c.y},den=r.x*s.y-r.y*s.x;if(Math.abs(den)<1e-12)return null;const u=((c.x-a.x)*r.y-(c.y-a.y)*r.x)/den,t=((c.x-a.x)*s.y-(c.y-a.y)*s.x)/den;return t>=0&&t<=1&&u>=0&&u<=1?{x:a.x+t*r.x,y:a.y+t*r.y}:null;}
function divergenceView(w,h){
  const f=state.beamFields[0],R=f.r;
  let minX=f.x-R,maxX=f.x+R,minY=f.y-R,maxY=f.y+R;
  for(const tr of state.beamTrajectories)for(const seg of tr.segments)for(let i=0;i<=20;i++){
    const p=segmentPoint(seg,seg.duration*i/20);
    minX=Math.min(minX,p.x);maxX=Math.max(maxX,p.x);minY=Math.min(minY,p.y);maxY=Math.max(maxY,p.y);
  }
  return {cx:(minX+maxX)/2,cy:(minY+maxY)/2,scale:Math.min(Math.max(1,w-72)/(maxX-minX+R*.16),Math.max(1,h-100)/(maxY-minY+R*.16))};
}
function drawBeam(){const c=$('beamCanvas');if(!c)return;const {ctx,w,h}=canvasCtx(c);if(w<2||h<2)return;const view=state.beamMode==='diverge'?divergenceView(w,h):planeView;ctx.fillStyle='#091321';ctx.fillRect(0,0,w,h);drawGrid(ctx,view,w,h);(state.beamFields.length?state.beamFields:state.fields).forEach((f,i)=>drawField(ctx,f,view,w,h,i));let samples=[];
  state.beamTrajectories.forEach((tr,i)=>{const p=state.beamParticles[i];drawTrajectory(ctx,tr,state.beamTime,view,w,h,p.color,.88,1.6);const st=stateAt(tr,state.beamTime);if(st){const s=worldToScreen(st,view,w,h);ctx.fillStyle=p.color;ctx.beginPath();ctx.arc(s.x,s.y,3,0,TAU);ctx.fill();samples.push(st);if(state.beamMode==='diverge'&&st.B===0&&state.beamTime>0){const speed=Math.hypot(st.vx,st.vy);screenArrow(ctx,s,{x:s.x+19*st.vx/speed,y:s.y-19*st.vy/speed},p.color,1.5);}}});
  if(state.beamSource){const s=worldToScreen(state.beamSource,view,w,h);ctx.save();ctx.strokeStyle='#ffcf78';ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(s.x,s.y,8,0,TAU);ctx.moveTo(s.x-12,s.y);ctx.lineTo(s.x+12,s.y);ctx.moveTo(s.x,s.y-12);ctx.lineTo(s.x,s.y+12);ctx.stroke();ctx.fillStyle='#ffcf78';ctx.font='9px DM Mono';ctx.fillText(state.beamMode==='sameqm'&&state.beamFocusValid?'S / 回聚点':'S / 粒子源',s.x+12,s.y-9);ctx.restore();}
  if(state.beamFocusPoint){const s=worldToScreen(state.beamFocusPoint,view,w,h);ctx.save();ctx.strokeStyle='#ffd27d';ctx.fillStyle='rgba(255,210,125,.16)';ctx.lineWidth=2;ctx.beginPath();ctx.arc(s.x,s.y,11,0,TAU);ctx.fill();ctx.stroke();ctx.beginPath();ctx.moveTo(s.x-18,s.y);ctx.lineTo(s.x+18,s.y);ctx.moveTo(s.x,s.y-18);ctx.lineTo(s.x,s.y+18);ctx.stroke();ctx.fillStyle='#ffe1a5';ctx.font='10px DM Mono';ctx.fillText('F / 磁聚焦点',s.x+15,s.y-13);ctx.restore();}

  const lines=(state.beamMode==='diverge'?[]:state.beamTrajectories).map(tr=>{const arr=[];tr.segments.forEach(seg=>{const n=28;for(let i=0;i<=n;i++){const t=seg.duration*i/n;arr.push(segmentPoint(seg,t));}});return arr;});let intersections=[];
  for(let i=0;i<Math.min(lines.length,18);i++)for(let j=i+1;j<Math.min(lines.length,18);j++){const a=lines[i],b=lines[j];for(let k=1;k<a.length;k++){for(let z=1;z<b.length;z++){const hit=segmentIntersection(a[k-1],a[k],b[z-1],b[z]);if(hit&&!intersections.some(p=>Math.hypot(p.x-hit.x,p.y-hit.y)<.002))intersections.push(hit);}}}
  intersections.slice(0,24).forEach(p=>{const s=worldToScreen(p,view,w,h);ctx.strokeStyle='#ffcf78';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(s.x-5,s.y);ctx.lineTo(s.x+5,s.y);ctx.moveTo(s.x,s.y-5);ctx.lineTo(s.x,s.y+5);ctx.stroke();});
  if(samples.length&&state.beamMode==='diverge'){
    const exited=samples.filter(p=>p.B===0),angles=exited.map(p=>Math.atan2(p.vy,p.vx)*180/Math.PI),maxDeviation=angles.length?Math.max(...angles.map(Math.abs)):null;
    $('beamReadout').textContent=(state.beamFocusValid?'理想磁发散':'非理想磁发散')+' · r/R='+(state.beamOrbitRadius/state.beamFieldRadius).toFixed(4)+' · 已出射 '+exited.length+'/'+samples.length+' · 相对 +x 最大偏角：'+(maxDeviation===null?'—':maxDeviation.toFixed(2)+'°');
  }else if(samples.length){const ys=samples.map(p=>p.y),width=(Math.max(...ys)-Math.min(...ys))*100,ratio=state.beamReferencePeriod>0?state.beamTime/state.beamReferencePeriod:0;let note='束流按当前时刻的粒子位置计算';if(state.beamMode==='focus'){const rr=state.beamFieldRadius>0?state.beamOrbitRadius/state.beamFieldRadius:0;note=(state.beamFocusValid?'理想磁聚焦条件满足':'磁聚焦条件有偏差')+' · r/R='+rr.toFixed(4)+' · 焦点位于圆形磁场边界';}else if(state.beamMode==='sameqm')note='完整回旋对照：一周期返回出发点（不是磁聚焦）';$('beamReadout').textContent=note+' · 粒子数：'+samples.length+' · 当前束宽：'+width.toFixed(3)+' cm · t/T₀：'+ratio.toFixed(3)+' · 轨迹交点：'+intersections.length;}
  updateBeamTransport();
}
function bindBeam(){
  ['beamCount','beamSpread','beamAngle','beamSpeedSpread'].forEach(id=>$(id).addEventListener('input',()=>{$('beamCountOut').textContent=$('beamCount').value;$('beamSpreadOut').textContent=$('beamSpread').value+' cm';$('beamAngleOut').textContent='±'+$('beamAngle').value+'°';$('beamSpeedOut').textContent='±'+$('beamSpeedSpread').value+'%';}));
  const syncBeamMode=()=>{
    const diverge=$('beamPreset').value==='diverge';
    $('beamAngleLabel').textContent=diverge?'发射角范围（相对指向圆心方向）':'发射角范围';
    $('beamAngle').max=diverge?'80':'30';
    $('beamSpread').disabled=diverge;
    $('beamAngle').value=diverge?'30':'0';
    $('beamAngle').dispatchEvent(new Event('input'));
  };
  $('beamPreset').addEventListener('change',()=>{syncBeamMode();launchBeam();});
  $('beamDivergePreset').addEventListener('click',()=>{
    $('beamPreset').value='diverge';$('beamAutoB').checked=true;$('beamSpeedSpread').value=0;
    syncBeamMode();launchBeam();
    if(state.beamMode==='diverge'&&state.beamTrajectories.length){state.beamRunning=true;updateBeamTransport();requestAnimationFrame(animateBeam);}
  });
  $('beamLaunch').addEventListener('click',launchBeam);$('applyBeamPreset').addEventListener('click',launchBeam);
  $('beamPlay').addEventListener('click',()=>{if(!state.beamTrajectories.length)launchBeam();if(state.beamTime>=state.beamDuration)state.beamTime=0;state.beamRunning=!state.beamRunning;updateBeamTransport();if(state.beamRunning)requestAnimationFrame(animateBeam);});
  $('beamStep').addEventListener('click',()=>{state.beamRunning=false;state.beamTime=Math.min(state.beamDuration,state.beamTime+state.beamDuration/100);updateBeamTransport();drawBeam();});
  $('beamResetTime').addEventListener('click',()=>{state.beamRunning=false;state.beamTime=0;updateBeamTransport();drawBeam();});
  $('beamTimeSlider').addEventListener('input',()=>{state.beamRunning=false;state.beamTime=Number($('beamTimeSlider').value)/1000*state.beamDuration;updateBeamTransport();drawBeam();});
  $('beamClear').addEventListener('click',()=>{state.beamRunning=false;state.beamParticles=[];state.beamTrajectories=[];state.beamTime=0;state.beamDuration=0;state.beamSource=null;state.beamFocusPoint=null;state.beamMode=null;state.beamReferencePeriod=0;state.beamFocusValid=false;state.beamOrbitRadius=0;state.beamFieldRadius=0;$('beamReadout').textContent='粒子束已清除。';updateBeamTransport();drawBeam();});
}

// Mass spectrometer module: acceleration and semicircular magnetic deflection.
function getIonGroup(key,chargeState=1){
  const q=chargeState*CONSTANTS.e,suffix=chargeState===1?'⁺':chargeState===2?'²⁺':chargeState===-1?'⁻':`${chargeState}e`;
  if(key==='carbon')return [{label:`¹²C${suffix}`,A:12,m:12*CONSTANTS.amu,q,color:'#65c8ff',abundance:98.9},{label:`¹³C${suffix}`,A:13,m:13*CONSTANTS.amu,q,color:'#ffbd66',abundance:1.1}];
  if(key==='custom')return [{label:'自定义离子',A:Number($('massCustomM')?.value||20),m:Number($('massCustomM')?.value||20)*CONSTANTS.amu,q,color:'#65c8ff',abundance:100}];
  return [{label:`²⁰Ne${suffix}`,A:20,m:20*CONSTANTS.amu,q,color:'#65c8ff',abundance:90.5},{label:`²²Ne${suffix}`,A:22,m:22*CONSTANTS.amu,q,color:'#ffbd66',abundance:9.5}];
}
function drawMassBase(canvas,ions,progress=1,showLabels=true,showRadii=true,selectedIndex=0){
  const {ctx,w,h}=canvasCtx(canvas);ctx.clearRect(0,0,w,h);ctx.fillStyle='#091321';ctx.fillRect(0,0,w,h);
  ctx.save();ctx.strokeStyle='rgba(112,145,180,.11)';ctx.lineWidth=1;for(let x=30;x<w;x+=34){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();}for(let y=20;y<h;y+=34){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();}ctx.restore();
  const centerY=h*.5,entryX=w*.37,fieldLeft=w*.28,fieldTop=h*.12,fieldBottom=h*.89;
  ctx.save();ctx.fillStyle='rgba(69,161,170,.1)';ctx.fillRect(fieldLeft,fieldTop,w*.66,fieldBottom-fieldTop);ctx.strokeStyle='rgba(89,216,197,.4)';ctx.setLineDash([5,5]);ctx.strokeRect(fieldLeft,fieldTop,w*.66,fieldBottom-fieldTop);ctx.setLineDash([]);
  ctx.fillStyle='rgba(112,185,255,.8)';ctx.font='10px Noto Sans SC';ctx.fillText('匀强磁场 B ⊙',fieldLeft+12,fieldTop+16);
  for(let x=fieldLeft+20;x<w-20;x+=28)for(let y=fieldTop+35;y<fieldBottom-15;y+=28){ctx.fillStyle='rgba(100,203,216,.3)';ctx.beginPath();ctx.arc(x,y,1.5,0,TAU);ctx.fill();}
  // Ion source and acceleration region
  ctx.fillStyle='#172a40';ctx.strokeStyle='#52718e';ctx.lineWidth=1;ctx.fillRect(22,centerY-42,78,84);ctx.strokeRect(22,centerY-42,78,84);ctx.fillStyle='#c9d7e7';ctx.font='10px Noto Sans SC';ctx.fillText('离子源',39,centerY-52);ctx.fillStyle='#9fb4cc';ctx.font='9px DM Mono';ctx.fillText('S₁',78,centerY+4);
  ctx.strokeStyle='#ffbd66';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(100,centerY);ctx.lineTo(entryX,centerY);ctx.stroke();ctx.fillStyle='#ffbd66';ctx.fillText('加速电场 U',120,centerY-12);
  // Entrance slit and detector
  ctx.strokeStyle='#d4e0ef';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(entryX,centerY-17);ctx.lineTo(entryX,centerY-5);ctx.moveTo(entryX,centerY+5);ctx.lineTo(entryX,centerY+17);ctx.stroke();
  ctx.strokeStyle='#ffbd66';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(entryX,centerY);ctx.lineTo(entryX+34,centerY);ctx.stroke();ctx.fillStyle='#ffbd66';ctx.font='9px DM Mono';ctx.fillText('v',entryX+17,centerY-7);
  ctx.strokeStyle='#aabbd0';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(entryX,fieldTop+20);ctx.lineTo(entryX,fieldBottom-12);ctx.stroke();ctx.fillStyle='#c5d2e1';ctx.font='10px Noto Sans SC';ctx.fillText('探测器',entryX-27,fieldTop+12);
  ctx.restore();
  const maxR=Math.max(...ions.map(i=>i.result?.radius||0),.001),scale=Math.min((h*.20)/maxR,150/maxR);const offsets=[];
  ions.forEach((ion,i)=>{
    if(!ion.result?.valid)return;const rp=ion.result.radius*scale,steps=80,limit=Math.max(0,Math.min(1,progress)),sign=ion.q>=0?1:-1;const cx=entryX,cy=centerY+sign*rp;ctx.save();ctx.strokeStyle=ion.color;ctx.lineWidth=i===selectedIndex?3.6:2;ctx.globalAlpha=i===selectedIndex?1:.72;ctx.beginPath();for(let k=0;k<=steps*limit;k++){const a=sign>0?-Math.PI/2+Math.PI*(k/steps):Math.PI/2-Math.PI*(k/steps);const x=cx+rp*Math.cos(a),y=cy+rp*Math.sin(a);if(k===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}ctx.stroke();ctx.restore();
    const landingY=centerY+sign*2*rp;offsets.push({ion,y:landingY});
    if(showLabels&&limit>=.98){ctx.fillStyle=ion.color;ctx.font='10px DM Mono, monospace';ctx.fillText(ion.label,entryX+rp+7,landingY+3);}
    if(showRadii&&limit>=.98){ctx.strokeStyle=ion.color+'99';ctx.setLineDash([3,4]);ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(entryX,centerY);ctx.lineTo(entryX,centerY+sign*rp);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle=ion.color;ctx.font='9px DM Mono';ctx.fillText(`r=${(ion.result.radius*100).toFixed(2)}cm`,entryX+rp*.65,centerY+sign*rp*.5-i*11);}
  });
  ctx.save();ctx.fillStyle='#a7b9ce';ctx.font='9px Noto Sans SC';ctx.fillText('轨道半径越大，探测器落点偏移越大',w-205,h-16);ctx.restore();return offsets;
}
function drawSpectrum(canvas,ions,selectedIndex=-1){
  const {ctx,w,h}=canvasCtx(canvas);ctx.fillStyle='#0a1626';ctx.fillRect(0,0,w,h);ctx.strokeStyle='rgba(120,151,184,.2)';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(24,h-24);ctx.lineTo(w-8,h-24);ctx.moveTo(24,12);ctx.lineTo(24,h-24);ctx.stroke();
  const maxA=Math.max(...ions.map(i=>i.A||0),1),minA=Math.min(...ions.map(i=>i.A||0),0),maxAb=Math.max(...ions.map(i=>i.abundance||0),1);const usable=w-45;ions.forEach((ion,i)=>{const x=35+(ion.A-minA)/(maxA-minA||1)*usable;const barH=(ion.abundance/maxAb)*(h-50);ctx.fillStyle=ion.color;ctx.globalAlpha=.85;ctx.fillRect(x-7,h-25-barH,14,barH);if(i===selectedIndex){ctx.strokeStyle='#f1f6ff';ctx.lineWidth=1.5;ctx.strokeRect(x-9,h-27-barH,18,barH+4);}ctx.globalAlpha=1;ctx.fillStyle='#b8c8da';ctx.font='8px DM Mono';ctx.textAlign='center';ctx.fillText(String(ion.A),x,h-10);ctx.fillStyle=ion.color;ctx.fillText(ion.label,x,h-30-barH);});ctx.textAlign='left';ctx.fillStyle='#6f849d';ctx.font='8px DM Mono';ctx.fillText('m / u',w-40,h-10);
}
function renderMassBasic(){
  const U=Number($('massUNum').value),B=Number($('massBNum').value),z=Number($('massCharge').value),key=$('massSpecies').value;const ions=getIonGroup(key,z).map(ion=>({...ion,result:massSpectrometerIon({m:ion.m,q:ion.q,U,B})}));massState.basicSelected=clamp(massState.basicSelected,0,ions.length-1);
  drawMassBase($('massCanvas'),ions,massState.basicProgress,$('massShowLabels').checked,$('massShowRadii').checked,massState.basicSelected);drawSpectrum($('spectrumBasic'),ions,massState.basicSelected);
  const first=ions[0];if(first?.result?.valid){$('massSpeed').textContent=expFmt(first.result.v);$('massRadius').textContent=(first.result.radius*100).toFixed(3);$('massEnergy').textContent=(first.result.kineticEnergy/CONSTANTS.e).toFixed(2);$('massQM').textContent=expFmt(first.result.qmRatio);$('massMOverQ').textContent=expFmt(first.result.massToCharge);}
  $('massResults').innerHTML=ions.map((i,index)=>`<button class="result-chip ${index===massState.basicSelected?'selected':''}" data-ion-index="${index}"><b>${i.label}</b>　${i.result.valid?`v ${expFmt(i.result.v)} m/s　r ${(i.result.radius*100).toFixed(2)} cm`:i.result.reason}</button>`).join('');$('massResults').querySelectorAll('[data-ion-index]').forEach(b=>b.addEventListener('click',()=>{massState.basicSelected=Number(b.dataset.ionIndex);renderMassBasic();}));
}
function renderMassSelector(){
  const E=Number($('selectorENum').value),B1=Number($('selectorB1Num').value),B2=Number($('selectorB2Num').value),v=Number($('selectorVNum').value),key=$('selectorSpecies').value;
  let ions=getIonGroup(key==='mixed'?'neon':key,1).map((ion,i)=>({...ion,v:v*(key==='mixed'?[.84,1,1.16][i]||1:key==='carbon'?[.92,1.08][i]:1),result:null}));
  ions=ions.map(ion=>{const path=selectorTrajectory({m:ion.m,q:ion.q,v:ion.v,E,B:B1,length:.12,gap:.004,samples:260});return {...ion,pass:selectorPasses(ion.v,E,B1,.025),path,transmitted:path.reachedExit&&!path.hitPlate,result:massSpectrometerIon({m:ion.m,q:ion.q,U:0,B:B2,vInput:ion.v})};});
  massState.selectorSelected=clamp(massState.selectorSelected,0,ions.length-1);drawSelectorDiagram(ions,E,B1,B2,massState.selectorProgress,massState.selectorSelected);const passed=ions.filter(i=>i.transmitted&&i.result.valid);drawSpectrum($('spectrumSelector'),passed,passed.findIndex(i=>i===ions[massState.selectorSelected]));$('selectorTarget').textContent=expFmt(B1?E/B1:Infinity)+' m/s';
  $('selectorStatus').innerHTML=ions.map((i,index)=>`<button class="status-row ${i.transmitted?'pass':'fail'} ${index===massState.selectorSelected?'selected':''}" data-selector-index="${index}"><span>${i.label} · ${(i.v/1e5).toFixed(2)}×10⁵ m/s</span><b>${i.transmitted?(i.pass?'✓ 速度匹配':'△ 近似通过'):'× 撞板 / 未通过'}</b></button>`).join('');$('selectorStatus').querySelectorAll('[data-selector-index]').forEach(b=>b.addEventListener('click',()=>{massState.selectorSelected=Number(b.dataset.selectorIndex);renderMassSelector();}));
  $('selectorResults').innerHTML=ions.map((i,index)=>`<button class="result-chip ${index===massState.selectorSelected?'selected':''}" data-selector-index="${index}"><b>${i.label}</b>　${i.transmitted?(i.result.valid?`通过 · r ${(i.result.radius*100).toFixed(2)} cm`:'B₂=0 无偏转'):'未到分析器'}</button>`).join('');$('selectorResults').querySelectorAll('[data-selector-index]').forEach(b=>b.addEventListener('click',()=>{massState.selectorSelected=Number(b.dataset.selectorIndex);renderMassSelector();}));
}
function drawSelectorDiagram(ions,E,B1,B2,progress=1,selectedIndex=0){
  const c=$('selectorCanvas'),{ctx,w,h}=canvasCtx(c);ctx.fillStyle='#091321';ctx.fillRect(0,0,w,h);ctx.save();ctx.strokeStyle='rgba(112,145,180,.1)';for(let x=20;x<w;x+=35){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();}ctx.restore();
  const y=h*.5,x0=42,selectorX=w*.28,selW=w*.22,analyzerX=w*.63;
  ctx.fillStyle='rgba(255,189,102,.07)';ctx.fillRect(selectorX,y-h*.29,selW,h*.58);ctx.strokeStyle='rgba(255,189,102,.4)';ctx.setLineDash([4,4]);ctx.strokeRect(selectorX,y-h*.29,selW,h*.58);ctx.setLineDash([]);
  ctx.fillStyle='#ffcf8b';ctx.font='10px Noto Sans SC';ctx.fillText('速度选择器',selectorX+10,y-h*.32);ctx.fillStyle='#dce8f5';ctx.fillText('E ↑',selectorX+12,y-9);ctx.fillText('B₁ ⊙',selectorX+selW-42,y-9);
  ctx.fillStyle='rgba(72,163,177,.1)';ctx.fillRect(analyzerX,y-h*.4,w-analyzerX-14,h*.8);ctx.strokeStyle='rgba(89,216,197,.4)';ctx.setLineDash([5,4]);ctx.strokeRect(analyzerX,y-h*.4,w-analyzerX-14,h*.8);ctx.setLineDash([]);ctx.fillStyle='#8ce8d8';ctx.fillText('偏转分析器 B₂',analyzerX+10,y-h*.42);
  ctx.fillStyle='#c3d2e3';ctx.font='9px Noto Sans SC';ctx.fillText('离子源',18,y-30);ctx.strokeStyle='#dce8f5';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(24,y);ctx.lineTo(selectorX,y);ctx.stroke();
  ions.forEach((ion,i)=>{
    const col=ion.color;ctx.save();ctx.strokeStyle=col;ctx.lineWidth=i===selectedIndex?3.6:1.8;ctx.globalAlpha=i===selectedIndex?1:.7;
    const selectorLength=.12,plateGap=.004,path=ion.path||selectorTrajectory({m:ion.m,q:ion.q,v:ion.v,E,B:B1,length:selectorLength,gap:plateGap,samples:260});
    const yScale=(h*.58)/plateGap,visibleCount=Math.max(1,Math.ceil(path.points.length*progress)),visiblePoints=path.points.slice(0,visibleCount),pathComplete=progress>=.999;ctx.beginPath();visiblePoints.forEach((pt,k)=>{const px=selectorX+pt.x/selectorLength*selW,py=y-pt.y*yScale;if(k===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);});ctx.stroke();
    const visibleEnd=visiblePoints[visiblePoints.length-1]||{x:0,y:0},visibleX=selectorX+visibleEnd.x/selectorLength*selW,visibleY=y-visibleEnd.y*yScale,endY=y-path.exitY*yScale;
    if(pathComplete&&ion.transmitted){
      if(ion.result.valid){ctx.beginPath();ctx.moveTo(selectorX+selW,endY);ctx.lineTo(analyzerX,endY);ctx.stroke();const maxRadius=Math.max(...ions.filter(x=>x.pass&&x.result.valid).map(x=>x.result.radius),.001);const rr=clamp(ion.result.radius/maxRadius*(h*.21),18,h*.21),sign=ion.q>=0?1:-1,cx=analyzerX,cy=endY+sign*rr;ctx.beginPath();for(let k=0;k<=64;k++){const a=sign>0?-Math.PI/2+Math.PI*k/64:Math.PI/2-Math.PI*k/64;const px=cx+rr*Math.cos(a),py=cy+rr*Math.sin(a);if(k===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);}ctx.stroke();ctx.fillStyle=col;ctx.beginPath();ctx.arc(analyzerX,endY+sign*2*rr,3.5,0,TAU);ctx.fill();ctx.font='9px DM Mono';ctx.fillText(ion.label,analyzerX+rr*.55,cy+sign*rr*.85+i*10);
      }else{ctx.beginPath();ctx.moveTo(selectorX+selW,endY);ctx.lineTo(w-16,endY);ctx.stroke();ctx.fillStyle=col;ctx.font='9px DM Mono';ctx.fillText(`${ion.label} 通过选择器，B₂=0 不偏转`,analyzerX+8,endY-8);}
    }else{
      ctx.fillStyle=col;ctx.beginPath();ctx.arc(visibleX,visibleY,3.5,0,TAU);ctx.fill();if(pathComplete){ctx.font='9px DM Mono';ctx.fillText(path.hitPlate?`${ion.label} 撞击极板`:`${ion.label} 未到分析器`,visibleX-10,visibleY-8);}
    }
    ctx.restore();
  });
  ctx.fillStyle='#91a6bd';ctx.font='9px DM Mono';ctx.fillText(`v₀ = E/B₁ = ${B1?expFmt(E/B1):'—'} m/s`,18,h-17);
}
function bindMass(){
  syncRangeNumber('massU','massUNum',renderMassBasic);syncRangeNumber('massB','massBNum',renderMassBasic);['massCharge','massSpecies','massShowLabels','massShowRadii','massCustomM'].forEach(id=>$(id).addEventListener('change',()=>{if(id==='massSpecies')$('massCustomFields').classList.toggle('hidden',$('massSpecies').value!=='custom');renderMassBasic();}));
  $('massPlay').addEventListener('click',()=>{massState.playing=!massState.playing;if(massState.playing){massState.basicProgress=0;requestAnimationFrame(animateMassBasic);}});$('massReset').addEventListener('click',()=>{massState.playing=false;massState.basicProgress=0;renderMassBasic();});
  syncRangeNumber('selectorE','selectorENum',renderMassSelector);syncRangeNumber('selectorB1','selectorB1Num',renderMassSelector);syncRangeNumber('selectorB2','selectorB2Num',renderMassSelector);syncRangeNumber('selectorV','selectorVNum',renderMassSelector);$('selectorSpecies').addEventListener('change',renderMassSelector);
  $('selectorPlay').addEventListener('click',()=>{massState.selectorPlaying=!massState.selectorPlaying;if(massState.selectorPlaying){massState.selectorProgress=0;requestAnimationFrame(animateSelector);}});$('selectorReset').addEventListener('click',()=>{massState.selectorPlaying=false;massState.selectorProgress=0;renderMassSelector();});
}
let massLast=0;function animateMassBasic(stamp){if(!massState.playing)return;if(!massLast)massLast=stamp;massState.basicProgress=Math.min(1,massState.basicProgress+(stamp-massLast)/1600);massLast=stamp;renderMassBasic();if(massState.basicProgress>=1){massState.playing=false;massLast=0;}else requestAnimationFrame(animateMassBasic);}
let selectorLast=0;function animateSelector(stamp){if(!massState.selectorPlaying)return;if(!selectorLast)selectorLast=stamp;massState.selectorProgress=Math.min(1,massState.selectorProgress+(stamp-selectorLast)/1500);selectorLast=stamp;renderMassSelector();if(massState.selectorProgress>=1){massState.selectorPlaying=false;selectorLast=0;}else requestAnimationFrame(animateSelector);}

// Cyclotron model and energy-time chart.
function readCyclotronParams(){const base=PARTICLE_PRESETS[$('cyParticle').value];return {m:base.m,q:base.q,B:Number($('cyBNum').value),U:Number($('cyUNum').value),rfFrequency:Number($('cyFNum').value),phaseDeg:Number($('cyPhaseNum').value),boxRadius:Number($('cyRNum').value),initialSpeed:Number($('cyV0Num').value),relativistic:$('cyRelativity').checked};}
function recomputeCyclotron(){const p=readCyclotronParams();cyState.simulation=simulateCyclotron(p);cyState.time=0;cyState.playing=false;$('cyPlay').textContent='▶ 播放';renderCyclotron();}
function drawCyclotron(){const c=$('cyclotronCanvas');if(!c||!cyState.simulation)return;const {ctx,w,h}=canvasCtx(c);ctx.fillStyle='#091321';ctx.fillRect(0,0,w,h);const p=readCyclotronParams(),sim=cyState.simulation,R=p.boxRadius,scale=Math.min((w*.36)/R,(h*.38)/R),cx=w*.5,cy=h*.51;
  // Subtle floor grid
  ctx.save();ctx.strokeStyle='rgba(112,145,180,.09)';for(let i=-7;i<=7;i++){ctx.beginPath();ctx.moveTo(cx+i*25,0);ctx.lineTo(cx+i*25,h);ctx.stroke();ctx.beginPath();ctx.moveTo(0,cy+i*25);ctx.lineTo(w,cy+i*25);ctx.stroke();}ctx.restore();
  // Two D-shaped electrodes: left and right half-disks.
  ctx.save();ctx.fillStyle='rgba(75,127,174,.19)';ctx.strokeStyle='rgba(112,185,255,.78)';ctx.lineWidth=2;
  ctx.beginPath();ctx.arc(cx,cy,R*scale,-Math.PI/2,Math.PI/2);ctx.lineTo(cx,cy-R*scale);ctx.closePath();ctx.fill();ctx.stroke();
  ctx.beginPath();ctx.arc(cx,cy,R*scale,Math.PI/2,Math.PI*1.5);ctx.lineTo(cx,cy+R*scale);ctx.closePath();ctx.fill();ctx.stroke();
  // Magnetic field symbols in D regions
  for(let x=cx-R*scale+18;x<cx+R*scale-10;x+=28)for(let y=cy-R*scale+18;y<cy+R*scale-10;y+=28){if(Math.hypot(x-cx,y-cy)>R*scale-10||Math.abs(x-cx)<8)continue;ctx.fillStyle='rgba(115,211,211,.45)';ctx.beginPath();ctx.arc(x,y,1.5,0,TAU);ctx.fill();}
  ctx.fillStyle='#9eb3ca';ctx.font='10px Noto Sans SC';ctx.fillText('D₁',cx-R*scale*.72,cy-5);ctx.fillText('D₂',cx+R*scale*.58,cy-5);ctx.fillStyle='#ffbd66';ctx.fillText('粒子源',cx+8,cy+18);ctx.strokeStyle='#ffbd66';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(cx,cy+8);ctx.lineTo(cx,cy-9);ctx.stroke();ctx.fillStyle='#ffbd66';ctx.beginPath();ctx.arc(cx,cy,3.5,0,TAU);ctx.fill();ctx.restore();
  // The gap field is an alternating electric field. The small arrows show instantaneous voltage sign.
  const phase=(p.phaseDeg*Math.PI/180),vnow=p.U*Math.sin(TAU*p.rfFrequency*cyState.time+phase);ctx.save();ctx.fillStyle='#0a1626';ctx.fillRect(cx-4,cy-R*scale,8,2*R*scale);ctx.strokeStyle='rgba(255,189,102,.75)';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(cx-14,cy-30);ctx.lineTo(cx+14,cy-30);ctx.moveTo(cx-14,cy+30);ctx.lineTo(cx+14,cy+30);ctx.stroke();ctx.fillStyle=vnow>=0?'#ffbd66':'#8aa6c6';ctx.font='9px DM Mono';ctx.fillText(`U(t) ${vnow>=0?'+':'−'}`,cx+12,cy-R*scale+16);ctx.restore();
  // Exact half-circle arc segments, clipped at the visible simulation time.
  sim.arcs.forEach((arc,i)=>{if(cyState.time<arc.startTime)return;const local=clamp(cyState.time-arc.startTime,0,arc.duration);const n=Math.max(3,Math.ceil(Math.abs(arc.omega*local)/(Math.PI/32)));ctx.save();ctx.strokeStyle=i%2===0?'#65c8ff':'#ffbd66';ctx.lineWidth=2.4;ctx.shadowColor=ctx.strokeStyle;ctx.shadowBlur=5;ctx.beginPath();for(let k=0;k<=n;k++){const point=segmentPoint(arc,local*k/n),s={x:cx+point.x*scale,y:cy-point.y*scale};if(k===0)ctx.moveTo(s.x,s.y);else ctx.lineTo(s.x,s.y);}ctx.stroke();ctx.restore();});
  const current=sim.arcs.filter(a=>a.startTime<=cyState.time).slice(-1)[0];if(current){const st=segmentPoint(current,clamp(cyState.time-current.startTime,0,current.duration));ctx.fillStyle='#f5f8fc';ctx.beginPath();ctx.arc(cx+st.x*scale,cy-st.y*scale,4.5,0,TAU);ctx.fill();}
  // Ideal maximum orbit envelope.
  ctx.save();ctx.strokeStyle='rgba(255,189,102,.35)';ctx.setLineDash([4,5]);ctx.beginPath();ctx.arc(cx,cy,R*scale,0,TAU);ctx.stroke();ctx.restore();
  $('cyTime').textContent=`t = ${(cyState.time*1e6).toFixed(2)} μs`;
}
function drawEnergyChart(){const c=$('energyChart');if(!c||!cyState.simulation)return;const {ctx,w,h}=canvasCtx(c);ctx.fillStyle='#0a1626';ctx.fillRect(0,0,w,h);const sim=cyState.simulation,vals=[{time:0,K:.5*readCyclotronParams().m*readCyclotronParams().initialSpeed**2},...sim.crossings.map(x=>({time:x.time,K:x.kineticEnergy}))];const maxT=Math.max(sim.finalTime,1e-9),maxK=Math.max(...vals.map(x=>x.K),1e-25);ctx.strokeStyle='rgba(128,154,184,.2)';ctx.beginPath();ctx.moveTo(24,h-20);ctx.lineTo(w-8,h-20);ctx.moveTo(24,8);ctx.lineTo(24,h-20);ctx.stroke();ctx.strokeStyle='#59d8c5';ctx.lineWidth=2;ctx.beginPath();vals.forEach((v,i)=>{const x=24+(v.time/maxT)*(w-38),y=h-20-(v.K/maxK)*(h-36);if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);});ctx.stroke();vals.forEach(v=>{const x=24+(v.time/maxT)*(w-38),y=h-20-(v.K/maxK)*(h-36);ctx.fillStyle='#ffbd66';ctx.beginPath();ctx.arc(x,y,2.5,0,TAU);ctx.fill();});ctx.fillStyle='#72869e';ctx.font='8px DM Mono';ctx.fillText('t',w-13,h-8);ctx.fillText('Eₖ',6,12);}
function renderCyclotron(){if(!cyState.simulation)return;const p=readCyclotronParams(),sim=cyState.simulation,f0=sim.idealFrequency,rf=p.rfFrequency,ratio=rf/f0,phaseIdeal=(p.q>=0?-90:90),phaseError=Math.abs((((p.phaseDeg-phaseIdeal)+540)%360)-180),isSync=Math.abs(ratio-1)<.01&&phaseError<7;const current=sim.arcs.filter(a=>a.startTime<=cyState.time).slice(-1)[0],crossings=sim.crossings.filter(x=>x.time<=cyState.time),K=current?.kineticEnergy??.5*p.m*p.initialSpeed**2,gamma=p.relativistic?1+K/(p.m*CONSTANTS.c**2):1,speed=p.relativistic?CONSTANTS.c*Math.sqrt(1-1/(gamma*gamma)):Math.sqrt(2*K/p.m),radius=speed*gamma*p.m/(Math.abs(p.q*p.B));
  $('cyTheoryF').textContent=expFmt(f0);$('cyPeriod').textContent=(TAU*gamma*p.m/(Math.abs(p.q*p.B))*1e6).toFixed(4);$('cyCurrentF').textContent=expFmt(Math.abs(p.q*p.B)/(TAU*gamma*p.m));$('cySpeed').textContent=expFmt(speed);$('cyRadius').textContent=(radius*100).toFixed(3);$('cyEnergy').textContent=(K/CONSTANTS.e).toFixed(2);$('cyTurns').textContent=String(crossings.length);const maxV=p.relativistic?CONSTANTS.c*Math.sqrt(1-1/(1+sim.maxKineticEnergy/(p.m*CONSTANTS.c**2))**2):Math.abs(p.q*p.B)*sim.maxRadius/p.m;$('cyMaxSpeed').textContent=expFmt(maxV);$('cyMaxEnergy').textContent=(sim.maxKineticEnergy/CONSTANTS.e).toExponential(2);$('cyProgressLabel').textContent=`${crossings.length} 次过缝`;$('cyEndLabel').textContent=sim.stopped;
  $('syncIndicator').className=`sync-indicator ${isSync?'good':Math.abs(ratio-1)<.03?'':'bad'}`;$('syncIndicator').innerHTML=`<span class="sync-icon">${isSync?'✓':'≈'}</span><div><b>${isSync?'频率同步条件基本满足':Math.abs(ratio-1)<.03?'频率接近同步':'频率失配'}</b><small>f / f₀ = ${ratio.toFixed(4)} · 相位差 ${phaseError.toFixed(1)}°</small></div>`;
  $('cyStateText').textContent=`${sim.stopped}；当前模拟 ${sim.arcs.length} 段半圆轨道，${crossings.length} 次完成过缝。`;$('relativityTag').textContent=p.relativistic?'相对论拓展模型':'非相对论模型';$('relativityTag').style.color=p.relativistic?'#b69aff':'#9eafc5';
  $('cyProgress').value=sim.finalTime?Math.round(cyState.time/sim.finalTime*1000):0;drawCyclotron();drawEnergyChart();
}
function bindCyclotron(){
  syncRangeNumber('cyB','cyBNum',recomputeCyclotron);syncRangeNumber('cyR','cyRNum',recomputeCyclotron);syncRangeNumber('cyU','cyUNum',recomputeCyclotron);syncRangeNumber('cyF','cyFNum',recomputeCyclotron);syncRangeNumber('cyPhase','cyPhaseNum',recomputeCyclotron);syncRangeNumber('cyV0','cyV0Num',recomputeCyclotron);
  $('cyParticle').addEventListener('change',recomputeCyclotron);$('cyRelativity').addEventListener('change',recomputeCyclotron);
  $('setSync').addEventListener('click',()=>{const p=readCyclotronParams(),f=Math.abs(p.q*p.B)/(TAU*p.m);$('cyF').value=$('cyFNum').value=f;$('cyPhase').value=$('cyPhaseNum').value=p.q>=0?-90:90;recomputeCyclotron();});
  $('setMismatch').addEventListener('click',()=>{const p=readCyclotronParams(),f=Math.abs(p.q*p.B)/(TAU*p.m)*1.12;$('cyF').value=$('cyFNum').value=f;recomputeCyclotron();});
  $('cyPlay').addEventListener('click',()=>{cyState.playing=!cyState.playing;$('cyPlay').textContent=cyState.playing?'Ⅱ 暂停':'▶ 播放';if(cyState.playing)requestAnimationFrame(animateCyclotron);});
  $('cyStep').addEventListener('click',()=>{cyState.playing=false;$('cyPlay').textContent='▶ 播放';const next=cyState.simulation.arcs.find(a=>a.startTime>cyState.time+1e-15);cyState.time=next?Math.min(cyState.simulation.finalTime,next.startTime+next.duration):cyState.simulation.finalTime;renderCyclotron();});
  $('cyReset').addEventListener('click',()=>{cyState.playing=false;cyState.time=0;$('cyPlay').textContent='▶ 播放';renderCyclotron();});
  $('cyProgress').addEventListener('input',()=>{cyState.playing=false;$('cyPlay').textContent='▶ 播放';cyState.time=Number($('cyProgress').value)/1000*cyState.simulation.finalTime;renderCyclotron();});
}
function animateCyclotron(stamp){if(!cyState.playing)return;if(!cyState.lastStamp)cyState.lastStamp=stamp;const dt=Math.min(50,stamp-cyState.lastStamp);cyState.lastStamp=stamp;cyState.time+=dt/1000*cyState.simulation.finalTime/10;if(cyState.time>=cyState.simulation.finalTime){cyState.time=cyState.simulation.finalTime;cyState.playing=false;$('cyPlay').textContent='▶ 播放';cyState.lastStamp=0;}renderCyclotron();if(cyState.playing)requestAnimationFrame(animateCyclotron);}

// Experiment persistence and exports.
function configSnapshot(){return {version:1,createdAt:new Date().toISOString(),fields:state.fields,particles:state.particles.map(p=>({...p})),selectedField:state.selectedField,selectedParticle:state.selectedParticle,showGrid:state.showGrid,showVectors:state.showVectors,showCircle:state.showCircle,showCenters:state.showCenters,showEntry:state.showEntry,showForce:state.showForce,showLabels:state.showLabels};}
function applyConfig(data){if(!data||!Array.isArray(data.fields)||!Array.isArray(data.particles))throw new Error('配置文件结构不正确');state.fields=data.fields;state.particles=data.particles;state.selectedField=data.selectedField||state.fields[0]?.id;state.selectedParticle=data.selectedParticle||state.particles[0]?.id;for(const k of ['showGrid','showVectors','showCircle','showCenters','showEntry','showForce','showLabels'])if(k in data)state[k]=data[k];$('gridToggle').classList.toggle('active',state.showGrid);$('vectorToggle').classList.toggle('active',state.showVectors);$('circleToggle').classList.toggle('active',state.showCircle);$('showCenters').checked=state.showCenters;$('showEntry').checked=state.showEntry;$('showForce').checked=state.showForce;$('showLabels').checked=state.showLabels;renderFieldList();renderParticleList();rebuildTrajectories();}
function downloadText(name,text,type='application/json'){const blob=new Blob([text],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function bindPersistence(){
  $('saveExperiment').addEventListener('click',()=>{localStorage.setItem('charged-particle-lab-config',JSON.stringify(configSnapshot()));$('saveExperiment').textContent='已保存 ✓';setTimeout(()=>$('saveExperiment').textContent='保存实验',1200);});
  $('loadExperiment').addEventListener('click',()=>$('configFile').click());$('configFile').addEventListener('change',async e=>{const file=e.target.files?.[0];if(!file)return;try{const data=JSON.parse(await file.text());applyConfig(data);}catch(err){alert(`加载失败：${err.message}`);}e.target.value='';});
  $('exportConfig').addEventListener('click',()=>downloadText('带电粒子实验配置.json',JSON.stringify(configSnapshot(),null,2)));
  $('exportTrajectory').addEventListener('click',()=>{drawPlane();const a=document.createElement('a');a.download='带电粒子运动轨迹.png';a.href=$('planeCanvas').toDataURL('image/png');a.click();});
}
function bindGlobal(){
  document.querySelectorAll('[data-module]').forEach(b=>b.addEventListener('click',()=>{state.module=b.dataset.module;document.querySelectorAll('[data-module]').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.module-view').forEach(x=>x.classList.toggle('active',x.id===`module-${state.module}`));requestAnimationFrame(resizeAll);}));
  document.querySelectorAll('[data-magnet-mode]').forEach(b=>b.addEventListener('click',()=>{state.magnetMode=b.dataset.magnetMode;document.querySelectorAll('[data-magnet-mode]').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.magnet-mode').forEach(x=>x.classList.toggle('active',x.id===`magnet-${state.magnetMode}`));requestAnimationFrame(resizeAll);}));
  document.querySelectorAll('[data-mass-mode]').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('[data-mass-mode]').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.mass-mode').forEach(x=>x.classList.toggle('active',x.id===`mass-${b.dataset.massMode}`));requestAnimationFrame(resizeAll);}));
  $('collapseControlsGlobal').addEventListener('click',()=>{const active=document.querySelector('.module-view.active');const layout=active?.querySelector('.lab-grid,.mass-grid,.cyclotron-grid,.helix-layout,.beam-layout');if(layout){layout.classList.toggle('controls-collapsed');$('collapseControlsGlobal').classList.toggle('active',layout.classList.contains('controls-collapsed'));requestAnimationFrame(resizeAll);}});
  $('fullscreenBtn').addEventListener('click',()=>{if(!document.fullscreenElement)document.documentElement.requestFullscreen?.();else document.exitFullscreen?.();});$('fullscreenCanvas').addEventListener('click',()=>{$('planeCanvasWrap').classList.toggle('full-screen-mode');if($('planeCanvasWrap').classList.contains('full-screen-mode'))$('planeCanvasWrap').requestFullscreen?.();else if(document.fullscreenElement)document.exitFullscreen?.();});
  $('helpBtn').addEventListener('click',()=>$('helpDialog').showModal());$('closeHelp').addEventListener('click',()=>$('helpDialog').close());
  window.addEventListener('resize',resizeAll);
}
function resizeAll(){drawPlane();drawOrbitStudy();drawHelix();drawBeam();renderMassBasic();renderMassSelector();renderCyclotron();refreshV12();}
function init(){
  renderFieldList();renderParticleList();rebuildTrajectories();bindPlaneControls();bindHelix();bindBeam();bindMass();bindCyclotron();bindPersistence();bindGlobal();
  refreshV12=bindV12({getState:()=>state,getSelectedParticle,getSelectedField,loadMagnetPreset});
  loadMagnetPreset('rectangle');syncHelix();launchBeam();renderMassBasic();renderMassSelector();recomputeCyclotron();
  try{const saved=localStorage.getItem('charged-particle-lab-config');if(saved)applyConfig(JSON.parse(saved));}catch{}
}
init();
