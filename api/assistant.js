import {createHash,randomUUID} from 'node:crypto';
import {getFieldReferenceMeasure} from '../src/constraints.js';
import {makeField} from '../src/physics.js';
import sharp from 'sharp';
import {matchesContainer} from '../src/image-container.js';
import {isMeasureKey, isRecord, validStructure, validProposal, normalizeModelOutput, conflictingActions, consistentParticle, protectedAdjustment} from '../src/ai-contract.js';

// vercel.json allows 60 s. Reserve 8 s for platform overhead and sending the response.
const REQUEST_MS = 52000;
// Within 52 s: allow 4 s for preparation, 29 s for attempt 1, ~18 s for
// a retry, and 1 s for validation/serialization. Charge actual preparation time.
const FINALIZE_MS = 1000;
const ATTEMPT_MS = 29000;
const MIN_RETRY_MS = 15000;
const REASONING_EFFORT = 'low';
const RETRYABLE = new Set(['MODEL_EMPTY_OUTPUT','MODEL_INVALID_JSON','OUTPUT_TRUNCATED','UPSTREAM_TIMEOUT']);
const MAX_OUTPUT_TOKENS = 8192;
const COMPLETION_URL = 'https://api.deepseek.com/chat/completions';
class AssistantError extends Error {
 constructor(code,message,status=502) {
  super(message);
  this.code=code;
  this.status=status;
 }
}
function timeoutError(){
 return new AssistantError('UPSTREAM_TIMEOUT','AI 处理超时，请稍后重试或裁剪题图。',504);
}
const ALLOWED_ORIGINS = new Set(['https://nnnnailongggg.github.io','https://charged-particle-lab.vercel.app','http://localhost:4173','http://127.0.0.1:4173']);
const rateBuckets = new Map();
const SHAPES = new Set(['plane','halfplane','strip','rect','circle','triangle','polygon','arcCorner']);
const PRESETS = new Set(['proton','electron','alpha','neutron','custom']);
const SYSTEM_MESSAGE={role:'system',content:'你是严谨的高中物理实验参数提取引擎。一道题可以包含多个相邻或分区磁场，必须逐区识别，不能默认只有一个磁场区域。必须严格区分题干已知条件、示意图信息和选择题选项中的待验证假设；选项中的若/如果/当等条件绝不能当作题干已知条件。先认真分析题干和示意图，再只返回符合指定结构的 JSON；不输出推理文本，不编造缺失条件。'};
function json(res,status,payload){res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(payload));}
function cors(req,res){
 const origin=req.headers.origin;
 if(!origin)return req.method==='GET';
 const deployment=[process.env.VERCEL_URL,process.env.VERCEL_BRANCH_URL]
  .some(host=>host && origin==='https://'+host);
 if(!deployment&&!ALLOWED_ORIGINS.has(origin))return false;
 res.setHeader('Access-Control-Allow-Origin',origin);
 res.setHeader('Vary','Origin');
 res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
 res.setHeader('Access-Control-Allow-Headers','Content-Type');
 res.setHeader('Access-Control-Max-Age','600');
 return true;
}
function readBody(req){if(req.body&&typeof req.body==='object'&&!Buffer.isBuffer(req.body))return req.body;if(Buffer.isBuffer(req.body))return JSON.parse(req.body.toString('utf8'));if(typeof req.body==='string')return JSON.parse(req.body);return {};}
function allowRate(req){const now=Date.now(),ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'unknown').split(',')[0].trim();const bucket=rateBuckets.get(ip)||{start:now,count:0};if(now-bucket.start>600000){bucket.start=now;bucket.count=0;}bucket.count+=1;rateBuckets.set(ip,bucket);if(rateBuckets.size>5000){for(const [key,value] of rateBuckets){if(now-value.start>1200000)rateBuckets.delete(key);}}return bucket.count<=12;}
function numberOrNull(value,min,max){if(value===null||value===undefined||value==='')return null;const n=Number(value);return Number.isFinite(n)&&n>=min&&n<=max?n:null;}
function textList(value,max=5){return Array.isArray(value)?value.slice(0,max).map(v=>String(v).slice(0,240)):[];}
export function sanitizeProposal(raw){
 if(!raw||typeof raw!=='object')throw new Error('模型没有返回有效的参数对象');
 const conflict=()=>new AssistantError('SCENE_INVALID','物理参数有冲突，请核对磁场、粒子和边界。',422);
 const field=raw.field&&typeof raw.field==='object'?raw.field:{},particle=raw.particle&&typeof raw.particle==='object'?raw.particle:{};
 const action=v=>{
  const value=String(v??'').trim().toLowerCase();
  if(['update','modify','change','edit','修改','更新'].includes(value))return 'update';
  if(['add','create','new','新增','添加'].includes(value))return 'add';
  return 'none';
 };
 const shapeAliases=new Map([
  ['rectangle','rect'],['rectangular','rect'],['square','rect'],['矩形','rect'],['长方形','rect'],['正方形','rect'],
  ['circular','circle'],['圆形','circle'],['圆形区域','circle'],
  ['infinite','plane'],['uniform','plane'],['uniformplane','plane'],['匀强磁场','plane'],['无限大磁场','plane'],
  ['half-plane','halfplane'],['half_plane','halfplane'],['半平面','halfplane'],['半无限平面','halfplane'],
  ['band','strip'],['条带','strip'],['带状磁场','strip'],
  ['三角形','triangle'],['多边形','polygon'],['复合区域','polygon'],['sector','polygon'],['扇形','polygon'],
  ['arccorner','arcCorner'],['quarterarc','arcCorner'],['quarter-arc','arcCorner'],['quartercircleoutside','arcCorner'],
  ['四分之一圆弧外侧区域','arcCorner'],['直角边界加四分之一圆弧','arcCorner'],['圆弧外侧拐角区域','arcCorner']
 ]);
 const shapeText=String(field.shape??'').trim(),shapeKey=shapeText.toLowerCase();
 const requestedShape=SHAPES.has(shapeKey)?shapeKey:(shapeAliases.get(shapeKey)||null);
 const shapeAdjusted=!!shapeText&&!!requestedShape&&shapeText!==requestedShape;
 const arcRaw=field.arc&&typeof field.arc==='object'?field.arc:null;
 const hasArcGeometry=!!arcRaw&&['cx','cy','startAngle','endAngle'].some(key=>arcRaw[key]!==null&&arcRaw[key]!==undefined);
 const shape=requestedShape==='arcCorner'?'arcCorner':(hasArcGeometry?'polygon':requestedShape);
 const arc=shape==='arcCorner'?null:(hasArcGeometry?{
  cx:numberOrNull(arcRaw.cx,-100,100),cy:numberOrNull(arcRaw.cy,-100,100),
  startAngle:numberOrNull(arcRaw.startAngle,-3600,3600),endAngle:numberOrNull(arcRaw.endAngle,-3600,3600),
  clockwise:arcRaw.clockwise===true,closure:arcRaw.closure==='segment'?'segment':'sector'
 }:null);
 const quadrant=['NE','NW','SW','SE'].includes(field.quadrant)?field.quadrant:null;
 const rawPoints=Array.isArray(field.points)&&field.points.length<=90?field.points:null;
 const points=rawPoints&&rawPoints.length>=3&&rawPoints.every(p=>numberOrNull(p&&p.x,-100,100)!==null&&numberOrNull(p&&p.y,-100,100)!==null)?rawPoints.map(p=>({x:numberOrNull(p.x,-100,100),y:numberOrNull(p.y,-100,100)})):null;
 const invalidPolygon=(shape==='polygon'&&!points&&!arc)||(shape==='triangle'&&!points);
 const cleanShape=invalidPolygon?null:shape;
 const directionAliases=new Map([['into_page','in'],['inward','in'],['垂直纸面向里','in'],['向里','in'],['⊗','in'],['×','in'],['out_of_page','out'],['outward','out'],['垂直纸面向外','out'],['向外','out'],['⊙','out'],['·','out']]);
 const directionText=String(field.direction??'').trim().toLowerCase();
 const direction=['in','out'].includes(directionText)?directionText:(directionAliases.get(directionText)||null);
 if(directionText&&!direction)throw conflict();
 if((hasArcGeometry&&shapeText&&!requestedShape)||(arcRaw&&rawPoints?.length)||(hasArcGeometry&&requestedShape&&!['arcCorner','polygon','rect'].includes(requestedShape)))throw conflict();
 if(requestedShape && rawPoints?.length && !['triangle','polygon'].includes(shape))throw conflict();
 if(field.quadrant!=null&&field.quadrant!==quadrant)throw conflict();
 const fieldHasData=field.clearMarkers===true||field.markers?.length||[cleanShape,quadrant,field.B,direction,field.x,field.y,field.w,field.h,field.r,field.angle,field.width,cleanShape?points:null,arc].some(v=>v!==null&&v!==undefined);
 const presetAliases=new Map([['质子','proton'],['电子','electron'],['α','alpha'],['α粒子','alpha'],['alpha particle','alpha'],['中子','neutron'],['自定义','custom'],['带正电粒子','custom'],['带负电粒子','custom'],['正电粒子','custom'],['负电粒子','custom']]);
 const presetText=String(particle.preset??'').trim().toLowerCase();
 const preset=PRESETS.has(presetText)?presetText:(presetAliases.get(presetText)||(particle.chargeSign?'custom':null));
 const chargeAliases=new Map([['正电','positive'],['带正电','positive'],['正','positive'],['负电','negative'],['带负电','negative'],['负','negative'],['不带电','neutral'],['中性','neutral']]);
 const chargeText=String(particle.chargeSign??'').trim().toLowerCase();
 const chargeSign=['positive','negative','neutral'].includes(chargeText)?chargeText:(chargeAliases.get(chargeText)||null);
 if(chargeText&&!chargeSign)throw conflict();

 const particleHasData=particle.clearAnchor===true||[preset,particle.label,chargeSign,particle.m,particle.q,particle.x,particle.y,particle.v,particle.angle,particle.demoValues,particle.anchor].some(v=>v!==null&&v!==undefined&&v!==false);
 const fieldAction=invalidPolygon||field.action==='none'?'none':(action(field.action)==='none'&&fieldHasData?'update':action(field.action));
 const particleAction=particle.action==='none'?'none':action(particle.action)==='none'&&particleHasData?'update':action(particle.action);
 const rawMarkers=(!shape||shape==='circle')&&Array.isArray(field.markers)?field.markers.slice(0,12):[];
 const markers=rawMarkers.map(marker=>({label:typeof marker?.label==='string'?marker.label.trim().slice(0,8):'',positionAngle:numberOrNull(marker?.positionAngle,-3600,3600)})).filter(marker=>marker.label&&marker.positionAngle!==null);
 const cleanField={action:fieldAction,shape:cleanShape,B:numberOrNull(field.B,0,100),direction,x:numberOrNull(field.x,-100,100),y:numberOrNull(field.y,-100,100),w:numberOrNull(field.w,.0001,100),h:numberOrNull(field.h,.0001,100),r:numberOrNull(field.r,.0001,100),angle:numberOrNull(field.angle,-3600,3600),width:numberOrNull(field.width,.0001,100),points:cleanShape==='polygon'||cleanShape==='triangle'?points:null,arc,markers,quadrant,name:typeof field.name==='string'?field.name.slice(0,60):null};
 const anchorRaw=particle.anchor&&typeof particle.anchor==='object'?particle.anchor:null;
 let anchor=null;
 if(shape==='arcCorner'&&anchorRaw?.kind==='arcCornerO')anchor={kind:'arcCornerO',offsetRadius:numberOrNull(anchorRaw.offsetRadius,1,10)??2};
 else if(shape==='circle'&&anchorRaw?.kind==='circleBoundaryPoint'){
  const positionAngle=numberOrNull(anchorRaw.positionAngle,-3600,3600);
  if(positionAngle!==null)anchor={kind:'circleBoundaryPoint',positionAngle};
 }
 const cleanParticle={action:particleAction,preset,label:typeof particle.label==='string'?particle.label.slice(0,50):null,chargeSign,m:numberOrNull(particle.m,1e-40,1e-12),q:numberOrNull(particle.q,-1e-12,1e-12),x:numberOrNull(particle.x,-100,100),y:numberOrNull(particle.y,-100,100),v:numberOrNull(particle.v,0,1e9),angle:numberOrNull(particle.angle,-3600,3600),demoValues:particle.demoValues===true,anchor};
 if(shape==='arcCorner' && hasArcGeometry){
  for(const [key,center] of [['x','cx'],['y','cy']]){
   if(arcRaw[center]==null)continue;
   if(cleanField[key]!=null && cleanField[key]!==arcRaw[center])throw conflict();
   cleanField[key]=arcRaw[center];
  }
 }
 if(field.clearMarkers===true)cleanField.clearMarkers=true;
 if(particle.clearAnchor===true)cleanParticle.clearAnchor=true;
 if(field.targetId!=null)cleanField.targetId=field.targetId;
 if(particle.targetId!=null)cleanParticle.targetId=particle.targetId;
 if(cleanField.action==='none')Object.keys(cleanField).forEach(k=>{if(k!=='action')cleanField[k]=null;});
 if(cleanParticle.action==='none')Object.keys(cleanParticle).forEach(k=>{if(k!=='action')cleanParticle[k]=null;});
 const warnings=textList(raw.warnings),questions=textList(raw.questions),assumptions=textList(raw.assumptions),facts=textList(raw.facts,16);
 if(shapeAdjusted)warnings.push('区域名称已自动转换为网站支持的磁场类型：'+cleanShape+'。请核对图形边界。');
 if(shapeText&&!requestedShape)warnings.push('识别到当前实验室暂不支持的磁场形状；为避免错误建模，本次不直接应用该形状。');
 if(invalidPolygon)warnings.push('未能完整识别多边形的全部顶点；为避免生成错误区域，本次暂不应用该磁场形状。');
 const relationRaw=raw.relation&&typeof raw.relation==='object'?raw.relation:null;
 let relation=null;
 if(relationRaw&&relationRaw.enabled===true&&relationRaw.type==='orbit_radius_ratio'){
  const source=String(relationRaw.source??'').trim().toLowerCase();
  if(source!=='stem')warnings.push('识别到的轨迹半径比例没有明确证明来自题干已知条件（可能来自选择题选项），为避免把待验证选项误当成已知条件，本次不自动应用该比例。');
  else{
   const measureKey=isMeasureKey(relationRaw.measureKey)?relationRaw.measureKey:null;
   const ratio=numberOrNull(relationRaw.ratio,.0001,10000);
   if(measureKey&&ratio!==null){
    relation={enabled:true,type:'orbit_radius_ratio',measureKey,ratio,adjust:['speed','field','none'].includes(relationRaw.adjust)?relationRaw.adjust:'speed'};
    for(const k of ['fieldIndex','particleIndex','fieldId','particleId']){
     if(relationRaw[k]!=null)relation[k]=relationRaw[k];
    }
   }else warnings.push('识别到轨迹半径与几何尺寸的比例关系，但参照量或比例未通过校验；请在比例关系控制面板中设置。');
  }
 }
 const confidence=numberOrNull(raw.confidence,0,1);
 const fields=Array.isArray(raw.fields)?raw.fields.slice(0,8).map((item,index)=>{
  const normalized=sanitizeProposal({field:item,particle:{action:'none'},relation:{enabled:false},facts:[],questions:[],warnings:[],assumptions:[],confidence:confidence??0.5});
  warnings.push(...normalized.warnings.map(message=>`第${index+1}个磁场区域：${message}`));
  // Only the first region can address the selected object. Later regions are distinct.
  if(index>0 && normalized.field.action==='update' && !normalized.field.targetId)normalized.field.action='add';
  return normalized.field;
 }).filter(item=>item&&item.action!=='none'&&item.shape):[];
 if(anchorRaw&&fields.length){
  const required=anchorRaw.kind==='circleBoundaryPoint'?'circle':'arcCorner';
  const matches=fields.map((f,i)=>i).filter(i=>fields[i].shape===required &&
   (anchorRaw.fieldIndex==null||anchorRaw.fieldIndex===i) &&
   (anchorRaw.fieldId==null||anchorRaw.fieldId===raw.fields[i]?.id));
  if(matches.length!==1)throw conflict();
  const fieldIndex=matches[0];
  cleanParticle.anchor=required==='circle'
   ?{kind:'circleBoundaryPoint',positionAngle:anchorRaw.positionAngle,fieldIndex}
   :{kind:'arcCornerO',offsetRadius:anchorRaw.offsetRadius??2,fieldIndex};
 }
 if(anchorRaw&&!fields.length && ((anchorRaw.fieldIndex??0)!==0||
     (anchorRaw.fieldId!=null&&anchorRaw.fieldId!==field.id)))throw conflict();
 if(anchorRaw&&!cleanParticle.anchor)throw conflict();
 if(!consistentParticle(cleanParticle))throw new AssistantError('SCENE_INVALID','粒子种类、电性、电荷量或质量冲突，请核对。',422);
 if(relation){
  const regions=fields.length?fields:cleanField.action!=='none'?[cleanField]:[];
  const rawRegions=fields.length?raw.fields:[field];
  if(regions.length){
   const candidates=regions.map((f,i)=>i).filter(i=>{
    const f=regions[i];
    return (relation.fieldIndex==null||relation.fieldIndex===i) &&
      (relation.fieldId==null||relation.fieldId===rawRegions[i].id||relation.fieldId===f.targetId) &&
      (!f.shape||getFieldReferenceMeasure(makeField(f.shape,f),relation.measureKey));
   });
   if(candidates.length!==1)throw new AssistantError('SCENE_INVALID','请核对比例对应的磁场区域及几何参照量。',422);
   if(fields.length)relation.fieldIndex=candidates[0];
   delete relation.fieldId;
  }
  if(relation.particleId!=null && cleanParticle.action!=='none'){
   if(relation.particleId!==particle.id && relation.particleId!==cleanParticle.targetId)throw conflict();
   delete relation.particleId;
  }
  relation.adjust=protectedAdjustment(relation.adjust,cleanParticle.v!=null,regions[relation.fieldIndex??0]?.B!=null);
 }
 return {clearRelation:raw.clearRelation===true,summary:typeof raw.summary==='string'?raw.summary.slice(0,400):'已完成参数提取。',field:fields.length?{action:'none'}:cleanField,fields,particle:cleanParticle,relation,facts,questions,warnings,assumptions,confidence:confidence===null?0.5:confidence};
}
// JSON.parse validates the grammar first. Walk only its validated tokens to
// catch duplicate keys (including escaped keys) before using the parsed value.
function checkKeys(source){
 const objects=[];
 for(let i=0;i<source.length;i++){
  const ch=source[i];
  if(ch==='{')objects.push(new Set());
  if(ch==='}')objects.pop();
  if(ch!=='"')continue;
  const start=i;
  while(source[++i]!=='"')if(source[i]==='\\')i++;
  let next=i+1;
  while(next<source.length && /\s/.test(source[next]))next++;
  if(source[next]!==':')continue;
  const key=JSON.parse(source.slice(start,i+1)),keys=objects.at(-1);
  if(keys.has(key))throw new AssistantError('MODEL_DUPLICATE_KEY','AI 返回了重复字段，请重新识别。');
  keys.add(key);
 }
}

function unwrapModelOutput(source){
 // Only strip recognized standalone captions. Never search for a nested object.
 let lines=source.split(/\r?\n/);
 const intro=/^(?:识别结果如下|识别结果|以下是识别结果|解析结果|结果|JSON|Here is the JSON)[：:]$/i;
 const caption=lines[0].trim();
 // Captions may include a plain-language note, but never JSON keys or punctuation.
 const note=/^(识别结果如下|识别结果|解析结果)[：:][\p{L}\p{N} ，。]{1,80}(?:\{[\p{L} ]{1,40}\}。?)?$/u;
 if(intro.test(caption)||note.test(caption))lines.shift();
 if(['识别完成','识别完成。','以上为识别结果。'].includes(lines.at(-1)?.trim()))lines.pop();
 let value=lines.join('\n').trim();
 const brace=value.indexOf('{');
 if(brace>0 && intro.test(value.slice(0,brace).trim()))value=value.slice(brace);
 const fence=String.fromCharCode(96).repeat(3);
 if(value.startsWith(fence)){
  lines=value.split('\n');
  if(![fence,fence+'json'].includes(lines.shift().trim().toLowerCase())||lines.pop()?.trim()!==fence)return '';
  value=lines.join('\n').trim();
 }
 return value;
}
export function parseJson(text){
 const source=String(text||'').trim();
 if(!source)throw new AssistantError('MODEL_EMPTY_OUTPUT','AI 返回了空内容，请重试。');
 const invalid=()=>new AssistantError('MODEL_INVALID_JSON','AI 返回内容不是有效 JSON，请重试。');
 let value,document=source;
 try{value=JSON.parse(document);}
 catch{
  document=unwrapModelOutput(source);
  if(!document||document===source)throw invalid();
  try{value=JSON.parse(document);}catch{throw invalid();}
 }
 if(!isRecord(value))throw invalid();
 checkKeys(document);
 return value;
}

export async function validateImage(image){
 const invalid=()=>new AssistantError('INVALID_IMAGE','图片损坏、格式不匹配或尺寸过大，请重新选择 PNG、JPEG 或 WebP。',400);
 if(image.length>3.4*1024*1024)throw new AssistantError('IMAGE_TOO_LARGE','图片过大，请压缩后重新上传。',413);
 const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
 if(!match || match[2].length%4!==0)throw invalid();
 const bytes=Buffer.from(match[2],'base64');
 if(bytes.toString('base64')!==match[2]||!matchesContainer(bytes,match[1]))throw invalid();
 const limit=2600;
 try{
  const decoder=sharp(bytes,{failOn:'warning',limitInputPixels:limit*limit});
  const info=await decoder.metadata();
  if(info.format!==match[1].slice(6)||!info.width||!info.height||info.width>limit||info.height>limit||
     info.width*info.height>limit*limit||info.pages>1)throw invalid();
  // Force a complete decode. Metadata or a thumbnail alone won't read every scanline.
  await decoder.timeout({seconds:4}).greyscale().raw().toBuffer();
 }catch{throw invalid();}
}
export function extractCompletion(payload){
 const choice=payload&&Array.isArray(payload.choices)?payload.choices[0]||{}:{};
 const message=choice.message||{};
 const content=message.content;
 const text=Array.isArray(content)?content.map(part=>part&&String(part.text||part.output_text||'')).join('\n'):(typeof content==='string'?content:'');
 return {text,finishReason:choice.finish_reason||null,refusal:typeof message.refusal==='string'?message.refusal:null};
}
function currentContext(current){const fields=Array.isArray(current.fields)?current.fields:[],particles=Array.isArray(current.particles)?current.particles:[],field=fields.find(x=>x.id===current.selectedField)||fields[0]||null,particle=particles.find(x=>x.id===current.selectedParticle)||particles[0]||null;const pick=(obj,keys)=>obj?Object.fromEntries(keys.filter(k=>obj[k]!==undefined).map(k=>[k,obj[k]])):null;return {selectedField:pick(field,['id','shape','B','direction','x','y','w','h','r','angle','width','points','arc','quadrant','enabled','name']),fields:fields.slice(0,8).map(item=>pick(item,['id','shape','B','givenB','direction','x','y','r','angle','enabled','name'])),particles:particles.slice(0,8).map(item=>pick(item,['id','label','preset','v','givenV'])),selectedParticle:pick(particle,['id','preset','label','m','q','x','y','v','angle','anchor']),fieldCount:fields.length,particleCount:particles.length};}
export function buildPrompt(text,current,{compact=false}={}){
 const rules=[
  '只提取可应用的参数，不解题、不比较选项、不求极值。只返回一个紧凑 JSON 对象，无 Markdown、题干复述、计算过程或解释。字段名使用下列英文名，值只选一种，禁止输出模板或重复对象。',
  compact
   ?'重新从原图和输入生成完整 JSON，禁止续写残片。省略 summary、装饰性名称、空值和空数组；只用必要的参数、来源和简短的不确定性说明。'
   :'允许一句简短 summary。省略无关字段、空数组、无动作对象。只列必要标注，不展开轨迹采样点。',
  '选择题必须严格区分题干和选项。绝不能从任何选项提取粒子速度、场强、比例、方向等作为已知条件。待求量保持未知，保留变量、范围及指定出口条件。',
  '用户默认目的就是生成当前实验配置。单区域只写 field，多区域只写 fields 数组（最多8区）；粒子写 particle。对象 action 默认 update，明确新增用 add，多区域首区 update、后续 add。禁止同时填 field 和 fields 或在 none 中填参数。',
  '局部更新可指定已有 targetId。未明确提及的参数返回 null 或省略。只有明确要求清除才设 field.clearMarkers、particle.clearAnchor 或顶层 clearRelation 为 true。当前实验只作修改参照，不能当作题目已知量。',
  '数值用 SI，角度用度，x 向右、y 向上，从 +x 逆时针。磁场 direction：⊙或垂直纸面向外 -> out，⊗、×或垂直纸面向里 -> in。B 非负。根据 F=q(v×B) 检查初始受力，不擅改方向。',
  '判断磁场边界由哪些直线、线段、射线或圆弧组成，逐区保留场强、方向、相邻关系和边界。保留关键点名和相对坐标，粒子 x,y 为入射点，angle 为速度方向。shape 可用 plane、halfplane、strip、rect、circle、triangle、polygon、arcCorner。用 x,y 定位（圆心、矩形左下角或直线上的点），w,h 为矩形宽高，r 为半径，width 为条带宽。禁用像素猜数值。',
  '阶梯等折线按相邻顶点和题给比例建模，保持开口、内外侧及入射点。开放区域可分解为内部不重叠的半平面与矩形，禁止虚构封口。只给符号长度时用统一的 SI 演示尺度并注明对应关系。无法准确表示的关键边界要标明待核对，禁止漏区。',
  '闭合 triangle、polygon 用 points 数组，每点为 {x,y}，按边界依次给出，不重复首点，确保 sideAB 确实对应图中的 AB 边。扇形或弓形只用 polygon 加 r 和 arc{cx,cy,startAngle,endAngle,clockwise,closure}，不用 points；closure 按实际闭合方式选 sector 或 segment。',
  '直角边界四分之一圆弧外侧用 shape="arcCorner"、quadrant=NE/NW/SW/SE，不能用 sector/polygon 扇形近似。圆弧圆心是两条边界延长线交点 P，不是粒子入射点 O。只有图中明确画出坐标轴或明确说明 O 为坐标原点时才固定原点；否则可选 P 为原点。',
  '不要把 O 点、圆心 P、圆弧端点和粒子初始位置混为一谈。若 Ob=R 且 O 在 b 外侧、Pb=R，PO=2R，用 particle.anchor={kind:"arcCornerO",offsetRadius:2}。圆周入射不能放在圆心，用 anchor={kind:"circleBoundaryPoint",positionAngle:方位角}。多区 anchor.fieldIndex 指向从0开始的区域下标。',
  '圆周关键标注必须保留为 field.markers 数组，每项 {label,positionAngle}。粒子位置角和初速度角独立。直线场 angle 为切线角，左法线侧有场。分界线两侧反向磁场必须创建两个独立 halfplane 磁场，共用参考点，角度相差180°。',
  '粒子用 preset、chargeSign、m、q、x、y、v、angle。明示物种用 proton/electron/alpha/neutron，无需重复标准常数；其他用 custom，电性 positive/negative/neutral。只给电性或比荷时不能擅自认定为质子或电子。',
  'B、R、m、q、v 等只有字母而无数值时仍然是有效条件，不是识别失败，也不是必须追问的缺项。数值留空，不编造，custom 的 m、q、v 仅为符号时设 particle.demoValues=true。保留符号和参数来源。',
  '只有题干已知条件明确给出轨迹半径与几何长度的比例时才建 relation，此时必须输出 relation.enabled=true，type="orbit_radius_ratio"，relation.source 必须为 "stem"，ratio=轨道半径/参照长度。多区用从 0 开始的 relation.fieldIndex，本次粒子用 particleIndex=0；引用已有对象用 fieldId、particleId。目标不明则省略约束并提示核对。',
  'measureKey 选 radius、diameter、arcRadius、width、height、diagonal、stripWidth 或实际边名如 sideCA。已知 v 缺 B 用 adjust="field"；缺 v 用 relation.adjust="speed"；两者均给用 adjust="none"，不能擅自修改。',
  'facts 仅保留无法编码的必要条件（如多个粒子速率不同）；assumptions 记录演示尺度，warnings 标明不确定项，questions 仅列关键歧义。均为短字符串数组。confidence 取 0 到 1。关键几何、电性和方向均明确时 confidence 才可高于 0.85。'
 ];
 if(!compact)rules.push(
  '例：图中 P/Q/M/N 分别在下上左右时，方位为 P:-90°、Q:90°、M:180°、N:0°。右下斜45°的分界线两侧分别用 angle=-45° 和 angle=135°；水平向右入射用 particle.angle=0°。示例值不可套入其他题目。'
 );
 rules.push('当前实验：'+JSON.stringify(currentContext(current)),'用户补充或口述内容：'+(text||'无，请从图片识别。'));
 return rules.join('\n');
}

export function buildCompletionRequest({model,content,jsonMode=true}){
 const requestBody={model,thinking:{type:'enabled'},reasoning_effort:REASONING_EFFORT,max_tokens:MAX_OUTPUT_TOKENS,messages:[SYSTEM_MESSAGE,{role:'user',content}]};
 if(jsonMode)requestBody.response_format={type:'json_object'};
 return requestBody;
}
async function deepseekFetch(url,options,deadline,attemptMs,trace){
 const attemptDeadline=Math.min(Date.now()+attemptMs,deadline);
 const remaining=attemptDeadline-Date.now();
 if(remaining<=0)throw timeoutError();
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),remaining);
 let bodyStarted=null;
 try{
  const pending=fetch(url,{
   ...options,headers:{...options.headers,Authorization:'Bearer '+process.env.DEEPSEEK_API_KEY},
   signal:controller.signal
  });
  trace?.started();
  const response=await pending;
  bodyStarted=Date.now();
  const raw=await response.text();
  if(controller.signal.aborted || Date.now()>=attemptDeadline)throw timeoutError();
  return {response,raw};
 }catch(error){
  if(controller.signal.aborted || error.name==='AbortError')throw timeoutError();
  if(error instanceof AssistantError)throw error;
  if(bodyStarted!==null && url===COMPLETION_URL)throw new AssistantError('UPSTREAM_BODY_INCOMPLETE','AI 服务响应正文读取中断，请稍后重试。');
  throw new AssistantError('UPSTREAM_NETWORK','无法连接 AI 模型服务，请稍后重试。');
 }finally{
  clearTimeout(timer);
  if(trace)trace.bodyMs=bodyStarted===null?null:Date.now()-bodyStarted;
 }
}

// IDs come from the submitted snapshot. Never match objects by geometry or
// let the model choose whether the user's previous scene should be replaced.
function bindExperiment(proposal,current,intent,image,text){
 const invalid=message=>{throw new AssistantError('SCENE_INVALID',message,422);};
 const fields=current.fields||[],particles=current.particles||[],previous=current.aiScene;
 const patches=proposal.fields.length?proposal.fields:proposal.field.action==='none'?[]:[proposal.field];
 const particle=proposal.particle.action==='none'?null:proposal.particle;
 const key=createHash('sha256').update(image).update('\0').update(text.trim()).digest('hex');
 const automatic=!intent||intent==='auto';
 // A standalone add must not replace the active question. Remember its
 // destinations separately so a retry of that input does not append again.
 const addition=automatic && !proposal.fields.length &&
   (patches[0]?.action==='add'||particle?.action==='add');
 const last=addition && current.aiAddition?.key===key?current.aiAddition:null;
 if(automatic){
  const targeted=patches.some(f=>f.targetId)||particle?.targetId;
  const scene=!targeted && !addition && (proposal.fields.length || (image&&patches[0]?.shape));
  intent=scene?(previous?.key===key?'retry':'new'):'edit';
 }
 if(!['new','retry','edit','add'].includes(intent))invalid('请选择实验应用方式。');
 if(intent==='retry'&&!previous)invalid('没有可以重新识别的 AI 实验，请先建立新题。');
 const scene=intent==='new'||intent==='retry';
 if((intent==='new'||intent==='add') && patches.some(f=>!f.shape))
  invalid('建立新区域需要形状，局部修改请选择修改当前实验。');
 const lookup=(list,id)=>{
  if(!list.some(item=>item.id===id))invalid('目标对象不存在，请重新选择。');
  return id;
 };
 function target(patch,list,prior,selected,starter,added){
  if(intent==='add')return null;
  if(scene){
   if(patch.targetId!=null && patch.targetId!==prior)invalid('指定对象与 AI 场景不一致，请选择修改当前实验。');
   if(prior && list.some(x=>x.id===prior))return prior;
   if(!previous && starter && patch.action==='update' && list.some(x=>x.id===starter))return starter;
   return null;
  }
  if(patch.action==='add'){
   if(patch.targetId)invalid('新增对象不能同时指定更新目标。');
   return added && list.some(x=>x.id===added)?added:null;
  }
  const id=patch.targetId??selected;
  if(id==null && !list.length)return null;
  return lookup(list,id);
 }
 const fieldIds=patches.map((f,i)=>target(f,fields,previous?.fieldIds?.[i],current.selectedField,i===0?current.aiDefaults?.fieldId:null,last?.fieldId));
 const particleId=particle?target(particle,particles,previous?.particleId,current.selectedParticle,current.aiDefaults?.particleId,last?.particleId):null;
 const used=fieldIds.filter(Boolean);
 if(patches.some((f,i)=>!f.shape&&!fieldIds[i]&&fields.length))
  invalid('找不到需要修改的磁场，请核对目标区域。');
 if(new Set(used).size!==used.length)invalid('多个区域指向同一个磁场，请核对。');
 proposal.plan={intent,key,fieldIds,particleId,addition};
 // Make review cards reflect the actual operation, including a reused slot.
 patches.forEach((f,i)=>{if(fields.length)f.action=fieldIds[i]?'update':'add';});
 if(particle && particles.length)particle.action=particleId?'update':'add';
 const r=proposal.relation;
 if(!r)return;
 function reference(list,id,kind){
  if(id!=null)return lookup(list,id);
  if(list.length>1)invalid('存在多个'+kind+'，请核对比例的目标。');
  return list[0]?.id;
 }
 if(!patches.length){
  if(r.fieldIndex!=null)invalid('比例对应的磁场下标无效。');
  const id=reference(fields,r.fieldId,'磁场');
  if(id!=null)r.fieldId=id;
 }
 if(!particle){
  if(r.particleIndex!=null)invalid('比例对应的粒子下标无效。');
  const id=reference(particles,r.particleId,'粒子');
  if(id!=null)r.particleId=id;
 }
 const index=r.fieldIndex??0;
 const f=fields.find(x=>x.id===(r.fieldId??fieldIds[index]));
 const p=particles.find(x=>x.id===(r.particleId??particleId));
 if(!patches[index]?.shape && f && !getFieldReferenceMeasure(f,r.measureKey))
  invalid('几何参照量不适用于当前磁场，请核对。');
 const preserve=intent!=='new';
 r.adjust=protectedAdjustment(r.adjust,particle?.v!=null||((preserve||!particle)&&p?.givenV),
  patches[index]?.B!=null||((preserve||!patches.length)&&f?.givenB));
}

// Use server-generated IDs and allowlisted counters only. Never log input,
// upstream text, credentials, user-supplied IDs or exception messages.
function attemptTrace(request,attempt,trigger,deadline){
 const start=Date.now();
 const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
 let finish=null,completion=null,reasoning=null;
 function log(event,decision=null,code=null,skip=null){
  const now=Date.now();
  console.info(event,{
   ...request,attempt,reasoning_effort:REASONING_EFFORT,max_tokens:MAX_OUTPUT_TOKENS,
   attempt_started_at:start,attempt_elapsed_ms:now-start,
   request_elapsed_ms:now-request.request_started_at,response_body_elapsed_ms:trace.bodyMs,
   finish_reason:finish,completion_tokens:completion,reasoning_tokens:reasoning,
   remaining_ms:Math.max(0,deadline-now),model_remaining_ms:Math.max(0,deadline-FINALIZE_MS-now),
   retry_trigger:trigger,retry_decision:decision,retry_skip_reason:skip,
   retry_elapsed_ms:attempt===2?now-start:null,error_code:code
  });
 }
 const trace={
  bodyMs:null,
  started(){
   if(attempt===2)log('assistant.retry_decision','retry_started');
   else log('assistant.attempt_started');
  },
  completion(reason,usage){
   finish=['stop','length','content_filter'].includes(reason)?reason:'other';
   completion=count(usage?.completion_tokens);
   reasoning=count(usage?.completion_tokens_details?.reasoning_tokens);
   log('assistant.completion');
  },
  decision(state,code=null,skip=null){log('assistant.retry_decision',state,code,skip);},
  failed(code){log('assistant.attempt_failed',null,code);}
 };
 return trace;
}

async function requestCompletion(requestBody,modelDeadline,trace){
 const {response,raw}=await deepseekFetch(COMPLETION_URL,{
  method:'POST',headers:{'Content-Type':'application/json'},body:requestBody
 },modelDeadline,ATTEMPT_MS,trace);
 if(!response.ok){
  if(response.status===504 || response.status===408)throw timeoutError();
  const messages={
   401:'DeepSeek API Key 无效或未授权，请检查 Vercel 中的 DEEPSEEK_API_KEY。',
   402:'DeepSeek API 余额不足，请前往 DeepSeek 开放平台充值。',
   429:'AI 服务请求较多，请稍后重试。'
  };
  throw new AssistantError('UPSTREAM_HTTP_ERROR',messages[response.status]||'题目识别服务暂时不可用（'+response.status+'）');
 }
 let payload;
 try{payload=JSON.parse(raw);}
 catch{throw new AssistantError('UPSTREAM_INVALID_JSON','AI 模型服务返回的响应不是有效 JSON。');}
 const choice=Array.isArray(payload?.choices)?payload.choices[0]:null;
 trace.completion(choice?.finish_reason,payload?.usage);
 if(choice?.finish_reason==='length'){
  throw new AssistantError('OUTPUT_TRUNCATED','模型输出达到 Token 上限，结果不完整，未应用参数。请分步描述实验条件后重试。');
 }
 if(!isRecord(choice?.message)||choice.finish_reason!=='stop'||choice.message.refusal){
  throw new AssistantError('MODEL_INVALID_RESPONSE','AI 未正常完成识别，请重新提交题目。');
 }
 const output=choice.message.content;
 if(typeof output!=='string' && !(Array.isArray(output) && output.every(part=>
  typeof part?.text==='string'||typeof part?.output_text==='string'))){
  throw new AssistantError('MODEL_INVALID_RESPONSE','AI 返回的消息格式异常。');
 }
 return parseJson(extractCompletion(payload).text);
}

async function parseRequest(body,deadline,cancelled){
 const image=typeof body.imageData==='string'?body.imageData:'',text=typeof body.text==='string'?body.text.slice(0,5000):'';
 if(body.imageData!=null && typeof body.imageData!=='string')throw new AssistantError('INVALID_IMAGE','图片格式无效。',400);
 if(!image&&!text.trim())throw new AssistantError('INVALID_REQUEST','请上传题目照片或输入实验条件。',400);
 const imageStart=Date.now();
 if(image)await validateImage(image);
 const imageMs=Date.now()-imageStart;
 const model=process.env.DEEPSEEK_MODEL||'deepseek-flash';
 const request={request_id:randomUUID(),request_started_at:deadline-REQUEST_MS,image_validation_ms:imageMs};
 const modelDeadline=deadline-FINALIZE_MS;
 let previousError,trace;
 function ensureRetryBudget(){
  const skip=cancelled()?'client_disconnected':modelDeadline-Date.now()<MIN_RETRY_MS?'insufficient_budget':null;
  if(skip){
   trace.decision(skip,previousError.code,skip);
   throw previousError;
  }
 }
 // The two attempts share one deadline. No continuation of a truncated response.
 for(let attempt=1;attempt<=2;attempt++){
  if(attempt===2)ensureRetryBudget();
  const compact=['OUTPUT_TRUNCATED','UPSTREAM_TIMEOUT'].includes(previousError?.code);
  const content=[{type:'text',text:buildPrompt(text,body.current||{},{compact})}];
  if(image)content.push({type:'image_url',image_url:{url:image,detail:'original'}});
  const requestBody=JSON.stringify(buildCompletionRequest({model,content,jsonMode:attempt===1||compact}));
  // Check after serialization too: copying a large image consumes budget.
  if(attempt===2)ensureRetryBudget();
  trace=attemptTrace(request,attempt,previousError?.code??null,deadline);
  try{
   const parsed=await requestCompletion(requestBody,modelDeadline,trace);
   const proposal=finalizeProposal(parsed,body,image,text);
   if(Date.now()>=deadline)throw timeoutError();
   if(attempt===2)trace.decision('retry_completed');
   return proposal;
  }catch(error){
   const code=error instanceof AssistantError?error.code:'ASSISTANT_ERROR';
   if(attempt===2){
    trace.decision(code==='UPSTREAM_TIMEOUT'?'retry_timed_out':
     code==='OUTPUT_TRUNCATED'?'retry_truncated':'retry_failed',code);
    throw error;
   }
   if(!RETRYABLE.has(code)){
    trace.decision('not_retryable',code,'not_retryable');
    throw error;
   }
   trace.failed(code);
   previousError=error;
  }
 }
}

function finalizeProposal(parsed,body,image,text){
 parsed=normalizeModelOutput(parsed);
 if(!validStructure(parsed))throw new AssistantError('MODEL_SCHEMA_INVALID','AI 返回的参数结构无效，请重新识别。');
 if(conflictingActions(parsed))throw new AssistantError('SCENE_INVALID','同时出现互相冲突的更新动作或区域配置。',422);
 const proposal=sanitizeProposal(parsed);
 // Ignore explicit unused placeholders, but do not report a partial region list as success.
 const regions=(parsed.fields||[]).filter(f=>f.action!=='none'||f.shape!=null);
 const lostRegion=regions.length>proposal.fields.length;
 const lostShape=!proposal.fields.length && parsed.field?.shape && !proposal.field.shape;
 if(lostRegion || lostShape || (parsed.particle?.preset && !proposal.particle.preset) || !validProposal(proposal)){
  throw new AssistantError('SCENE_INVALID','没有完整可用的物理配置，请核对磁场、粒子或几何关系。',422);
 }
 const current=body.current||{};
 bindExperiment(proposal,current,body.intent,image,text);
 const context=currentContext(current),currentField=context.selectedField,currentParticle=context.selectedParticle;
 const f=proposal.field,p=proposal.particle;
 const addWarning=message=>{if(!proposal.warnings.includes(message))proposal.warnings.push(message);};
 if(f.action!=='none'){
  if(f.B===null&&!(proposal.relation?.enabled&&proposal.relation.adjust==='field'))addWarning(currentField?'磁感应强度 B 未给出具体数值，应用时沿用当前磁场强度。':'磁感应强度 B 未给出具体数值，应用时使用 0.05 T 演示初值，可自行调整。');
  if(f.shape==='arcCorner'&&f.r===null)addWarning('圆弧半径 R 未给出具体数值；应用时保留已有半径或采用 0.045 m 演示尺度，O 点仍按 PO=2R 自动定位，不代表题目给定数值。');
  else if(f.arc&&f.r===null)addWarning('圆弧半径 R 未给出具体数值，应用时保留原半径或使用 0.045 m 演示初值。');
  else if(f.shape==='circle'&&f.r===null)addWarning('圆形区域半径未给出具体数值，应用时沿用当前半径或使用演示初值。');
 }
 if(p.action!=='none'){
  if((p.m===null||p.q===null)&&p.preset==='custom')addWarning('题目未给出粒子的质量 m 或电荷量 q；应用时沿用当前粒子参数，或使用质子量级的可修改演示初值。');
  if(p.v===null&&!(proposal.relation?.enabled&&proposal.relation.adjust==='speed'))addWarning(currentParticle?'题目未给出速度大小，应用时沿用当前粒子速度；可在粒子编辑器中调整。':'题目未给出速度大小，应用时使用 2×10⁵ m/s 演示初值；可自行调整。');
 }
 if(proposal.questions.length)addWarning('以下问题仅供核对，不会阻止应用；可以先应用配置，再在实验编辑器中修改。');
 return proposal;}
async function transcribeRequest(body,deadline){
 const audio=body.audioBase64;
 const invalid=()=>new AssistantError('VOICE_INVALID_AUDIO','录音必须为完整的 16 位 PCM 单声道 WAV。',400);
 if(body.mediaType!=='audio/wav'||typeof audio!=='string'||audio.length>3.8*1024*1024)throw invalid();
 const bytes=Buffer.from(audio,'base64');
 if(bytes.length<46||bytes.toString('base64')!==audio||bytes.toString('ascii',0,4)!=='RIFF'||
    bytes.readUInt32LE(4)!==bytes.length-8||bytes.toString('ascii',8,12)!=='WAVE')throw invalid();
 let fmt=false,data=false,offset=12;
 while(offset+8<=bytes.length){
  const name=bytes.toString('ascii',offset,offset+4),size=bytes.readUInt32LE(offset+4);
  offset+=8;
  if(offset+size>bytes.length)throw invalid();
  if(name==='fmt '){
   if(fmt||size<16||bytes.readUInt16LE(offset)!==1||bytes.readUInt16LE(offset+2)!==1||
      !bytes.readUInt32LE(offset+4)||bytes.readUInt32LE(offset+8)!==2*bytes.readUInt32LE(offset+4)||
      bytes.readUInt16LE(offset+12)!==2||bytes.readUInt16LE(offset+14)!==16)throw invalid();
   fmt=true;
  }
  if(name==='data'){
   if(!fmt||!size||size%2)throw invalid();
   data=true;
  }
  offset+=size+(size%2);
 }
 if(!data||offset!==bytes.length)throw invalid();
 const form=new FormData();
 form.append('file',new Blob([bytes],{type:'audio/wav'}),'physics-lab-voice.wav');
 let response,raw;
 const timeout=()=>new AssistantError('VOICE_TIMEOUT','语音转写超时，请缩短录音。',504);
 try{
  ({response,raw}=await deepseekFetch('https://api.deepseek.com/v1/tools/asr',{method:'POST',body:form},deadline,26000));
 }catch(error){
  if(error.code==='UPSTREAM_TIMEOUT')throw timeout();
  throw new AssistantError('VOICE_NETWORK','无法连接语音转写服务。');
 }
 if([408,504].includes(response.status))throw timeout();
 if(!response.ok)throw new AssistantError('VOICE_HTTP_ERROR','语音转写服务请求失败（'+response.status+'）。');
 let result;
 try{result=JSON.parse(raw);}catch{throw new AssistantError('VOICE_INVALID_JSON','语音转写服务返回格式异常。');}
 if(typeof result?.text!=='string'||!result.text.trim())throw new AssistantError('VOICE_INVALID_TEXT','未获取有效语音文本，请重新录制。');
 return {text:result.text.trim().slice(0,5000),language:null,durationInSeconds:Number.isFinite(result.duration_ms)?result.duration_ms/1000:null};
}
export default async function handler(req,res){
 const deadline=Date.now()+REQUEST_MS;
 if(!cors(req,res)){json(res,403,{message:'请求来源不被允许'});return;}
 if(req.method==='OPTIONS'){res.statusCode=204;res.end();return;}
 if(req.method==='GET'){json(res,200,{ok:true,enabled:process.env.AI_ASSISTANT_ENABLED==='true'&&!!process.env.DEEPSEEK_API_KEY,features:['photo-question','voice-description']});return;}
 if(req.method!=='POST'){json(res,405,{message:'只支持 POST 请求'});return;}
 if(process.env.AI_ASSISTANT_ENABLED!=='true'||!process.env.DEEPSEEK_API_KEY){json(res,503,{code:'AI_DISABLED',message:!process.env.DEEPSEEK_API_KEY?'尚未配置 DeepSeek API Key。':'AI 识别服务尚未启用。'});return;}
 const length=Number(req.headers['content-length']||0);
 if(length>4.2*1024*1024){json(res,413,{message:'上传内容过大，请缩小照片或缩短录音。'});return;}
 if(!allowRate(req)){json(res,429,{message:'请求过于频繁，请稍后再试。'});return;}
 let body;try{body=readBody(req);}catch{json(res,400,{message:'请求内容不是有效 JSON'});return;}
 if(!isRecord(body)){json(res,400,{code:'INVALID_REQUEST',message:'请求必须是 JSON 对象'});return;}
 if(JSON.stringify(body).length>4.2*1024*1024){json(res,413,{message:'上传内容过大，请缩小照片或缩短录音。'});return;}
 try{
  if(body.action==='parse'){
   const proposal=await parseRequest(body,deadline,()=>req.aborted||res.destroyed);
   if(Date.now()>=deadline)throw timeoutError();
   json(res,200,{ok:true,proposal});
   return;
  }
  if(body.action==='transcribe'){const result=await transcribeRequest(body,deadline);json(res,200,{ok:true,...result});return;}
  json(res,400,{message:'未知的 AI 助手操作'});return;
 }catch(error){
  if(error instanceof AssistantError){json(res,error.status,{code:error.code,message:error.message});return;}
  json(res,502,{code:'ASSISTANT_ERROR',message:'AI 服务发生异常，请稍后重试。'});
 }
}
