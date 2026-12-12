import {createHash} from 'node:crypto';
import {getFieldReferenceMeasure} from '../src/constraints.js';
import {makeField} from '../src/physics.js';
import sharp from 'sharp';
import {matchesContainer} from '../src/image-container.js';
import {isMeasureKey, isRecord, validStructure, validProposal, normalizeModelOutput, conflictingActions, consistentParticle, protectedAdjustment} from '../src/ai-contract.js';

// vercel.json allows 60 s. Reserve 8 s for platform overhead and sending the response.
const REQUEST_MS = 52000;
const ATTEMPT_MS = 46000;
const MIN_RETRY_MS = 8000;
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
export function buildPrompt(text,current){
 return [
 '你是高中物理实验参数提取器，不负责求解题目。把题干和示意图中的实验条件转换成当前网站可运行的磁场与粒子配置。',
 '坐标约定：x 向右、y 向上；初速度方向角从 +x 轴逆时针为正，单位 degree。只有图中明确画出坐标轴或明确说明 O 为坐标原点时，才把 O 固定为 (0,0)；否则可选择最有利于表达几何关系的交点/圆心作为原点。',
  '补充核对：识别每个点名时，不要把 O 点、圆心 P、圆弧端点和粒子初始位置混为一谈；若图中标注不清，应降低置信度并指出具体点位。',
  '符号量处理：R、v、B、m、q、k 等只有字母而无数值时仍然是有效条件；继续识别形状和几何关系，未给出的数值保持 null，不能伪造具体数值。若需要数值运行演示，使用 demoValues=true 标记由网页填入的演示值。',
  '比例关系处理：只有题干已知条件明确给出轨迹半径与圆形半径、矩形边长、三角形边长等比例时，才可转成 relation；不要要求用户先补齐这些量的具体数值。',
 '选择题必须严格区分题干和选项：题干中“已知/如图/现有”等陈述才是实验已知条件；A、B、C、D 选项中“若/如果/当粒子速度为……则……”全部是待判断的假设，不是已知条件。绝不能从任何选项提取粒子速度、轨迹半径比例、磁场数值或初始方向来配置实验。即使选项出现 v=3BqR/m 或 r=3R，也不得据此设置 particle.v 或 relation；应令 relation.enabled=false，并把选项内容作为“选项待验证”写入 facts。不得擅自选择正确选项。若题干本身明确给出比例，relation.source 必须为 "stem"；若比例只出现在选项中，source 为 "option" 或 relation 关闭。',
 '选择题选项隔离是硬性规则，优先级高于任何通用比例关系识别规则。配置中的 field、particle、relation 只能来自题干和示意图明确表达的共同条件，不能来自选项。',

 '看图时先读题干文字和公式，再逐项核对示意图：磁场边界由哪些直线、线段、射线或圆弧组成，区域位于边界哪一侧，标注点/圆心/交点在哪里，速度箭头和磁场符号指向哪里。文字与图示冲突时，在 warnings 中指出，不要自行猜一个答案。',
 '几何识别时必须判断圆弧与直线的连接关系、圆心和端点关系、区域是否闭合；多边形顶点必须沿边界相邻排序并完整给出。示意图通常不按比例，只用来判断拓扑、相对位置和方向，不能按像素估算物理长度。',
 '物理方向校验：根据 F=q(v×B) 检查初始受力和轨迹弯曲方向；不得为了让轨迹看起来合理而擅自翻转电荷、速度方向或磁场方向。任何一个方向不清楚时保留未知并在 warnings 标出。',
 '用户上传题目并点击识别，默认目的就是生成当前实验配置。只要题目中能识别出磁场或粒子信息，就使用 action="update"；只有用户明确要求新增对象时才使用 add；只有题目确实没有可配置的磁场或粒子信息时才使用 none。',
 '单位必须换算为 SI：B 用 T，位置和长度用 m，质量用 kg，电荷量用 C，速度用 m/s，角度用 degree。',
 '磁场方向：⊙、垂直纸面向外 -> out；⊗、×、垂直纸面向里 -> in。B 只填写非负大小，方向单独填写。',
 '粒子预设：明确写出质子 proton、电子 electron、α 粒子 alpha、中子 neutron 时才使用对应预设。只说“带正电粒子/带负电粒子”而没有物种名称时，必须使用 custom，并填写 chargeSign 与通俗 label，不能擅自认定为质子或电子。',
 '当粒子是 generic custom 且 m、q、v 仅以符号给出时，particle.m、particle.q、particle.v 均返回 null，particle.demoValues=true；不得把当前选中的质子参数冒充成题目参数。网页会用标记为演示值的默认参数运行。',
 '已知粒子物种的标准参数：质子 m=1.67262192369e-27 kg,q=1.602176634e-19 C；电子 m=9.1093837015e-31 kg,q=-1.602176634e-19 C；α 粒子 m=6.6421562664e-27 kg,q=3.204353268e-19 C；中子 m=1.6605390666e-27 kg,q=0 C。',
 '非常重要：高中题目常用 B、m、q、R、v 等字母表示物理量，题目不一定给出具体数值。这不是识别失败，也不是必须追问的缺项。数值未给出时填 null，继续生成其余配置；不要把符号变量当成错误，不要仅因 m、q、R、B 或速度大小没有数值而添加 questions。',
 '未明确提及的数值参数优先沿用当前实验对象的值。若当前对象没有可沿用值，网站会在应用时提供明确标注的演示初值，用户可在编辑器中修改。绝不能把演示初值说成题目给定值。',
 '不要从不按比例的示意图猜测长度或数值。题目只给出 R、B、m、q、v 等符号而未给具体数值时，数值字段填 null，必须保留符号关系，不得从图形像素估算物理数值。',
 '必须区分“扇形磁场”和“圆弧只是复合边界的一部分”。只有题干明确说明磁场区域本身是扇形、且两条半径边界与圆弧围成扇形时，才用 arc.closure="sector"。若圆弧与两条直线边界共同围成一个直角拐角区域，且磁场位于四分之一圆弧外侧，应使用 shape="arcCorner"，不能用 sector/polygon 扇形近似。',
 'arcCorner 的含义：两条互相垂直的直线边界在 P 点所在的延长线相交，四分之一圆弧以 P 为圆心、半径 R；磁场区域是指定象限内、圆弧外侧的区域。field.x,field.y 表示圆心/两条边界延长线交点 P，field.r 表示 R，field.quadrant 为 NE/NW/SW/SE。NE 表示 P 右上方区域且在圆弧外侧，边界由从 (P.x+R,P.y) 向右的水平射线、从 (P.x,P.y+R) 向上的竖直射线及 0° 到 90° 的圆弧组成。其余象限按同样方式镜像。',
 '对于“ab、cd 的延长线通过圆弧圆心，Ob=R”这一结构，圆弧圆心是两条边界延长线交点 P，不是粒子入射点 O。若图示 O 在 b 的外侧，且 Ob=R、Pb=R，则 PO=2R。应输出 field.shape="arcCorner",field.quadrant="NE",field.x=0,field.y=0，并把粒子初始位置设置为几何锚点 particle.anchor={kind:"arcCornerO",offsetRadius:2}；粒子初速度沿垂直 ab 的入射方向，图示向上则 angle=90。网站会用可编辑演示尺度显示 R，但 O 始终跟随 2R，不得把 O 误当成圆弧圆心。',
 '坐标原点可以按几何建模方便选择。没有明确坐标轴时，不要因为图中出现字母 O 就强行把 O 设为原点；若圆弧圆心 P 是关键参照点，优先设 P=(0,0)，再用几何锚点表示 O 相对 P 的位置。',
 '识别一般圆弧时，先判断它是磁场区域的边界、圆形磁场的边界，还是扇形区域的边界。若仅是边界的一部分，不得自动把圆心连到两个端点形成扇形。',
 '圆形磁场边界点入射：若题目说粒子从圆周上的 P 点射入，必须把粒子放在圆周 P 点，不能放在圆心。若图示 P 是圆形区域最下端，优先把圆心设为 (0,0)，field.shape="circle"，粒子使用 anchor={kind:"circleBoundaryPoint",positionAngle:-90}，使其位置始终为 (0,-R)；positionAngle 从 +x 轴逆时针计。粒子的速度方向 particle.angle 与边界位置角是两个不同量。若图中还标出圆周上的 Q、M、N 等参考点，必须保留为 field.markers，按圆心到该点的方位角记录；不得漏掉用于判断出射位置的标注点。对于 P/Q 为竖直直径端点、M/N 为水平直径端点的图，markers 应分别为 P:-90°、Q:90°、M:180°、N:0°。',
 '若题目说“从 P 点向圆面内的各个方向”或“沿不同方向射入”，说明这是方向变量/一族实验，不是一个固定入射方向。当前模拟器一次只能显示一个粒子，先用图示中清晰可辨的方向（若有竖直向上箭头则 particle.angle=90）作为代表轨迹，并在 facts 中完整保留“从 P 点以相同速率沿不同方向射入”；明确提醒可修改初速度方向逐个比较。不能把代表方向说成题目唯一给定方向。',
 '未明确提及的参数返回 null，表示沿用当前实验值；不得编造精确数值。当前实验参数如下：'+JSON.stringify(currentContext(current)),
 '若题目明确描述改变现有实验，field.action / particle.action 用 update；明确要求添加新的区域或粒子时用 add；没有涉及则用 none。默认修改当前选中对象，不要删除其他对象。',
 '当前网页支持多个独立磁场区域和多个粒子。若题目存在多个磁场区域，必须全部配置，不得只选择其中一个。多区域配置统一放入 fields 数组，每个元素都是一个完整磁场对象；单区域旧格式 field 仍兼容。',
 '比例关系 relation.fieldIndex 单独指定对应的 fields 下标（从 0 开始），particleIndex=0 表示本次粒子。绝不以最后一个区域代替不明确的目标。直径用 diameter，闭合边按实际顶点顺序如 sideCA 或 sideDA。修改指定已有对象可填写 targetId；仅比例变更可提供已有 fieldId 和 particleId。',
 '只有明确要求删除才设置 particle.clearAnchor=true、field.clearMarkers=true 或顶层 clearRelation=true。null 和空数组不表示删除。仅改象限无需重复 shape。',
 '多区域粒子锚点必须指定 anchor.fieldIndex（从 0 开始的 fields 下标）。不要同时填写有效 field 和 fields。',
 '分区磁场硬性规则：若题干说“直线 PQ 两侧存在方向相反的匀强磁场”，必须创建两个独立 halfplane 磁场，二者边界共用同一条直线、参考点和方向角，区域分别位于直线两侧，direction 一为 in、一为 out，B 大小相同。不能把它简化成一个半平面，也不能只输出一个磁场方向。第一个 fields 元素使用 action="update" 更新当前选中磁场；其余元素使用 action="add" 新增。',
 '直线方向角约定：field.angle 是沿边界线的切向方向，从 +x 轴逆时针计。直线 PQ 从左上向右下倾斜 45° 时，angle=-45°；该方向的左法线指向右上方。因此右上侧区域用 shape="halfplane",angle=-45°,direction="out"；左下侧区域用 shape="halfplane",angle=135°,direction="in"。两区域的 field.x、field.y 必须相同，表示同一条分界线经过该参考点。',
 '粒子在分界线上起射：若题目说粒子从 PQ 上的 a 点射出，优先把 a 设为坐标原点 (0,0)，两个 halfplane 的分界线都经过 a；粒子位置 x=0,y=0。水平向右表示 particle.angle=0°，不是沿 PQ 方向。若题目说经过 PQ 上的 b 点且 ab=d，保留 facts：“a、b 均在 PQ 上，ab=d”；d 是符号长度，不能从示意图像素猜测数值。',
 '比荷符号量：若题目只给“比荷为 k=q/m”且没有给具体粒子种类，不得识别为质子、电子或 α 粒子。必须 preset="custom"、chargeSign="positive"，m、q、v 等未给数值的字段保持 null，并设置 demoValues=true，让网页使用明确标记的可编辑演示值；facts/assumptions 中说明 k、v、B 仍是题目符号量，演示值不属于题目已知条件。',
 '几何比例关系非常重要：如果题干已知条件明确给出粒子在磁场中的轨迹半径 r 与磁场某个几何长度 L 的倍数或比例（例如题干写明 r=3R、r 是矩形宽度的 2 倍、r:AB=3:2），必须输出 relation.enabled=true,type="orbit_radius_ratio",source="stem",measureKey 和 ratio。ratio 表示 r/L，例如 3:2 输出 1.5。若比例只出现在选择题选项、例句、反例或待验证假设中，relation 必须关闭。',
 '识别三角形或多边形时，field.points 必须沿边界顺时针或逆时针连续排列；如果图中标有 A、B、C 等顶点名称，应按这些名称的顺序输出坐标，使 sideAB 确实对应图中的 AB 边、sideBC 对应 BC 边。不要在输出顶点坐标时随意重排。',
 '几何参照量 key：圆形磁场半径用 radius；圆弧半径用 arcRadius；矩形宽度/高度/对角线分别用 width/height/diagonal；条带宽度用 stripWidth；三角形或多边形的边用 sideAB、sideBC、sideCD 等。矩形笼统说“边长”时优先暂按 width，并在 warnings 说明可改选；三角形笼统说“边长”时优先 sideAB，若不能确认是等边三角形则在 warnings 说明这一默认选择。',
 '如果题目明确给出速度 v、但没有给出磁感应强度 B，relation.adjust="field"；如果明确给出 B、但没有给出 v，relation.adjust="speed"；如果 v 和 B 都未给出具体数值，默认 relation.adjust="speed"；如果 v 和 B 都明确给定，relation.adjust="none"，只检查物理参数是否满足比例，不能擅自修改题目给定量。',
 '如果题目没有明确给出轨迹半径与某个几何长度的比例关系，relation 必须为 null。不要从示意图的视觉大小推测比例，不要把“运动轨迹是圆形”误解为“轨迹半径等于磁场半径”。',
 'facts 用于保留题干中重要、但不能直接映射为单个实验参数的条件，例如“多个粒子速率不同”“所有粒子从某段圆弧边界射出”“M、N 是圆弧上的指定点”“忽略重力”等。不要因当前模拟器暂不支持多粒子族或指定出口条件就丢弃这些信息；每条简洁记录，最多 16 条。',
 'questions 只用于真正无法从题干或图示判断、且会改变实验含义的关键信息；不能用于要求用户补充题目没有给出的数值。普通不确定性、符号量和演示初值都写入 assumptions 或 warnings。',
  '置信度规则：只有区域形状、关键边界、粒子电性、初速度方向和主要几何关系都能从题目明确确认时，confidence 才可高于 0.85；关键点或方向看不清时降低置信度并写明具体不确定项。',
 '没有圆弧时 field.arc 必须为 null；识别到圆弧时才返回 arc 对象。只返回一个 JSON 对象，不要 Markdown，不要解释推理过程。严格结构：',
 '{"summary":"简短说明","field":{"action":"none","shape":null,"B":null,"direction":null,"x":null,"y":null,"w":null,"h":null,"r":null,"angle":null,"width":null,"points":null,"arc":null,"markers":null,"quadrant":null,"name":null},"fields":[{"action":"update|add|none","shape":"plane|halfplane|strip|rect|circle|triangle|polygon|arcCorner|null","B":null,"direction":"in|out|null","x":null,"y":null,"w":null,"h":null,"r":null,"angle":null,"width":null,"points":null,"arc":null,"markers":null,"quadrant":"NE|NW|SW|SE|null","name":null}],"particle":{"action":"update|add|none","preset":"proton|electron|alpha|neutron|custom|null","label":null,"chargeSign":"positive|negative|neutral|null","m":null,"q":null,"x":null,"y":null,"v":null,"angle":null,"demoValues":false,"anchor":{"kind":"arcCornerO|circleBoundaryPoint","offsetRadius":2,"positionAngle":-90}},"relation":{"enabled":false,"type":"orbit_radius_ratio","fieldIndex":null,"particleIndex":null,"source":"stem|option|null","measureKey":"radius|arcRadius|width|height|diagonal|stripWidth|sideAB|sideBC|null","ratio":null,"adjust":"speed|field|none"},"facts":[],"assumptions":[],"questions":[],"warnings":[],"confidence":0.0}',
 '用户补充或口述内容：'+(text||'无，请从图片识别。')
 ].join('\n');
}
export function buildCompletionRequest({model,content,jsonMode=true}){
 const requestBody={model,thinking:{type:'enabled'},reasoning_effort:'high',max_tokens:8192,messages:[SYSTEM_MESSAGE,{role:'user',content}]};
 if(jsonMode)requestBody.response_format={type:'json_object'};
 return requestBody;
}
async function deepseekFetch(url,options,deadline,attemptMs=ATTEMPT_MS){
 const attemptDeadline=Math.min(Date.now()+attemptMs,deadline);
 const remaining=attemptDeadline-Date.now();
 if(remaining<=0)throw timeoutError();
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),remaining);
 try{
  const response=await fetch(url,{
   ...options,headers:{...options.headers,Authorization:'Bearer '+process.env.DEEPSEEK_API_KEY},
   signal:controller.signal
  });
  const raw=await response.text();
  if(controller.signal.aborted || Date.now()>=attemptDeadline)throw timeoutError();
  return {response,raw};
 }catch(error){
  if(controller.signal.aborted || error.name==='AbortError')throw timeoutError();
  if(error instanceof AssistantError)throw error;
  throw new AssistantError('UPSTREAM_NETWORK','无法连接 AI 模型服务，请稍后重试。');
 }finally{clearTimeout(timer);}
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

async function parseRequest(body,deadline){
 const image=typeof body.imageData==='string'?body.imageData:'',text=typeof body.text==='string'?body.text.slice(0,5000):'';
 if(body.imageData!=null && typeof body.imageData!=='string')throw new AssistantError('INVALID_IMAGE','图片格式无效。',400);
 if(!image&&!text.trim())throw new AssistantError('INVALID_REQUEST','请上传题目照片或输入实验条件。',400);
 if(image)await validateImage(image);
 const prompt=buildPrompt(text,body.current||{}),content=[{type:'text',text:prompt}];
 if(image)content.push({type:'image_url',image_url:{url:image,detail:'original'}});
 const model=process.env.DEEPSEEK_MODEL||'deepseek-flash';
 async function requestCompletion(jsonMode){
  const requestBody=buildCompletionRequest({model,content,jsonMode});
  const {response,raw}=await deepseekFetch('https://api.deepseek.com/chat/completions',{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(requestBody)
  },deadline);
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
  const choice=payload?.choices?.[0];
  if(choice?.finish_reason==='length'){
   throw new AssistantError('MODEL_OUTPUT_TRUNCATED','AI 输出达到长度上限，结果不完整。请裁剪题图或缩短说明。');
  }
  if(!Array.isArray(payload?.choices)||!isRecord(choice?.message)||choice.finish_reason!=='stop'||choice.message.refusal){
   throw new AssistantError('MODEL_INVALID_RESPONSE','AI 未正常完成识别，请重新提交题目。');
  }
  const output=choice.message.content;
  if(typeof output!=='string' && !(Array.isArray(output) && output.every(part=>
   typeof part?.text==='string'||typeof part?.output_text==='string'))){
   throw new AssistantError('MODEL_INVALID_RESPONSE','AI 返回的消息格式异常。');
  }
  return extractCompletion(payload).text;
 }
 let parsed;
 const first=await requestCompletion(true);
 try{parsed=parseJson(first);}
 catch(error){
  // Only a format failure may retry. Keep its cause if there is no useful time left.
  if(!['MODEL_EMPTY_OUTPUT','MODEL_INVALID_JSON'].includes(error.code) || deadline-Date.now()<MIN_RETRY_MS)throw error;
  parsed=parseJson(await requestCompletion(false));
 }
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
   const proposal=await parseRequest(body,deadline);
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
