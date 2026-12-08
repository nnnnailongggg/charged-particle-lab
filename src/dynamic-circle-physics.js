// Geometry in centimetres; angle in radians. Positive proton, B into page.
const TAU=2*Math.PI, EPS=1e-8;
const wrap=a=>((a%TAU)+TAU)%TAU;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const unit=z=>Math.abs(Math.abs(z)-1)<1e-12?Math.sign(z):clamp(z,-1,1);
export function orbit({r,theta,y,W,H}){
  const lo=-H/2,hi=H/2,cx=-r*Math.sin(theta),cy=y+r*Math.cos(theta);
  const at=u=>({x:cx+r*Math.sin(theta+u),y:cy-r*Math.cos(theta+u)});
  const hits=[];
  function add(phi,edge,deriv){
    const u=wrap(phi-theta);
    if(u<EPS||TAU-u<EPS)return;
    const p=at(u);
    if(p.x<-EPS||p.x>W+EPS||p.y<lo-EPS||p.y>hi+EPS)return;
    const d=deriv(phi);
    if(d>EPS)hits.push({u,edge,p,kind:'exit'});
    else if(Math.abs(d)<=EPS)hits.push({u,edge,p,kind:'touch'});
  }
  for(const [x,edge,sgn] of [[0,'左',-1],[W,'右',1]]){
    const z=(x-cx)/r;
    if(Math.abs(z)<=1+EPS){const a=Math.asin(unit(z));for(const phi of [a,Math.PI-a])add(phi,edge,a=>sgn*Math.cos(a));}
  }
  for(const [Y,edge,sgn] of [[lo,'下',-1],[hi,'上',1]]){
    const z=(cy-Y)/r;
    if(Math.abs(z)<=1+EPS){const a=Math.acos(unit(z));for(const phi of [a,-a])add(phi,edge,a=>sgn*Math.sin(a));}
  }
  hits.sort((a,b)=>a.u-b.u);
  const exit=hits.find(h=>h.kind==='exit')||null;
  const touches=hits.filter(h=>h.kind==='touch'&&(!exit||h.u<=exit.u+EPS));
  const end=exit?exit.u:TAU;
  return {cx,cy,r,at,end,exit,touches};
}
export function critical(mode,{r,theta,y,W,H}){
  const D=H/2-y;
  let p={r,theta,y,W,H};
  if(mode==='scale')p.r=D/(1+Math.cos(theta));
  else if(mode==='rotate'){
    const c=D/r-1;if(c<0||c>1)return null;
    p.theta=-Math.acos(c);
  }else p.y=H/2-r*(1+Math.cos(theta));
  if(p.r<=0||p.y<=-H/2||p.y>=H/2||p.theta<=-Math.PI/2||p.theta>0)return null;
  const o=orbit(p),touch=o.touches.find(t=>t.edge==='上'&&t.p.x>EPS&&t.p.x<W-EPS);
  return touch?{p,touch}:null;
}
export const speed=r=>r/100*1.602176634e-19*.05/1.67262192369e-27;
