import assert from 'node:assert/strict';
import sharp from 'sharp';
import {validWav} from './audio-fixture.mjs';
import {sanitizeProposal} from '../api/assistant.js';

export async function runAssistantBrowserTests(browser){
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:4173/');
  // Keep the body pending even after abort to exercise late delivery and stale finally blocks.
  await page.evaluate(wav=>{
    window.PHYSICS_LAB_AI_API='/api/assistant';
    window.jobs=[];
    window.fetch=async(url,options)=>{
      if(url!=='/api/assistant')throw new Error('unexpected route');
      return {ok:true,status:200,text:()=>new Promise(resolve=>{
        jobs.push({payload:options.body?JSON.parse(options.body):{},signal:options.signal,resolve});
      })};
    };
    const schedule=window.setTimeout,clear=window.clearTimeout;
    window.recordTimers=new Set();
    window.setTimeout=(fn,delay,...args)=>{
      const handle=schedule(fn,delay,...args);
      if(delay===30000)recordTimers.add(handle);
      return handle;
    };
    window.clearTimeout=handle=>{recordTimers.delete(handle);clear(handle);};
    window.tracks=0;
    navigator.mediaDevices.getUserMedia=async()=>{
      window.tracks++;
      return {getTracks:()=>[{stop(){window.tracks--;}}]};
    };
    window.MediaRecorder=class{
      static isTypeSupported(){return true;}
      constructor(){window.lastRecorder=this;this.mimeType='audio/wav';}
      start(){this.state='recording';}
      stop(){
        this.state='inactive';
        this.ondataavailable?.({data:new Blob([Uint8Array.from(atob(wav),c=>c.charCodeAt(0))])});
        this.onstop?.();
      }
    };
  },validWav().toString('base64'));
  const click=id=>page.click('#'+id);
  const mode=name=>page.click('[data-ai-mode="'+name+'"]');
  const status=()=>page.textContent('#aiStatus');
  const summary=()=>page.textContent('#aiSummary');
  const hidden=async()=>assert.equal(await page.isVisible('#aiResultPanel'),false);
  const stopped=async index=>assert.ok(await page.evaluate(i=>jobs[i].signal.aborted,index));
  async function deliver(index,data){
    await page.evaluate(async({index,data})=>{
      jobs[index].resolve(JSON.stringify(data));
      await new Promise(resolve=>setTimeout(resolve,0));
    },{index,data});
  }
  const finish=(index,name,config={field:{shape:'circle',r:.04}})=>deliver(index,{ok:true,proposal:sanitizeProposal({summary:name,...config})});
  const open=async()=>{
    const next=await page.evaluate(()=>jobs.length);
    await click('aiAssistantOpen');
    await page.waitForFunction(n=>jobs.length>n,next);
    return next;
  };
  async function upload(n,corrupt=false){
    const buffer=await sharp({create:{width:20+n,height:20,channels:3,background:'white'}}).png().toBuffer();
    if(corrupt)buffer[buffer.indexOf('IDAT')+4]^=1;
    await page.setInputFiles('#aiImageInput',{name:n+'.png',mimeType:'image/png',buffer});
    await page.waitForFunction(()=>!document.querySelector('#aiRunButton').disabled);
    if(corrupt){assert.match(await status(),/损坏/);return;}
    assert.match(await status(),/照片已准备好/);
    await hidden();
  }
  async function run(){
    const i=await page.evaluate(()=>jobs.length);
    await click('aiRunButton');
    await page.waitForFunction(n=>jobs.length>n,i);
    assert.equal(await page.evaluate(n=>jobs[n].payload.imageData===document.querySelector('#aiImagePreview').src,i),true);
    return i;
  }
  async function readConfig(){
    return page.evaluate(()=>{
      document.querySelector('#saveExperiment').click();
      return JSON.parse(localStorage.getItem('charged-particle-lab-config'));
    });
  }
  const idleAudio=async()=>assert.deepEqual(await page.evaluate(()=>[tracks,recordTimers.size]),[0,0]);
  try{
    const health=await open();
    await upload(1);
    const a=await run();
    await upload(2);
    const b=await run();
    await stopped(a);await stopped(health);
    await finish(a,'late A');
    await hidden();
    assert.ok(await page.isDisabled('#aiRunButton'));
    await finish(b,'current B');
    await deliver(health,{ok:true,enabled:false});
    assert.equal(await summary(),'current B');
    assert.match(await status(),/参数已生成/);
    console.log('AI A: stale completion and health cannot overwrite loading or result');

    await upload(3);
    const a2=await run();
    await upload(4);
    const b2=await run();
    await finish(b2,'B first');await finish(a2,'A second');
    await stopped(a2);
    assert.equal(await summary(),'B first');
    assert.ok(await page.isEnabled('#aiApplyButton'));
    await upload(5);
    assert.ok(await page.isDisabled('#aiApplyButton'));
    const before=await readConfig();
    await page.evaluate(()=>document.querySelector('#aiApplyButton').dispatchEvent(new Event('click')));
    assert.deepEqual((await readConfig()).fields,before.fields);
    console.log('AI B: old response after new success and stale apply blocked');

    const c=await run();await click('aiAssistantClose');await stopped(c);
    await open();await finish(c,'closed');await hidden();
    console.log('AI C: close and reopen invalidates request');

    const d=await run();await mode('voice');await stopped(d);await finish(d,'switched');await hidden();
    await mode('photo');
    console.log('AI D: mode switch cancels old work');

    const names=[];
    for(const n of [6,7,8]){await upload(n);names.push(await run());}
    await stopped(names[0]);await stopped(names[1]);
    await finish(names[1],'second');await finish(names[2],'third');await finish(names[0],'first');
    assert.equal(await summary(),'third');
    console.log('AI E: three replacements only show the latest input');

    const typed=await run();await page.fill('#aiTextInput','updated');await stopped(typed);await finish(typed,'old text');await hidden();
    const removed=await run();await click('aiRemoveImage');await stopped(removed);await finish(removed,'removed');await hidden();
    await upload(9,true);await hidden();
    console.log('AI: text, removal and invalid PNG clear proposals');

    await upload(10);
    async function apply(config){
      const i=await run();await finish(i,'geometry',config);
      await click('aiApplyButton');
      assert.match(await status(),/参数已应用/);
      return readConfig();
    }
    const anchored=await apply({
      fields:[{action:'update',shape:'circle',x:0,y:0,r:.04},{action:'update',shape:'halfplane',angle:15}],
      particle:{preset:'proton',angle:30,anchor:{kind:'circleBoundaryPoint',positionAngle:-90}}
    });
    assert.deepEqual(anchored.fields.map(f=>f.shape),['circle','halfplane']);
    assert.equal(anchored.particles[0].anchor.fieldId,anchored.fields[0].id);
    assert.equal(anchored.particles[0].y,-.04);
    assert.equal(anchored.particles[0].angle,30);
    const small=await apply({field:{shape:'circle',r:.0005}});
    assert.equal(small.fields.find(f=>f.id===small.selectedField).r,.0005);
    const corner=await apply({field:{shape:'arcCorner',r:.03},particle:{angle:35,anchor:{kind:'arcCornerO',offsetRadius:2}}});
    assert.equal(corner.particles[0].angle,35);
    await apply({field:{shape:'polygon',r:.03,arc:{cx:0,cy:0,startAngle:0,endAngle:90}}});
    const points=[{x:0,y:0},{x:.03,y:0},{x:.02,y:.03}];
    const polygon=await apply({field:{shape:'polygon',points}});
    const field=polygon.fields.find(f=>f.id===polygon.selectedField);
    assert.equal(field.arc,null);assert.deepEqual(field.points,points);
    await apply({field:{shape:'circle',r:.04,B:.05},relation:{enabled:true,type:'orbit_radius_ratio',source:'stem',measureKey:'radius',ratio:2,adjust:'speed'}});
    const speed=await apply({particle:{v:12345}});
    assert.equal(speed.particles[0].v,12345);
    console.log('AI: runtime IDs, anchors, arc removal and explicit speed verified');

    await mode('voice');
    const start=async()=>{await click('aiRecordButton');await page.waitForFunction(()=>tracks===1&&recordTimers.size===1);};
    await start();await page.evaluate(()=>lastRecorder.onerror());await idleAudio();
    await start();await mode('photo');await idleAudio();
    await mode('voice');await start();await click('aiAssistantClose');await idleAudio();
    await open();await mode('voice');
    async function transcribe(){
      const i=await page.evaluate(()=>jobs.length);
      await start();await click('aiRecordButton');
      await page.waitForFunction(n=>jobs[n]?.payload.action==='transcribe',i);
      await idleAudio();return i;
    }
    const first=await transcribe(),second=await transcribe();
    await stopped(first);
    await deliver(second,{ok:true,text:'新转写'});await deliver(first,{ok:true,text:'旧转写'});
    assert.equal(await page.inputValue('#aiTextInput'),'新转写');
    const stale=await transcribe();await page.fill('#aiTextInput','手工输入');await stopped(stale);
    await deliver(stale,{ok:true,text:'旧转写'});
    assert.equal(await page.inputValue('#aiTextInput'),'手工输入');
    console.log('AI: voice error, mode, close, timer, stream and late ASR verified');
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}
