import test from 'node:test';
import assert from 'node:assert/strict';
import {parseJson,sanitizeProposal,buildPrompt,buildCompletionRequest,extractCompletion,isAllowedOrigin,isAllowedRequestOrigin,normalizeImageDataUrl,stageRequestOptions,parseStageCompletion} from '../api/assistant.js';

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


test('uses a fast evidence pass and a bounded low-reasoning scene pass',()=>{
 const evidence=stageRequestOptions('evidence'),scene=stageRequestOptions('scene');
 assert.deepEqual(evidence,{thinkingType:'disabled',reasoningEffort:null,maxTokens:4096,includeImage:true,timeoutMs:20000});
 assert.deepEqual(scene,{thinkingType:'enabled',reasoningEffort:'low',maxTokens:8192,includeImage:false,timeoutMs:22000});
 const evidenceRequest=buildCompletionRequest({model:'deepseek-flash',content:'识别题图',...evidence});
 assert.deepEqual(evidenceRequest.thinking,{type:'disabled'});
 assert.equal(evidenceRequest.reasoning_effort,undefined);
 assert.equal(evidenceRequest.max_tokens,4096);
 assert.deepEqual(evidenceRequest.response_format,{type:'json_object'});
 const sceneRequest=buildCompletionRequest({model:'deepseek-flash',content:'根据证据建立物理场景',...scene});
 assert.deepEqual(sceneRequest.thinking,{type:'enabled'});
 assert.equal(sceneRequest.reasoning_effort,'low');
 assert.equal(sceneRequest.max_tokens,8192);
 assert.equal(sceneRequest.response_format.type,'json_object');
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


test('CORS allows only the official site and this Vercel team deployment hosts',()=>{
 assert.equal(isAllowedOrigin('https://nnnnailongggg.github.io'),true);
 assert.equal(isAllowedOrigin('https://charged-particle-lab.vercel.app'),true);
 assert.equal(isAllowedOrigin('https://charged-particle-3jtqntzn9-3385084461-5353.vercel.app'),true);
 assert.equal(isAllowedOrigin('https://charged-particle-lab-git-ai-recognition-rebuild-2026-12-09-3385084461-5353.vercel.app'),true);
 assert.equal(isAllowedOrigin('https://evil-charged-particle-3jtqntzn9-3385084461-5353.vercel.app'),false);
 assert.equal(isAllowedOrigin('https://charged-particle-3jtqntzn9-evil.vercel.app'),false);
 assert.equal(isAllowedOrigin('http://charged-particle-3jtqntzn9-3385084461-5353.vercel.app'),false);
 assert.equal(isAllowedOrigin('https://charged-particle-3jtqntzn9-3385084461-5353.vercel.app:444'),false);
});


test('does not retry truncated stage output, preventing a second long model call and Vercel 504',()=>{
 assert.throws(()=>parseStageCompletion({text:'{"fields":[',finishReason:'length'},'scene'),/输出达到长度上限/);
 assert.throws(()=>parseStageCompletion({text:'',finishReason:'stop'},'evidence'),/没有返回有效内容/);
 assert.deepEqual(parseStageCompletion({text:'{"ok":true}',finishReason:'stop'},'scene'),{ok:true});
});


test('uses low rather than medium reasoning effort for the scene stage because DeepSeek maps medium to high',()=>{
 const request=buildCompletionRequest({model:'deepseek-flash',content:'场景',...stageRequestOptions('scene')});
 assert.equal(request.reasoning_effort,'low');
});

test('same-origin health GET may omit Origin but POST still requires an allowed origin',()=>{
 assert.equal(isAllowedRequestOrigin(undefined,'GET'),true);
 assert.equal(isAllowedRequestOrigin(undefined,'POST'),false);
 assert.equal(isAllowedRequestOrigin('https://charged-particle-abc-3385084461-5353.vercel.app','POST'),true);
 assert.equal(isAllowedRequestOrigin('https://evil.example','GET'),false);
});

test('normalizes base64 image data and detects the real image MIME from file bytes',()=>{
 const png='iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGklEQVR42mP8//8/AymAiYFEMKphVMPQ0QAAVW0DHfeH1GIAAAAASUVORK5CYII=';
 assert.equal(normalizeImageDataUrl('data:image/png;base64,'+png),'data:image/png;base64,'+png);
 assert.equal(normalizeImageDataUrl('data:image/jpeg;base64,'+png),'data:image/png;base64,'+png);
 assert.throws(()=>normalizeImageDataUrl('data:image/png;base64,%%%'),/格式无效/);
});
