import test from 'node:test';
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
 assert.equal(request.reasoning_effort,'high');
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
async function invoke(method='POST',requestOrigin=origin,body={action:'parse',text:'圆形磁场'}){
 const headers={};
 const res={setHeader(k,v){headers[k]=v;},end(data){this.data=data?JSON.parse(data):null;}};
 await handler({method,headers:{origin:requestOrigin},socket:{remoteAddress:String(++nextIP)},body},res);
 return {status:res.statusCode,headers,...res.data};
}

// Exercise the real handler, including JSON mode, retry, sanitization and error mapping.
// Replace the transport only. A pending fetch/body is released solely by the abort event.
function backend(t,steps){
 replace(t,process,'env',{...process.env,AI_ASSISTANT_ENABLED:'true',DEEPSEEK_API_KEY:'test-only'});
 t.mock.timers.enable({apis:['Date','setTimeout'],now:1});
 const calls=[];
 t.mock.method(globalThis,'fetch',async (url,{body,signal})=>{
  const step=steps[calls.length];
  calls.push({url,body:typeof body==='string'?JSON.parse(body):body,signal});
  const stall=ms=>new Promise((resolve,reject)=>{
   signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
   t.mock.timers.tick(ms);
  });
  if(step.stallHeaders)return stall(step.stallHeaders);
  if(step.network)throw new TypeError('connection lost');
  t.mock.timers.tick(step.headersMs||0);
  return {ok:!step.status,status:step.status||200,async text(){
   if(step.stallBody)return stall(step.stallBody);
   t.mock.timers.tick(step.bodyMs||0);
   return step.raw??completion(step.content,step.finish);
  }};
 });
 return calls;
}

test('Vercel function allows 60s and a stalled fetch is aborted at 46s',async t=>{
 const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url)));
 assert.equal(config.functions['api/assistant.js'].maxDuration,60);
 const calls=backend(t,[{stallHeaders:46000}]);
 const result=await invoke();
 assert.equal(result.status,504);
 assert.equal(result.code,'UPSTREAM_TIMEOUT');
 assert.equal(calls.length,1);
 assert.equal(calls[0].signal.aborted,true);
});

test('server abort remains armed while reading the body after successful headers',async t=>{
 const calls=backend(t,[{headersMs:1000,stallBody:45000}]);
 assert.equal((await invoke()).code,'UPSTREAM_TIMEOUT');
 assert.equal(calls[0].signal.aborted,true);
});

test('retry shares the original 52s deadline including both bodies',async t=>{
 const calls=backend(t,[{headersMs:10000,bodyMs:30000,content:''},{headersMs:3000,stallBody:9000}]);
 const result=await invoke();
 assert.equal(result.code,'UPSTREAM_TIMEOUT');
 assert.equal(calls.length,2);
 assert.equal(calls[0].signal.aborted,false);
 assert.equal(calls[1].signal.aborted,true);
 assert.equal(Date.now(),52001);
});

test('less than 8s remaining skips retry and preserves the original error',async t=>{
 const calls=backend(t,[{bodyMs:44001,content:'bad'}]);
 assert.equal((await invoke()).code,'MODEL_INVALID_JSON');
 assert.equal(calls.length,1);
});

test('retry succeeds within budget with same model, image and no JSON mode',async t=>{
 const calls=backend(t,[{bodyMs:44000,content:' '},{bodyMs:7999}]);
 const imageData='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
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
 ['length despite complete object',{finish:'length'},'MODEL_OUTPUT_TRUNCATED'],
 ['length with partial JSON',{content:'{"field":',finish:'length'},'MODEL_OUTPUT_TRUNCATED'],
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
 backend(t,[{content:'bad'},{finish:'length'}]);
 assert.equal((await invoke()).code,'MODEL_OUTPUT_TRUNCATED');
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
 const wav=Buffer.alloc(48);
 wav.write('RIFF');wav.write('WAVE',8);
 wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt16LE(16,34);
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
  t.mock.timers.tick(55000);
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
