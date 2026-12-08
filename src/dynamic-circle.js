import {orbit,critical,speed} from './dynamic-circle-physics.js?v=1.5';
const $=id=>document.getElementById(id), canvas=$('scene'),ctx=canvas.getContext('2d');
const rad=Math.PI/180, fmt=(n,d=2)=>String(Number(n.toFixed(d)));
const defaults={scale:{r:1.4,theta:-30*rad,y:0},rotate:{r:3,theta:-82*rad,y:0},translate:{r:2,theta:-30*rad,y:-1}};
const descriptions={scale:'入射点、方向不变，改变速度大小。',rotate:'入射点、速度大小不变，改变速度方向。',translate:'速度大小、方向不变，沿左边界移动粒子源。'};
let mode='scale',p={...defaults.scale,W:10,H:8},progress=1,playing=false,last=0,frame=0,view=null;
function range(){
  if(mode==='scale')return [.3,Math.max(p.W,p.H)*.8];
  if(mode==='rotate')return [-88*rad,0];
  return [-p.H/2+.15,p.H/2-.15];
}
const key=()=>mode==='scale'?'r':mode==='rotate'?'theta':'y';
function labelValue(v){return mode==='scale'?fmt(speed(v)/1e5,3)+' × 10⁵ m/s':mode==='rotate'?fmt(v/rad,1)+'°':fmt(v)+' cm';}
function sync(){
  const [min,max]=range(),k=key(),slider=$('variable');
  slider.min=min;slider.max=max;slider.step='any';slider.value=p[k];
  $('variableName').textContent=mode==='scale'?'初速度大小 v':mode==='rotate'?'初速度方向 θ':'入射位置 y';
  $('variableValue').textContent=labelValue(p[k]);
  $('description').textContent=descriptions[mode];
  $('radius').textContent=fmt(p.r)+' cm';
  $('speed').textContent=fmt(speed(p.r)/1e5,3)+' × 10⁵ m/s';
  $('angle').textContent=fmt(p.theta/rad,1)+'°';
  $('source').textContent=fmt(p.y)+' cm';
  const c=critical(mode,p),valid=c&&c.p[k]>=min-1e-8&&c.p[k]<=max+1e-8;
  $('critical').disabled=!valid;
  $('criticalValue').textContent=valid?'上边界临界：'+labelValue(c.p[k]):'当前尺寸下无可达的上边界相切临界';
  const o=orbit(p),touch=o.touches.find(h=>h.edge==='上');
  $('outcome').textContent=touch?'上边界相切'+(o.exit?'，随后从'+o.exit.edge+'边界离开':''):o.exit?'从'+o.exit.edge+'边界离开':'未离开磁场';
  $('play').textContent=playing?'暂停':'播放';
}
function resize(){
  const b=canvas.getBoundingClientRect(),d=Math.min(devicePixelRatio||1,2);
  if(b.width<1||b.height<1)return;
  canvas.width=Math.round(b.width*d);canvas.height=Math.round(b.height*d);
  ctx.setTransform(d,0,0,d,0,0);draw();
}
function draw(){
  const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
  ctx.clearRect(0,0,w,h);ctx.fillStyle='#fafcf9';ctx.fillRect(0,0,w,h);
  const scale=Math.min((w-52)/(p.W+5),(h-48)/(p.H+5));
  const ox=(w-p.W*scale)/2,oy=h/2;
  const X=x=>ox+x*scale,Y=y=>oy-y*scale;
  view={X,Y,scale,ox,oy};
  const o=orbit(p),c=critical(mode,p);
  ctx.save();ctx.strokeStyle='#e8ede7';ctx.lineWidth=1;
  for(let i=Math.floor(-ox/scale);X(i)<w;i++){ctx.beginPath();ctx.moveTo(X(i),0);ctx.lineTo(X(i),h);ctx.stroke();}
  for(let i=Math.floor(-oy/scale);Y(i)>0;i++){ctx.beginPath();ctx.moveTo(0,Y(i));ctx.lineTo(w,Y(i));ctx.stroke();}
  ctx.fillStyle='#e8f2e9';ctx.fillRect(X(0),Y(p.H/2),p.W*scale,p.H*scale);
  ctx.strokeStyle='#789e88';ctx.lineWidth=1.5;ctx.strokeRect(X(0),Y(p.H/2),p.W*scale,p.H*scale);
  ctx.strokeStyle='#9ab6a3';ctx.lineWidth=1;
  for(let x=.5;x<p.W;x+=1)for(let y=-p.H/2+.5;y<p.H/2;y+=1){const a=X(x),b=Y(y);ctx.beginPath();ctx.moveTo(a-2.5,b-2.5);ctx.lineTo(a+2.5,b+2.5);ctx.moveTo(a-2.5,b+2.5);ctx.lineTo(a+2.5,b-2.5);ctx.stroke();}
  function circle(o,color,width,dash=[]){ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.arc(X(o.cx),Y(o.cy),o.r*scale,0,2*Math.PI);ctx.stroke();ctx.setLineDash([]);}
  function path(o,end,color,width){ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineCap='round';const n=Math.max(2,Math.ceil(end*90));for(let i=0;i<=n;i++){const q=o.at(end*i/n);i?ctx.lineTo(X(q.x),Y(q.y)):ctx.moveTo(X(q.x),Y(q.y));}ctx.stroke();}
  if($('family').checked){
    const [a,b]=range();for(let i=0;i<7;i++){const q={...p,[key()]:a+(b-a)*i/6},g=orbit(q);circle(g,'#829a913b',1,[4,5]);}
  }
  if($('reference').checked&&c){circle(orbit(c.p),'#cb923d',1.7,[6,5]);const t=c.touch.p;ctx.fillStyle='#cb923d';ctx.beginPath();ctx.arc(X(t.x),Y(t.y),4,0,2*Math.PI);ctx.fill();}
  circle(o,'#537c70',1.5,[5,5]);
  ctx.strokeStyle='#81968b';ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(X(o.cx),Y(o.cy));ctx.lineTo(X(0),Y(p.y));ctx.stroke();ctx.setLineDash([]);
  ctx.fillStyle='#567064';ctx.beginPath();ctx.arc(X(o.cx),Y(o.cy),3,0,2*Math.PI);ctx.fill();ctx.font='14px system-ui';ctx.fillText('O',X(o.cx)+7,Y(o.cy)-6);
  path(o,o.end*progress,'#245e91',3.2);
  const a=o.at(o.end*progress);
  ctx.fillStyle='#245e91';ctx.beginPath();ctx.arc(X(a.x),Y(a.y),6,0,2*Math.PI);ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();
  ctx.fillStyle='#276b59';ctx.beginPath();ctx.arc(X(0),Y(p.y),4.5,0,2*Math.PI);ctx.fill();
  const sx=X(0),sy=Y(p.y),dx=Math.cos(p.theta)*30,dy=-Math.sin(p.theta)*30;
  ctx.strokeStyle='#276b59';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(sx-dx,sy-dy);ctx.lineTo(sx+dx,sy+dy);ctx.stroke();
  ctx.beginPath();ctx.moveTo(sx+dx,sy+dy);ctx.lineTo(sx+dx-9*Math.cos(p.theta+.45),sy+dy+9*Math.sin(p.theta+.45));ctx.moveTo(sx+dx,sy+dy);ctx.lineTo(sx+dx-9*Math.cos(p.theta-.45),sy+dy+9*Math.sin(p.theta-.45));ctx.stroke();
  ctx.fillStyle='#47685a';ctx.font='14px system-ui';ctx.fillText('P',sx-17,sy-10);
  if(o.exit){const t=o.exit.p;ctx.strokeStyle='#245e91';ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(X(t.x),Y(t.y),4,0,2*Math.PI);ctx.stroke();}
  if(o.touches.length){for(const t of o.touches){ctx.fillStyle='#cf8e27';ctx.beginPath();ctx.arc(X(t.p.x),Y(t.p.y),5,0,2*Math.PI);ctx.fill();}}
  ctx.restore();
}
function stop(){playing=false;last=0;if(frame)cancelAnimationFrame(frame);frame=0;}
function refresh(){stop();progress=1;sync();draw();}
function switchMode(m){mode=m;p={...defaults[m],W:p.W,H:p.H};const [a,b]=range();p[key()]=Math.max(a,Math.min(b,p[key()]));for(const b of document.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',String(b.dataset.mode===mode));refresh();}
document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>switchMode(b.dataset.mode)));
$('variable').addEventListener('input',e=>{p[key()]=Number(e.target.value);refresh();});
$('critical').addEventListener('click',()=>{const c=critical(mode,p);if(c){p=c.p;refresh();}});
$('reset').addEventListener('click',()=>{p.W=10;p.H=8;$('width').value=10;$('height').value=8;switchMode(mode);});
for(const [id,k,min,max] of [['width','W',6,16],['height','H',6,12]])$(id).addEventListener('change',e=>{const v=Number(e.target.value);p[k]=Number.isFinite(v)?Math.max(min,Math.min(max,v)):p[k];e.target.value=p[k];const [a,b]=range();p[key()]=Math.max(a,Math.min(b,p[key()]));refresh();});
for(const id of ['family','reference'])$(id).addEventListener('change',draw);
function tick(t){if(!playing)return;if(!last)last=t;progress=Math.min(1,progress+Math.min(50,t-last)/2600);last=t;draw();if(progress===1){stop();sync();}else frame=requestAnimationFrame(tick);}
$('play').addEventListener('click',()=>{if(playing){stop();sync();return;}if(progress>=1)progress=0;playing=true;last=0;sync();frame=requestAnimationFrame(tick);});
$('fullscreen').addEventListener('click',()=>{if(document.fullscreenElement)document.exitFullscreen?.();else $('visual').requestFullscreen?.();});
new ResizeObserver(resize).observe(canvas);switchMode('scale');resize();
