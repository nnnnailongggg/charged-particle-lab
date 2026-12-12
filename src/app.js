import {
  CONSTANTS, PARTICLE_PRESETS, makeField, makeArcSectorPoints, fieldBz, fieldAt, containsPoint,
  simulateParticle, stateAt, trajectoryCircle, orbitMetrics, helixMetrics,
  orbitStudySeries, circularMagneticFocus, circularMagneticDivergence, helixStateAt,
} from './physics.js?v=1.7.3';
import { getFieldReferenceMeasures, solveOrbitRadiusRatio } from './constraints.js?v=1.0.0';
import { parseMathExpression } from './math-expression.js?v=1.0.0';
import { bindV12 } from './v12.js?v=1.2.5';
import { initAIAssistant } from './ai-assistant.js?v=1.10.1';

const $ = (id) => document.getElementById(id);
const TAU = Math.PI * 2;
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const fmt = (v,n=3)=>Number.isFinite(v)?Number(v).toPrecision(n):'—';
const expFmt=(value,digits=3)=>{
  const n=Number(value);
  if(!Number.isFinite(n))return '—';
  if(n===0)return '0';
  const abs=Math.abs(n);
  if(abs>=1e-2&&abs<1e4)return Number(n.toPrecision(digits)).toString();
  const [mantissa,exponent]=n.toExponential(Math.max(0,digits-1)).split('e');
  return Number(mantissa)+' × 10^'+Number(exponent);
};
// Display formatting only: simulation state retains full precision.
const compactNum=(value,digits=3)=>{
  const n=Number(value);
  return Number.isFinite(n)?String(Number(n.toPrecision(digits))):'—';
};
const compactDecimal=(value,places=2)=>{
  const n=Number(value);
  if(!Number.isFinite(n))return '—';
  const rounded=Number(n.toFixed(places));
  return rounded===0&&n!==0?compactNum(n,2):String(rounded);
};
const colorSet=['#2878b9','#c9852c','#8061b2','#23876f','#c85c68','#a77a18','#526eb6','#b45b91','#278b9a'];
const escHtml=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));

const state={
  magnetMode:'plane',fields:[makeField('rect',{id:'field-1',name:'矩形匀强磁场',x:-0.045,y:-0.035,w:0.09,h:0.07,B:0.05,direction:'out'})],
  particles:[{id:'p-1',label:'质子',preset:'proton',m:CONSTANTS.mp,q:CONSTANTS.e,x:-0.075,y:0,v:2e5,angle:0,vx:2e5,vy:0,color:PARTICLE_PRESETS.proton.color}],
  selectedField:'field-1',selectedParticle:'p-1',relation:{enabled:false,fieldId:'field-1',particleId:'p-1',measureKey:'width',ratio:null,ratioExpression:'',adjust:'speed'},trajectories:[],history:[],simTime:0,duration:0,playing:false,playback:1,addMode:false,
  showGrid:true,showVectors:true,showCircle:new URLSearchParams(location.search).get('circle')==='1',showCenters:false,showEntry:false,showForce:true,showLabels:false,overlay:false,
  beamParticles:[],beamTrajectories:[],beamFields:[],beamTime:0,beamDuration:0,beamRunning:false,beamMode:null,beamSource:null,beamFocusPoint:null,beamReferencePeriod:0,beamFocusValid:false,beamOrbitRadius:0,beamFieldRadius:0,
};
let refreshV12=()=>{};
let planeView={cx:0,cy:0,scale:3100};
let helixState={B:.05,v:3e5,angle:55,preset:'proton',time:0,playing:false,yaw:-.55,pitch:.55,drag:null};

function createParticle(preset='proton',values={}){
  const base=preset==='custom'?{label:'自定义粒子',m:CONSTANTS.mp,q:CONSTANTS.e,color:'#32866a'}:(PARTICLE_PRESETS[preset]||PARTICLE_PRESETS.proton);
  const m=values.m??base.m,q=values.q??base.q,v=values.v??2e5,angle=values.angle??0;
  return {id:values.id??`p-${Date.now()}-${Math.random().toString(36).slice(2,5)}`,label:values.label??base.label,preset,m,q,x:values.x??-.075,y:values.y??0,v,angle,vx:v*Math.cos(angle*Math.PI/180),vy:v*Math.sin(angle*Math.PI/180),anchor:values.anchor&&typeof values.anchor==='object'?{...values.anchor}:null,demoValues:values.demoValues===true,color:values.color??base.color};
}
function syncGeometryAnchors(){
  for(const p of state.particles){
    if(p.anchor?.kind==='arcCornerO'){
      const f=state.fields.find(item=>item.id===p.anchor.fieldId&&item.shape==='arcCorner');
      if(!f){p.anchor=null;continue;}
      const sx=f.quadrant==='NW'||f.quadrant==='SW'?-1:1;
      const sy=f.quadrant==='SW'||f.quadrant==='SE'?-1:1;
      const ratio=Number.isFinite(Number(p.anchor.offsetRadius))?Number(p.anchor.offsetRadius):2;
      p.x=f.x+sx*ratio*f.r;p.y=f.y;if(!p.anchor.fixedAngle)p.angle=sy>0?90:-90;
      p.vx=p.v*Math.cos(p.angle*Math.PI/180);p.vy=p.v*Math.sin(p.angle*Math.PI/180);
      continue;
    }
    if(p.anchor?.kind==='circleBoundaryPoint'){
      const f=state.fields.find(item=>item.id===p.anchor.fieldId&&item.shape==='circle');
      if(!f){p.anchor=null;continue;}
      const a=Number.isFinite(Number(p.anchor.positionAngle))?Number(p.anchor.positionAngle)*Math.PI/180:-Math.PI/2;
      p.x=f.x+f.r*Math.cos(a);p.y=f.y+f.r*Math.sin(a);
    }
  }
}
function getSelectedParticle(){return state.particles.find(p=>p.id===state.selectedParticle)||state.particles[0]||null;}
function getSelectedField(){return state.fields.find(f=>f.id===state.selectedField)||state.fields[0]||null;}
function canvasCtx(canvas){
  const rect=canvas.getBoundingClientRect(),ctx=canvas.getContext('2d');
  // Hidden tabs have a zero-sized canvas. Do not initialise a 1×1 bitmap;
  // the tab activation/ResizeObserver will draw it after it becomes visible.
  if(rect.width<2||rect.height<2)return {ctx,w:0,h:0};
  const dpr=Math.min(window.devicePixelRatio||1,2),w=Math.max(1,Math.round(rect.width*dpr)),h=Math.max(1,Math.round(rect.height*dpr));
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  ctx.setTransform(dpr,0,0,dpr,0,0);
  return {ctx,w:rect.width,h:rect.height};
}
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
  for(let x=x0;x<=right+step;x+=step){const sx=worldToScreen({x,y:0},view,w,h).x;ctx.strokeStyle=Math.abs(x)<step/4?'rgba(104,126,112,.25)':'rgba(116,138,123,.10)';ctx.beginPath();ctx.moveTo(sx,0);ctx.lineTo(sx,h);ctx.stroke();}
  for(let y=y0;y<=top+step;y+=step){const sy=worldToScreen({x:0,y},view,w,h).y;ctx.strokeStyle=Math.abs(y)<step/4?'rgba(104,126,112,.25)':'rgba(116,138,123,.10)';ctx.beginPath();ctx.moveTo(0,sy);ctx.lineTo(w,sy);ctx.stroke();}
  ctx.fillStyle='rgba(84,105,130,.72)';ctx.font='12px system-ui, sans-serif';ctx.fillText('x / m',w-42,h/2-8);ctx.fillText('y / m',w/2+8,13);ctx.restore();
}
function fieldPath(ctx,f,view,w,h){
  const to=(p)=>worldToScreen(p,view,w,h);ctx.beginPath();
  if(f.shape==='plane'){ctx.rect(0,0,w,h);return;}
  if(f.shape==='circle'){const c=to({x:f.x,y:f.y});ctx.arc(c.x,c.y,Math.abs(f.r*view.scale),0,TAU);return;}
  if(f.shape==='arcCorner'){
    const c=to({x:f.x,y:f.y}),r=Math.abs(f.r*view.scale),sx=f.quadrant==='NW'||f.quadrant==='SW'?-1:1,sy=f.quadrant==='SW'||f.quadrant==='SE'?-1:1;
    const v={x:c.x,y:c.y-sy*r},hpt={x:c.x+sx*r,y:c.y},xEdge=sx>0?w:0,yEdge=sy>0?0:h;
    ctx.moveTo(v.x,v.y);ctx.lineTo(v.x,yEdge);ctx.lineTo(xEdge,yEdge);ctx.lineTo(xEdge,hpt.y);ctx.lineTo(hpt.x,hpt.y);
    ctx.arc(c.x,c.y,r,sx>0?0:Math.PI,sy>0?-Math.PI/2:Math.PI/2,sx===sy);ctx.closePath();return;
  }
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
  const outward=f.direction==='out';const tint=outward?'rgba(22,141,141,.10)':'rgba(200,92,104,.09)';const stroke=outward?'rgba(22,141,141,.72)':'rgba(200,92,104,.72)';
  ctx.save();fieldPath(ctx,f,view,w,h);ctx.fillStyle=tint;ctx.fill();
  if(f.shape==='arcCorner'){
    const c=worldToScreen({x:f.x,y:f.y},view,w,h),r=Math.abs(f.r*view.scale),sx=f.quadrant==='NW'||f.quadrant==='SW'?-1:1,sy=f.quadrant==='SW'||f.quadrant==='SE'?-1:1;
    const v={x:c.x,y:c.y-sy*r},hpt={x:c.x+sx*r,y:c.y},xEdge=sx>0?w:0,yEdge=sy>0?0:h;
    ctx.strokeStyle=stroke;ctx.lineWidth=1.5;ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(v.x,v.y);ctx.lineTo(v.x,yEdge);ctx.moveTo(hpt.x,hpt.y);ctx.lineTo(xEdge,hpt.y);ctx.moveTo(hpt.x,hpt.y);ctx.arc(c.x,c.y,r,sx>0?0:Math.PI,sy>0?-Math.PI/2:Math.PI/2,sx===sy);ctx.stroke();ctx.setLineDash([]);
  }else{ctx.strokeStyle=stroke;ctx.lineWidth=1.2;ctx.setLineDash(f.shape==='halfplane'||f.shape==='strip'?[5,4]:[]);ctx.stroke();ctx.setLineDash([]);}
  fieldPath(ctx,f,view,w,h);ctx.clip();
  const step=Math.max(30,Math.min(48,view.scale*.015));ctx.fillStyle=outward?'rgba(22,141,141,.48)':'rgba(200,92,104,.55)';ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=1.25;
  for(let x=step/2;x<w;x+=step){for(let y=step/2;y<h;y+=step){
    const p=screenToWorld({x,y},view,w,h);if(!containsPoint(f,p))continue;
    if(outward){ctx.beginPath();ctx.arc(x,y,1.7,0,TAU);ctx.fill();}else{ctx.beginPath();ctx.moveTo(x-3,y-3);ctx.lineTo(x+3,y+3);ctx.moveTo(x-3,y+3);ctx.lineTo(x+3,y-3);ctx.stroke();}
  }}
  ctx.restore();
  let labelPos=f.arc?{x:f.arc.cx??0,y:f.arc.cy??0}:['circle','arcCorner'].includes(f.shape)?{x:f.x,y:f.y}:{x:f.x+(f.w||0)/2,y:f.y+(f.h||0)/2};
  if(f.shape==='halfplane'||f.shape==='strip'){const a=f.angle*Math.PI/180;const n={x:-Math.sin(a),y:Math.cos(a)};labelPos={x:f.x+n.x*.055,y:f.y+n.y*.055};}
  const s=toLabel(labelPos,view,w,h);
  ctx.save();ctx.font='13px system-ui, sans-serif';ctx.fillStyle=outward?'#147f80':'#b34e5a';ctx.fillText(`B = ${compactNum(Math.abs(f.B))} T`,s.x+6,s.y-7);ctx.restore();
}
function toLabel(p,view,w,h){return worldToScreen(p,view,w,h)}
function segmentPoint(seg,t){const {x,y,vx,vy,omega}=seg;if(Math.abs(omega)<1e-18)return{x:x+vx*t,y:y+vy*t};const s=Math.sin(omega*t),c=Math.cos(omega*t);return{x:x+(vx*s+vy*(1-c))/omega,y:y+(vy*s-vx*(1-c))/omega};}
function drawTrajectory(ctx,traj,upto,view,w,h,color,alpha=1,width=2){
  if(!traj?.segments?.length)return;ctx.save();ctx.globalAlpha=alpha;ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();let started=false;
  for(const seg of traj.segments){if(upto<seg.startTime)break;const t=clamp(upto-seg.startTime,0,seg.duration);const angle=Math.abs(seg.omega*t);const n=Math.max(2,Math.min(180,Math.ceil(angle/(Math.PI/28))+2));for(let i=0;i<=n;i++){const ti=t*i/n,p=worldToScreen(segmentPoint(seg,ti),view,w,h);if(!started){ctx.moveTo(p.x,p.y);started=true;}else ctx.lineTo(p.x,p.y);}if(t<seg.duration)break;}
  ctx.stroke();ctx.restore();
}
function drawCircle(ctx,c,r,view,w,h,color,dash=[4,4],width=1){const p=worldToScreen(c,view,w,h);ctx.save();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.beginPath();ctx.arc(p.x,p.y,Math.abs(r*view.scale),0,TAU);ctx.stroke();ctx.restore();}
function drawParticle(ctx,p,ps,view,w,h,selected){const s=worldToScreen(p,view,w,h);ctx.save();ctx.shadowColor=ps.color;ctx.shadowBlur=selected?5:2;ctx.fillStyle=ps.color;ctx.beginPath();ctx.arc(s.x,s.y,selected?6.5:5,0,TAU);ctx.fill();ctx.shadowBlur=0;ctx.strokeStyle='#ffffff';ctx.lineWidth=1.5;ctx.stroke();if(selected){ctx.strokeStyle=ps.color+'88';ctx.setLineDash([3,4]);ctx.beginPath();ctx.arc(s.x,s.y,11,0,TAU);ctx.stroke();ctx.setLineDash([]);}if(state.showLabels){ctx.fillStyle='#30465d';ctx.font='10px DM Mono, monospace';ctx.fillText(ps.label,s.x+9,s.y-8);}ctx.restore();}
function drawVector(ctx,origin,vec,view,w,h,color,label,scaleWorld){const a=worldToScreen(origin,view,w,h);const mag=Math.hypot(vec.x,vec.y);if(mag<1e-20)return;const n={x:vec.x/mag,y:vec.y/mag};const len=scaleWorld*view.scale;const b={x:a.x+n.x*len,y:a.y-n.y*len};screenArrow(ctx,a,b,color,2);ctx.save();ctx.font='13px system-ui, sans-serif';ctx.fillStyle=color;ctx.fillText(label,b.x+5,b.y-5);ctx.restore();}
function drawFieldReferenceMarkers(ctx,field,view,w,h){
  if(field?.shape!=='circle'||!Array.isArray(field.markers)||!field.markers.length)return;
  field.markers.forEach(marker=>{
    const angle=Number(marker.positionAngle)*Math.PI/180;
    if(!Number.isFinite(angle)||!marker.label)return;
    const point={x:field.x+field.r*Math.cos(angle),y:field.y+field.r*Math.sin(angle)};
    const s=worldToScreen(point,view,w,h),dx=Math.cos(angle),dy=-Math.sin(angle);
    ctx.save();ctx.fillStyle='#ffffff';ctx.strokeStyle='#39745f';ctx.lineWidth=1.5;
    ctx.beginPath();ctx.arc(s.x,s.y,3.5,0,TAU);ctx.fill();ctx.stroke();
    ctx.font='600 13px system-ui, sans-serif';ctx.fillStyle='#294b3e';
    ctx.textAlign=dx>.35?'left':dx<-.35?'right':'center';
    ctx.textBaseline=dy>.35?'top':dy<-.35?'bottom':'middle';
    ctx.fillText(marker.label,s.x+dx*8,s.y+dy*8);ctx.restore();
  });
}
function drawPlane(){
  const canvas=$('planeCanvas');if(!canvas)return;const {ctx,w,h}=canvasCtx(canvas);if(w<2||h<2)return;ctx.clearRect(0,0,w,h);const grad=ctx.createLinearGradient(0,0,w,h);grad.addColorStop(0,'#fdfefc');grad.addColorStop(1,'#f9fbf8');ctx.fillStyle=grad;ctx.fillRect(0,0,w,h);
  drawGrid(ctx,planeView,w,h);state.fields.forEach((f,i)=>drawField(ctx,f,planeView,w,h,i));
  state.fields.forEach(field=>drawFieldReferenceMarkers(ctx,field,planeView,w,h));
  const selectedField=getSelectedField();if(selectedField){ctx.save();ctx.fillStyle='#d99a38';ctx.strokeStyle='#ffffff';ctx.lineWidth=1.5;if(selectedField.shape==='arcCorner'){const center=worldToScreen({x:selectedField.x,y:selectedField.y},planeView,w,h),b=worldToScreen({x:selectedField.x+selectedField.r,y:selectedField.y},planeView,w,h),c=worldToScreen({x:selectedField.x,y:selectedField.y+selectedField.r},planeView,w,h);[center,b,c].forEach(sp=>{ctx.beginPath();ctx.arc(sp.x,sp.y,5,0,TAU);ctx.fill();ctx.stroke();});}else if(selectedField.arc){const center=worldToScreen({x:selectedField.arc.cx??0,y:selectedField.arc.cy??0},planeView,w,h);const handle=worldToScreen({x:(selectedField.arc.cx??0)+selectedField.r*Math.cos((selectedField.arc.endAngle??180)*Math.PI/180),y:(selectedField.arc.cy??0)+selectedField.r*Math.sin((selectedField.arc.endAngle??180)*Math.PI/180)},planeView,w,h);[center,handle].forEach(sp=>{ctx.beginPath();ctx.arc(sp.x,sp.y,5,0,TAU);ctx.fill();ctx.stroke();});}else if(selectedField.points){selectedField.points.forEach(pt=>{const sp=worldToScreen(pt,planeView,w,h);ctx.beginPath();ctx.arc(sp.x,sp.y,5,0,TAU);ctx.fill();ctx.stroke();});}else if(selectedField.shape==='circle'){const sp=worldToScreen({x:selectedField.x+selectedField.r,y:selectedField.y},planeView,w,h);ctx.beginPath();ctx.arc(sp.x,sp.y,5,0,TAU);ctx.fill();ctx.stroke();}else if(selectedField.shape==='rect'){const sp=worldToScreen({x:selectedField.x+selectedField.w,y:selectedField.y+selectedField.h},planeView,w,h);ctx.beginPath();ctx.arc(sp.x,sp.y,5,0,TAU);ctx.fill();ctx.stroke();}ctx.restore();}
  if(state.overlay){state.history.forEach((item)=>item.trajectories.forEach((t,i)=>drawTrajectory(ctx,t,t.duration,planeView,w,h,colorSet[(i+4)%colorSet.length],.23,1.3)));}
  // Draw the geometric orbit before the actual particles and traces.
  if(state.showCircle){
    state.particles.forEach((p,i)=>{
      const c=trajectoryCircle(state.trajectories[i],state.simTime);
      if(!c)return;
      const selected=p.id===state.selectedParticle;
      drawCircle(ctx,c,c.r,planeView,w,h,selected?'#327d69':p.color+'70',[6,5],selected?2:1.2);
      if(selected){
        const sc=worldToScreen(c,planeView,w,h),ep=worldToScreen(c.entry,planeView,w,h);
        ctx.save();ctx.strokeStyle='#679384';ctx.lineWidth=1;ctx.setLineDash([3,5]);
        ctx.beginPath();ctx.moveTo(sc.x,sc.y);ctx.lineTo(ep.x,ep.y);ctx.stroke();ctx.setLineDash([]);
        ctx.fillStyle='#327d69';ctx.beginPath();ctx.arc(sc.x,sc.y,3,0,TAU);ctx.fill();
        ctx.font='13px system-ui, sans-serif';ctx.fillText('O',sc.x+7,sc.y-6);
        ctx.restore();
      }
    });
  }
  state.particles.forEach((p,i)=>{const traj=state.trajectories[i];if(!traj)return;drawTrajectory(ctx,traj,state.simTime,planeView,w,h,p.color,.97,2.8);if(state.showEntry){traj.segments.slice(1).forEach(seg=>{const a=worldToScreen({x:seg.x,y:seg.y},planeView,w,h);ctx.fillStyle='#647b92';ctx.beginPath();ctx.arc(a.x,a.y,2.7,0,TAU);ctx.fill();});}
    const st=stateAt(traj,state.simTime);if(!st)return;drawParticle(ctx,st,p,planeView,w,h,p.id===state.selectedParticle);
    if(p.id===state.selectedParticle){const B=fieldAt({x:st.x+st.vx/(Math.hypot(st.vx,st.vy)||1)*1e-8,y:st.y+st.vy/(Math.hypot(st.vx,st.vy)||1)*1e-8},state.fields);if(state.showVectors){drawVector(ctx,{x:st.x,y:st.y},{x:st.vx,y:st.vy},planeView,w,h,'#2878bd','v',.018);if(state.showForce){const F={x:p.q*st.vy*B,y:-p.q*st.vx*B};drawVector(ctx,{x:st.x,y:st.y},F,planeView,w,h,'#c9852c','F洛',.013);}}

      if(state.showCenters&&Math.abs(st.omega)>1e-18){const c={x:st.x+st.vy/st.omega,y:st.y-st.vx/st.omega};const sc=worldToScreen(c,planeView,w,h);ctx.fillStyle='#c9852c';ctx.beginPath();ctx.arc(sc.x,sc.y,3,0,TAU);ctx.fill();ctx.fillStyle='#a66a21';ctx.font='9px DM Mono, monospace';ctx.fillText('O',sc.x+6,sc.y-5);const p0=worldToScreen({x:st.x,y:st.y},planeView,w,h);worldLine(ctx,c,{x:st.x,y:st.y},planeView,w,h,'rgba(201,133,44,.72)',1,[3,3]);}
    }
  });
  if(state.particles.length===0){ctx.fillStyle='rgba(84,105,130,.72)';ctx.font='12px Noto Sans SC';ctx.textAlign='center';ctx.fillText('添加一个带电粒子，开始实验',w/2,h/2);ctx.textAlign='left';}
  const sel=getSelectedParticle(),traj=state.trajectories[state.particles.findIndex(p=>p.id===sel?.id)];const st=sel&&traj?stateAt(traj,state.simTime):null;
  if(st){const s=worldToScreen({x:st.x,y:st.y},planeView,w,h);$('canvasReadout').textContent=`x：${compactDecimal(st.x*100)} cm　y：${compactDecimal(st.y*100)} cm`;}
}
function updateDuration(){
  const periods=state.particles.map(p=>{const B=Math.max(...state.fields.filter(f=>f.enabled).map(f=>Math.abs(f.B)),0);return p.q&&B?TAU*p.m/(Math.abs(p.q)*B):0;}).filter(v=>v>0&&Number.isFinite(v));
  state.duration=periods.length?clamp(Math.max(...periods)*3,1e-10,1e-3):4e-6;
  state.simTime=clamp(state.simTime,0,state.duration);
  $('timeSlider').max=1000;$('durationLabel').textContent=`演示时长 ${compactDecimal(state.duration*1e6)} μs`;$('timeEndLabel').textContent=`${compactDecimal(state.duration*1e6)} μs`;
}
function rebuildTrajectories(keepHistory=false){
  if(keepHistory&&state.overlay&&state.trajectories.length)state.history.push({trajectories:state.trajectories.map(t=>({...t,segments:t.segments.map(s=>({...s}))}))});
  updateDuration();state.trajectories=state.particles.map(p=>simulateParticle(p,state.fields,state.duration));state.simTime=0;$('timeSlider').value=0;updateMetrics();drawPlane();drawOrbitStudy();refreshV12();
}
function updateMetrics(){
  const p=getSelectedParticle();if(!p){$('selectedInfo').innerHTML='<div><b>未添加粒子</b><small>请先添加粒子</small></div>';return;}
  const i=state.particles.findIndex(x=>x.id===p.id),traj=state.trajectories[i],st=traj?stateAt(traj,state.simTime):null;
  const speed=st?Math.hypot(st.vx,st.vy):p.v, B=st?fieldAt({x:st.x+st.vx/(speed||1)*1e-8,y:st.y+st.vy/(speed||1)*1e-8},state.fields):fieldAt({x:p.x,y:p.y},state.fields),met=orbitMetrics({m:p.m,q:p.q,vx:speed,vy:0},B),energy=.5*p.m*speed*speed;
  const label=p.label||'自定义粒子';$('selectedInfo').innerHTML=`<span class="particle-avatar" style="color:${escHtml(p.color)}">${p.q<0?'e⁻':p.q>0?'p⁺':'0'}</span><div><b>${escHtml(label)}</b><small>${p.q<0?'负电':p.q>0?'正电':'不带电'} · 当前选中</small></div>`;
  $('metricSpeed').textContent=expFmt(speed);$('metricRadius').textContent=Number.isFinite(met.radius)?compactDecimal(met.radius*100):'∞';$('metricPeriod').textContent=Number.isFinite(met.period)?compactDecimal(met.period*1e6):'—';$('metricEnergy').textContent=expFmt(energy);
  const rel=Math.abs(speed-p.v)/Math.max(p.v,1);$('energyCheck').textContent=`当前速率相对初值变化 ${(rel*100).toExponential(1)}%；纯磁场中理论值为 0。`;
  $('simTimeLabel').textContent=`${compactDecimal(state.simTime*1e6)} μs`;$('timeSlider').value=Math.round(state.simTime/state.duration*1000||0);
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
  const {ctx,w,h}=canvasCtx(canvas);if(w<80||h<80)return;ctx.fillStyle='#f8fafc';ctx.fillRect(0,0,w,h);
  const pad={left:78,right:20,top:22,bottom:48},pw=w-pad.left-pad.right,ph=h-pad.top-pad.bottom;
  const xs=series.points.map(x=>x.x),ys=series.points.map(x=>x.y),xmin=Math.min(...xs),xmax=Math.max(...xs),ymin0=Math.min(...ys),ymax0=Math.max(...ys);
  const yp=(ymax0-ymin0)*.12||Math.max(Math.abs(ymax0)*.12,1e-30),ymin=Math.max(0,ymin0-yp),ymax=ymax0+yp;
  const sx=x=>pad.left+(x-xmin)/(xmax-xmin||1)*pw,sy=y=>pad.top+(ymax-y)/(ymax-ymin||1)*ph;
  ctx.font='10px DM Mono, monospace';ctx.textAlign='right';ctx.textBaseline='middle';
  for(let i=0;i<=4;i++){const value=ymin+(ymax-ymin)*i/4,yy=sy(value);ctx.strokeStyle='rgba(93,118,146,.18)';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(pad.left,yy);ctx.lineTo(w-pad.right,yy);ctx.stroke();ctx.fillStyle='#64798f';ctx.fillText(expFmt(value,2),pad.left-8,yy);}
  ctx.textAlign='center';ctx.textBaseline='top';[0,.5,1].forEach(f=>{const value=xmin+(xmax-xmin)*f,xx=sx(value);ctx.strokeStyle='rgba(93,118,146,.12)';ctx.beginPath();ctx.moveTo(xx,pad.top);ctx.lineTo(xx,pad.top+ph);ctx.stroke();ctx.fillStyle='#64798f';ctx.fillText(expFmt(value,2),xx,pad.top+ph+7);});
  ctx.strokeStyle='#8da2b8';ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(pad.left,pad.top);ctx.lineTo(pad.left,pad.top+ph);ctx.lineTo(w-pad.right,pad.top+ph);ctx.stroke();
  ctx.beginPath();series.points.forEach((pt,i)=>i?ctx.lineTo(sx(pt.x),sy(pt.y)):ctx.moveTo(sx(pt.x),sy(pt.y)));ctx.strokeStyle='#168d8d';ctx.lineWidth=2.5;ctx.shadowColor='rgba(22,141,141,.18)';ctx.shadowBlur=8;ctx.stroke();ctx.shadowBlur=0;
  series.points.forEach(pt=>{ctx.beginPath();ctx.arc(sx(pt.x),sy(pt.y),pt.factor===1?4.8:2.8,0,TAU);ctx.fillStyle=pt.factor===1?'#d99a38':'#3aa7a0';ctx.fill();});
  ctx.fillStyle='#5c7188';ctx.textAlign='center';ctx.textBaseline='bottom';ctx.fillText(series.yLabel,pad.left+pw/2,14);ctx.textBaseline='top';ctx.fillText(series.xLabel,pad.left+pw/2,h-17);
}

function renderFieldList(){
  $('fieldCount').textContent=`${state.fields.length} 个区域`;
  $('fieldList').innerHTML=state.fields.map(f=>`<button class="field-row ${f.id===state.selectedField?'active':''}" data-field-id="${escHtml(f.id)}"><i class="field-color" style="background:${f.direction==='out'?'#59d8c5':'#ff8996'}"></i><span>${escHtml(f.name)}</span><small>${compactNum(f.B)} T</small></button>`).join('');
  $('fieldList').querySelectorAll('[data-field-id]').forEach(b=>b.addEventListener('click',()=>{state.selectedField=b.dataset.fieldId;if(!state.relation.enabled)state.relation.fieldId=state.selectedField;renderFieldList();renderFieldEditor();drawPlane();drawOrbitStudy();refreshV12();}));renderFieldEditor();renderRelationControls();
}
function editorInput(label,key,value,unit='',step='0.001',wide=false,disabled=false){return `<div class="editor-field ${wide?'wide':''}"><label>${label}${unit?'（'+unit+'）':''}</label><input type="number" data-field-key="${key}" value="${compactNum(value)}" step="${step}" ${disabled?'disabled title="由比例关系自动计算"':''}></div>`;}
function relationMeasureLabel(field,key){
  return getFieldReferenceMeasures(field).find(item=>item.key===key)?.label||'几何参照量';
}
function setRelationStatus(message,kind=''){
  const node=$('relationStatus');if(!node)return;
  node.textContent=message;node.classList.toggle('success',kind==='success');node.classList.toggle('error',kind==='error');
}
function readRelationRatioInput(){
  const raw=$('relationRatioInput').value.trim();
  if(!raw)return {valid:false,empty:true,error:'请输入倍数。'};
  try{
    const value=parseMathExpression(raw);
    if(!Number.isFinite(value)||value<=0)return {valid:false,error:'倍数必须是大于 0 的有限数值。'};
    if(value<0.0001||value>10000)return {valid:false,error:'倍数范围为 0.0001～10000。'};
    return {valid:true,value};
  }catch(error){
    return {valid:false,error:error.message||'表达式格式不正确。'};
  }
}
function updateRelationRatioPreview(){
  const input=$('relationRatioInput');if(!input)return {valid:false,empty:true};
  const raw=input.value.trim(),result=readRelationRatioInput();
  if(raw){
    state.relation.ratioExpression=input.value;
    if(result.valid&&!state.relation.enabled)state.relation.ratio=result.value;
  }else{
    state.relation.ratioExpression='';
    if(!state.relation.enabled)state.relation.ratio=null;
  }
  const preview=$('relationRatioPreview');
  if(preview){
    preview.textContent=!raw
      ?'支持 √、sqrt()、分数和四则运算，例如 √2、sqrt(3)/2'
      :result.valid?'计算结果：'+expFmt(result.value,8):'无法计算：'+result.error;
    preview.classList.toggle('error',!!raw&&!result.valid);
    preview.classList.toggle('success',!!raw&&result.valid);
  }
  const field=state.fields.find(item=>item.id===$('relationFieldSelect').value);
  const particle=state.particles.find(item=>item.id===$('relationParticleSelect').value);
  const measures=field?getFieldReferenceMeasures(field):[];
  $('relationApply').disabled=!field||!particle||!measures.length||!result.valid;
  return result;
}

function renderRelationControls(){
  const rel=state.relation;if(!rel)return;
  const fieldSelect=$('relationFieldSelect'),particleSelect=$('relationParticleSelect'),measureSelect=$('relationMeasureSelect');
  if(!fieldSelect||!particleSelect||!measureSelect)return;
  if(!rel.enabled){
    if(!state.fields.some(f=>f.id===rel.fieldId))rel.fieldId=state.selectedField||state.fields[0]?.id||'';
    if(!state.particles.some(p=>p.id===rel.particleId))rel.particleId=state.selectedParticle||state.particles[0]?.id||'';
  }
  fieldSelect.innerHTML=state.fields.map(f=>`<option value="${escHtml(f.id)}">${escHtml(f.name||f.id)}</option>`).join('')||'<option value="">暂无磁场区域</option>';
  particleSelect.innerHTML=state.particles.map(p=>`<option value="${escHtml(p.id)}">${escHtml(p.label||p.id)}</option>`).join('')||'<option value="">暂无粒子</option>';
  fieldSelect.value=rel.fieldId;particleSelect.value=rel.particleId;
  const field=state.fields.find(f=>f.id===rel.fieldId),particle=state.particles.find(p=>p.id===rel.particleId);
  const measures=field?getFieldReferenceMeasures(field):[];
  measureSelect.innerHTML=measures.map(item=>`<option value="${item.key}">${item.label}</option>`).join('')||'<option value="">当前磁场没有有限几何尺度</option>';
  if(measures.some(item=>item.key===rel.measureKey))measureSelect.value=rel.measureKey;
  else if(!rel.enabled&&measures.length){rel.measureKey=measures[0].key;measureSelect.value=rel.measureKey;}
  else measureSelect.value='';
  $('relationRatioInput').value=typeof rel.ratioExpression==='string'?rel.ratioExpression:(rel.ratio===null||rel.ratio===undefined?'':String(rel.ratio));
  $('relationAdjustSelect').value=rel.adjust||'speed';
  $('relationMeasureLabel').textContent=relationMeasureLabel(field,measureSelect.value);
  $('relationStateLabel').textContent=rel.enabled?'已锁定':'未启用';
  $('relationRelease').disabled=!rel.enabled;
  $('relationMeasureSelect').disabled=!measures.length;
  updateRelationRatioPreview();
  if(rel.enabled){
    const measure=getFieldReferenceMeasures(field).find(item=>item.key===rel.measureKey);
    if(!field||!particle||!measure){
      setRelationStatus('当前锁定关系的参照对象已不存在或几何量不可用，请重新选择后更新关系。','error');
    }else{
      const action=rel.adjust==='speed'?'自动调整粒子速度':rel.adjust==='field'?'自动调整磁感应强度':'检查现有物理参数';
      setRelationStatus(`已锁定：轨迹半径 r = ${rel.ratio} × ${measure.label}；${action}。修改参照尺寸、粒子质量/电荷量或未锁定的物理量时，会自动重新计算。`,'success');
    }
  }else{
    setRelationStatus('设置 r 与几何参照量的倍数。推荐自动调整速度；如果题目给定速度而未给定 B，可以选择自动调整磁感应强度。');
  }
}
function applyRelationConstraint(){
  const rel=state.relation;if(!rel?.enabled)return null;
  const field=state.fields.find(f=>f.id===rel.fieldId),particle=state.particles.find(p=>p.id===rel.particleId);
  if(!field||!particle)throw new Error('比例关系指定的磁场区域或粒子已不存在。');
  const result=solveOrbitRadiusRatio({field,particle,measureKey:rel.measureKey,ratio:rel.ratio,adjust:rel.adjust});
  Object.assign(field,result.field);Object.assign(particle,result.particle);
  return result;
}
function reapplyRelationAfterEdit(){
  if(!state.relation?.enabled)return true;
  try{
    const result=applyRelationConstraint();
    if(result)setRelationStatus(`比例已自动保持：轨迹半径 = ${state.relation.ratio} × ${result.measure.label}。`,'success');
    return true;
  }catch(error){setRelationStatus(error.message,'error');return false;}
}
function commitRelationFromControls(){
  const parsed=readRelationRatioInput();
  if(!parsed.valid){updateRelationRatioPreview();setRelationStatus(parsed.error||'请输入倍数。','error');return;}
  const previous={...state.relation};
  state.relation={enabled:true,fieldId:$('relationFieldSelect').value,particleId:$('relationParticleSelect').value,measureKey:$('relationMeasureSelect').value,ratio:parsed.value,ratioExpression:$('relationRatioInput').value.trim(),adjust:$('relationAdjustSelect').value};
  try{
    const result=applyRelationConstraint();
    state.playing=false;planeLast=0;$('playBtn').textContent='▶';
    rebuildTrajectories(true);renderFieldList();renderParticleList();renderRelationControls();
    setRelationStatus(`已锁定：轨迹半径 = ${state.relation.ratio} × ${result.measure.label}。系统已自动调整${state.relation.adjust==='speed'?'粒子速度 v':state.relation.adjust==='field'?'磁感应强度 B':'并检查现有参数'}。`,'success');
  }catch(error){
    state.relation=previous;renderRelationControls();setRelationStatus(error.message,'error');
  }
}
function bindRelationMathKeypad(){
  const keypad=$('relationMathKeypad'),input=$('relationRatioInput');
  if(!keypad||!input)return;
  // Keep focus and the insertion point in the expression field while tapping virtual keys.
  keypad.addEventListener('pointerdown',event=>{
    if(event.target.closest('button[data-ratio-key],button[data-ratio-action]'))event.preventDefault();
  });
  keypad.addEventListener('click',event=>{
    const button=event.target.closest('button[data-ratio-key],button[data-ratio-action]');
    if(!button)return;
    const action=button.dataset.ratioAction||'insert';
    const wasFocused=document.activeElement===input;
    let start=wasFocused&&Number.isInteger(input.selectionStart)?input.selectionStart:input.value.length;
    let end=wasFocused&&Number.isInteger(input.selectionEnd)?input.selectionEnd:start;
    input.focus({preventScroll:true});

    if(action==='clear'){
      input.value='';
      input.setSelectionRange(0,0);
    }else if(action==='left'||action==='right'){
      const position=start!==end
        ?(action==='left'?start:end)
        :Math.max(0,Math.min(input.value.length,start+(action==='left'?-1:1)));
      input.setSelectionRange(position,position);
      return;
    }else if(action==='backspace'){
      if(start===end&&start>0)start-=1;
      input.setRangeText('',start,end,'end');
    }else if(action==='sqrt'){
      input.setRangeText('√()',start,end,'end');
      const position=start+2;
      input.setSelectionRange(position,position);
    }else{
      const token=button.dataset.ratioKey==='fraction'?'/':button.dataset.ratioKey;
      input.setRangeText(token,start,end,'end');
    }
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
}

function bindRelationControls(){
  $('relationApply').addEventListener('click',commitRelationFromControls);
  $('relationRelease').addEventListener('click',()=>{
    state.relation.enabled=false;renderFieldList();renderParticleList();renderRelationControls();
    setRelationStatus('已解除比例锁定。当前速度和磁感应强度保留为解除前的数值。');
  });
  $('relationFieldSelect').addEventListener('change',()=>{
    state.relation.fieldId=$('relationFieldSelect').value;
    const measures=getFieldReferenceMeasures(state.fields.find(f=>f.id===state.relation.fieldId));
    if(!measures.some(item=>item.key===state.relation.measureKey))state.relation.measureKey=measures[0]?.key||'';
    if(state.relation.enabled){try{applyRelationConstraint();rebuildTrajectories(true);renderFieldList();renderParticleList();}catch(error){setRelationStatus(error.message,'error');}}
    renderRelationControls();
  });
  $('relationParticleSelect').addEventListener('change',()=>{
    state.relation.particleId=$('relationParticleSelect').value;
    if(state.relation.enabled){try{applyRelationConstraint();rebuildTrajectories(true);renderFieldList();renderParticleList();}catch(error){setRelationStatus(error.message,'error');}}
    renderRelationControls();
  });
  $('relationMeasureSelect').addEventListener('change',()=>{
    state.relation.measureKey=$('relationMeasureSelect').value;
    if(state.relation.enabled){try{applyRelationConstraint();rebuildTrajectories(true);renderFieldList();renderParticleList();}catch(error){setRelationStatus(error.message,'error');}}
    renderRelationControls();
  });
  $('relationRatioInput').addEventListener('input',()=>{
    updateRelationRatioPreview();
  });
  $('relationRatioInput').addEventListener('change',()=>{
    const parsed=readRelationRatioInput();
    if(!parsed.valid){updateRelationRatioPreview();setRelationStatus(parsed.error||'请输入倍数。','error');return;}
    state.relation.ratio=parsed.value;
    state.relation.ratioExpression=$('relationRatioInput').value.trim();
    if(state.relation.enabled){try{applyRelationConstraint();rebuildTrajectories(true);renderFieldList();renderParticleList();}catch(error){setRelationStatus(error.message,'error');}}
    renderRelationControls();
  });
  $('relationAdjustSelect').addEventListener('change',()=>{
    state.relation.adjust=$('relationAdjustSelect').value;
    if(state.relation.enabled){try{applyRelationConstraint();rebuildTrajectories(true);renderFieldList();renderParticleList();}catch(error){setRelationStatus(error.message,'error');}}
    renderRelationControls();
  });
  bindRelationMathKeypad();
}
function renderFieldEditor(){
  const f=getSelectedField(),box=$('fieldEditor');if(!f){box.innerHTML='';return;}
  const derivedB=state.relation.enabled&&state.relation.adjust==='field'&&state.relation.fieldId===f.id;
  let html=editorInput(derivedB?'磁感应强度 B（自动）':`磁感应强度 B${f.demoB?'（演示值）':''}`,'B',f.B,'T','0.001',false,derivedB)+`<div class="editor-field"><label>磁场方向</label><select data-field-key="direction"><option value="out" ${f.direction==='out'?'selected':''}>⊙ 向外</option><option value="in" ${f.direction==='in'?'selected':''}>⊗ 向里</option></select></div>`;
  if(f.shape==='arcCorner'){
    html+=editorInput('圆弧圆心 P 的 x','x',f.x,'m','0.001')+editorInput('圆弧圆心 P 的 y','y',f.y,'m','0.001');
    html+=editorInput('四分之一圆弧半径 R','r',f.r,'m','0.001')+`<div class="editor-field wide"><label>磁场几何模型</label><div class="geometry-model-note">第一象限内、四分之一圆弧外侧；边界由两条垂直射线和圆弧 bc 组成。O 点按 P 右侧 2R 自动定位。</div></div>`;
  }else if(f.arc){
    html+=editorInput('圆弧圆心 x','arcCx',f.arc.cx??0,'m','0.001')+editorInput('圆弧圆心 y','arcCy',f.arc.cy??0,'m','0.001');
    html+=editorInput('圆弧半径 R','r',f.r,'m','0.001')+editorInput('圆弧起始角','arcStartAngle',f.arc.startAngle??90,'°','1')+editorInput('圆弧终止角','arcEndAngle',f.arc.endAngle??180,'°','1');
    html+=`<div class="editor-field wide"><span style="font-size:12px;color:#71849a">圆弧边界按扇形区域近似；修改 R 或角度后会自动重建边界。</span></div>`;
  }else{
    html+=editorInput('参考点 x','x',f.x,'m','0.001')+editorInput('参考点 y','y',f.y,'m','0.001');
    if(f.shape==='rect')html+=editorInput('宽度 w','w',f.w,'m','0.001')+editorInput('高度 h','h',f.h,'m','0.001');
    if(f.shape==='circle')html+=editorInput('半径 r','r',f.r,'m','0.001');
    if(f.shape==='halfplane'||f.shape==='strip'){html+=editorInput('边界方向角','angle',f.angle,'°','1');if(f.shape==='strip')html+=editorInput('两边界间距','width',f.width,'m','0.001');}
    if(f.shape==='triangle'||f.shape==='polygon')html+=`<div class="editor-field wide"><label>顶点坐标（x,y；单位 m）</label><textarea data-field-key="points" rows="3" style="width:100%;background:#fbfcfd;color:#2f465c;border:1px solid #d8e2eb;border-radius:8px;padding:9px;font:12px 'DM Mono'">${(f.points||[]).map(p=>`${compactNum(p.x,4)}, ${compactNum(p.y,4)}`).join('\n')}</textarea></div>`;
  }
  html+=`<div class="editor-field wide"><label>区域名称</label><input data-field-key="name" type="text" value="${escHtml(f.name)}"></div><div class="editor-field wide"><button class="btn btn-quiet" id="deleteField" type="button">删除当前磁场区域</button></div>`;
  box.innerHTML=html;
  box.querySelectorAll('[data-field-key]').forEach(input=>input.addEventListener('change',()=>{
    const key=input.dataset.fieldKey;
    if(key==='points'){
      const pts=input.value.split('\n').map(s=>s.trim()).filter(Boolean).map(s=>s.split(/[，,\s]+/).map(Number)).filter(a=>a.length>=2&&a.every(Number.isFinite)).map(a=>({x:a[0],y:a[1]}));
      if(pts.length>=3){f.points=pts;f.arc=null;}
    }else if(key==='direction'||key==='name'||key==='quadrant')f[key]=input.value;
    else if(key==='arcCx')f.arc={...f.arc,cx:Number(input.value)};
    else if(key==='arcCy')f.arc={...f.arc,cy:Number(input.value)};
    else if(key==='arcStartAngle')f.arc={...f.arc,startAngle:Number(input.value)};
    else if(key==='arcEndAngle')f.arc={...f.arc,endAngle:Number(input.value)};
    else f[key]=Number(input.value);
    if(key==='B')f.demoB=false;
    if(f.arc)f.points=makeArcSectorPoints({...f.arc,radius:f.r},f.r);
    syncGeometryAnchors();reapplyRelationAfterEdit();
    rebuildTrajectories(true);renderFieldList();renderParticleList();
  }));
  $('deleteField').addEventListener('click',()=>{state.fields=state.fields.filter(x=>x.id!==f.id);state.selectedField=state.fields[0]?.id||null;if(state.relation.fieldId===f.id)state.relation.enabled=false;renderFieldList();rebuildTrajectories(true);});
}
function renderParticleList(){
  $('particleCount').textContent=`${state.particles.length} 个粒子`;
  $('particleList').innerHTML=state.particles.map(p=>`<button class="particle-row ${p.id===state.selectedParticle?'active':''}" data-particle-id="${escHtml(p.id)}"><i class="particle-color" style="background:${escHtml(p.color)}"></i><span>${escHtml(p.label)}</span><small>${p.q<0?'−':p.q>0?'+':'0'}</small></button>`).join('');
  $('particleList').querySelectorAll('[data-particle-id]').forEach(b=>b.addEventListener('click',()=>{state.selectedParticle=b.dataset.particleId;if(!state.relation.enabled)state.relation.particleId=state.selectedParticle;renderParticleList();renderParticleEditor();updateMetrics();drawPlane();drawOrbitStudy();refreshV12();}));renderParticleEditor();renderRelationControls();
}
function renderParticleEditor(){
  const p=getSelectedParticle(),box=$('particleEditor');if(!p){box.innerHTML='';return;}
  box.innerHTML=`<div class="editor-field"><label>质量 m（kg）${p.demoValues?'（演示值）':''}</label><input type="number" data-particle-key="m" value="${compactNum(p.m)}" step="1e-30" min="1e-40"></div><div class="editor-field"><label>电荷量 q（C）${p.demoValues?'（演示值）':''}</label><input type="number" data-particle-key="q" value="${compactNum(p.q)}" step="1e-20"></div><div class="editor-field"><label>位置 x（cm）</label><input type="number" data-particle-key="xcm" value="${compactDecimal(p.x*100)}" step="0.1"></div><div class="editor-field"><label>位置 y（cm）</label><input type="number" data-particle-key="ycm" value="${compactDecimal(p.y*100)}" step="0.1"></div><div class="editor-field"><label>速度 v（${p.demoValues?'演示值；':''}${state.relation.enabled&&state.relation.adjust==='speed'&&state.relation.particleId===p.id?'由比例关系自动计算':'m/s'}）</label><input type="number" data-particle-key="v" value="${compactNum(p.v)}" step="1000" min="0" ${state.relation.enabled&&state.relation.adjust==='speed'&&state.relation.particleId===p.id?'disabled title="由比例关系自动计算"':''}></div><div class="editor-field"><label>初速度方向 θ（°）</label><input type="number" data-particle-key="angle" value="${compactDecimal(p.angle,1)}" step="1"></div><div class="editor-field"><label>初始动能（eV）</label><input type="number" data-particle-key="energyEV" value="${compactNum(.5*p.m*p.v*p.v/CONSTANTS.e)}" step="1" min="0" ${state.relation.enabled&&state.relation.adjust==='speed'&&state.relation.particleId===p.id?'disabled title="由比例关系自动计算"':''}></div><div class="editor-field"><label>电荷符号可正可负</label><span style="font-size:12px;color:#71849a">${p.q<0?'负电荷':p.q>0?'正电荷':'中性粒子'}</span></div><div class="editor-field wide"><label>粒子名称</label><input type="text" data-particle-key="label" value="${escHtml(p.label)}"></div><div class="editor-field wide"><button class="btn btn-quiet" id="deleteParticle" type="button">删除当前粒子</button></div>`;
  box.querySelectorAll('[data-particle-key]').forEach(input=>{
    const k=input.dataset.particleKey,live=['xcm','ycm','v','angle'].includes(k);let liveEdited=false;
    const apply=()=>{
      const v=input.type==='text'?input.value:Number(input.value);
      if(input.type!=='text'&&(input.value.trim()===''||!Number.isFinite(v)))return false;
      if(k==='xcm'){p.x=v/100;p.anchor=null;}else if(k==='ycm'){p.y=v/100;p.anchor=null;}else if(k==='angle'){p.angle=v;if(p.anchor?.kind==='arcCornerO')p.anchor=null;}else if(k==='energyEV')p.v=Math.sqrt(Math.max(0,2*v*CONSTANTS.e/p.m));else p[k]=v;
      if(['m','q','v','energyEV'].includes(k))p.demoValues=false;
      if(k==='m')p.m=Math.max(1e-40,p.m);
      if(['v','angle','energyEV','m'].includes(k)){p.v=Math.max(0,p.v);p.vx=p.v*Math.cos(p.angle*Math.PI/180);p.vy=p.v*Math.sin(p.angle*Math.PI/180);}
      reapplyRelationAfterEdit();
      state.playing=false;planeLast=0;$('playBtn').textContent='▶';
      rebuildTrajectories(!live||!state.showCircle||!liveEdited);return true;
    };
    if(live)input.addEventListener('input',()=>{if(state.showCircle&&apply())liveEdited=true;});
    input.addEventListener('change',()=>{if(!liveEdited)apply();liveEdited=false;renderParticleList();if(state.relation.enabled&&state.relation.adjust==='field')renderFieldList();});
  });
  $('deleteParticle').addEventListener('click',()=>{state.particles=state.particles.filter(x=>x.id!==p.id);state.selectedParticle=state.particles[0]?.id||null;if(state.relation.particleId===p.id)state.relation.enabled=false;renderParticleList();rebuildTrajectories(true);});
}
function addField(shape){
  const names={plane:'无限大匀强磁场',halfplane:'单边界磁场',strip:'双边界磁场',rect:'矩形磁场',circle:'圆形磁场',triangle:'三角形磁场',polygon:'多边形磁场',arcCorner:'四分之一圆弧外侧磁场'};
  const f=makeField(shape,{id:`field-${Date.now()}`,name:names[shape]||'磁场区域',x:-.04,y:-.03,B:.05,direction:'out'});state.fields.push(f);state.selectedField=f.id;if(!state.relation.enabled)state.relation.fieldId=f.id;renderFieldList();rebuildTrajectories(true);
}
function addParticle(preset='proton',x=-.075,y=0){const p=createParticle(preset,{x,y,color:colorSet[state.particles.length%colorSet.length]});state.particles.push(p);state.selectedParticle=p.id;if(!state.relation.enabled)state.relation.particleId=p.id;renderParticleList();rebuildTrajectories(true);}
function setParticlesFromPreset(items){state.particles=items.map((p,i)=>createParticle(p.preset||'proton',{...p,id:`p-${Date.now()}-${i}`,color:p.color||colorSet[i%colorSet.length]}));state.selectedParticle=state.particles[0]?.id||null;renderParticleList();}
function loadMagnetPreset(name){
  state.relation.enabled=false;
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
    else if(planeDrag.kind==='velocity'){const part=state.particles.find(x=>x.id===planeDrag.id);const idx=state.particles.findIndex(x=>x.id===part?.id),st=stateAt(state.trajectories[idx],state.simTime);if(part&&st){const dx=p.x-st.x,dy=p.y-st.y;part.v=Math.hypot(dx,dy)/.018*2e5;part.angle=Math.atan2(dy,dx)*180/Math.PI;part.vx=part.v*Math.cos(part.angle*Math.PI/180);part.vy=part.v*Math.sin(part.angle*Math.PI/180);reapplyRelationAfterEdit();rebuildTrajectories(true);}}
    else if(planeDrag.kind==='field'){const f=state.fields.find(x=>x.id===planeDrag.id);if(f){const dx=p.x-planeDrag.last.x,dy=p.y-planeDrag.last.y;f.x+=dx;f.y+=dy;if(f.points)f.points=f.points.map(pt=>({x:pt.x+dx,y:pt.y+dy}));planeDrag.last=p;rebuildTrajectories(true);renderFieldEditor();}}
    else if(planeDrag.kind==='vertex'){const f=state.fields.find(x=>x.id===planeDrag.id);if(f?.points?.[planeDrag.index]){f.points[planeDrag.index]={x:p.x,y:p.y};reapplyRelationAfterEdit();rebuildTrajectories(true);renderFieldEditor();}}
    else if(planeDrag.kind==='radius'){const f=state.fields.find(x=>x.id===planeDrag.id);if(f){f.r=Math.max(.001,Math.hypot(p.x-f.x,p.y-f.y));reapplyRelationAfterEdit();rebuildTrajectories(true);renderFieldEditor();}}
    else if(planeDrag.kind==='resize'){const f=state.fields.find(x=>x.id===planeDrag.id);if(f){f.w=Math.max(.001,p.x-f.x);f.h=Math.max(.001,p.y-f.y);reapplyRelationAfterEdit();rebuildTrajectories(true);renderFieldEditor();}}
    else if(planeDrag.kind==='pan'){const dx=s.x-planeDrag.last.x,dy=s.y-planeDrag.last.y;planeView.cx-=dx/planeView.scale;planeView.cy+=dy/planeView.scale;planeDrag.last=s;drawPlane();}
  });
  const end=()=>{const edited=planeDrag?.kind==='particle'||planeDrag?.kind==='velocity';planeDrag=null;c.style.cursor='crosshair';if(edited)renderParticleEditor();if(state.relation.enabled){renderFieldList();renderParticleList();}};c.addEventListener('pointerup',end);c.addEventListener('pointercancel',end);
  c.addEventListener('wheel',e=>{e.preventDefault();const rect=c.getBoundingClientRect(),s={x:e.clientX-rect.left,y:e.clientY-rect.top},before=screenToWorld(s,planeView,rect.width,rect.height);planeView.scale=clamp(planeView.scale*Math.exp(-e.deltaY*.001),700,14000);const after=screenToWorld(s,planeView,rect.width,rect.height);planeView.cx+=before.x-after.x;planeView.cy+=before.y-after.y;drawPlane();},{passive:false});
}
function bindPlaneControls(){
  $('circleToggle').classList.toggle('active',state.showCircle);$('circleToggle').setAttribute('aria-pressed',String(state.showCircle));
  bindRelationControls();
  $('addField').addEventListener('click',()=>addField($('newFieldShape').value));$('addParticle').addEventListener('click',()=>addParticle($('newParticlePreset').value));
  $('loadMagnetPreset').addEventListener('click',()=>loadMagnetPreset($('magnetPreset').value));
  $('gridToggle').addEventListener('click',()=>{state.showGrid=!state.showGrid;$('gridToggle').classList.toggle('active',state.showGrid);drawPlane();});
  $('vectorToggle').addEventListener('click',()=>{state.showVectors=!state.showVectors;$('vectorToggle').classList.toggle('active',state.showVectors);drawPlane();});
  $('circleToggle').addEventListener('click',()=>{state.showCircle=!state.showCircle;$('circleToggle').classList.toggle('active',state.showCircle);$('circleToggle').setAttribute('aria-pressed',String(state.showCircle));drawPlane();});
  $('addModeToggle').addEventListener('click',()=>{state.addMode=!state.addMode;$('addModeToggle').classList.toggle('active',state.addMode);$('planeCanvas').style.cursor=state.addMode?'copy':'default';});
  $('resetView').addEventListener('click',()=>{planeView={cx:0,cy:0,scale:3100};drawPlane();});
  $('playBtn').addEventListener('click',()=>{
    if(!state.playing&&state.simTime>=state.duration)state.simTime=0;
    state.playing=!state.playing;planeLast=0;$('playBtn').textContent=state.playing?'Ⅱ':'▶';
    if(state.playing)requestAnimationFrame(animatePlane);
  });
  $('stepBtn').addEventListener('click',()=>{state.playing=false;planeLast=0;$('playBtn').textContent='▶';state.simTime=Math.min(state.duration,state.simTime+state.duration/120);updateMetrics();drawPlane();});
  $('resetBtn').addEventListener('click',()=>{state.playing=false;planeLast=0;$('playBtn').textContent='▶';state.simTime=0;updateMetrics();drawPlane();});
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
function drawHelix(){
  const canvas=$('helixCanvas');if(!canvas)return;
  const {ctx,w,h}=canvasCtx(canvas);if(w<2||h<2)return;
  ctx.clearRect(0,0,w,h);ctx.fillStyle='#f8fafc';ctx.fillRect(0,0,w,h);
  const particle=PARTICLE_PRESETS[helixState.preset];
  const params={m:particle.m,q:particle.q,B:helixState.B,v:helixState.v,angleDeg:helixState.angle};
  const metrics=helixMetrics(params),period=metrics.period;
  const span=Number.isFinite(period)?period*4:4e-6;
  const radius=Number.isFinite(metrics.radius)?metrics.radius:0;
  const pathExtent=Number.isFinite(metrics.pitch)?Math.abs(metrics.pitch*4):Math.hypot(metrics.vParallel*span,metrics.vPerp*span);
  const maxExtent=Math.max(radius,pathExtent,.03);
  const scale=Math.min((w*.32)/maxExtent,(h*.38)/maxExtent);
  const axisLength=Number.isFinite(metrics.pitch)?Math.max(.08,metrics.pitch*2.5):Math.max(.08,maxExtent*.55);
  const axisEnd=helixProject({x:0,y:0,z:axisLength},w,h,scale);
  const origin=helixProject({x:0,y:0,z:0},w,h,scale);

  // A restrained floor grid gives depth without competing with the trajectory.
  ctx.save();ctx.strokeStyle='rgba(98,124,154,.16)';ctx.lineWidth=1;
  for(let i=-6;i<=6;i++){
    ctx.beginPath();ctx.moveTo(w/2+i*34,h*.68-90);ctx.lineTo(w/2+i*34,h*.68+90);ctx.stroke();
    ctx.beginPath();ctx.moveTo(w/2-210,h*.68+i*15);ctx.lineTo(w/2+210,h*.68+i*15);ctx.stroke();
  }
  ctx.restore();

  if(helixState.B!==0){
    screenArrow(ctx,origin,axisEnd,'#168d8d',2);
    ctx.fillStyle='#168d8d';ctx.font='11px Noto Sans SC';ctx.fillText('磁场方向 B（+z）',axisEnd.x+8,axisEnd.y);
  }else{
    ctx.fillStyle='#637a92';ctx.font='11px Noto Sans SC';ctx.fillText('B = 0 T · 直线运动',18,64);
  }

  const stateAtTime=t=>helixStateAt({...params,t});
  const projectAt=t=>helixProject(stateAtTime(t),w,h,scale);
  const now=clamp(helixState.time,0,span),samples=360;
  // Faint full path is a guide; the solid segment is the part already travelled.
  ctx.save();ctx.strokeStyle='rgba(52,120,185,.22)';ctx.lineWidth=1.6;ctx.setLineDash([4,5]);ctx.beginPath();
  for(let i=0;i<=samples;i++){const p=projectAt(span*i/samples);if(i===0)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);}
  ctx.stroke();ctx.restore();
  if(now>0){
    ctx.save();ctx.strokeStyle='#3478b9';ctx.lineWidth=2.8;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();
    const count=Math.max(2,Math.ceil(samples*now/span));
    for(let i=0;i<=count;i++){const p=projectAt(now*i/count);if(i===0)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);}
    ctx.stroke();ctx.restore();
  }

  const particleState=stateAtTime(now),screen=helixProject(particleState,w,h,scale);
  ctx.save();ctx.fillStyle='#c9852c';ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.beginPath();ctx.arc(screen.x,screen.y,6,0,TAU);ctx.fill();ctx.stroke();ctx.restore();

  const velocityScale=helixState.v>0 ? 0.12*maxExtent/helixState.v : 0;
  const parallel=helixProject({x:particleState.x,y:particleState.y,z:particleState.z+particleState.vz*velocityScale},w,h,scale);
  const perpendicular=helixProject({x:particleState.x+particleState.vx*velocityScale,y:particleState.y+particleState.vy*velocityScale,z:particleState.z},w,h,scale);
  if(metrics.vParallel>1e-9){screenArrow(ctx,screen,parallel,'#168d8d',2);ctx.fillStyle='#2b4056';ctx.font='12px Noto Sans SC';ctx.fillText('v∥',parallel.x+6,parallel.y);}
  if(metrics.vPerp>1e-9){screenArrow(ctx,screen,perpendicular,'#c9852c',2);ctx.fillStyle='#a66a21';ctx.font='12px Noto Sans SC';ctx.fillText('v⊥',perpendicular.x+6,perpendicular.y);}
  ctx.fillStyle='#637a92';ctx.font='11px Noto Sans SC';
  ctx.fillText(`θ = ${helixState.angle}°`,18,24);
  ctx.fillText(`r = ${Number.isFinite(metrics.radius)?(metrics.radius*100).toFixed(2)+' cm':'∞'}   h = ${Number.isFinite(metrics.pitch)?(metrics.pitch*100).toFixed(2)+' cm':'—'}`,18,44);

  $('helixTime').textContent=`t = ${(now*1e6).toFixed(2)} μs`;
  $('helixVpar').textContent=expFmt(metrics.vParallel);
  $('helixVperp').textContent=expFmt(metrics.vPerp);
  $('helixRadius').textContent=Number.isFinite(metrics.radius)?(metrics.radius*100).toFixed(3):'∞';
  $('helixPitch').textContent=Number.isFinite(metrics.pitch)?(metrics.pitch*100).toFixed(3):'—';
  $('helixPeriod').textContent=Number.isFinite(period)?(period*1e6).toFixed(3):'—';
  $('helixFreq').textContent=Number.isFinite(period)?(1/period/1e6).toFixed(3):'—';
}
function syncHelix(){helixState.B=Number($('helixBNum').value);helixState.v=Number($('helixVNum').value);helixState.angle=Number($('helixAngleNum').value);helixState.preset=$('helixParticle').value;helixState.time=0;drawHelix();}
function bindHelix(){
  syncRangeNumber('helixB','helixBNum',()=>syncHelix());syncRangeNumber('helixV','helixVNum',()=>syncHelix());syncRangeNumber('helixAngle','helixAngleNum',()=>syncHelix());$('helixParticle').addEventListener('change',syncHelix);
  $('helixPlay').addEventListener('click',()=>{
    const p=PARTICLE_PRESETS[helixState.preset],period=helixMetrics({m:p.m,q:p.q,B:helixState.B,v:helixState.v,angleDeg:helixState.angle}).period;
    const duration=Number.isFinite(period)?period*4:4e-6;
    if(!helixState.playing&&helixState.time>=duration)helixState.time=0;
    helixState.playing=!helixState.playing;helixLast=0;
    $('helixPlay').textContent=helixState.playing?'Ⅱ 暂停':'▶ 播放';
    if(helixState.playing)requestAnimationFrame(animateHelix);
  });
  $('helixReset').addEventListener('click',()=>{
    helixState.playing=false;helixState.time=0;helixLast=0;
    $('helixPlay').textContent='▶ 播放';drawHelix();
  });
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
    $('beamReadout').textContent='磁发散 · 边界点源 S → 平行出射';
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
    $('beamReadout').textContent=state.beamFocusValid?'磁聚焦 · r/R = 1 · 轨迹汇聚于 F 点':'磁聚焦 · 条件偏离 · 金色 F 点为理论焦点';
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
    $('beamFocusInfo').textContent=kind==='sameqm'?'这是匀强磁场中的一周圆周运动对照，不属于圆形有界磁场的磁聚焦。':'观察不同入射条件下粒子束的轨迹，不满足时不会自动产生聚焦。';
    $('beamReadout').textContent=kind==='sameqm'?'一周圆周运动对照：经过一个周期返回出发点（不是磁聚焦）。':'当前束流按实际入射位置、方向和速度计算。';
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
function drawBeam(){const c=$('beamCanvas');if(!c)return;const {ctx,w,h}=canvasCtx(c);if(w<2||h<2)return;const view=state.beamMode==='diverge'?divergenceView(w,h):planeView;ctx.fillStyle='#f8fafc';ctx.fillRect(0,0,w,h);drawGrid(ctx,view,w,h);(state.beamFields.length?state.beamFields:state.fields).forEach((f,i)=>drawField(ctx,f,view,w,h,i));let samples=[];
  state.beamTrajectories.forEach((tr,i)=>{const p=state.beamParticles[i];drawTrajectory(ctx,tr,state.beamTime,view,w,h,p.color,.88,1.6);const st=stateAt(tr,state.beamTime);if(st){const s=worldToScreen(st,view,w,h);ctx.fillStyle=p.color;ctx.beginPath();ctx.arc(s.x,s.y,3,0,TAU);ctx.fill();samples.push(st);if(state.beamMode==='diverge'&&st.B===0&&state.beamTime>0){const speed=Math.hypot(st.vx,st.vy);screenArrow(ctx,s,{x:s.x+19*st.vx/speed,y:s.y-19*st.vy/speed},p.color,1.5);}}});
  if(state.beamSource){const s=worldToScreen(state.beamSource,view,w,h);ctx.save();ctx.strokeStyle='#c9852c';ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(s.x,s.y,8,0,TAU);ctx.moveTo(s.x-12,s.y);ctx.lineTo(s.x+12,s.y);ctx.moveTo(s.x,s.y-12);ctx.lineTo(s.x,s.y+12);ctx.stroke();ctx.fillStyle='#c9852c';ctx.font='9px DM Mono';ctx.fillText(state.beamMode==='sameqm'&&state.beamFocusValid?'S / 回聚点':'S / 粒子源',s.x+12,s.y-9);ctx.restore();}
  if(state.beamFocusPoint){const s=worldToScreen(state.beamFocusPoint,view,w,h);ctx.save();ctx.strokeStyle='#c9852c';ctx.fillStyle='rgba(201,133,44,.12)';ctx.lineWidth=2;ctx.beginPath();ctx.arc(s.x,s.y,11,0,TAU);ctx.fill();ctx.stroke();ctx.beginPath();ctx.moveTo(s.x-18,s.y);ctx.lineTo(s.x+18,s.y);ctx.moveTo(s.x,s.y-18);ctx.lineTo(s.x,s.y+18);ctx.stroke();ctx.fillStyle='#8a5a1b';ctx.font='10px DM Mono';ctx.fillText('F / 磁聚焦点',s.x+15,s.y-13);ctx.restore();}

  const lines=(state.beamMode==='diverge'?[]:state.beamTrajectories).map(tr=>{const arr=[];tr.segments.forEach(seg=>{const n=28;for(let i=0;i<=n;i++){const t=seg.duration*i/n;arr.push(segmentPoint(seg,t));}});return arr;});let intersections=[];
  for(let i=0;i<Math.min(lines.length,18);i++)for(let j=i+1;j<Math.min(lines.length,18);j++){const a=lines[i],b=lines[j];for(let k=1;k<a.length;k++){for(let z=1;z<b.length;z++){const hit=segmentIntersection(a[k-1],a[k],b[z-1],b[z]);if(hit&&!intersections.some(p=>Math.hypot(p.x-hit.x,p.y-hit.y)<.002))intersections.push(hit);}}}
  intersections.slice(0,24).forEach(p=>{const s=worldToScreen(p,view,w,h);ctx.strokeStyle='#c9852c';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(s.x-5,s.y);ctx.lineTo(s.x+5,s.y);ctx.moveTo(s.x,s.y-5);ctx.lineTo(s.x,s.y+5);ctx.stroke();});
  if(samples.length&&state.beamMode==='diverge'){
    const exited=samples.filter(p=>p.B===0),angles=exited.map(p=>Math.atan2(p.vy,p.vx)*180/Math.PI),maxDeviation=angles.length?Math.max(...angles.map(Math.abs)):null;
    $('beamReadout').textContent=(state.beamFocusValid?'理想磁发散':'磁发散')+' · 已出射 '+exited.length+'/'+samples.length+' · 最大偏角 '+(maxDeviation===null?'—':maxDeviation.toFixed(1)+'°');
  }else if(samples.length){const ys=samples.map(p=>p.y),width=(Math.max(...ys)-Math.min(...ys))*100,ratio=state.beamReferencePeriod>0?state.beamTime/state.beamReferencePeriod:0;let note='束流按当前时刻的粒子位置计算';if(state.beamMode==='focus'){const rr=state.beamFieldRadius>0?state.beamOrbitRadius/state.beamFieldRadius:0;note=(state.beamFocusValid?'理想磁聚焦条件满足':'磁聚焦条件有偏差')+' · r/R='+rr.toFixed(4)+' · 焦点位于圆形磁场边界';}else if(state.beamMode==='sameqm')note='一周圆周运动对照：一周期返回出发点（不是磁聚焦）';$('beamReadout').textContent=note+' · '+samples.length+' 个粒子 · 束宽 '+width.toFixed(2)+' cm';}
  updateBeamTransport();
}
function bindBeam(){
  ['beamCount','beamSpread','beamAngle','beamSpeedSpread'].forEach(id=>$(id).addEventListener('input',()=>{$('beamCountOut').textContent=$('beamCount').value;$('beamSpreadOut').textContent=$('beamSpread').value+' cm';$('beamAngleOut').textContent='±'+$('beamAngle').value+'°';$('beamSpeedOut').textContent='±'+$('beamSpeedSpread').value+'%';}));
  const syncBeamMode=()=>{
    const diverge=$('beamPreset').value==='diverge';
    $('beamFocusQuick').classList.toggle('active',$('beamPreset').value==='focus');
    $('beamDivergeQuick').classList.toggle('active',diverge);
    $('beamAngleLabel').textContent=diverge?'发射角范围（相对指向圆心方向）':'发射角范围';
    $('beamAngle').max=diverge?'80':'30';
    $('beamSpread').disabled=diverge;
    $('beamAngle').value=diverge?'30':'0';
    $('beamAngle').dispatchEvent(new Event('input'));
  };
  $('beamPreset').addEventListener('change',()=>{syncBeamMode();launchBeam();});
  $('beamFocusQuick').addEventListener('click',()=>{
    $('beamPreset').value='focus';$('beamAutoB').checked=true;$('beamSpeedSpread').value=0;
    $('beamAngle').value=0;syncBeamMode();launchBeam();
  });
  $('beamDivergeQuick').addEventListener('click',()=>{
    $('beamPreset').value='diverge';$('beamAutoB').checked=true;$('beamSpeedSpread').value=0;
    syncBeamMode();launchBeam();
  });
  $('beamLaunch').addEventListener('click',launchBeam);
  $('beamPlay').addEventListener('click',()=>{if(!state.beamTrajectories.length)launchBeam();if(state.beamTime>=state.beamDuration)state.beamTime=0;state.beamRunning=!state.beamRunning;updateBeamTransport();if(state.beamRunning)requestAnimationFrame(animateBeam);});
  $('beamStep').addEventListener('click',()=>{state.beamRunning=false;state.beamTime=Math.min(state.beamDuration,state.beamTime+state.beamDuration/100);updateBeamTransport();drawBeam();});
  $('beamResetTime').addEventListener('click',()=>{state.beamRunning=false;state.beamTime=0;updateBeamTransport();drawBeam();});
  $('beamTimeSlider').addEventListener('input',()=>{state.beamRunning=false;state.beamTime=Number($('beamTimeSlider').value)/1000*state.beamDuration;updateBeamTransport();drawBeam();});
  $('beamClear').addEventListener('click',()=>{state.beamRunning=false;state.beamParticles=[];state.beamTrajectories=[];state.beamTime=0;state.beamDuration=0;state.beamSource=null;state.beamFocusPoint=null;state.beamMode=null;state.beamReferencePeriod=0;state.beamFocusValid=false;state.beamOrbitRadius=0;state.beamFieldRadius=0;$('beamReadout').textContent='粒子束已清除。';updateBeamTransport();drawBeam();});
}

// Experiment persistence and exports.
function configSnapshot(){return {version:2,createdAt:new Date().toISOString(),fields:state.fields,particles:state.particles.map(p=>({...p})),selectedField:state.selectedField,selectedParticle:state.selectedParticle,relation:{...state.relation},showGrid:state.showGrid,showVectors:state.showVectors,showCircle:state.showCircle,showCenters:state.showCenters,showEntry:state.showEntry,showForce:state.showForce,showLabels:state.showLabels};}
function applyConfig(data){
  if(!data||!Array.isArray(data.fields)||!Array.isArray(data.particles))throw new Error('配置文件结构不正确');
  if(data.fields.length>100||data.particles.length>100)throw new Error('单个实验最多支持 100 个磁场区域和 100 个粒子');
  const number=(value,fallback)=>Number.isFinite(Number(value))?Number(value):fallback;
  const fieldShapes=new Set(['plane','halfplane','strip','rect','circle','triangle','polygon','arcCorner']);
  const fieldIds=new Set(),particleIds=new Set();
  const fields=data.fields.map((raw,index)=>{
    if(!raw||typeof raw!=='object')throw new Error('磁场区域数据无效');
    const shape=fieldShapes.has(raw.shape)?raw.shape:'rect';
    let id=String(raw.id??'field-'+index).slice(0,80);
    if(fieldIds.has(id))id+='-'+index;
    fieldIds.add(id);
    const points=Array.isArray(raw.points)?raw.points.filter(pt=>pt&&Number.isFinite(Number(pt.x))&&Number.isFinite(Number(pt.y))).slice(0,100).map(pt=>({x:Number(pt.x),y:Number(pt.y)})):null;
    return makeField(shape,{
      id,name:String(raw.name??'磁场区域').slice(0,60),B:Math.abs(number(raw.B,.05)),
      direction:raw.direction==='in'?'in':'out',x:number(raw.x,-.045),y:number(raw.y,-.035),
      w:Math.max(.0001,number(raw.w,.09)),h:Math.max(.0001,number(raw.h,.07)),
      r:Math.max(.0001,number(raw.r,.045)),angle:number(raw.angle,0),
      width:Math.max(.0001,number(raw.width,.06)),points:points&&points.length>=3?points:null,
      arc:raw.arc&&typeof raw.arc==='object'?raw.arc:null,
      quadrant:['NE','NW','SW','SE'].includes(raw.quadrant)?raw.quadrant:'NE',
      markers:Array.isArray(raw.markers)?raw.markers.slice(0,12).map(marker=>({label:String(marker?.label??'').slice(0,8),positionAngle:number(marker?.positionAngle,NaN)})).filter(marker=>marker.label&&Number.isFinite(marker.positionAngle)):[],
      demoB:raw.demoB===true,
      enabled:raw.enabled!==false
    });
  });
  const particles=data.particles.map((raw,index)=>{
    if(!raw||typeof raw!=='object')throw new Error('粒子数据无效');
    const preset=['proton','electron','alpha','neutron','custom'].includes(raw.preset)?raw.preset:'custom';
    const base=PARTICLE_PRESETS[preset]||PARTICLE_PRESETS.proton;
    let id=String(raw.id??'particle-'+index).slice(0,80);
    if(particleIds.has(id))id+='-'+index;
    particleIds.add(id);
    const m=Math.max(1e-40,number(raw.m,base.m)),q=number(raw.q,base.q);
    const v=Math.max(0,number(raw.v,2e5)),angle=number(raw.angle,0);
    const color=/^#[0-9a-f]{6}$/i.test(String(raw.color??''))?String(raw.color):base.color;
    return createParticle(preset,{
      id,label:String(raw.label??base.label).slice(0,60),m,q,v,angle,
      x:number(raw.x,-.075),y:number(raw.y,0),anchor:raw.anchor&&raw.anchor.kind==='arcCornerO'?{kind:'arcCornerO',fieldId:String(raw.anchor.fieldId||''),offsetRadius:number(raw.anchor.offsetRadius,2),fixedAngle:raw.anchor.fixedAngle===true}:raw.anchor&&raw.anchor.kind==='circleBoundaryPoint'?{kind:'circleBoundaryPoint',fieldId:String(raw.anchor.fieldId||data.selectedField||fields[0]?.id||''),positionAngle:number(raw.anchor.positionAngle,-90)}:null,demoValues:raw.demoValues===true,color
    });
  });
  state.fields=fields;state.particles=particles;syncGeometryAnchors();
  state.selectedField=fields.some(f=>f.id===data.selectedField)?data.selectedField:(fields[0]?.id||null);
  state.selectedParticle=particles.some(p=>p.id===data.selectedParticle)?data.selectedParticle:(particles[0]?.id||null);
  const savedRelation=data.relation&&typeof data.relation==='object'?data.relation:{};
  state.relation={enabled:savedRelation.enabled===true,fieldId:fields.some(f=>f.id===savedRelation.fieldId)?savedRelation.fieldId:state.selectedField,particleId:particles.some(p=>p.id===savedRelation.particleId)?savedRelation.particleId:state.selectedParticle,measureKey:typeof savedRelation.measureKey==='string'?savedRelation.measureKey:'',ratio:savedRelation.enabled===true&&Number.isFinite(Number(savedRelation.ratio))&&Number(savedRelation.ratio)>0?Number(savedRelation.ratio):null,ratioExpression:typeof savedRelation.ratioExpression==='string'?savedRelation.ratioExpression.slice(0,120):(savedRelation.enabled===true&&Number.isFinite(Number(savedRelation.ratio))&&Number(savedRelation.ratio)>0?String(savedRelation.ratio):''),adjust:['speed','field','none'].includes(savedRelation.adjust)?savedRelation.adjust:'speed'};
  if(state.relation.enabled){try{applyRelationConstraint();}catch(error){state.relation.enabled=false;console.warn('已保存的比例约束无法恢复',error);}}
  for(const k of ['showGrid','showVectors','showCircle','showCenters','showEntry','showForce','showLabels'])if(typeof data[k]==='boolean')state[k]=data[k];
  $('gridToggle').classList.toggle('active',state.showGrid);$('vectorToggle').classList.toggle('active',state.showVectors);$('circleToggle').classList.toggle('active',state.showCircle);$('circleToggle').setAttribute('aria-pressed',String(state.showCircle));
  $('showCenters').checked=state.showCenters;$('showEntry').checked=state.showEntry;$('showForce').checked=state.showForce;$('showLabels').checked=state.showLabels;
  renderFieldList();renderParticleList();rebuildTrajectories();
}
function applyAssistantProposal(proposal,{start=false}={}){
  if(!proposal||typeof proposal!=='object')throw new Error('AI 参数结果无效');
  const config=JSON.parse(JSON.stringify(configSnapshot()));
  const fieldPatches=Array.isArray(proposal.fields)&&proposal.fields.length
    ?proposal.fields
    :(proposal.field&&typeof proposal.field==='object'?[proposal.field]:[]);
  const particlePatch=proposal.particle&&typeof proposal.particle==='object'?proposal.particle:null;
  const fieldKeys=['shape','B','direction','x','y','w','h','r','angle','width','points','arc','markers','quadrant','name'];
  const particleKeys=['preset','label','m','q','x','y','v','angle','chargeSign','anchor','demoValues'];
  const clean=(source,keys)=>{
    const out={};
    for(const key of keys){const value=source[key];if(value!==undefined&&value!==null)out[key]=value;}
    if(Object.prototype.hasOwnProperty.call(source,'anchor'))out.anchor=source.anchor;
    return out;
  };
  let changed=false;
  const selectedFieldBefore=config.fields.find(f=>f.id===config.selectedField);
  const firstPatchB=fieldPatches[0]?.B;
  const sharedDemoB=firstPatchB!==null&&firstPatchB!==undefined&&Number.isFinite(Number(firstPatchB))
    ?Math.abs(Number(firstPatchB))
    :Math.abs(Number(selectedFieldBefore?.B??.05));
  // Resolve proposal indices to actual experiment IDs before binding the particle.
  const appliedIds=[];
  for(const fieldPatch of fieldPatches){
    if(!fieldPatch||!['update','add'].includes(fieldPatch.action))continue;
    const patch=clean(fieldPatch,fieldKeys);
    if(patch.shape!=='arcCorner')delete patch.quadrant;
    if(!Object.keys(patch).length)continue;
    const index=config.fields.findIndex(f=>f.id===config.selectedField);
    if(!appliedIds.length&&fieldPatch.action==='update'&&index>=0){
      const old=config.fields[index],shape=patch.shape||(patch.arc?'polygon':old.shape),merged={...old,...patch,id:old.id};
      if(!Object.prototype.hasOwnProperty.call(patch,'B')){merged.B=sharedDemoB;merged.demoB=true;}else merged.demoB=false;
      if(shape==='arcCorner'){merged.arc=null;merged.points=null;if(!Object.prototype.hasOwnProperty.call(patch,'r'))merged.r=.045;merged.name=patch.name||'四分之一圆弧外侧磁场';}
      if(shape!==old.shape&&!Object.prototype.hasOwnProperty.call(patch,'points'))merged.points=null;
      if(!patch.arc && (patch.points || shape!==old.shape))merged.arc=null;
      if(merged.arc){
        if(!Number.isFinite(Number(merged.r))||Number(merged.r)<=0)merged.r=.045;
        merged.points=makeArcSectorPoints({...merged.arc,radius:merged.r},merged.r);
      }
      config.fields[index]=makeField(shape,merged);config.selectedField=old.id;
    }else{
      const id='ai-field-'+Date.now()+'-'+config.fields.length,shape=patch.shape||(patch.arc?'polygon':'rect');
      const merged={...patch,id,name:patch.name||'AI 设置磁场',B:patch.B??sharedDemoB,demoB:patch.B===undefined};
      if(shape==='arcCorner'){merged.arc=null;merged.points=null;merged.r=Number.isFinite(Number(patch.r))&&Number(patch.r)>0?patch.r:.045;merged.quadrant=patch.quadrant||'NE';merged.name=patch.name||'四分之一圆弧外侧磁场';}
      if(merged.arc){
        if(!Number.isFinite(Number(merged.r))||Number(merged.r)<=0)merged.r=.045;
        merged.points=makeArcSectorPoints({...merged.arc,radius:merged.r},merged.r);
      }
      config.fields.push(makeField(shape,merged));config.selectedField=id;
    }
    appliedIds.push(config.selectedField);
    changed=true;
  }
  if(particlePatch&&['update','add'].includes(particlePatch.action)){
    const patch=clean(particlePatch,particleKeys);
    if(patch.anchor){
      const {fieldIndex=0,...anchor}=patch.anchor;
      if(!appliedIds[fieldIndex])throw new Error('粒子锚点没有对应磁场。');
      patch.anchor={...anchor,fieldId:appliedIds[fieldIndex]};
      if(anchor.kind==='arcCornerO')patch.anchor.fixedAngle=patch.angle!=null;
    }
    const chargeSign=patch.chargeSign;delete patch.chargeSign;
    if(patch.preset==='custom'){
      const currentIndex=particlePatch.action==='update'?config.particles.findIndex(p=>p.id===config.selectedParticle):-1;
      const old=currentIndex>=0?config.particles[currentIndex]:null;
      if(patch.demoValues===true){
        patch.m=patch.m??1e-27;
        const demoMagnitude=1e-19;
        patch.q=patch.q??(chargeSign==='negative'?-demoMagnitude:chargeSign==='neutral'?0:demoMagnitude);
        patch.v=patch.v??2e5;
      }else{
        patch.m=patch.m??old?.m??PARTICLE_PRESETS.proton.m;
        if(patch.q===undefined||patch.q===null){
          const magnitude=Math.abs(old?.q||PARTICLE_PRESETS.proton.q);
          patch.q=chargeSign==='negative'?-magnitude:chargeSign==='neutral'?0:magnitude;
        }else if(chargeSign==='positive')patch.q=Math.abs(patch.q);
        else if(chargeSign==='negative')patch.q=-Math.abs(patch.q);
        else if(chargeSign==='neutral')patch.q=0;
      }
      patch.label=patch.label||'自定义粒子（演示参数）';
      if(patch.demoValues===true&&!String(patch.label).includes('演示'))patch.label+='（演示参数）';
    }
    if(Object.keys(patch).length){
      const index=config.particles.findIndex(p=>p.id===config.selectedParticle);
      if(particlePatch.action==='update'&&index>=0){
        const old=config.particles[index],preset=patch.preset||old.preset,base=PARTICLE_PRESETS[preset]||null;
        const merged={...old,...patch,id:old.id,preset};
        if(patch.preset&&base&&patch.m===undefined)merged.m=base.m;
        if(patch.preset&&base&&patch.q===undefined)merged.q=base.q;
        config.particles[index]=createParticle(preset,merged);config.selectedParticle=old.id;
      }else{
        const id='ai-particle-'+Date.now(),preset=patch.preset||'proton',base=PARTICLE_PRESETS[preset]||null;
        const particleConfig={...(base||{}),...patch,id,label:patch.label||(base&&base.label)||'自定义粒子（演示参数）'};
        config.particles.push(createParticle(preset,particleConfig));config.selectedParticle=id;
      }
      changed=true;
    }
  }
  for(const particle of config.particles)if((particle.anchor?.kind==='arcCornerO'||particle.anchor?.kind==='circleBoundaryPoint')&&!particle.anchor.fieldId)particle.anchor.fieldId=config.selectedField;
  for(const particle of config.particles){
    if(particle.anchor?.kind==='arcCornerO'){
      const field=config.fields.find(item=>item.id===particle.anchor.fieldId);
      if(field?.shape==='arcCorner'){const sx=field.quadrant==='NW'||field.quadrant==='SW'?-1:1,sy=field.quadrant==='SW'||field.quadrant==='SE'?-1:1,ratio=Number(particle.anchor.offsetRadius)||2;particle.x=field.x+sx*ratio*field.r;particle.y=field.y;if(!particle.anchor.fixedAngle)particle.angle=sy>0?90:-90;particle.vx=particle.v*Math.cos(particle.angle*Math.PI/180);particle.vy=particle.v*Math.sin(particle.angle*Math.PI/180);}
    }else if(particle.anchor?.kind==='circleBoundaryPoint'){
      const field=config.fields.find(item=>item.id===particle.anchor.fieldId);
      if(field?.shape==='circle'){const a=Number(particle.anchor.positionAngle??-90)*Math.PI/180;particle.x=field.x+field.r*Math.cos(a);particle.y=field.y+field.r*Math.sin(a);}
      else particle.anchor=null;
    }
  }
  const oldLock=config.relation;
  const overridesSpeed=particlePatch?.v!=null && oldLock?.particleId===config.selectedParticle;
  const overridesField=fieldPatches.some((f,i)=>f.B!=null && oldLock?.fieldId===appliedIds[i]);
  if(!proposal.relation?.enabled && (overridesSpeed || overridesField)){
    config.relation={enabled:false};
  }
  if(proposal.relation&&proposal.relation.enabled===true){
    const relationField=config.fields.find(f=>f.id===config.selectedField),relationParticle=config.particles.find(p=>p.id===config.selectedParticle);
    const solved=solveOrbitRadiusRatio({field:relationField,particle:relationParticle,measureKey:proposal.relation.measureKey,ratio:proposal.relation.ratio,adjust:proposal.relation.adjust||'speed'});
    if(relationField)Object.assign(relationField,solved.field);
    if(relationParticle)Object.assign(relationParticle,solved.particle);
    config.relation={enabled:true,fieldId:config.selectedField,particleId:config.selectedParticle,measureKey:proposal.relation.measureKey,ratio:proposal.relation.ratio,adjust:proposal.relation.adjust||'speed'};
    changed=true;
  }
  if(!changed)throw new Error('没有识别到可以应用的磁场、粒子或几何比例关系');
  config.showCircle=true;
  state.playing=false;planeLast=0;
  applyConfig(config);
  state.showCircle=true;state.simTime=0;$('playBtn').textContent='▶';
  $('circleToggle').classList.add('active');$('circleToggle').setAttribute('aria-pressed','true');
  updateMetrics();drawPlane();
  activateMagnetMode('plane');
  if(start){
    state.playing=true;planeLast=0;$('playBtn').textContent='Ⅱ';
    requestAnimationFrame(animatePlane);
  }
}
function downloadText(name,text,type='application/json'){const blob=new Blob([text],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function bindPersistence(){
  $('saveExperiment').addEventListener('click',()=>{localStorage.setItem('charged-particle-lab-config',JSON.stringify(configSnapshot()));$('saveExperiment').textContent='已保存 ✓';setTimeout(()=>$('saveExperiment').textContent='保存实验',1200);});
  $('loadExperiment').addEventListener('click',()=>$('configFile').click());$('configFile').addEventListener('change',async e=>{const file=e.target.files?.[0];if(!file)return;try{const data=JSON.parse(await file.text());applyConfig(data);}catch(err){alert(`加载失败：${err.message}`);}e.target.value='';});
  $('exportConfig').addEventListener('click',()=>downloadText('带电粒子实验配置.json',JSON.stringify(configSnapshot(),null,2)));
  $('exportTrajectory').addEventListener('click',()=>{
    resizeAll();
    const target={plane:{id:'planeCanvas',name:'二维轨迹'},helix:{id:'helixCanvas',name:'三维螺旋轨迹'},beam:{id:'beamCanvas',name:'粒子束轨迹'}}[state.magnetMode];
    const canvas=$(target.id);
    if(!canvas||canvas.width<2||canvas.height<2){showRuntimeError('图片导出',new Error('当前画布尚未完成绘制'));return;}
    const link=document.createElement('a');link.download=target.name+'.png';link.href=canvas.toDataURL('image/png');link.click();
  });
}
function bindGlobal(){
  $('collapseControlsGlobal').addEventListener('click',()=>{const active=document.querySelector('.module-view.active');const layout=active?.querySelector('.lab-grid,.helix-layout,.beam-layout');if(layout){layout.classList.toggle('controls-collapsed');$('collapseControlsGlobal').classList.toggle('active',layout.classList.contains('controls-collapsed'));requestAnimationFrame(resizeAll);}});
  $('fullscreenBtn').addEventListener('click',()=>{if(!document.fullscreenElement)document.documentElement.requestFullscreen?.();else document.exitFullscreen?.();});
  $('fullscreenCanvas').addEventListener('click',async()=>{
    const wrap=$('planeCanvasWrap');
    if(document.fullscreenElement===wrap){await document.exitFullscreen?.();return;}
    try{await wrap.requestFullscreen?.();}
    catch{wrap.classList.toggle('full-screen-mode');requestAnimationFrame(resizeAll);}
  });
  document.addEventListener('fullscreenchange',()=>{
    $('planeCanvasWrap').classList.toggle('full-screen-mode',document.fullscreenElement===$('planeCanvasWrap'));
    requestAnimationFrame(resizeAll);
  });
  $('helpBtn').addEventListener('click',()=>$('helpDialog').showModal());$('closeHelp').addEventListener('click',()=>$('helpDialog').close());
  window.addEventListener('resize',resizeAll);
}
function resizeAll(){
  // Redraw only the visible experiment. Hidden canvases intentionally have no layout size.
  if(state.magnetMode==='plane'){
    runInitStep('二维画布',()=>{drawPlane();drawOrbitStudy();refreshV12();});
  }else if(state.magnetMode==='helix'){
    runInitStep('三维画布',drawHelix);
  }else if(state.magnetMode==='beam'){
    runInitStep('粒子束画布',drawBeam);
  }
}
function drawActiveMode(){resizeAll();}
function showRuntimeError(stage,error){
  console.error('[Physics Lab]',stage,error);
  let box=$('runtimeError');
  if(!box){box=document.createElement('div');box.id='runtimeError';box.className='runtime-error';box.setAttribute('role','alert');document.body.appendChild(box);}
  box.textContent='实验模块「'+stage+'」启动失败。请刷新页面；如果问题持续，请将此提示截图反馈。';
}
function runInitStep(stage,fn){try{fn();return true;}catch(error){showRuntimeError(stage,error);return false;}}
function activateMagnetMode(mode){
  if(!['plane','helix','beam'].includes(mode))mode='plane';
  const target=$('magnet-'+mode);if(!target)return;
  state.magnetMode=mode;
  document.querySelectorAll('[data-magnet-mode]').forEach(button=>{
    const active=button.dataset.magnetMode===mode;
    button.classList.toggle('active',active);
    button.setAttribute('aria-selected',String(active));
    button.setAttribute('tabindex',active?'0':'-1');
  });
  document.querySelectorAll('.magnet-mode').forEach(panel=>panel.classList.toggle('active',panel===target));
  // Wait for display/layout before measuring and painting the canvas.
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    runInitStep('画面绘制',()=>{
      if(mode==='beam'&&!state.beamTrajectories.length)launchBeam();
      resizeAll();
    });
  }));
}
function bindModeNavigation(){
  document.addEventListener('click',event=>{
    const button=event.target.closest?.('[data-magnet-mode]');
    if(!button)return;
    event.preventDefault();
    activateMagnetMode(button.dataset.magnetMode);
  });
  document.querySelectorAll('[data-magnet-mode]').forEach(button=>{
    button.setAttribute('role','tab');
    button.setAttribute('aria-selected',String(button.dataset.magnetMode===state.magnetMode));
    button.setAttribute('tabindex',button.dataset.magnetMode===state.magnetMode?'0':'-1');
  });
}
let canvasObserver=null;
function observeCanvasResize(){
  if(typeof ResizeObserver==='undefined'||canvasObserver)return;
  canvasObserver=new ResizeObserver(entries=>{
    if(entries.some(entry=>entry.contentRect.width>2&&entry.contentRect.height>2)){
      requestAnimationFrame(()=>runInitStep('画布尺寸更新',resizeAll));
    }
  });
  document.querySelectorAll('.canvas-wrap').forEach(wrap=>canvasObserver.observe(wrap));
}
function init(){
  window.addEventListener('error',event=>showRuntimeError('页面脚本',event.error||event.message));
  window.addEventListener('unhandledrejection',event=>showRuntimeError('异步任务',event.reason));
  // Navigation is installed first so a failure in another panel cannot disable tabs.
  runInitStep('实验导航',bindModeNavigation);
  runInitStep('基础粒子与磁场',()=>{renderFieldList();renderParticleList();rebuildTrajectories();});
  runInitStep('二维实验控制',bindPlaneControls);
  runInitStep('三维实验控制',bindHelix);
  runInitStep('粒子束实验控制',bindBeam);
  runInitStep('实验保存与导出',bindPersistence);
  runInitStep('全局控制',bindGlobal);
  runInitStep('复杂磁场分析',()=>{refreshV12=bindV12({getState:()=>state,getSelectedParticle,getSelectedField,loadMagnetPreset});});
  runInitStep('默认实验',()=>{loadMagnetPreset('rectangle');syncHelix();launchBeam();});
  runInitStep('恢复本地实验',()=>{try{const saved=localStorage.getItem('charged-particle-lab-config');if(saved)applyConfig(JSON.parse(saved));}catch(error){console.warn('本地实验配置未能恢复',error);}});
  runInitStep('AI 智能实验助手',()=>initAIAssistant({getCurrentConfig:configSnapshot,onApply:applyAssistantProposal}));
  if(new URLSearchParams(location.search).get('circle')==='1'){state.showCircle=true;$('circleToggle').classList.add('active');$('circleToggle').setAttribute('aria-pressed','true');drawPlane();}
  runInitStep('画布自适应',observeCanvasResize);
  activateMagnetMode(state.magnetMode);
}
init();
