import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import sharp from 'sharp';
import handler from '../api/assistant.js';
import {fieldAt,CONSTANTS} from '../src/physics.js';

const origin='http://127.0.0.1:4173';
const circle={action:'update',shape:'circle',r:.02,B:.05,x:0,y:0,direction:'out'};
const half={action:'update',shape:'halfplane',B:.05,angle:-45,x:0,y:0,direction:'out'};
const second={...half,action:'add',angle:135,direction:'in'};
const anchor={kind:'circleBoundaryPoint',fieldIndex:0,positionAngle:-90};
const ratio={enabled:true,type:'orbit_radius_ratio',source:'stem',measureKey:'radius',ratio:2,adjust:'speed'};
const close=(x,y)=>assert.ok(Math.abs(x-y)<1e-9*Math.abs(y),x+' != '+y);
function checkOrbit(config,index,radius){
  const f=config.fields[index],p=config.particles.find(x=>x.id===config.selectedParticle);
  assert.equal(config.relation.enabled,true);
  assert.equal(config.relation.fieldId,f.id);
  assert.equal(config.relation.particleId,p.id);
  close(p.v,radius*CONSTANTS.e*f.B/CONSTANTS.mp);
  close(Math.hypot(p.vx,p.vy),p.v);
  close(p.m*p.v/(Math.abs(p.q)*f.B),radius);
}

// Route real browser POSTs into the production handler. Substitute only the
// external model transport. Read back the same snapshot as the Save button.
export async function runSceneTests(browser){
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const env=process.env,fetch=globalThis.fetch;
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(5000);
  let completion,reply,ip=0;
  const faults=[];
  const click=id=>page.click('#'+id);
  const save=()=>page.evaluate(()=>{
    document.querySelector('#saveExperiment').click();
    const {createdAt,...saved}=JSON.parse(localStorage.getItem('charged-particle-lab-config'));
    return saved;
  });
  async function apply(value,text='修改实验',intent='auto',failure=null){
    completion=value;
    await page.selectOption('#aiIntent',intent);
    await page.fill('#aiTextInput',text);
    const before=await save();
    await click('aiRunButton');
    await page.waitForFunction(()=>!document.querySelector('#aiRunButton').disabled);
    if(reply.ok){
      await click('aiApplyButton');
    }
    const message=await page.textContent('#aiStatus');
    const after=await save();
    if(failure){
      assert.match(message,failure);
      assert.deepEqual(after,before,'rejected input changed the experiment');
    }else{
      assert.match(message,/参数已应用/);
    }
    return after;
  }
  async function reset(){
    if(page.url().startsWith(origin))await page.evaluate(()=>localStorage.removeItem('charged-particle-lab-config'));
    await page.goto(origin);
    await click('aiAssistantOpen');
  }
  try{
    process.env={...env,AI_ASSISTANT_ENABLED:'true',DEEPSEEK_API_KEY:'offline-fixture'};
    globalThis.fetch=async()=>{
      const fault=faults.shift();
      if(fault==='timeout')return new Response('',{status:504});
      const content=fault==='invalid'?'{':JSON.stringify(fault==='length'?{field:circle}:completion);
      return Response.json({choices:[{finish_reason:fault==='length'?'length':'stop',message:{content}}]});
    };
    await page.route('**/api/assistant',async route=>{
      const res={setHeader(){},end(data){reply=JSON.parse(data);}};
      await handler({method:'POST',headers:{origin},socket:{remoteAddress:String(++ip)},body:route.request().postDataJSON()},res);
      await route.fulfill({status:res.statusCode,json:reply});
    });
    await reset();
    await page.setInputFiles('#aiImageInput',{name:'phone.heic',mimeType:'image/heic',buffer:Buffer.from('unsupported')});
    assert.match(await page.textContent('#aiStatus'),/HEIC/);
    const buffer=await sharp({create:{width:60,height:50,channels:3,background:'#fff'}}).png().toBuffer();
    await page.setInputFiles('#aiImageInput',{name:'two.png',mimeType:'image/png',buffer});
    await page.waitForFunction(()=>document.querySelector('#aiImagePreview').src.startsWith('data:'));
    const pair={fields:[circle,{...circle,action:'add',r:.08,x:.2}],
      particle:{preset:'proton',anchor,angle:90},relation:{...ratio,fieldIndex:0,particleIndex:0}};
    const two=await apply(pair,'两个圆形区域');
    assert.equal(two.particles[0].anchor.fieldId,two.fields[0].id);
    assert.equal(two.particles[0].y,-.02);
    checkOrbit(two,0,.04);
    await page.reload();
    const restored=await save();
    assert.deepEqual(restored.aiScene,two.aiScene);
    checkOrbit(restored,0,.04);
    await click('aiAssistantOpen');
    await apply({...pair,relation:ratio},'未指定圆','auto',/核对比例/);
    const mixed=await apply({...pair,fields:[circle,second],relation:ratio},'圆与半平面');
    checkOrbit(mixed,0,.04);
    assert.equal(mixed.particles[0].anchor.fieldId,mixed.fields[0].id);
    console.log('P1-01: saved circle + circle and circle + halfplane, v='+two.particles[0].v+', r=0.04 m');

    await reset();
    const divided={fields:[half,second],particle:{action:'add',preset:'proton',v:25000}};
    const initial=await apply(divided,'PQ 两侧');
    for(const config of [initial,await apply(divided,'PQ 两侧'),await apply(divided,'PQ 两侧')]){
      assert.equal(config.fields.length,2);
      assert.deepEqual(config.fields,initial.fields);
      assert.deepEqual(config.particles,initial.particles);
      close(fieldAt({x:.01,y:.01},config.fields),.05);
      close(fieldAt({x:-.01,y:-.01},config.fields),-.05);
    }
    await click('aiAssistantClose');
    await page.selectOption('#newFieldShape','halfplane');
    await click('addField');
    const manual=(await save()).fields.at(-1);
    await click('aiAssistantOpen');
    const same=await apply({fields:[{...half,x:manual.x,y:manual.y,angle:manual.angle},second]},'再次识别','retry');
    assert.equal(same.fields.length,3);
    assert.deepEqual(same.fields.find(f=>f.id===manual.id),manual);
    const added=await apply({field:half,particle:{preset:'proton'}},'主动新增','add');
    assert.equal(added.fields.length,4);
    assert.equal(added.particles.length,same.particles.length+1);
    const edited=await apply({field:{targetId:initial.fields[0].id,B:.12}},'修改第一个','edit');
    assert.equal(edited.fields[0].B,.12);
    assert.deepEqual(edited.fields.slice(1),added.fields.slice(1));
    const editParticle=await apply({particle:{targetId:initial.selectedParticle,v:28000}},'特定粒子','edit');
    assert.equal(editParticle.particles.find(p=>p.id===initial.selectedParticle).v,28000);
    assert.deepEqual(editParticle.particles.at(-1),added.particles.at(-1));
    const next=await apply({field:circle},'新题','new');
    assert.equal(next.fields.length,3);
    assert.deepEqual(next.fields.find(f=>f.id===manual.id),manual);
    assert.deepEqual(next.fields.at(-1),added.fields.at(-1));
    const addRequest={field:{...circle,action:'add'},particle:{action:'add',preset:'proton'}};
    const extra=await apply(addRequest,'添加圆及粒子');
    assert.deepEqual(extra.fields.slice(0,-1),next.fields);
    const again=await apply(addRequest,'添加圆及粒子');
    assert.deepEqual(again.fields,extra.fields);
    assert.deepEqual(again.particles,extra.particles);
    const explicit=await apply(addRequest,'添加圆及粒子','add');
    assert.equal(explicit.fields.length,extra.fields.length+1);
    assert.equal(explicit.particles.length,extra.particles.length+1);
    console.log('P1-02: 2/2/2 fields, +/-0.05 T, stable particles, manual, add, edit and new scene');

    await reset();
    const first=await apply({field:{shape:'arcCorner',r:.08,quadrant:'NW',x:.02,y:.03,B:.05}});
    const quadrant=await apply({field:{quadrant:'SW'}});
    assert.deepEqual(quadrant.fields,[{...first.fields[0],quadrant:'SW'}]);
    const strength=await apply({field:{B:.25}});
    assert.deepEqual(strength.fields,[{...quadrant.fields[0],B:.25}]);
    const resized=await apply({field:{r:.06,quadrant:'SE'}});
    assert.deepEqual(resized.fields,[{...strength.fields[0],quadrant:'SE',r:.06}]);
    const marker={label:'A',positionAngle:20};
    const marked=await apply({field:{...circle,markers:[marker,{label:'P',positionAngle:null}]},
      particle:{preset:'proton',angle:0,anchor}});
    assert.deepEqual(marked.fields[0].markers,[marker]);
    assert.match(reply.proposal.warnings.join(' '),/标注/);
    const speed=await apply({particle:{v:12345,anchor:null}});
    assert.deepEqual(speed.particles,[{...marked.particles[0],givenV:true,v:12345,vx:12345}]);
    const change=await apply({field:{B:.25,r:'R',markers:null},particle:{v:'v',angle:0}});
    assert.deepEqual(change.fields,[{...marked.fields[0],B:.25}]);
    assert.deepEqual(change.particles,speed.particles);
    const cleared=await apply({field:{clearMarkers:true},particle:{clearAnchor:true}});
    assert.deepEqual(cleared.fields,[{...change.fields[0],markers:[]}]);
    assert.deepEqual(cleared.particles,[{...change.particles[0],anchor:null}]);
    console.log('P1-03: saved full geometry, speed, anchors, symbolic values, markers and explicit clears');

    await reset();
    const fixed={field:circle,particle:{preset:'proton',v:12345},relation:ratio};
    await apply(fixed,'矛盾已知量','auto',/不一致/);
    await apply({particle:{preset:'electron',chargeSign:'positive'}},'电性矛盾','auto',/冲突/);
    const locked=await apply({...fixed,particle:{preset:'proton',v:.04*CONSTANTS.e*.05/CONSTANTS.mp}});
    assert.equal(locked.relation.adjust,'none');
    checkOrbit(locked,0,.04);
    const unlocked=await apply({clearRelation:true});
    assert.equal(unlocked.relation.enabled,false);
    assert.deepEqual(unlocked.fields,locked.fields);
    assert.deepEqual(unlocked.particles,locked.particles);
    await apply({relation:ratio},'沿用已知量','edit');
    assert.equal(reply.proposal.relation.adjust,'none');
    await apply({relation:{...ratio,ratio:3}},'禁止覆盖','edit',/不一致/);
    const points=[{x:0,y:0},{x:.03,y:0},{x:.03,y:.04},{x:0,y:.04},{x:-.03,y:.04}];
    const cases=[
      ...[.03,.04,.05].map((length,i)=>[{shape:'triangle',points:points.slice(0,3)},['sideAB','sideBC','sideCA'][i],length]),
      ...[.03,.04,.03,.04].map((length,i)=>[{shape:'polygon',points:points.slice(0,4)},['sideAB','sideBC','sideCD','sideDA'][i],length]),
      [{shape:'polygon',points},'sideEA',.05],
      [circle,'diameter',.04],[{shape:'rect',w:.06,h:.03},'width',.06],
      [{shape:'rect',w:.06,h:.03},'height',.03]
    ];
    for(const [field,measureKey,length] of cases){
      const config=await apply({field:{...field,B:.05},particle:{preset:'proton'},relation:{...ratio,measureKey}},measureKey,'new');
      assert.equal(config.relation.measureKey,measureKey);
      checkOrbit(config,0,2*length);
    }
    console.log('P1-04: charge and v/B conflicts blocked atomically, saved CA, DA, EA, diameter, width and height');
    await reset();
    const staircase=JSON.parse(readFileSync(new URL('./fixtures/preview-09/offline.json',import.meta.url)));
    await page.setInputFiles('#aiImageInput',{name:'offline.png',mimeType:'image/png',buffer});
    await page.waitForFunction(()=>document.querySelector('#aiImagePreview').src.startsWith('data:'));
    faults.push('length');
    const saved=await apply(staircase,'');
    const [upper,lower]=saved.fields;
    assert.deepEqual(saved.fields.map(f=>[f.shape,f.direction]),[['halfplane','out'],['rect','out']]);
    assert.deepEqual([upper.x,upper.y,upper.angle,lower.x,lower.y,lower.w,lower.h],[0,0,0,.04,-.02,.04,.02]);
    close(fieldAt({x:.06,y:.01},saved.fields),.05);
    close(fieldAt({x:.06,y:-.01},saved.fields),.05);
    for(const x of [.03,.09])assert.equal(fieldAt({x,y:-.01},saved.fields),0);
    const p=saved.particles[0];
    assert.deepEqual([p.x,p.y,p.angle,p.givenV,p.demoValues],[0,0,90,false,true]);
    assert.ok(p.q>0 && p.vy>0 && !saved.relation.enabled);
    for(const [steps,code,hint] of [
      [['length','length'],'OUTPUT_TRUNCATED',/Token 上限/],
      [['length','invalid'],'MODEL_INVALID_JSON',/有效 JSON/],
      [['length','timeout'],'UPSTREAM_TIMEOUT',/处理超时/],
      [['length'],'SCENE_INVALID',/冲突/]
    ]){
      faults.push(...steps);
      await apply({particle:{preset:'electron',chargeSign:'positive'}},'','auto',hint);
      assert.equal(reply.code,code);
      assert.equal(faults.length,0);
      for(const id of ['aiApplyButton','aiApplyRunButton'])assert.ok(await page.isDisabled('#'+id));
    }
    console.log('PREVIEW-09 offline: saved compact staircase and isolated four distinct failure paths');
    await reset();
    await page.setInputFiles('#aiImageInput',{name:'offline-circle.png',mimeType:'image/png',buffer});
    await page.waitForFunction(()=>document.querySelector('#aiImagePreview').src.startsWith('data:'));
    faults.push('timeout');
    const single=await apply({field:circle,particle:{preset:'proton',angle:90,anchor},relation:ratio},'');
    assert.equal(single.fields.length,1);
    assert.equal(single.particles.length,1);
    checkOrbit(single,0,.04);
    assert.equal(single.particles[0].anchor.fieldId,single.fields[0].id);
    assert.equal(single.particles[0].y,-.02);
    assert.equal(single.particles[0].angle,90);
    faults.push('timeout','timeout');
    await apply(staircase,'','auto',/处理超时/);
    assert.equal(reply.code,'UPSTREAM_TIMEOUT');
    assert.equal(faults.length,0);
    for(const id of ['aiApplyButton','aiApplyRunButton'])assert.ok(await page.isDisabled('#'+id));
    await page.reload();
    const reloaded=await save();
    checkOrbit(reloaded,0,.04);
    assert.deepEqual(reloaded.fields,single.fields);
    assert.deepEqual(reloaded.particles,single.particles);
    console.log('PREVIEW-09B offline: timeout recovery saved one circle, double timeout preserved it across reload');
    assert.deepEqual(errors,[]);
  }finally{
    globalThis.fetch=fetch;
    process.env=env;
    await page.close();
  }
}
