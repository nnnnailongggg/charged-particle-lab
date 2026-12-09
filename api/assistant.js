import {buildPerceptionPrompt,buildScenePrompt,normalizeEvidence,buildProposalFromResponses} from './recognition.js';
export const config = { maxDuration: 60 };
const ALLOWED_ORIGINS = new Set(['https://nnnnailongggg.github.io','https://charged-particle-lab.vercel.app','http://localhost:4173','http://127.0.0.1:4173']);
const rateBuckets = new Map();
const SHAPES = new Set(['plane','halfplane','strip','rect','circle','triangle','polygon','arcCorner']);
const PRESETS = new Set(['proton','electron','alpha','neutron','custom']);
const SYSTEM_MESSAGE={role:'system',content:'你是严谨的高中物理实验参数提取引擎。一道题可以包含多个相邻或分区磁场，必须逐区识别，不能默认只有一个磁场区域。必须严格区分题干已知条件、示意图信息和选择题选项中的待验证假设；选项中的若/如果/当等条件绝不能当作题干已知条件。先认真分析题干和示意图，再只返回符合指定结构的 JSON；不输出推理文本，不编造缺失条件。'};
function json(res,status,payload){res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(payload));}
export function isAllowedRequestOrigin(origin,method='GET'){
 // Same-origin GET health checks often omit Origin; allow this read-only request.
 // Mutating POST requests must still carry an explicitly trusted origin.
 if(!origin)return method==='GET';
 return isAllowedOrigin(origin);
}
export function isAllowedOrigin(origin){
 if(typeof origin!=='string'||!origin)return false;
 if(ALLOWED_ORIGINS.has(origin))return true;
 try{
  const url=new URL(origin),host=url.hostname.toLowerCase();
  if(url.protocol!=='https:'||url.origin!==origin||url.port||url.username||url.password)return false;
  return host.startsWith('charged-particle-')&&host.endsWith('-3385084461-5353.vercel.app');
 }catch{return false;}
}
function cors(req,res){const origin=req.headers.origin;if(!isAllowedRequestOrigin(origin,req.method))return false;if(!origin)return true;res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');res.setHeader('Access-Control-Max-Age','600');return true;}
function readBody(req){if(req.body&&typeof req.body==='object'&&!Buffer.isBuffer(req.body))return req.body;if(Buffer.isBuffer(req.body))return JSON.parse(req.body.toString('utf8'));if(typeof req.body==='string')return JSON.parse(req.body);return {};}
function allowRate(req){const now=Date.now(),ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'unknown').split(',')[0].trim();const bucket=rateBuckets.get(ip)||{start:now,count:0};if(now-bucket.start>600000){bucket.start=now;bucket.count=0;}bucket.count+=1;rateBuckets.set(ip,bucket);if(rateBuckets.size>5000){for(const [key,value] of rateBuckets){if(now-value.start>1200000)rateBuckets.delete(key);}}return bucket.count<=12;}
function numberOrNull(value,min,max){if(value===null||value===undefined||value==='')return null;const n=Number(value);return Number.isFinite(n)&&n>=min&&n<=max?n:null;}
function textList(value,max=5){return Array.isArray(value)?value.slice(0,max).map(v=>String(v).slice(0,240)):[];}
export function sanitizeProposal(raw){
 if(!raw||typeof raw!=='object')throw new Error('模型没有返回有效的参数对象');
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
 const quadrant=['NE','NW','SW','SE'].includes(field.quadrant)?field.quadrant:'NE';
 const rawPoints=Array.isArray(field.points)&&field.points.length<=90?field.points:null;
 const points=rawPoints&&rawPoints.length>=3&&rawPoints.every(p=>numberOrNull(p&&p.x,-100,100)!==null&&numberOrNull(p&&p.y,-100,100)!==null)?rawPoints.map(p=>({x:numberOrNull(p.x,-100,100),y:numberOrNull(p.y,-100,100)})):null;
 const invalidPolygon=(shape==='polygon'&&!points&&!arc)||(shape==='triangle'&&!points);
 const cleanShape=invalidPolygon?null:shape;
 const directionAliases=new Map([['into_page','in'],['inward','in'],['垂直纸面向里','in'],['向里','in'],['⊗','in'],['×','in'],['out_of_page','out'],['outward','out'],['垂直纸面向外','out'],['向外','out'],['⊙','out'],['·','out']]);
 const directionText=String(field.direction??'').trim().toLowerCase();
 const direction=['in','out'].includes(directionText)?directionText:(directionAliases.get(directionText)||null);
 const fieldHasData=[cleanShape,field.B,direction,field.x,field.y,field.w,field.h,field.r,field.angle,field.width,cleanShape?points:null,arc].some(v=>v!==null&&v!==undefined);
 const presetAliases=new Map([['质子','proton'],['电子','electron'],['α','alpha'],['α粒子','alpha'],['alpha particle','alpha'],['中子','neutron'],['自定义','custom'],['带正电粒子','custom'],['带负电粒子','custom'],['正电粒子','custom'],['负电粒子','custom']]);
 const presetText=String(particle.preset??'').trim().toLowerCase();
 const preset=PRESETS.has(presetText)?presetText:(presetAliases.get(presetText)||(particle.chargeSign?'custom':null));
 const chargeAliases=new Map([['正电','positive'],['带正电','positive'],['正','positive'],['负电','negative'],['带负电','negative'],['负','negative'],['不带电','neutral'],['中性','neutral']]);
 const chargeText=String(particle.chargeSign??'').trim().toLowerCase();
 const chargeSign=['positive','negative','neutral'].includes(chargeText)?chargeText:(chargeAliases.get(chargeText)||null);
 const particleHasData=[preset,particle.label,chargeSign,particle.m,particle.q,particle.x,particle.y,particle.v,particle.angle,particle.demoValues].some(v=>v!==null&&v!==undefined&&v!==false);
 const fieldAction=invalidPolygon?'none':(action(field.action)==='none'&&fieldHasData?'update':action(field.action));
 const particleAction=action(particle.action)==='none'&&particleHasData?'update':action(particle.action);
 const rawMarkers=shape==='circle'&&Array.isArray(field.markers)?field.markers.slice(0,12):[];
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
 if(cleanField.action==='none')Object.keys(cleanField).forEach(k=>{if(k!=='action')cleanField[k]=null;});
 if(cleanParticle.action==='none')Object.keys(cleanParticle).forEach(k=>{if(k!=='action')cleanParticle[k]=null;});
 const warnings=textList(raw.warnings),questions=textList(raw.questions),assumptions=textList(raw.assumptions),facts=textList(raw.facts,16);
 if(shapeAdjusted)warnings.push('区域名称已自动转换为网站支持的磁场类型：'+cleanShape+'。请核对图形边界。');
 if(shapeText&&!requestedShape)warnings.push('识别到当前实验室暂不支持的磁场形状；为避免错误建模，本次不直接应用该形状。');
 if(invalidPolygon)warnings.push('未能完整识别多边形的全部顶点；为避免生成错误区域，本次暂不应用该磁场形状。');
 const relationRaw=raw.relation&&typeof raw.relation==='object'?raw.relation:null;
 const measureKeys=new Set(['radius','arcRadius','width','height','diagonal','stripWidth','sideAB','sideBC','sideCD','sideDE','sideEF','sideFG','sideGH','sideHI','sideIJ','sideJK','sideKL','sideLM','sideMN','sideNO','sideOP','sidePQ','sideQR','sideRS','sideST','sideTU','sideUV','sideVW','sideWX','sideXY','sideYZ','sideZA']);
 let relation=null;
 if(relationRaw&&relationRaw.enabled===true&&relationRaw.type==='orbit_radius_ratio'){
  const source=String(relationRaw.source??'').trim().toLowerCase();
  if(source!=='stem')warnings.push('识别到的轨迹半径比例没有明确证明来自题干已知条件（可能来自选择题选项），为避免把待验证选项误当成已知条件，本次不自动应用该比例。');
  else{
   const measureKey=typeof relationRaw.measureKey==='string'&&measureKeys.has(relationRaw.measureKey)?relationRaw.measureKey:null;
   const ratio=numberOrNull(relationRaw.ratio,.0001,10000);
   if(measureKey&&ratio!==null){
    relation={enabled:true,type:'orbit_radius_ratio',measureKey,ratio,adjust:['speed','field','none'].includes(relationRaw.adjust)?relationRaw.adjust:'speed'};
   }else warnings.push('识别到轨迹半径与几何尺寸的比例关系，但参照量或比例未通过校验；请在比例关系控制面板中设置。');
  }
 }
 const confidence=numberOrNull(raw.confidence,0,1);
 const fields=Array.isArray(raw.fields)?raw.fields.slice(0,8).map((item,index)=>{
  const normalized=sanitizeProposal({field:item,particle:{action:'none'},relation:{enabled:false},facts:[],questions:[],warnings:[],assumptions:[],confidence:confidence??0.5});
  warnings.push(...normalized.warnings.map(message=>`第${index+1}个磁场区域：${message}`));
  return normalized.field;
 }).filter(item=>item&&item.action!=='none'&&item.shape):[];
 return {summary:typeof raw.summary==='string'?raw.summary.slice(0,400):'已完成参数提取。',field:fields.length?{action:'none'}:cleanField,fields,particle:cleanParticle,relation,facts,questions,warnings,assumptions,confidence:confidence===null?0.5:confidence};
}
export function parseJson(text){
 const source=String(text||'').trim();
 if(!source)throw new Error('AI 返回了空内容，模型可能没有生成可解析的 JSON。');
 for(let start=source.indexOf('{');start>=0;start=source.indexOf('{',start+1)){
  let depth=0,inString=false,escaped=false;
  for(let i=start;i<source.length;i++){
   const ch=source[i];
   if(inString){
    if(escaped)escaped=false;
    else if(ch==='\\')escaped=true;
    else if(ch==='"')inString=false;
    continue;
   }
   if(ch==='"'){inString=true;continue;}
   if(ch==='{')depth++;
   else if(ch==='}'){
    depth--;
    if(depth===0){
     try{
      const value=JSON.parse(source.slice(start,i+1));
      if(value&&typeof value==='object'&&!Array.isArray(value))return value;
     }catch{}
     break;
    }
   }
  }
 }
 throw new Error('AI 返回内容不是有效 JSON');
}
export function extractCompletion(payload){
 const choice=payload&&Array.isArray(payload.choices)?payload.choices[0]||{}:{};
 const message=choice.message||{};
 const content=message.content;
 const text=Array.isArray(content)?content.map(part=>part&&String(part.text||part.output_text||'')).join('\n'):(typeof content==='string'?content:'');
 return {text,finishReason:choice.finish_reason||null,refusal:typeof message.refusal==='string'?message.refusal:null};
}
function currentContext(current){const fields=Array.isArray(current.fields)?current.fields:[],particles=Array.isArray(current.particles)?current.particles:[],field=fields.find(x=>x.id===current.selectedField)||fields[0]||null,particle=particles.find(x=>x.id===current.selectedParticle)||particles[0]||null;const pick=(obj,keys)=>obj?Object.fromEntries(keys.filter(k=>obj[k]!==undefined).map(k=>[k,obj[k]])):null;return {selectedField:pick(field,['id','shape','B','direction','x','y','w','h','r','angle','width','points','arc','quadrant','enabled','name']),fields:fields.slice(0,8).map(item=>pick(item,['id','shape','B','direction','x','y','angle','enabled','name'])),selectedParticle:pick(particle,['id','preset','label','m','q','x','y','v','angle','anchor']),fieldCount:fields.length,particleCount:particles.length};}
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
 '{"summary":"简短说明","field":{"action":"none","shape":null,"B":null,"direction":null,"x":null,"y":null,"w":null,"h":null,"r":null,"angle":null,"width":null,"points":null,"arc":null,"markers":null,"quadrant":null,"name":null},"fields":[{"action":"update|add|none","shape":"plane|halfplane|strip|rect|circle|triangle|polygon|arcCorner|null","B":null,"direction":"in|out|null","x":null,"y":null,"w":null,"h":null,"r":null,"angle":null,"width":null,"points":null,"arc":null,"markers":null,"quadrant":"NE|NW|SW|SE|null","name":null}],"particle":{"action":"update|add|none","preset":"proton|electron|alpha|neutron|custom|null","label":null,"chargeSign":"positive|negative|neutral|null","m":null,"q":null,"x":null,"y":null,"v":null,"angle":null,"demoValues":false,"anchor":{"kind":"arcCornerO|circleBoundaryPoint","offsetRadius":2,"positionAngle":-90}},"relation":{"enabled":false,"type":"orbit_radius_ratio","source":"stem|option|null","measureKey":"radius|arcRadius|width|height|diagonal|stripWidth|sideAB|sideBC|null","ratio":null,"adjust":"speed|field|none"},"facts":[],"assumptions":[],"questions":[],"warnings":[],"confidence":0.0}',
 '用户补充或口述内容：'+(text||'无，请从图片识别。')
 ].join('\n');
}
export function stageRequestOptions(stage){
 if(stage==='evidence')return {thinkingType:'disabled',reasoningEffort:null,maxTokens:4096,includeImage:true,timeoutMs:20000};
 return {thinkingType:'enabled',reasoningEffort:'low',maxTokens:8192,includeImage:false,timeoutMs:22000};
}
export function buildCompletionRequest({model,content,messages,jsonMode=true,system=SYSTEM_MESSAGE,thinkingType='disabled',reasoningEffort=null,maxTokens=4096}){
 const userMessages=Array.isArray(messages)?messages:[{role:'user',content}];
 const requestBody={model,max_tokens:maxTokens,messages:[system,...userMessages],thinking:{type:thinkingType}};
 if(thinkingType==='enabled'&&reasoningEffort)requestBody.reasoning_effort=reasoningEffort;
 if(jsonMode)requestBody.response_format={type:'json_object'};
 return requestBody;
}
export function parseStageCompletion(completion,stage){
 const label=stage==='evidence'?'题干与图示证据提取':'物理场景建模';
 if(completion.finishReason==='length')throw new Error(label+'输出达到长度上限；为避免不完整场景，本次不会重试或应用。请裁剪题图后重试。');
 if(!completion.text?.trim())throw new Error(completion.refusal||label+'没有返回有效内容，请更换清晰题图后重试。');
 try{return parseJson(completion.text);}
 catch{throw new Error(label+'已返回内容，但结构化结果无法解析；本次不会应用不完整配置，请重试。');}
}
async function deepseekRequest(url,options,timeoutMs=18000){
 const key=process.env.DEEPSEEK_API_KEY;
 if(!key)throw new Error('尚未配置 DeepSeek API Key，请先在 Vercel 环境变量中设置 DEEPSEEK_API_KEY。');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{
  const response=await fetch(url,{...options,headers:{...(options.headers||{}),Authorization:'Bearer '+key},signal:controller.signal});
  // Keep the abort timer active while consuming the response body. Previously it
  // was cleared as soon as headers arrived, so a stalled body could occupy the
  // Vercel function until its hard 60-second timeout.
  const raw=await response.text();
  return {response,raw};
 }finally{clearTimeout(timer);}
}
export function normalizeImageDataUrl(image){
 const match=typeof image==='string'?image.match(/^data:image\\/(jpeg|png|webp);base64,([A-Za-z0-9+/=\\s]+)$/i):null;
 if(!match)throw new Error('图片格式无效，请重新选择 JPEG、PNG 或 WebP 图片。');
 const encoded=match[2].replace(/\\s/g,'');
 if(!encoded||encoded.length%4===1)throw new Error('图片 Base64 编码不完整，请重新选择图片。');
 const bytes=Buffer.from(encoded,'base64');
 const canonical=bytes.toString('base64');
 if(!bytes.length||canonical.replace(/=+$/,'')!==encoded.replace(/=+$/,''))throw new Error('图片数据编码异常，请重新选择图片。');
 let mime=null;
 if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)mime='image/jpeg';
 else if(bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))mime='image/png';
 else if(bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')mime='image/webp';
 if(!mime)throw new Error('图片内容与支持的 JPEG、PNG、WebP 格式不匹配，请重新选择图片。');
 return 'data:'+mime+';base64,'+canonical;
}
async function parseRequest(body){
 let image=typeof body.imageData==='string'?body.imageData:'',text=typeof body.text==='string'?body.text.slice(0,5000):'';
 if(!image&&!text)throw new Error('请上传题目照片或输入实验条件');
 if(image)image=normalizeImageDataUrl(image);
 if(image&&image.length>3.4*1024*1024)throw new Error('图片过大，请压缩后重新上传');
 const model=process.env.DEEPSEEK_MODEL||'deepseek-flash';
 const current=currentContext(body.current||{});
 const systemFor={evidence:{role:'system',content:'你只负责从高中物理题目中提取可核对的文字与图示证据。不要直接生成实验配置，不要解题，不要把选择题选项当作已知条件。输出符合 JSON 结构的证据清单。'},scene:{role:'system',content:'你是高中物理场景建模器。根据原题和证据清单生成 Physics Scene IR。必须保留证据来源、未知量和区域关系；不得编造题目条件。输出符合 JSON 结构的场景对象。'}};
 const requestDeadline=Date.now()+52000;
 async function requestCompletion(stagePrompt,stage){
  const settings=stageRequestOptions(stage);
  const remaining=requestDeadline-Date.now();
  if(remaining<3000)throw new Error('AI 识别已接近服务器处理时限，请裁剪题目图片后重试。');
  const timeoutMs=Math.max(1000,Math.min(settings.timeoutMs,remaining-2500));
  const userContent=[{type:'text',text:stagePrompt}];
  // The first stage extracts all visual evidence. The second stage consumes
  // that structured evidence instead of sending the same image a second time.
  if(image&&settings.includeImage)userContent.push({type:'image_url',image_url:{url:image}});
  const requestBody=buildCompletionRequest({
   model,messages:[{role:'user',content:userContent}],system:systemFor[stage],
   thinkingType:settings.thinkingType,reasoningEffort:settings.reasoningEffort,maxTokens:settings.maxTokens
  });
  const started=Date.now();
  let result;
  try{
   result=await deepseekRequest('https://api.deepseek.com/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(requestBody)},timeoutMs);
  }catch(error){
   if(error?.name==='AbortError')throw new Error((stage==='evidence'?'题干与图示证据提取':'物理场景建模')+'超过 '+Math.round(timeoutMs/1000)+' 秒仍未完成，已主动停止，避免网页等待至 504。请裁剪题目图片后重试。');
   throw error;
  }
  const {response,raw}=result;
  console.info('[AI assistant] stage completed',{stage,model,elapsedMs:Date.now()-started,status:response.status,hasImage:settings.includeImage&&!!image,responseChars:raw.length});
  if(!response.ok){
   console.error('[AI assistant] DeepSeek upstream request failed',{stage,model,status:response.status,hasImage:settings.includeImage&&!!image,imageLength:settings.includeImage?image.length:0,body:raw.slice(0,1200)});
   if(response.status===401)throw new Error('DeepSeek API Key 无效或未授权，请检查 Vercel 中的 DEEPSEEK_API_KEY。');
   if(response.status===402)throw new Error('DeepSeek API 余额不足，请前往 DeepSeek 开放平台充值。');
   if(response.status===429)throw new Error('AI 服务请求较多，请稍后重试。');
   throw new Error((stage==='evidence'?'题目证据提取':'物理场景建模')+'服务暂时不可用（'+response.status+'）');
  }
  let payload;try{payload=JSON.parse(raw);}catch{throw new Error('AI 服务返回格式异常');}
  return extractCompletion(payload);
 }
 async function runStage(stagePrompt,stage){
  return parseStageCompletion(await requestCompletion(stagePrompt,stage),stage);
 }

 const evidenceRaw=await runStage(buildPerceptionPrompt(text),'evidence');
 const evidence=normalizeEvidence(evidenceRaw);
 if(!evidence.items.length&&!evidence.stemText&&!text)throw new Error('未能从图片中提取到可核对的题干或图示证据。');
 const sceneRaw=await runStage(buildScenePrompt(text,evidence,current),'scene');
 return buildProposalFromResponses(evidence,sceneRaw);
}
async function transcribeRequest(body){
 const audio=typeof body.audioBase64==='string'?body.audioBase64:'';
 const mediaType=typeof body.mediaType==='string'?body.mediaType:'';
 if(!audio||audio.length>3.8*1024*1024)throw new Error('录音为空或文件过大');
 if(mediaType!=='audio/wav')throw new Error('录音格式不正确，请重新录制');
 const audioBuffer=Buffer.from(audio,'base64');
 if(audioBuffer.length>8*1024*1024)throw new Error('录音超过 DeepSeek 的 8 MiB 限制，请缩短录音');
 if(audioBuffer.length<44||audioBuffer.toString('ascii',0,4)!=='RIFF'||audioBuffer.toString('ascii',8,12)!=='WAVE')throw new Error('录音 WAV 文件结构无效，请重新录制');
 if(audioBuffer.readUInt16LE(20)!==1||audioBuffer.readUInt16LE(22)!==1||audioBuffer.readUInt16LE(34)!==16)throw new Error('录音必须为 16 位 PCM 单声道 WAV 格式');
 const form=new FormData();
 form.append('file',new Blob([audioBuffer],{type:'audio/wav'}),'physics-lab-voice.wav');
 const {response,raw}=await deepseekRequest('https://api.deepseek.com/v1/tools/asr',{method:'POST',body:form},18000);
 if(!response.ok){
  if(response.status===401)throw new Error('DeepSeek API Key 无效或未授权，请检查 Vercel 环境变量。');
  if(response.status===402)throw new Error('DeepSeek API 余额不足，请前往 DeepSeek 开放平台充值。');
  if(response.status===429)throw new Error('DeepSeek 语音识别请求较多，请稍后重试。');
  if(response.status===413)throw new Error('录音文件超过 DeepSeek 的大小限制。');
  throw new Error('DeepSeek 语音转写暂时不可用（'+response.status+'）');
 }
 let result;try{result=JSON.parse(raw);}catch{throw new Error('DeepSeek 语音服务返回格式异常');}
 return {text:String(result.text||'').slice(0,5000),language:null,durationInSeconds:Number.isFinite(result.duration_ms)?result.duration_ms/1000:null};
}
export default async function handler(req,res){
 if(!cors(req,res)){json(res,403,{message:'请求来源不被允许'});return;}
 if(req.method==='OPTIONS'){res.statusCode=204;res.end();return;}
 if(req.method==='GET'){json(res,200,{ok:true,enabled:process.env.AI_ASSISTANT_ENABLED==='true'&&!!process.env.DEEPSEEK_API_KEY,features:['photo-question','voice-description','staged-evidence-extraction','physics-scene-ir','deterministic-validation']});return;}
 if(req.method!=='POST'){json(res,405,{message:'只支持 POST 请求'});return;}
 if(process.env.AI_ASSISTANT_ENABLED!=='true'||!process.env.DEEPSEEK_API_KEY){json(res,503,{code:'AI_DISABLED',message:!process.env.DEEPSEEK_API_KEY?'尚未配置 DeepSeek API Key。':'AI 识别服务尚未启用。'});return;}
 const length=Number(req.headers['content-length']||0);
 if(length>4.2*1024*1024){json(res,413,{message:'上传内容过大，请缩小照片或缩短录音。'});return;}
 if(!allowRate(req)){json(res,429,{message:'请求过于频繁，请稍后再试。'});return;}
 let body;try{body=readBody(req);}catch{json(res,400,{message:'请求内容不是有效 JSON'});return;}
 if(JSON.stringify(body).length>4.2*1024*1024){json(res,413,{message:'上传内容过大，请缩小照片或缩短录音。'});return;}
 try{
  if(body.action==='parse'){const proposal=await parseRequest(body);json(res,200,{ok:true,proposal});return;}
  if(body.action==='transcribe'){const result=await transcribeRequest(body);json(res,200,{ok:true,...result});return;}
  json(res,400,{message:'未知的 AI 助手操作'});return;
 }catch(error){
  const message=error&&error.name==='AbortError'?'AI 处理超时，请稍后重试。':String(error&&error.message||'AI 服务发生未知错误').slice(0,220);
  json(res,502,{message});return;
 }
}
