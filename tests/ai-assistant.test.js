import {validWav} from './audio-fixture.mjs';
import test from 'node:test';
import sharp from 'sharp';
import {crc32} from 'node:zlib';
import {clientBudget} from '../src/ai-assistant.js';
import {readFileSync} from 'node:fs';
import {apiRequest,assistantUrl} from '../src/ai-assistant.js';
import assert from 'node:assert/strict';
import handler,{parseJson,sanitizeProposal,buildPrompt,buildCompletionRequest,extractCompletion} from '../api/assistant.js';

test('parses a fenced JSON response from the model',()=>{
 const fence=String.fromCharCode(96).repeat(3);
 const value=parseJson(fence+'json\n{"summary":"ok","field":{"action":"none"}}\n'+fence);
 assert.equal(value.summary,'ok');
});

test('sanitizes supported field and particle parameters and rejects invalid ranges',()=>{
 const p=sanitizeProposal({
  summary:'质子进入矩形磁场',
  field:{action:'update',shape:'rect',B:.05,direction:'in',w:.09,h:.07,x:-.045,y:-.035,angle:99999},
  particle:{action:'update',preset:'proton',m:1.67262192369e-27,q:1.602176634e-19,v:200000,angle:30,x:-.075,y:0},
  questions:[],warnings:[],confidence:.92
 });
 assert.equal(p.field.B,.05);
 assert.equal(p.field.angle,null);
 assert.equal(p.particle.v,200000);
 assert.equal(p.particle.angle,30);
});

test('does not trust unknown shapes, unsupported presets or out-of-range coordinates',()=>{
 const p=sanitizeProposal({
  field:{action:'update',shape:'hexagon',x:1e6,points:[{x:0,y:0},{x:1,y:0},{x:0,y:1}]},
  particle:{action:'update',preset:'unknown',v:-1,m:0,q:0},
  confidence:.4
 });
 assert.equal(p.field.shape,null);
 assert.equal(p.field.x,null);
 assert.equal(p.particle.preset,null);
 assert.equal(p.particle.v,null);
 assert.equal(p.particle.m,null);
 assert.ok(p.warnings.length>0);
});

test('prompt preserves omitted settings and defines coordinate and field directions',()=>{
 const prompt=buildPrompt('发射质子，速度 2e5 m/s',{selectedField:{B:.05,direction:'in'}});
 assert.match(prompt,/未明确提及的参数返回 null/);
 assert.match(prompt,/x 向右、y 向上/);
 assert.match(prompt,/垂直纸面向里 -> in/);
});

test('detects an empty JSON-mode completion so the API can retry safely',()=>{
 const result=extractCompletion({choices:[{finish_reason:'stop',message:{content:'   '}}]});
 assert.equal(result.text,'   ');
 assert.equal(result.finishReason,'stop');
 assert.equal(result.refusal,null);
 assert.throws(()=>parseJson(result.text),/空内容/);
});

test('extracts text and finish reason from a DeepSeek completion',()=>{
 const result=extractCompletion({choices:[{finish_reason:'stop',message:{content:'{"summary":"ok"}'}}]});
 assert.equal(result.text,'{"summary":"ok"}');
 assert.equal(result.finishReason,'stop');
});

test('keeps symbolic physics quantities optional and accepts editable quarter-circle boundaries',()=>{
 const p=sanitizeProposal({
  summary:'正电粒子从 O 点进入含四分之一圆弧边界的磁场',
  field:{action:'update',shape:'rect',B:null,direction:'in',r:null,arc:{cx:0,cy:0,startAngle:90,endAngle:180,clockwise:false,closure:'sector'}},
  particle:{action:'update',preset:'custom',label:'带正电粒子（演示参数）',chargeSign:'positive',m:null,q:null,v:null,x:0,y:0,angle:90},
  assumptions:['B、R、m、q 和 v 未给出具体数值，应用时沿用当前值或使用演示初值。'],
  questions:[],warnings:[],confidence:.85
 });
 assert.equal(p.field.shape,'polygon');
 assert.equal(p.field.r,null);
 assert.equal(p.field.arc.cx,0);
 assert.equal(p.field.arc.startAngle,90);
 assert.equal(p.particle.preset,'custom');
 assert.equal(p.particle.chargeSign,'positive');
 assert.equal(p.particle.m,null);
 assert.equal(p.particle.q,null);
 assert.equal(p.particle.v,null);
 assert.equal(p.questions.length,0);
 assert.equal(p.assumptions.length,1);
});

test('prompt does not require numeric values for symbolic variables and avoids guessing particle species',()=>{
 const prompt=buildPrompt('带正电粒子从 O 点进入，边界含半径为 R 的四分之一圆弧，B、m、q 未给具体数值',{});
 assert.match(prompt,/不是识别失败，也不是必须追问的缺项/);
 assert.match(prompt,/不能擅自认定为质子或电子/);
 assert.match(prompt,/shape="arcCorner"/);
});

test('recognizes and sanitizes orbit-radius ratios as first-class AI constraints',()=>{
 const p=sanitizeProposal({
  summary:'轨迹半径是圆形磁场半径的三倍',
  field:{action:'update',shape:'circle',r:.04,B:.05,direction:'out'},
  particle:{action:'update',preset:'proton',v:null,m:null,q:null},
  relation:{enabled:true,type:'orbit_radius_ratio',source:'stem',measureKey:'radius',ratio:3,adjust:'speed'},
  questions:[],warnings:[],assumptions:[],confidence:.94
 });
 assert.deepEqual(p.relation,{enabled:true,type:'orbit_radius_ratio',measureKey:'radius',ratio:3,adjust:'speed'});
});

test('rejects unsupported geometric reference keys and out-of-range ratios',()=>{
 const p=sanitizeProposal({
  field:{action:'update',shape:'triangle'},
  particle:{action:'update',preset:'proton'},
  relation:{enabled:true,type:'orbit_radius_ratio',source:'stem',measureKey:'inventedLength',ratio:3,adjust:'speed'},
  warnings:[],questions:[],assumptions:[]
 });
 assert.equal(p.relation,null);
 assert.ok(p.warnings.some(x=>x.includes('参照量或比例')));
});

test('AI prompt distinguishes geometric ratio constraints from absolute values and chooses a free parameter',()=>{
 const prompt=buildPrompt('粒子轨迹半径是圆形磁场半径的三倍，速度未给出', {});
 assert.match(prompt,/必须输出 relation\.enabled=true/);
 assert.match(prompt,/relation\.adjust="speed"/);
 assert.match(prompt,/sideAB 确实对应图中的 AB 边/);
 assert.match(prompt,/不能擅自修改/);
});


test('recognizes a quarter-circle arc as an exterior corner boundary, not a sector',()=>{
 const p=sanitizeProposal({
  summary:'磁场位于两条垂直直线和四分之一圆弧 bc 围成的拐角区域外侧',
  field:{action:'update',shape:'arcCorner',quadrant:'NE',x:0,y:0,r:null,B:null,direction:'in',arc:{cx:0,cy:0,startAngle:0,endAngle:90,closure:'sector'}},
  particle:{action:'update',preset:'custom',label:'带正电粒子',chargeSign:'positive',x:null,y:null,v:null,m:null,q:null,angle:90,anchor:{kind:'arcCornerO',offsetRadius:2}},
  questions:[],warnings:[],assumptions:[],confidence:.91
 });
 assert.equal(p.field.shape,'arcCorner');
 assert.equal(p.field.arc,null,'arc-corner geometry must not be converted into a filled sector');
 assert.equal(p.field.quadrant,'NE');
 assert.equal(p.particle.anchor.kind,'arcCornerO');
 assert.equal(p.particle.anchor.offsetRadius,2);
});

test('AI prompt separates a circular arc boundary from a sector and preserves PO=2R geometry',()=>{
 const prompt=buildPrompt('bc 是半径 R 的四分之一圆弧，ab、cd 延长线通过圆弧圆心，Ob=R，粒子从 O 点竖直向上射入。',{});
 assert.match(prompt,/不能用 sector\/polygon 扇形近似/);
 assert.match(prompt,/圆弧圆心是两条边界延长线交点 P，不是粒子入射点 O/);
 assert.match(prompt,/PO=2R/);
 assert.match(prompt,/arcCornerO/);
 assert.match(prompt,/只有图中明确画出坐标轴或明确说明 O 为坐标原点时/);
});

test('sanitizes and preserves non-numeric problem facts for the review panel',()=>{
 const p=sanitizeProposal({
  field:{action:'update',shape:'arcCorner',quadrant:'NE'},
  particle:{action:'update',preset:'custom',chargeSign:'positive'},
  facts:['粒子以不同速率从 O 点射入','所有粒子均从圆弧 bc 射出','M、N 是圆弧边界上的两点'],
  warnings:[],questions:[],assumptions:[]
 });
 assert.deepEqual(p.facts,['粒子以不同速率从 O 点射入','所有粒子均从圆弧 bc 射出','M、N 是圆弧边界上的两点']);
});

test('AI prompt explicitly retains conditions not directly representable by a single simulation parameter',()=>{
 const prompt=buildPrompt('不同速率的粒子均从圆弧 bc 射出，M、N 是弧上的点',{});
 assert.match(prompt,/多个粒子速率不同/);
 assert.match(prompt,/指定出口条件/);
});


test('uses DeepSeek visual reasoning mode with enough output budget for structured recognition',()=>{
 const request=buildCompletionRequest({model:'deepseek-flash',content:[{type:'text',text:'识别物理题'}]});
 assert.deepEqual(request.thinking,{type:'enabled'});
 assert.equal(request.reasoning_effort,'low');
 assert.equal(request.max_tokens,8192);
 assert.deepEqual(request.response_format,{type:'json_object'});
 assert.equal(request.temperature,undefined);
 const retry=buildCompletionRequest({model:'deepseek-flash',content:[],jsonMode:false});
 assert.equal(retry.response_format,undefined);
 assert.deepEqual(retry.thinking,{type:'enabled'});
});

test('infers update action when the user submits a question with usable field or particle data',()=>{
 const p=sanitizeProposal({
  field:{shape:'circle',r:.04,B:.05,direction:'in'},
  particle:{preset:'proton',v:200000,angle:90},
  warnings:[],questions:[]
 });
 assert.equal(p.field.action,'update');
 assert.equal(p.particle.action,'update');
 assert.equal(p.field.r,.04);
 assert.equal(p.particle.v,200000);
});

test('rejects incomplete polygon vertices instead of silently turning them into a different shape',()=>{
 const p=sanitizeProposal({
  field:{action:'update',shape:'polygon',B:.05,points:[{x:0,y:0},{x:1,y:0},{x:'bad',y:1},{x:0,y:1}]},
  particle:{action:'none'},
  warnings:[],questions:[]
 });
 assert.equal(p.field.action,'none');
 assert.equal(p.field.shape,null);
 assert.equal(p.field.points,null);
 assert.ok(p.warnings.some(x=>x.includes('全部顶点')));
});

test('prompt checks diagram topology, Lorentz-force direction and defaults usable question data to update',()=>{
 const prompt=buildPrompt('如图，正电粒子垂直射入匀强磁场',{});
 assert.match(prompt,/磁场边界由哪些直线、线段、射线或圆弧组成/);
 assert.match(prompt,/根据 F=q\(v×B\) 检查初始受力/);
 assert.match(prompt,/默认目的就是生成当前实验配置/);
});


test('parses the first complete valid JSON object despite prose and braces inside quoted text',()=>{
 const result=parseJson('识别结果如下：参数备注写着 {不是 JSON}。\n{"summary":"轨迹说明包含 } 和 { 字符","field":{"action":"update","shape":"rect"}}\n识别完成');
 assert.equal(result.summary,'轨迹说明包含 } 和 { 字符');
 assert.equal(result.field.shape,'rect');
});

test('normalizes common Chinese geometry, field direction and particle labels',()=>{
 const p=sanitizeProposal({
  field:{action:'修改',shape:'矩形',direction:'垂直纸面向里',B:.08},
  particle:{action:'更新',preset:'质子',chargeSign:'正电',v:200000},
  facts:[...Array.from({length:9},(_,i)=>'条件'+(i+1))]
 });
 assert.equal(p.field.action,'update');
 assert.equal(p.field.shape,'rect');
 assert.equal(p.field.direction,'in');
 assert.equal(p.particle.action,'update');
 assert.equal(p.particle.preset,'proton');
 assert.equal(p.particle.chargeSign,'positive');
 assert.equal(p.facts.length,9);
 assert.equal(p.warnings.length,1);
});

test('normalizes a quarter-circle exterior label but still rejects an unknown geometry name',()=>{
 const p=sanitizeProposal({
  field:{action:'update',shape:'四分之一圆弧外侧区域',quadrant:'NE',r:.04},
  particle:{action:'update',chargeSign:'正电'}
 });
 assert.equal(p.field.shape,'arcCorner');
 assert.equal(p.particle.preset,'custom');
 assert.equal(p.particle.chargeSign,'positive');
 const unknown=sanitizeProposal({field:{action:'update',shape:'hexagon',points:[{x:0,y:0},{x:1,y:0},{x:2,y:1},{x:1,y:2},{x:0,y:2},{x:-1,y:1}]},particle:{action:'none'}});
 assert.equal(unknown.field.shape,null);
 assert.ok(unknown.warnings.some(x=>x.includes('暂不支持')));
});

test('prompt explicitly checks point identities, symbolic quantities, geometric ratios and confidence',()=>{
 const prompt=buildPrompt('磁场半径 R，轨迹半径为 3R，粒子从 O 点射入',{});
 assert.match(prompt,/不要把 O 点、圆心 P、圆弧端点和粒子初始位置混为一谈/);
 assert.match(prompt,/只有字母而无数值时仍然是有效条件/);
 assert.match(prompt,/只有题干已知条件明确给出轨迹半径/);
 assert.match(prompt,/confidence 才可高于 0.85/);
});

test('does not apply an orbit-radius ratio whose source is a multiple-choice option',()=>{
 const p=sanitizeProposal({
  field:{action:'update',shape:'circle',direction:'in',x:0,y:0},
  particle:{action:'update',preset:'custom',chargeSign:'positive',v:null},
  relation:{enabled:true,type:'orbit_radius_ratio',source:'option',measureKey:'radius',ratio:3,adjust:'speed'},
  facts:['选项 C、D 假设 v=3BqR/m；这不是题干已知条件。'],
  warnings:[],questions:[],assumptions:[]
 });
 assert.equal(p.relation,null);
 assert.ok(p.warnings.some(x=>x.includes('选择题选项')));
});

test('sanitizes a particle anchored to the bottom point of a circular magnetic region',()=>{
 const p=sanitizeProposal({
  field:{action:'update',shape:'circle',x:0,y:0,r:null,B:null,direction:'in'},
  particle:{action:'update',preset:'custom',label:'带正电粒子',chargeSign:'positive',m:null,q:null,v:null,angle:90,anchor:{kind:'circleBoundaryPoint',positionAngle:-90}},
  relation:{enabled:false},
  facts:['粒子从圆周底部 P 点以相同速率沿不同方向射入。'],
  warnings:[],questions:[],assumptions:[],confidence:.9
 });
 assert.equal(p.field.shape,'circle');
 assert.deepEqual(p.particle.anchor,{kind:'circleBoundaryPoint',positionAngle:-90});
 assert.equal(p.particle.angle,90);
 assert.equal(p.relation,null);
});

test('prompt keeps multiple-choice option hypotheses out of experimental configuration',()=>{
 const prompt=buildPrompt('如图，粒子从 P 点以相同速率向不同方向射入。选项 C：若 v=3BqR/m……', {});
 assert.match(prompt,/选择题必须严格区分题干和选项/);
 assert.match(prompt,/绝不能从任何选项提取粒子速度/);
 assert.match(prompt,/relation.source 必须为 "stem"/);
 assert.match(prompt,/circleBoundaryPoint/);
 assert.match(prompt,/不能放在圆心/);
});

test('preserves named cardinal points on a circular magnetic boundary',()=>{
 const p=sanitizeProposal({
  field:{action:'update',shape:'circle',x:0,y:0,r:null,direction:'in',markers:[
   {label:'P',positionAngle:-90},{label:'Q',positionAngle:90},{label:'M',positionAngle:180},{label:'N',positionAngle:0}
  ]},
  particle:{action:'update',preset:'custom',chargeSign:'positive',anchor:{kind:'circleBoundaryPoint',positionAngle:-90}},
  facts:['P、Q 为竖直直径端点，M、N 为水平直径端点。'],
  warnings:[],questions:[],assumptions:[]
 });
 assert.deepEqual(p.field.markers,[
  {label:'P',positionAngle:-90},{label:'Q',positionAngle:90},{label:'M',positionAngle:180},{label:'N',positionAngle:0}
 ]);
});

test('prompt preserves named points on circular regions for exit-position analysis',()=>{
 const prompt=buildPrompt('P、Q 为竖直直径两端点，M、N 为水平直径两端点。粒子从 P 射入。',{});
 assert.match(prompt,/必须保留为 field\.markers/);
 assert.match(prompt,/P:-90°、Q:90°、M:180°、N:0°/);
});

test('sanitizes two opposite half-plane regions and keeps a symbolic positive particle custom',()=>{
 const p=sanitizeProposal({
  summary:'PQ 两侧方向相反的匀强磁场',
  field:{action:'none'},
  fields:[
   {action:'update',shape:'halfplane',x:0,y:0,angle:-45,B:null,direction:'out',name:'PQ 右上侧磁场'},
   {action:'add',shape:'halfplane',x:0,y:0,angle:135,B:null,direction:'in',name:'PQ 左下侧磁场'}
  ],
  particle:{action:'update',preset:'custom',label:'a 点正电粒子（比荷 k=q/m）',chargeSign:'positive',x:0,y:0,v:null,angle:0,m:null,q:null,demoValues:true},
  facts:['a、b 均在 PQ 上，ab=d。'],
  assumptions:['k、v、B 是题目符号量；演示值不代表题目已知条件。'],
  warnings:[],questions:[],confidence:.96
 });
 assert.equal(p.field.action,'none');
 assert.equal(p.fields.length,2);
 assert.deepEqual(p.fields.map(f=>[f.shape,f.x,f.y,f.angle,f.direction]),[
  ['halfplane',0,0,-45,'out'],['halfplane',0,0,135,'in']
 ]);
 assert.equal(p.fields[0].B,null);
 assert.equal(p.particle.preset,'custom');
 assert.equal(p.particle.chargeSign,'positive');
 assert.equal(p.particle.angle,0);
 assert.equal(p.particle.demoValues,true);
 assert.equal(p.particle.m,null);
 assert.equal(p.particle.q,null);
 assert.equal(p.particle.v,null);
});

test('prompt requires both half-planes for opposite fields on a line',()=>{
 const prompt=buildPrompt('直线 PQ 与水平面成45°，PQ 两侧有方向相反的匀强磁场。粒子从 a 点水平向右射出。',{});
 assert.match(prompt,/必须创建两个独立 halfplane 磁场/);
 assert.match(prompt,/angle=-45°/);
 assert.match(prompt,/angle=135°/);
 assert.match(prompt,/particle\.angle=0°/);
 assert.match(prompt,/demoValues=true/);
});


const origin='https://nnnnailongggg.github.io';
const scene='{"field":{"action":"update","shape":"circle","r":0.02}}';
function completion(content=scene,finish_reason='stop'){
 return JSON.stringify({choices:[{finish_reason,message:{content}}]});
}
function replace(t,object,key,value){
 const original=Object.getOwnPropertyDescriptor(object,key);
 t.after(()=>original?Object.defineProperty(object,key,original):delete object[key]);
 object[key]=value;
}
let nextIP=0;
async function invoke(method='POST',requestOrigin=origin,body={action:'parse',text:'圆形磁场'},options={}){
 const headers={};
 let {onRead}=options;
 const res={setHeader(k,v){headers[k]=v;},end(data){this.data=data?JSON.parse(data):null;}};
 await handler({method,headers:{origin:requestOrigin},socket:{remoteAddress:String(++nextIP)},aborted:options.aborted,
  get body(){
   onRead?.();
   onRead=null;
   return body;
  }},res);
 return {status:res.statusCode,headers,...res.data};
}

// Simulate work charged to the handler before the first upstream request.
function afterPreparation(t,ms){
 return invoke('POST',origin,undefined,{onRead:()=>t.mock.timers.tick(ms)});
}

// Exercise the real handler, including JSON mode, retry, sanitization and error mapping.
// Replace the transport only. A pending fetch/body is released solely by the abort event.
function backend(t,steps,logs=[],clientRoute){
 t.mock.method(console,'info',(event,data)=>logs.push({event,...data}));
 replace(t,process,'env',{...process.env,AI_ASSISTANT_ENABLED:'true',DEEPSEEK_API_KEY:'test-only'});
 t.mock.timers.enable({apis:['Date','setTimeout'],now:1});
 const calls=[];
 t.mock.method(globalThis,'fetch',async (url,{body,signal})=>{
  if(clientRoute && url==='/api/assistant')return clientRoute(JSON.parse(body),signal);
  const step=steps[calls.length];
  calls.push({url,body:typeof body==='string'?JSON.parse(body):body,signal});
  const stall=ms=>new Promise((resolve,reject)=>{
   signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
   t.mock.timers.tick(ms);
  });
  await Promise.resolve();
  if(step.stallHeaders)return stall(step.stallHeaders);
  if(step.network)throw new TypeError('connection lost');
  t.mock.timers.tick(step.headersMs||0);
  return {ok:!step.status,status:step.status||200,async text(){
   if(step.stallBody)return stall(step.stallBody);
   if(step.brokenBody)throw new TypeError('terminated');
   t.mock.timers.tick(step.bodyMs||0);
   return step.raw??completion(step.content,step.finish);
  }};
 });
 return calls;
}

test('Vercel function allows 60s and a stalled fetch is aborted at 29s before retry',async t=>{
 const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url)));
 assert.equal(config.functions['api/assistant.js'].maxDuration,60);
 const calls=backend(t,[{stallHeaders:29000},{stallHeaders:22000}]);
 const result=await invoke();
 assert.equal(result.status,504);
 assert.equal(result.code,'UPSTREAM_TIMEOUT');
 assert.equal(calls.length,2);
 assert.equal(calls[0].signal.aborted,true);
 assert.equal(calls[1].signal.aborted,true);
});

test('server abort remains armed while reading the body after successful headers',async t=>{
 const calls=backend(t,[{headersMs:1000,stallBody:28000},{status:504}]);
 assert.equal((await invoke()).code,'UPSTREAM_TIMEOUT');
 assert.equal(calls[0].signal.aborted,true);
});

test('retry shares the original 52s deadline including both bodies',async t=>{
 const calls=backend(t,[{headersMs:10000,bodyMs:16000,content:''},{headersMs:3000,stallBody:22000}]);
 const result=await invoke();
 assert.equal(result.code,'UPSTREAM_TIMEOUT');
 assert.equal(calls.length,2);
 assert.equal(calls[0].signal.aborted,false);
 assert.equal(calls[1].signal.aborted,true);
 assert.equal(Date.now(),51001);
});

test('less than 15s model time remaining skips retry and preserves the original error',async t=>{
 const calls=backend(t,[{bodyMs:28000,content:'bad'}]);
 assert.equal((await afterPreparation(t,8001)).code,'MODEL_INVALID_JSON');
 assert.equal(calls.length,1);
});

test('retry succeeds within budget with same model, image and no JSON mode',async t=>{
 const calls=backend(t,[{bodyMs:28000,content:' '},{bodyMs:22999}]);
 const imageData='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC';
 const result=await invoke('POST',origin,{action:'parse',imageData});
 assert.equal(result.status,200);
 assert.equal(result.proposal.field.r,.02);
 assert.equal(calls.length,2);
 assert.equal(calls[0].body.response_format.type,'json_object');
 assert.equal(calls[1].body.response_format,undefined);
 for(const {body} of calls){
  assert.equal(body.model,process.env.DEEPSEEK_MODEL||'deepseek-flash');
  assert.equal(body.messages[1].content[1].image_url.url,imageData);
 }
});

for(const [name,step,code,count=1,status=502] of [
 ['empty string',{content:' '},'MODEL_EMPTY_OUTPUT',2],
 ['truncated JSON',{content:'{"summary":"unfinished'},'MODEL_INVALID_JSON',2],
 ['nested valid proposal inside truncated parent',{content:'{"partial":'+scene},'MODEL_INVALID_JSON',2],
 ['nested valid proposal inside malformed parent',{content:'{"partial":'+scene+',}'},'MODEL_INVALID_JSON',2],
 ['top-level array',{content:'['+scene+']'},'MODEL_INVALID_JSON',2],
 ['multiple objects',{content:scene+scene},'MODEL_INVALID_JSON',2],
 ['empty object',{content:'{}'},'SCENE_INVALID',1,422],
 ['facts only',{content:'{"facts":["B"]}'},'SCENE_INVALID',1,422],
 ['empty update',{content:'{"field":{"action":"update"}}'},'SCENE_INVALID',1,422],
 ['partial list of regions',{content:'{"fields":[{"shape":"circle"},{"shape":"unknown"}]}'},'SCENE_INVALID',1,422],
 ['invalid region type',{content:'{"fields":[null]}'},'MODEL_SCHEMA_INVALID'],
 ['wrong number type',{content:'{"particle":{"v":true}}'},'MODEL_SCHEMA_INVALID'],
 ['invalid action',{content:'{"field":{"action":"delete","shape":"rect"}}'},'MODEL_SCHEMA_INVALID'],
 ['negative radius',{content:'{"field":{"shape":"circle","r":-1}}'},'MODEL_SCHEMA_INVALID'],
 ['unknown shape with a valid B',{content:'{"field":{"shape":"unknown","B":2}}'},'SCENE_INVALID',1,422],
 ['incomplete arc',{content:'{"field":{"shape":"rect","arc":{"cx":0}}}'},'SCENE_INVALID',1,422],
 ['model HTML',{content:'<html>'+scene+'</html>'},'MODEL_INVALID_JSON',2],
 ['HTTP HTML',{raw:'<html>Bad gateway</html>'},'UPSTREAM_INVALID_JSON'],
 ['missing choices',{raw:'{}'},'MODEL_INVALID_RESPONSE'],
 ['length despite complete object',{finish:'length'},'OUTPUT_TRUNCATED',2],
 ['length with partial JSON',{content:'{"field":',finish:'length'},'OUTPUT_TRUNCATED',2],
 ['content filter',{finish:'content_filter'},'MODEL_INVALID_RESPONSE'],
 ['upstream network error',{network:true},'UPSTREAM_NETWORK'],
 ['upstream HTTP 429',{status:429},'UPSTREAM_HTTP_ERROR']
]){
 test('handler rejects '+name,async t=>{
  const calls=backend(t,[step,step]);
  const result=await invoke();
  assert.equal(result.status,status);
  assert.equal(result.code,code);
  assert.equal(result.proposal,undefined);
  assert.equal(calls.length,count);
 });
}

test('retry with length truncation is never applied',async t=>{
 const calls=backend(t,[{content:'bad'},{finish:'length'}]);
 assert.equal((await invoke()).code,'OUTPUT_TRUNCATED');
 assert.equal(calls.length,2);
});

test('health permits missing Origin only on GET and uses exact preview hosts',async t=>{
 const host='charged-particle-preview.vercel.app';
 backend(t,[{}]);
 process.env.VERCEL_URL=host;
 process.env.VERCEL_BRANCH_URL='charged-particle-branch.vercel.app';
 assert.equal((await invoke('GET',null)).enabled,true);
 assert.equal((await invoke('POST',null)).status,403);
 assert.equal((await invoke('OPTIONS','https://'+host)).status,204);
 assert.equal((await invoke('POST','https://'+host)).status,200);
 assert.equal((await invoke('GET','https://'+process.env.VERCEL_BRANCH_URL)).status,200);
 assert.equal((await invoke('POST','https://'+host+'.example.com')).status,403);
 assert.equal((await invoke('GET','https://other.vercel.app')).status,403);
 assert.equal((await invoke('POST',origin,null)).status,400);
});

test('shared request helper still reads audio transcription responses',async t=>{
 const calls=backend(t,[{raw:'{"text":"test"}'}]);
 const wav=validWav();
 const result=await invoke('POST',origin,{action:'transcribe',audioBase64:wav.toString('base64'),mediaType:'audio/wav'});
 assert.equal(result.text,'test');
 assert.match(calls[0].url,/tools\/asr$/);
});

function browser(t,fetch){
 replace(t,globalThis,'window',{location:{hostname:'charged-particle-preview.vercel.app'}});
 t.mock.method(globalThis,'fetch',fetch);
}
for(const [name,status,body,code] of [
 ['platform timeout',504,'Gateway Timeout','GATEWAY_TIMEOUT'],
 ['model timeout',504,'{"code":"UPSTREAM_TIMEOUT","message":"模型超时"}','UPSTREAM_TIMEOUT'],
 ['non-JSON success',200,'<html>error</html>','RESPONSE_INVALID_JSON'],
 ['invalid envelope',200,'{"ok":false}','RESPONSE_INVALID'],
 ['missing proposal',200,'{"ok":true}','SCENE_INVALID'],
 ['empty proposal',200,'{"ok":true,"proposal":{}}','SCENE_INVALID'],
 ['wrong proposal type',200,'{"ok":true,"proposal":{"fields":"abc"}}','SCENE_INVALID'],
 ['option as a constraint',200,'{"ok":true,"proposal":{"relation":{"enabled":true,"type":"orbit_radius_ratio","source":"option","measureKey":"radius","ratio":3}}}','SCENE_INVALID'],
 ['configuration error',422,'{"code":"SCENE_INVALID","message":"无效配置"}','SCENE_INVALID'],
 ['HTTP error with invalid JSON',503,'unavailable','HTTP_ERROR']
]){
 test('frontend handles '+name,async t=>{
  browser(t,async()=>new Response(body,{status}));
  await assert.rejects(apiRequest({action:'parse'}),{code});
 });
}
test('frontend identifies connection failures',async t=>{
 browser(t,async()=>{throw new TypeError('offline');});
 await assert.rejects(apiRequest({action:'parse'}),{code:'NETWORK_ERROR'});
});
test('frontend timeout covers body consumption',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 browser(t,async(url,{signal})=>({ok:true,text:()=>new Promise((resolve,reject)=>{
  signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  t.mock.timers.tick(60000);
 })}));
 await assert.rejects(apiRequest({action:'parse'}),{code:'CLIENT_TIMEOUT'});
});
test('frontend routes health and recognition to preview, preserves GitHub Pages and overrides',async t=>{
 const requests=[];
 browser(t,async(url,opts)=>{
  requests.push([url,opts.method]);
  return Response.json(opts.method==='GET'?{ok:true,enabled:true}:{ok:true,proposal:sanitizeProposal(JSON.parse(scene))});
 });
 assert.equal((await apiRequest()).enabled,true);
 assert.equal((await apiRequest({action:'parse'})).proposal.field.shape,'circle');
 assert.deepEqual(requests,[['/api/assistant','GET'],['/api/assistant','POST']]);
 assert.equal(assistantUrl('nnnnailongggg.github.io'),'https://charged-particle-lab.vercel.app/api/assistant');
 assert.equal(assistantUrl('localhost','/custom'),'/custom');
});

test('handler preserves supported aliases, symbolic particles, arcs and multiple regions',async t=>{
 const inputs=[
  {field:{action:'修改',shape:'矩形',direction:'垂直纸面向里'},particle:{preset:'质子'}},
  {field:{shape:'polygon',arc:{cx:0,cy:0,startAngle:90,endAngle:180}},particle:{preset:'custom',chargeSign:'negative',v:null,demoValues:true}},
  {fields:[{action:'update',shape:'halfplane',angle:-45},{action:'add',shape:'halfplane',angle:135}]},
  {relation:{enabled:true,type:'orbit_radius_ratio',measureKey:'radius',source:'stem',ratio:2}}
 ];
 backend(t,inputs.map(value=>({content:JSON.stringify(value)})));
 const first=await invoke();
 assert.equal(first.proposal.field.shape,'rect');
 assert.equal(first.proposal.particle.preset,'proton');
 const second=await invoke();
 assert.equal(second.proposal.field.arc.startAngle,90);
 assert.equal(second.proposal.particle.v,null);
 assert.equal((await invoke()).proposal.fields.length,2);
 assert.equal((await invoke()).proposal.relation.ratio,2);
});

test('health check aborts after 8s even before receiving headers',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 browser(t,async(url,{signal})=>new Promise((resolve,reject)=>{
  signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  t.mock.timers.tick(8000);
 }));
 await assert.rejects(apiRequest(),{code:'CLIENT_TIMEOUT'});
});

test('health response must explicitly declare enabled as a boolean',async t=>{
 browser(t,async()=>Response.json({ok:true,enabled:'true'}));
 await assert.rejects(apiRequest(),{code:'RESPONSE_INVALID'});
});

test('missing finish reason does not bypass truncation safeguards',async t=>{
 const calls=backend(t,[{raw:JSON.stringify({choices:[{message:{content:scene}}]})}]);
 assert.equal((await invoke()).code,'MODEL_INVALID_RESPONSE');
 assert.equal(calls.length,1);
});

for(const [label,output] of [
 ['missing outer start','"outer":'+scene],
 ['trailing partial member',scene+',"particle":'],
 ['HTML with prose','说明 <html>'+scene+'</html>'],
 ['duplicate field','{"field":{},"field":{"shape":"rect"}}'],
 ['escaped duplicate inside array','{"fields":[{"shape":"rect","sh\\u0061pe":"circle"}]}'],
 ['partial object',scene.slice(0,-1)],
 ['trailing structural residue',scene+' : ]'],
 ['unclosed fence','```json\n'+scene],
 ['two documents',scene+'\n'+scene],
 ['broken caption','识别结果如下："wrapper":'+scene]
]){
 test('strict model JSON rejects '+label,()=>assert.throws(()=>parseJson(output),{code:/^MODEL_(?:DUPLICATE_KEY|INVALID_JSON)$/}));
}
for(const [label,output] of [
 ['markdown','```JSON\r\n'+scene+'\r\n```'],
 ['caption','识别结果如下：\n'+scene+'\n识别完成。'],
 ['same line caption','结果：'+scene],
 ['escaped braces',JSON.stringify({...JSON.parse(scene),summary:'} "field": { \\ '})]
]){
 test('strict model JSON accepts '+label,()=>assert.equal(parseJson(output).field.shape,'circle'));
}
test('duplicate critical key never reaches sanitizer or retry',async t=>{
 const calls=backend(t,[{content:'{"field":{},"field":{"shape":"plane"}}'}]);
 assert.equal((await invoke()).code,'MODEL_DUPLICATE_KEY');
 assert.equal(calls.length,1);
});

const fixture=async(format,width=32,height=24)=>sharp({create:{width,height,channels:3,background:'#2a78a4'}})[format]().toBuffer();
const imageBody=(format,bytes)=>({action:'parse',imageData:'data:image/'+format+';base64,'+bytes.toString('base64')});
async function rejectedImage(t,body){
 const calls=backend(t,[]);
 const response=await invoke('POST',origin,body);
 assert.equal(response.code,'INVALID_IMAGE');
 assert.equal(calls.length,0);
}
for(const format of ['png','jpeg','webp']){
 test(format+' decodes and reaches transport intact',async t=>{
  const body=imageBody(format,await fixture(format));
  const calls=backend(t,[{}]);
  assert.equal((await invoke('POST',origin,body)).status,200);
  assert.equal(calls[0].body.messages[1].content[1].image_url.url,body.imageData);
 });
 test(format+' truncated before end',async t=>{
  const file=await fixture(format);
  await rejectedImage(t,imageBody(format,file.subarray(0,-3)));
 });
 test(format+' corrupt payload with intact container',async t=>{
  const file=await fixture(format);
  if(format==='png'){
   const start=file.indexOf('IDAT'),end=start+4+file.readUInt32BE(start-4);
   file[start+4]=0;
   file.writeUInt32BE(crc32(file.subarray(start,end)),end);
  }else if(format==='jpeg'){
   const scan=file.indexOf(Buffer.from([255,218]));
   assert.ok(scan>0);
   file.fill(0,scan+2,scan+6);
  }else file.fill(0,20);
  await rejectedImage(t,imageBody(format,file));
 });
}
test('PNG with bad IDAT CRC but decodable deflate data',async t=>{
 const file=await fixture('png'),start=file.indexOf('IDAT');
 file[start+4+file.readUInt32BE(start-4)]^=1;
 await rejectedImage(t,imageBody('png',file));
});
test('PNG signature alone cannot be decoded',async t=>rejectedImage(t,imageBody('png',(await fixture('png')).subarray(0,8))));
test('MIME mismatch fails even with valid image bytes',async t=>rejectedImage(t,imageBody('jpeg',await fixture('png'))));
test('dimension limit rejects narrow oversized input',async t=>rejectedImage(t,imageBody('png',await fixture('png',2601,1))));
test('pixel limit rejects compressed large raster',async t=>rejectedImage(t,imageBody('png',await fixture('png',3000,3000))));
test('base64 rejects padding errors, illegal alphabet and noncanonical trailing bits',async t=>{
 const calls=backend(t,[]);
 const file=await fixture('jpeg');
 for(const encoded of ['====','abcde','/9j/!!',file.toString('base64')+'==','AAAA']){
  assert.equal((await invoke('POST',origin,{action:'parse',imageData:'data:image/jpeg;base64,'+encoded})).code,'INVALID_IMAGE');
 }
 assert.equal(calls.length,0);
});

const circle={action:'update',shape:'circle',r:.05};
const symbolic={action:'update',preset:'custom',chargeSign:'negative',m:null,q:null,v:null,demoValues:true};
for(const [name,item] of [
 ['blank unused particle',{field:circle,particle:{action:'none',label:'   ',demoValues:false}}],
 ['blank region placeholder',{field:circle,fields:[{}]}],
 ['decimal and blank marker',{field:{...circle,r:'5e-2',markers:[{label:'',positionAngle:null},{label:'P',positionAngle:'-90'}]}}],
 ['null symbolic data',{field:circle,particle:symbolic}],
 ['symbol literals',{field:{...circle,B:'B'},particle:{...symbolic,v:'v',m:'m',q:'q'}}]
]){
 test('compatible scene: '+name,async t=>{
  backend(t,[{content:JSON.stringify(item)}]);
  const {proposal:p,status}=await invoke();
  assert.equal(status,200);assert.equal(p.field.r,.05);
  assert.equal(p.field.B,null);
  if(item.field.markers)assert.deepEqual(p.field.markers,[{label:'P',positionAngle:-90}]);
  if(item.particle?.demoValues){
   assert.equal(p.particle.demoValues,true);
   assert.equal(p.particle.v,null);assert.equal(p.particle.chargeSign,'negative');
  }else assert.equal(p.particle.action,'none');
 });
}
for(const [name,item] of [
 ['direction',{field:{...circle,direction:'sideways'}}],
 ['explicit none field',{field:{action:'none',B:2}}],
 ['explicit none particle',{field:circle,particle:{action:'none',angle:0}}],
 ['mixed field and fields',{field:circle,fields:[{shape:'plane'}]}],
 ['ambiguous anchor',{fields:[circle,circle],particle:{...symbolic,anchor:{kind:'circleBoundaryPoint',positionAngle:-90}}}],
 ['sign',{particle:{chargeSign:'other'}}],
 ['polygon and arc',{field:{shape:'polygon',points:[{x:0,y:0},{x:1,y:0},{x:0,y:1}],arc:{cx:0,startAngle:0,endAngle:60}}}]
]){
 test('rejects conflicting '+name,async t=>{
  backend(t,[{content:JSON.stringify(item)}]);
  assert.equal((await invoke()).code,'SCENE_INVALID');
 });
}
test('multi-field anchors resolve by unique type, explicit index or field ID',async t=>{
 const anchor={kind:'circleBoundaryPoint',positionAngle:-90};
 const entries=[
  {fields:[circle,{shape:'plane'}],anchor},
  {fields:[circle,circle],anchor:{...anchor,fieldIndex:0}},
  {fields:[{...circle,id:'p'},circle],anchor:{...anchor,fieldId:'p'}}
 ];
 backend(t,entries.map(({fields,anchor})=>({content:JSON.stringify({fields,particle:{...symbolic,anchor}})})));
 for(const item of entries){
  const {proposal:p}=await invoke();
  assert.equal(p.fields.length,2);
  assert.deepEqual(p.particle.anchor,{...anchor,fieldIndex:0});
 }
});

const audioBody=()=>({action:'transcribe',audioBase64:validWav().toString('base64'),mediaType:'audio/wav'});
for(const [name,step,code] of [
 ['object',{raw:'{"text":{}}'},'VOICE_INVALID_TEXT'],
 ['array',{raw:'{"text":["a"]}'},'VOICE_INVALID_TEXT'],
 ['number',{raw:'{"text":3}'},'VOICE_INVALID_TEXT'],
 ['blank',{raw:'{"text":"  "}'},'VOICE_INVALID_TEXT'],
 ['missing',{raw:'null'},'VOICE_INVALID_TEXT'],
 ['bad JSON',{raw:'<html>'},'VOICE_INVALID_JSON'],
 ['connection failure',{network:true},'VOICE_NETWORK'],
 ['HTTP error',{status:429},'VOICE_HTTP_ERROR'],
 ['body timeout',{headersMs:1000,stallBody:25000},'VOICE_TIMEOUT']
]){
 test('ASR rejects '+name,async t=>{
  const calls=backend(t,[step]);
  const result=await invoke('POST',origin,audioBody());
  assert.equal(result.code,code);assert.equal(result.text,undefined);
  if(step.stallBody)assert.ok(calls[0].signal.aborted);
 });
}
test('incomplete WAV is rejected before ASR',async t=>{
 const calls=backend(t,[]);
 assert.equal((await invoke('POST',origin,{...audioBody(),audioBase64:validWav().subarray(0,48).toString('base64')})).code,'VOICE_INVALID_AUDIO');
 assert.equal(calls.length,0);
});
test('browser rejects empty transcription',async t=>{
 browser(t,async()=>Response.json({ok:true,text:'  '}));
 await assert.rejects(apiRequest(audioBody()),{code:'RESPONSE_INVALID'});
});
test('browser budget includes upload, 52s model budget and return time',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const payload={action:'parse',imageData:'x'.repeat(3000000)};
 assert.equal(clientBudget(payload),72000);
 assert.equal(clientBudget({action:'parse',imageData:'x'.repeat(4000000)}),75000);
 browser(t,async(url,{signal})=>{
  t.mock.timers.tick(12000+52000);
  return {ok:true,async text(){
   t.mock.timers.tick(5000);signal.throwIfAborted();
   return JSON.stringify({ok:true,proposal:sanitizeProposal({field:circle})});
  }};
 });
 assert.equal((await apiRequest(payload)).proposal.field.shape,'circle');
});
test('unknown exceptions never echo input in response',async t=>{
 backend(t,[]);
 const body={action:'parse',text:'test',current:{fields:[null]}};
 const result=await invoke('POST',origin,body);
 assert.equal(result.code,'ASSISTANT_ERROR');
 assert.equal(result.message,'AI 服务发生异常，请稍后重试。');
});
test('production route, cache versions and CI decoder installation',()=>{
 assert.equal(assistantUrl('charged-particle-lab.vercel.app'),'/api/assistant');
 const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
 assert.match(source('index.html'),/src\/app\.js\?v=1\.10\.2/);
 assert.match(source('src/app.js'),/ai-assistant\.js\?v=1\.10\.2/);
 assert.match(source('src/ai-assistant.js'),/ai-contract\.js\?v=1\.10\.2/);
 for(const job of ['deploy','test'])assert.match(source('.github/workflows/'+job+'.yml'),/npm ci[\s\S]+npm test/);
});

test('region index follows the original array even when a placeholder precedes it',async t=>{
 const item={fields:[{action:'none'},circle,circle],particle:{...symbolic,anchor:{kind:'circleBoundaryPoint',positionAngle:45,fieldIndex:1}}};
 backend(t,[{content:JSON.stringify(item)}]);
 const result=await invoke();
 assert.equal(result.proposal.particle.anchor.fieldIndex,0);
 assert.deepEqual(result.proposal.fields.map(f=>f.action),['update','add']);
});
test('refuses contradictory charge and invalid single-region target',async t=>{
 const inputs=[{particle:{...symbolic,q:1e-19}},{field:circle,particle:{...symbolic,anchor:{kind:'circleBoundaryPoint',positionAngle:45,fieldIndex:2}}}];
 backend(t,inputs.map(x=>({content:JSON.stringify(x)})));
 for(const item of inputs)assert.equal((await invoke()).code,'SCENE_INVALID');
});
test('empty labels and optional top-level blanks do not erase a circle',async t=>{
 backend(t,[{content:JSON.stringify({field:{...circle,markers:[{label:' ',positionAngle:20}]},facts:'',confidence:' ',summary:''})}]);
 const result=await invoke();
 assert.equal(result.proposal.field.shape,'circle');
 assert.deepEqual(result.proposal.field.markers,[]);
});
test('browser timeout wins even if the response ignores its abort signal',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 browser(t,async()=>({ok:true,text:async()=>{
  t.mock.timers.tick(60000);
  return JSON.stringify({ok:true,proposal:sanitizeProposal({field:circle})});
 }}));
 await assert.rejects(apiRequest({action:'parse'}),{code:'CLIENT_TIMEOUT'});
});
test('external cancellation clears timer before an uncooperative transport settles',async t=>{
 const clear=t.mock.method(globalThis,'clearTimeout');
 const request=new AbortController();
 let release;
 browser(t,()=>new Promise(resolve=>{release=resolve;}));
 const promise=apiRequest({action:'parse'},request.signal);
 request.abort();
 assert.equal(clear.mock.callCount(),1);
 release(Response.json({ok:true,proposal:sanitizeProposal({field:circle})}));
 await assert.rejects(promise,{code:'CANCELLED'});
});

// These use the production handler. Only the outbound completion is replaced.
const ratioFor=(measureKey,extra={})=>({enabled:true,type:'orbit_radius_ratio',source:'stem',measureKey,ratio:2,...extra});
const corners=[{x:0,y:0},{x:.03,y:0},{x:.03,y:.04},{x:0,y:.04},{x:-.01,y:.02}];
for(const [field,keys] of [
 [{shape:'triangle',points:corners.slice(0,3)},['sideAB','sideBC','sideCA']],
 [{shape:'polygon',points:corners.slice(0,4)},['sideAB','sideBC','sideCD','sideDA']],
 [{shape:'polygon',points:corners},['sideEA']],
 [{shape:'circle',r:.03},['radius','diameter']],
 [{shape:'rect',w:.03,h:.04},['width','height']]
]){
 for(const key of keys)test('handler keeps '+field.shape+' '+field.points?.length+' '+key,async t=>{
  backend(t,[{content:JSON.stringify({field,relation:ratioFor(key)})}]);
  const result=await invoke();
  assert.equal(result.proposal.relation.measureKey,key);
 });
}
for(const [name,item] of [
 ['triangle absent side',{field:{shape:'triangle',points:corners.slice(0,3)},relation:ratioFor('sideCD')}],
 ['rect radius',{field:{shape:'rect'},relation:ratioFor('radius')}],
 ['two possible circles',{fields:[circle,circle],relation:ratioFor('radius')}],
 ['bad explicit region',{fields:[circle,{shape:'plane'}],relation:ratioFor('radius',{fieldIndex:1})}],
 ['positive electron',{particle:{preset:'electron',chargeSign:'positive'}}],
 ['wrong electron mass',{particle:{preset:'electron',m:1.67e-27}}],
 ['neutral alpha',{particle:{preset:'alpha',q:0}}],
 ['negative proton',{particle:{preset:'proton',q:-1.6e-19}}],
 ['missing entry angle',{field:circle,particle:{preset:'proton',anchor:{kind:'circleBoundaryPoint'}}}],
 ['clear and set anchor',{field:circle,particle:{clearAnchor:true,anchor:{kind:'circleBoundaryPoint',positionAngle:40}}}],
 ['clear and set ratio',{field:circle,relation:ratioFor('radius'),clearRelation:true}]
]){
 test('handler refuses '+name,async t=>{
  backend(t,[{content:JSON.stringify(item)}]);
  const result=await invoke();
  assert.equal(result.code,'SCENE_INVALID');
  assert.equal(result.status,422);
 });
}
test('handler binds original indices past placeholders and resolves local IDs',async t=>{
 const inputs=[{fieldIndex:1},{fieldId:'A'}].map(ref=>({
  fields:[{action:'none'},{...circle,id:'A'},{...circle,id:'B'}],
  particle:{preset:'proton',id:'p'},relation:ratioFor('radius',{...ref,particleId:'p'})
 }));
 backend(t,inputs.map(item=>({content:JSON.stringify(item)})));
 for(const item of inputs)assert.equal((await invoke()).proposal.relation.fieldIndex,0);
});
test('handler rejects ambiguous existing particles and stale update targets',async t=>{
 const current={fields:[{...circle,id:'one'}],particles:[{id:'a'},{id:'b'}]};
 backend(t,[{relation:ratioFor('radius')},{particle:{targetId:'gone',v:300}}].map(value=>({content:JSON.stringify(value)})));
 for(let i=0;i<2;i++)assert.equal((await invoke('POST',origin,{action:'parse',text:'test',current})).status,422);
});
test('incomplete optional marker warns without discarding its valid siblings',async t=>{
 const good={label:'Q',positionAngle:75};
 backend(t,[{content:JSON.stringify({field:{...circle,markers:[good,{label:'P',positionAngle:null}]}})}]);
 const {proposal}=await invoke();
 assert.deepEqual(proposal.field.markers,[good]);
 assert.match(proposal.warnings.join(' '),/标注/);
});
test('explicit values override contradictory adjustment instructions',async t=>{
 const cases=[[.05,12345,'speed','none'],[null,12345,'speed','field'],[.05,null,'field','speed']];
 backend(t,cases.map(([B,v,adjust])=>({content:JSON.stringify({
  field:{...circle,B},particle:{preset:'proton',v},relation:ratioFor('radius',{adjust})
 })})));
 for(const [,,,expected] of cases)assert.equal((await invoke()).proposal.relation.adjust,expected);
});
test('release resources and branch checks cover the updated application',()=>{
 const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
 assert.match(read('.github/workflows/test.yml'),/branches:.*"fix\/\*\*"/);
 assert.match(read('src/app.js'),/constraints\.js\?v=1\.10\.2/);
 assert.match(read('index.html'),/accept="image\/png,image\/jpeg,image\/webp"/);
});
test('corner center is retained and incompatible centers are refused',async t=>{
 const field={shape:'arcCorner',arc:{cx:.02,cy:.03,startAngle:0,endAngle:90}};
 backend(t,[field,{...field,x:.04}].map(f=>({content:JSON.stringify({field:f})})));
 const {proposal}=await invoke();
 assert.equal(proposal.field.x,.02);
 assert.equal(proposal.field.y,.03);
 assert.equal((await invoke()).status,422);
});
test('client refuses a plan missing a runtime target slot',async t=>{
 const proposal=sanitizeProposal({field:circle});
 proposal.plan={intent:'edit',key:'0'.repeat(64),fieldIds:[],particleId:null};
 browser(t,async()=>Response.json({ok:true,proposal}));
 await assert.rejects(apiRequest({action:'parse',text:'circle'}),{code:'SCENE_INVALID'});
});

// PREVIEW-09: actual handler and image decoder, controlled upstream transport only.
const staircase=readFileSync(new URL('./fixtures/preview-09/offline.json',import.meta.url),'utf8');
function metered(finish_reason,content=scene,tokens=8192,reasoning=8100){
 return {raw:JSON.stringify({
  choices:[{finish_reason,message:{content,reasoning_content:'private reasoning'}}],
  usage:{completion_tokens:tokens,completion_tokens_details:{reasoning_tokens:reasoning}}
 })};
}

test('PREVIEW-09 complete stop at the token cap is validated and returned once',async t=>{
 const calls=backend(t,[metered('stop',staircase,8192,7900)]);
 const {status,proposal}=await invoke();
 assert.equal(status,200);
 assert.equal(proposal.fields.length,2);
 assert.equal(proposal.particle.v,null);
 assert.equal(calls.length,1);
});

test('PREVIEW-09 length at cap discards even valid JSON, logs counters only and retries compactly',async t=>{
 const logs=[];
 const calls=backend(t,[metered('length'),metered('stop',staircase,280,80)],logs);
 const payload={...imageBody('png',await fixture('png',1315,322)),text:'test context',current:{fields:[{id:'target',shape:'circle'}]}};
 const {status,proposal}=await invoke('POST',origin,payload);
 assert.equal(status,200);
 assert.equal(calls.length,2);
 const [first,retry]=calls.map(c=>c.body);
 assert.equal(first.reasoning_effort,'low');
 assert.equal(retry.reasoning_effort,'low');
 assert.equal(retry.model,first.model);
 assert.deepEqual(retry.thinking,first.thinking);
 assert.equal(retry.max_tokens,8192);
 assert.equal(retry.response_format.type,'json_object');
 const [a,b]=[first,retry].map(req=>req.messages[1].content);
 assert.ok(b[0].text.length<a[0].text.length);
 assert.ok(b[0].text.endsWith(payload.text));
 assert.ok(b[0].text.includes('"id":"target"'));
 assert.equal(b.length,2);
 assert.ok(b[1].image_url.url===payload.imageData);
 assert.equal(b[1].image_url.detail,'original');
 assert.deepEqual(proposal.fields.map(f=>[f.shape,f.direction,f.B]),[['halfplane','out',null],['rect','out',null]]);
 const rect=proposal.fields[1];
 assert.deepEqual([rect.x,rect.y,rect.w,rect.h],[.04,-.02,.04,.02]);
 assert.equal(proposal.particle.chargeSign,'positive');
 assert.equal(proposal.particle.angle,90);
 assert.equal(proposal.particle.v,null);
 assert.equal(proposal.relation,null);
 const completions=logs.filter(x=>x.event==='assistant.completion');
 assert.deepEqual(completions.map(x=>[x.attempt,x.max_tokens,x.finish_reason,x.completion_tokens,x.reasoning_tokens]),
  [[1,8192,'length',8192,8100],[2,8192,'stop',280,80]]);
 assert.ok(!/private reasoning|test context|base64/.test(JSON.stringify(logs)));
});

test('PREVIEW-09 second length is terminal even with unusable usage and valid-looking content',async t=>{
 const logs=[];
 const calls=backend(t,[{finish:'length',content:'{"fields":['},metered('length',scene,'private')],logs);
 const result=await invoke();
 assert.equal(result.status,502);
 assert.equal(result.code,'OUTPUT_TRUNCATED');
 assert.equal(result.proposal,undefined);
 assert.equal(calls.length,2);
 assert.equal(logs.find(l=>l.attempt===2 && l.finish_reason==='length').completion_tokens,null);
 assert.equal(logs.at(-1).retry_decision,'retry_truncated');
});

test('PREVIEW-09 remaining 14999ms of model time cannot start a compact retry',async t=>{
 const calls=backend(t,[{...metered('length',scene,7200,7000),bodyMs:28000}]);
 assert.equal((await afterPreparation(t,8001)).code,'OUTPUT_TRUNCATED');
 assert.equal(calls.length,1);
});

test('PREVIEW-09 compact retry at exactly 15s of model time remaining is aborted at the shared deadline',async t=>{
 const calls=backend(t,[{finish:'length',bodyMs:28000},{stallBody:15000}]);
 const result=await afterPreparation(t,8000);
 assert.equal(result.code,'UPSTREAM_TIMEOUT');
 assert.equal(result.status,504);
 assert.equal(calls.length,2);
 assert.equal(calls[1].signal.aborted,true);
 assert.equal(Date.now(),51001);
});

for(const [name,steps,code,status=502] of [
 ['interrupted response stream',[{brokenBody:true}],'UPSTREAM_BODY_INCOMPLETE'],
 ['cut outer JSON after a length marker',[{raw:completion(scene,'length').slice(0,-3)}],'UPSTREAM_INVALID_JSON'],
 ['non-array choices with a length marker',[{raw:'{"choices":{"0":{"finish_reason":"length"}}}'}],'MODEL_INVALID_RESPONSE'],
 ['broken inner JSON at cap without length',[metered('stop','{"field":'),{content:'bad'}],'MODEL_INVALID_JSON'],
 ['duplicate field on compact retry',[{finish:'length'},{content:'{"field":{},"field":{"shape":"plane"}}'}],'MODEL_DUPLICATE_KEY'],
 ['invalid schema on compact retry',[{finish:'length'},{content:'{"field":{"shape":"circle","r":-1}}'}],'MODEL_SCHEMA_INVALID'],
 ['conflicting physics on compact retry',[{finish:'length'},{content:'{"particle":{"preset":"electron","chargeSign":"positive"}}'}],'SCENE_INVALID',422]
]){
 test('PREVIEW-09 rejects '+name,async t=>{
  const calls=backend(t,steps);
  const result=await invoke();
  assert.equal(result.status,status);
  assert.equal(result.code,code);
  assert.equal(result.proposal,undefined);
  assert.equal(calls.length,steps.length);
 });
}

if(process.env.PREVIEW09_IMAGE){
 test('PREVIEW-09 original file decoding and forwarding only (offline model stub)',async t=>{
  const bytes=readFileSync(process.env.PREVIEW09_IMAGE);
  const {width,height,format}=await sharp(bytes).metadata();
  assert.deepEqual([width,height],[1315,322]);
  const payload=imageBody(format,bytes);
  const calls=backend(t,[{finish:'length'},{content:staircase}]);
  assert.equal((await invoke('POST',origin,payload)).status,200);
  assert.equal(calls.length,2);
  for(const {body} of calls)assert.ok(body.messages[1].content[1].image_url.url===payload.imageData);
 });
}

// Reproduce the counters from the two high-effort Preview incidents. Elapsed
// times below are controlled inputs, not measurements of the historical calls.
const reasoningOnly=metered('length','',8192,8192);
const decisions=logs=>logs.filter(x=>x.event==='assistant.retry_decision').map(x=>x.retry_decision);

test('PREVIEW-09B high-effort incident replay: all 8192 tokens spent on reasoning, low compact retry succeeds',async t=>{
 const logs=[];
 const calls=backend(t,[
  {...reasoningOnly,headersMs:25000,bodyMs:3000},
  {...metered('stop',staircase,364,96),headersMs:12000,bodyMs:500}
 ],logs);
 const result=await afterPreparation(t,4000);
 assert.equal(result.status,200);
 assert.equal(result.proposal.fields.length,2);
 assert.equal(result.proposal.particle.v,null);
 assert.deepEqual(calls.map(c=>[c.body.reasoning_effort,c.body.max_tokens]),[['low',8192],['low',8192]]);
 const [first,retry]=logs.filter(x=>x.event==='assistant.completion');
 assert.equal(first.finish_reason,'length');
 assert.equal(first.completion_tokens,8192);
 assert.equal(first.reasoning_tokens,8192);
 assert.equal(first.attempt_started_at,4001);
 assert.equal(first.attempt_elapsed_ms,28000);
 assert.equal(first.request_elapsed_ms,32000);
 assert.equal(first.response_body_elapsed_ms,3000);
 assert.equal(first.remaining_ms,20000);
 assert.equal(first.model_remaining_ms,19000);
 assert.equal(retry.retry_trigger,'OUTPUT_TRUNCATED');
 assert.equal(retry.attempt,2);
 assert.equal(retry.retry_elapsed_ms,12500);
 assert.equal(retry.response_body_elapsed_ms,500);
 assert.equal(retry.request_elapsed_ms,44500);
 assert.equal(retry.completion_tokens,364);
 assert.equal(retry.reasoning_tokens,96);
 assert.equal(retry.finish_reason,'stop');
 assert.deepEqual(decisions(logs),['retry_started','retry_completed']);
 assert.match(first.request_id,/^[0-9a-f-]{36}$/);
 assert.ok(logs.every(x=>x.request_id===first.request_id && x.request_started_at===1 && x.reasoning_effort==='low'));
});

test('PREVIEW-09B length with 14999ms left logs insufficient_budget without a second fetch',async t=>{
 const logs=[];
 const calls=backend(t,[{...reasoningOnly,bodyMs:28000}],logs);
 const result=await afterPreparation(t,8001);
 assert.equal(result.code,'OUTPUT_TRUNCATED');
 assert.equal(result.proposal,undefined);
 assert.equal(calls.length,1);
 assert.deepEqual(decisions(logs),['insufficient_budget']);
 assert.equal(logs.at(-1).model_remaining_ms,14999);
 assert.equal(logs.at(-1).retry_skip_reason,'insufficient_budget');
 assert.equal(logs.at(-1).error_code,'OUTPUT_TRUNCATED');
});

for(const [name,step,bodyMs] of [
 ['headers',{stallHeaders:29000},null],
 ['body',{headersMs:2000,stallBody:27000},27000]
]){
 test('PREVIEW-09B timeout waiting for '+name+' frees the first attempt and leaves 18s to recover',async t=>{
  const logs=[];
  const calls=backend(t,[step,{bodyMs:17999}],logs);
  const result=await afterPreparation(t,4000);
  assert.equal(result.status,200);
  assert.equal(result.proposal.field.r,.02);
  assert.equal(calls.length,2);
  assert.ok(calls[0].signal.aborted && !calls[1].signal.aborted);
  assert.equal(calls[1].body.response_format.type,'json_object');
  assert.ok(calls[1].body.messages[1].content[0].text.length<calls[0].body.messages[1].content[0].text.length);
  assert.deepEqual(decisions(logs),['retry_started','retry_completed']);
  const failed=logs.find(x=>x.event==='assistant.attempt_failed');
  assert.equal(failed.error_code,'UPSTREAM_TIMEOUT');
  assert.equal(failed.response_body_elapsed_ms,bodyMs);
  assert.equal(failed.attempt_elapsed_ms,29000);
  assert.equal(failed.model_remaining_ms,18000);
  assert.equal(logs.at(-1).retry_trigger,'UPSTREAM_TIMEOUT');
  assert.equal(logs.at(-1).request_elapsed_ms,50999);
 });
}

test('PREVIEW-09B stalled retry body logs retry_timed_out without a second completion',async t=>{
 const logs=[];
 const calls=backend(t,[{...reasoningOnly,bodyMs:27000},{headersMs:3000,stallBody:17000}],logs);
 const result=await afterPreparation(t,4000);
 assert.equal(result.status,504);
 assert.equal(result.code,'UPSTREAM_TIMEOUT');
 assert.equal(result.proposal,undefined);
 assert.equal(calls.length,2);
 assert.ok(calls[1].signal.aborted);
 assert.equal(logs.filter(x=>x.event==='assistant.completion').length,1);
 assert.deepEqual(decisions(logs),['retry_started','retry_timed_out']);
 const end=logs.at(-1);
 assert.equal(end.request_elapsed_ms,51000);
 assert.equal(end.response_body_elapsed_ms,17000);
 assert.equal(end.retry_elapsed_ms,20000);
 assert.equal(end.remaining_ms,1000);
 assert.equal(end.model_remaining_ms,0);
 assert.equal(end.finish_reason,null);
 assert.equal(end.completion_tokens,null);
});

test('PREVIEW-09B second reasoning-only length logs retry_truncated and never supplies a proposal',async t=>{
 const logs=[];
 const calls=backend(t,[reasoningOnly,{...reasoningOnly,bodyMs:3000}],logs);
 const result=await invoke();
 assert.equal(result.code,'OUTPUT_TRUNCATED');
 assert.equal(result.proposal,undefined);
 assert.equal(calls.length,2);
 assert.deepEqual(decisions(logs),['retry_started','retry_truncated']);
 assert.equal(logs.at(-1).reasoning_tokens,8192);
 assert.equal(logs.at(-1).retry_elapsed_ms,3000);
});

test('PREVIEW-09B timeout after delayed preparation cannot spend the validation reserve',async t=>{
 const logs=[];
 const calls=backend(t,[{stallHeaders:29000}],logs);
 const result=await afterPreparation(t,7001);
 assert.equal(result.code,'UPSTREAM_TIMEOUT');
 assert.equal(result.status,504);
 assert.equal(calls.length,1);
 assert.deepEqual(decisions(logs),['insufficient_budget']);
 assert.equal(logs.at(-1).retry_skip_reason,'insufficient_budget');
});

test('PREVIEW-09B disconnected caller never incurs a retry',async t=>{
 const logs=[];
 const calls=backend(t,[reasoningOnly],logs);
 const result=await invoke('POST',origin,undefined,{aborted:true});
 assert.equal(result.code,'OUTPUT_TRUNCATED');
 assert.equal(calls.length,1);
 assert.deepEqual(decisions(logs),['client_disconnected']);
});

test('PREVIEW-09B compact retry is not completed until physical validation succeeds',async t=>{
 const logs=[];
 const calls=backend(t,[{status:408},{content:'{"particle":{"preset":"electron","chargeSign":"positive"}}'}],logs);
 const result=await invoke();
 assert.equal(result.status,422);
 assert.equal(result.code,'SCENE_INVALID');
 assert.equal(result.proposal,undefined);
 assert.equal(calls.length,2);
 assert.deepEqual(decisions(logs),['retry_started','retry_failed']);
 assert.equal(logs.at(-1).error_code,'SCENE_INVALID');
});

test('PREVIEW-09B diagnostics isolate requests and discard untrusted strings and credentials',async t=>{
 const logs=[];
 const invalid=metered('private-reason','private-output','private-count','private-count');
 backend(t,[invalid,invalid],logs);
 const payload={...imageBody('png',await fixture('png')),text:'private-question',request_id:'private-id'};
 for(let i=0;i<2;i++)assert.equal((await invoke('POST',origin,payload)).code,'MODEL_INVALID_RESPONSE');
 assert.equal(new Set(logs.map(x=>x.request_id)).size,2);
 assert.ok(!/private|base64|test-only|Bearer/i.test(JSON.stringify(logs)));
 assert.ok(logs.filter(x=>x.event==='assistant.completion').every(x=>x.finish_reason==='other'&&x.completion_tokens===null&&x.reasoning_tokens===null));
});

for(const [name,steps,expected] of [
 ['two timeouts',[{stallHeaders:29000},{stallBody:22000}],'UPSTREAM_TIMEOUT'],
 ['two truncations',[{...reasoningOnly,bodyMs:28000},{...reasoningOnly,bodyMs:22999}],'OUTPUT_TRUNCATED']
]){
 test('PREVIEW-09B real client preserves the handler code after '+name+' with upload and return latency',async t=>{
  replace(t,globalThis,'window',{location:{hostname:'charged-particle-preview.vercel.app'}});
  const logs=[];
  const calls=backend(t,steps,logs,async(payload,signal)=>{
   t.mock.timers.tick(1000);
   const {status,code,message,proposal}=await invoke('POST',origin,payload);
   assert.equal(code,expected);
   assert.equal(proposal,undefined);
   t.mock.timers.tick(7500);
   signal.throwIfAborted();
   return Response.json({code,message},{status});
  });
  const payload=imageBody('png',await fixture('png'));
  await assert.rejects(apiRequest(payload),{code:expected});
  assert.equal(calls.length,2);
  assert.ok(Date.now()-1<clientBudget(payload));
  assert.equal(logs.at(-1).error_code,expected);
 });
}
