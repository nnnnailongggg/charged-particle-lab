export const config = { maxDuration: 30 };
const ALLOWED_ORIGINS = new Set(['https://nnnnailongggg.github.io','https://charged-particle-lab.vercel.app','http://localhost:4173','http://127.0.0.1:4173']);
const rateBuckets = new Map();
const SHAPES = new Set(['plane','halfplane','strip','rect','circle','triangle','polygon']);
const PRESETS = new Set(['proton','electron','alpha','neutron','custom']);
function json(res,status,payload){res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(payload));}
function cors(req,res){const origin=req.headers.origin;if(!origin||!ALLOWED_ORIGINS.has(origin))return false;res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');res.setHeader('Access-Control-Max-Age','600');return true;}
function readBody(req){if(req.body&&typeof req.body==='object'&&!Buffer.isBuffer(req.body))return req.body;if(Buffer.isBuffer(req.body))return JSON.parse(req.body.toString('utf8'));if(typeof req.body==='string')return JSON.parse(req.body);return {};}
function allowRate(req){const now=Date.now(),ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'unknown').split(',')[0].trim();const bucket=rateBuckets.get(ip)||{start:now,count:0};if(now-bucket.start>600000){bucket.start=now;bucket.count=0;}bucket.count+=1;rateBuckets.set(ip,bucket);if(rateBuckets.size>5000){for(const [key,value] of rateBuckets){if(now-value.start>1200000)rateBuckets.delete(key);}}return bucket.count<=12;}
function numberOrNull(value,min,max){if(value===null||value===undefined||value==='')return null;const n=Number(value);return Number.isFinite(n)&&n>=min&&n<=max?n:null;}
function textList(value,max=5){return Array.isArray(value)?value.slice(0,max).map(v=>String(v).slice(0,240)):[];}
export function sanitizeProposal(raw){
 if(!raw||typeof raw!=='object')throw new Error('模型没有返回有效的参数对象');
 const action=v=>['update','add','none'].includes(v)?v:'none',field=raw.field&&typeof raw.field==='object'?raw.field:{},particle=raw.particle&&typeof raw.particle==='object'?raw.particle:{};
 const shape=SHAPES.has(field.shape)?field.shape:null,preset=PRESETS.has(particle.preset)?particle.preset:null;
 const points=Array.isArray(field.points)?field.points.slice(0,30).map(p=>({x:numberOrNull(p&&p.x,-100,100),y:numberOrNull(p&&p.y,-100,100)})).filter(p=>p.x!==null&&p.y!==null):null;
 const cleanField={action:action(field.action),shape,B:numberOrNull(field.B,0,100),direction:['in','out'].includes(field.direction)?field.direction:null,x:numberOrNull(field.x,-100,100),y:numberOrNull(field.y,-100,100),w:numberOrNull(field.w,.0001,100),h:numberOrNull(field.h,.0001,100),r:numberOrNull(field.r,.0001,100),angle:numberOrNull(field.angle,-3600,3600),width:numberOrNull(field.width,.0001,100),points:points&&points.length>=3?points:null,name:typeof field.name==='string'?field.name.slice(0,60):null};
 const cleanParticle={action:action(particle.action),preset,label:typeof particle.label==='string'?particle.label.slice(0,50):null,m:numberOrNull(particle.m,1e-40,1e-12),q:numberOrNull(particle.q,-1e-12,1e-12),x:numberOrNull(particle.x,-100,100),y:numberOrNull(particle.y,-100,100),v:numberOrNull(particle.v,0,1e9),angle:numberOrNull(particle.angle,-3600,3600)};
 if(cleanField.points&&cleanField.shape!=='polygon'&&cleanField.shape!=='triangle')cleanField.points=null;
 if(cleanField.action==='none')Object.keys(cleanField).forEach(k=>{if(k!=='action')cleanField[k]=null;});
 if(cleanParticle.action==='none')Object.keys(cleanParticle).forEach(k=>{if(k!=='action')cleanParticle[k]=null;});
 const warnings=textList(raw.warnings),questions=textList(raw.questions);
 if(Array.isArray(field.points)&&field.points.length>=3&&!cleanField.points)warnings.push('多边形顶点坐标未通过校验，未应用该几何参数。');
 const confidence=numberOrNull(raw.confidence,0,1);
 return {summary:typeof raw.summary==='string'?raw.summary.slice(0,400):'已完成参数提取。',field:cleanField,particle:cleanParticle,questions,warnings,confidence:confidence===null?0.5:confidence};
}
export function parseJson(text){
 const marker=String.fromCharCode(96).repeat(3);let source=String(text||'').trim();if(source.startsWith(marker)){source=source.slice(marker.length).trim();if(source.toLowerCase().startsWith('json'))source=source.slice(4).trim();}if(source.endsWith(marker))source=source.slice(0,-marker.length).trim();
 const start=source.indexOf('{'),end=source.lastIndexOf('}');
 if(start<0||end<=start)throw new Error('AI 返回内容不是有效 JSON');
 return JSON.parse(source.slice(start,end+1));
}
function currentContext(current){const fields=Array.isArray(current.fields)?current.fields:[],particles=Array.isArray(current.particles)?current.particles:[],field=fields.find(x=>x.id===current.selectedField)||fields[0]||null,particle=particles.find(x=>x.id===current.selectedParticle)||particles[0]||null;const pick=(obj,keys)=>obj?Object.fromEntries(keys.filter(k=>obj[k]!==undefined).map(k=>[k,obj[k]])):null;return {selectedField:pick(field,['id','shape','B','direction','x','y','w','h','r','angle','width','points','enabled','name']),selectedParticle:pick(particle,['id','preset','label','m','q','x','y','v','angle']),fieldCount:fields.length,particleCount:particles.length};}
export function buildPrompt(text,current){
 return [
 '你是高中物理实验参数提取器，不负责求解题目。只把题干和示意图中明确给出的实验条件转换成网站参数。',
 '坐标约定：x 向右、y 向上；初速度方向角从 +x 轴逆时针为正，单位 degree。',
 '单位必须换算为 SI：B 用 T，位置和长度用 m，质量用 kg，电荷量用 C，速度用 m/s，角度用 degree。',
 '磁场方向：⊙、垂直纸面向外 -> out；⊗、×、垂直纸面向里 -> in。B 只填写非负大小，方向单独填写。',
 '粒子预设：质子 proton (m=1.67262192369e-27 kg, q=1.602176634e-19 C)；电子 electron (m=9.1093837015e-31 kg, q=-1.602176634e-19 C)；α 粒子 alpha (m=6.6421562664e-27 kg, q=3.204353268e-19 C)；中子 neutron (m=1.6605390666e-27 kg, q=0 C)。自定义粒子 custom 需要题目明确给出质量和电荷量。',
 '不要从不按比例的示意图猜测长度或数值。只在题干、标注、坐标刻度或明确比例中有依据时填写数值。图形只可识别其形状；若尺寸不明，保留 null。',
 '未明确提及的参数一律返回 null，表示沿用当前实验值；不得自行补默认值。当前实验参数如下：'+JSON.stringify(currentContext(current)),
  '如果当前选中磁场或粒子已经有参数，题目未提及的参数应沿用当前值，不要为此追问；只有当前值也不存在且影响实验时才提出问题。',
  '若题目明确描述改变现有实验，field.action / particle.action 用 update；明确要求添加新的区域或粒子时用 add；没有涉及则用 none。默认修改当前选中对象，不要删除其他对象。',
 '当前网页每次自动配置支持一个磁场区域和一个粒子。如果题目要求多个不同区域或多个粒子，请把需要用户确认的事项写入 questions，不要擅自丢弃对象。',
 '若磁场方向、电荷正负、入射方向或关键数值无法从文字/符号确定，放入 questions。普通的不重要不确定性放 warnings。',
 '只返回一个 JSON 对象，不要 Markdown，不要解释推理过程。严格结构：',
 '{"summary":"简短说明","field":{"action":"update|add|none","shape":"plane|halfplane|strip|rect|circle|triangle|polygon|null","B":null,"direction":"in|out|null","x":null,"y":null,"w":null,"h":null,"r":null,"angle":null,"width":null,"points":null,"name":null},"particle":{"action":"update|add|none","preset":"proton|electron|alpha|neutron|custom|null","label":null,"m":null,"q":null,"x":null,"y":null,"v":null,"angle":null},"questions":[],"warnings":[],"confidence":0.0}',
 '用户补充或口述内容：'+(text||'无，请从图片识别。')
 ].join('\n');
}
async function gatewayFetch(url,options){const token=process.env.AI_GATEWAY_API_KEY||process.env.VERCEL_OIDC_TOKEN;if(!token)throw new Error('AI Gateway 未配置可用的服务凭证');const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),26000);try{return await fetch(url,{...options,signal:controller.signal});}finally{clearTimeout(timer);}}
async function parseRequest(body){
 const image=typeof body.imageData==='string'?body.imageData:'',text=typeof body.text==='string'?body.text.slice(0,5000):'';
 if(!image&&!text)throw new Error('请上传题目照片或输入实验条件');
 if(image&&!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image))throw new Error('图片格式无效');
 if(image&&image.length>3.4*1024*1024)throw new Error('图片过大，请压缩后重新上传');
 const prompt=buildPrompt(text,body.current||{}),content=[{type:'text',text:prompt}];
 if(image)content.push({type:'image_url',image_url:{url:image}});
 const token=process.env.AI_GATEWAY_API_KEY||process.env.VERCEL_OIDC_TOKEN;
 const response=await gatewayFetch('https://ai-gateway.vercel.sh/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.AI_ASSISTANT_MODEL||'anthropic/claude-sonnet-5.5',temperature:0,max_tokens:2200,messages:[{role:'system',content:'你是严谨的高中物理实验参数抽取引擎。只返回符合用户指定结构的 JSON，不编造缺失条件。'},{role:'user',content}]})});
 const raw=await response.text();
 if(!response.ok){if(response.status===401)throw new Error('AI 服务认证失败，请检查 Vercel OIDC 配置。');if(response.status===402)throw new Error('AI 服务额度不足，请先检查 AI Gateway 余额或预算。');if(response.status===429)throw new Error('AI 服务请求较多，请稍后重试。');throw new Error('题目识别服务暂时不可用（'+response.status+'）');}
 let payload;try{payload=JSON.parse(raw);}catch{throw new Error('AI 服务返回格式异常');}
 const message=payload.choices&&payload.choices[0]&&payload.choices[0].message&&payload.choices[0].message.content;
 const textOut=Array.isArray(message)?message.map(x=>x.text||'').join('\n'):message;
 if(typeof textOut!=='string')throw new Error('AI 没有返回参数内容');
 return sanitizeProposal(parseJson(textOut));
}
async function transcribeRequest(body){
 const audio=typeof body.audioBase64==='string'?body.audioBase64:'',mediaType=typeof body.mediaType==='string'?body.mediaType:'';
 const allowed=new Set(['audio/webm','audio/mp4','audio/mpeg','audio/wav','audio/ogg','audio/flac','audio/x-wav']);
 if(!audio||audio.length>3.8*1024*1024)throw new Error('录音为空或文件过大');
 if(!allowed.has(mediaType))throw new Error('不支持该录音格式，请使用 Safari 或 Chrome 重新录制');
 const token=process.env.AI_GATEWAY_API_KEY||process.env.VERCEL_OIDC_TOKEN;
 const response=await gatewayFetch('https://ai-gateway.vercel.sh/v4/ai/transcription-model',{method:'POST',headers:{Authorization:'Bearer '+token,'ai-gateway-protocol-version':'0.0.1','ai-transcription-model-specification-version':'4','ai-model-id':process.env.AI_TRANSCRIPTION_MODEL||'openai/gpt-transcribe','Content-Type':'application/json'},body:JSON.stringify({audio,mediaType})});
 const raw=await response.text();
 if(!response.ok){if(response.status===401)throw new Error('AI 服务认证失败，请检查 Vercel OIDC 配置。');if(response.status===402)throw new Error('AI 服务额度不足，请先检查 AI Gateway 余额或预算。');if(response.status===429)throw new Error('语音识别请求较多，请稍后重试。');throw new Error('语音转写暂时不可用（'+response.status+'）');}
 let result;try{result=JSON.parse(raw);}catch{throw new Error('语音服务返回格式异常');}
 return {text:String(result.text||'').slice(0,5000),language:result.language||null,durationInSeconds:result.durationInSeconds||null};
}
export default async function handler(req,res){
 if(!cors(req,res)){json(res,403,{message:'请求来源不被允许'});return;}
 if(req.method==='OPTIONS'){res.statusCode=204;res.end();return;}
 if(req.method==='GET'){json(res,200,{ok:true,enabled:process.env.AI_ASSISTANT_ENABLED==='true',features:['photo-question','voice-description']});return;}
 if(req.method!=='POST'){json(res,405,{message:'只支持 POST 请求'});return;}
 if(process.env.AI_ASSISTANT_ENABLED!=='true'){json(res,503,{code:'AI_DISABLED',message:'AI 识别服务尚未启用。'});return;}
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
),'');
 const start=source.indexOf('{'),end=source.lastIndexOf('}');
 if(start<0||end<=start)throw new Error('AI 返回内容不是有效 JSON');
 return JSON.parse(source.slice(start,end+1));
}
function currentContext(current){const fields=Array.isArray(current.fields)?current.fields:[],particles=Array.isArray(current.particles)?current.particles:[],field=fields.find(x=>x.id===current.selectedField)||fields[0]||null,particle=particles.find(x=>x.id===current.selectedParticle)||particles[0]||null;const pick=(obj,keys)=>obj?Object.fromEntries(keys.filter(k=>obj[k]!==undefined).map(k=>[k,obj[k]])):null;return {selectedField:pick(field,['id','shape','B','direction','x','y','w','h','r','angle','width','points','enabled','name']),selectedParticle:pick(particle,['id','preset','label','m','q','x','y','v','angle']),fieldCount:fields.length,particleCount:particles.length};}
export function buildPrompt(text,current){
 return [
 '你是高中物理实验参数提取器，不负责求解题目。只把题干和示意图中明确给出的实验条件转换成网站参数。',
 '坐标约定：x 向右、y 向上；初速度方向角从 +x 轴逆时针为正，单位 degree。',
 '单位必须换算为 SI：B 用 T，位置和长度用 m，质量用 kg，电荷量用 C，速度用 m/s，角度用 degree。',
 '磁场方向：⊙、垂直纸面向外 -> out；⊗、×、垂直纸面向里 -> in。B 只填写非负大小，方向单独填写。',
 '粒子预设：质子 proton (m=1.67262192369e-27 kg, q=1.602176634e-19 C)；电子 electron (m=9.1093837015e-31 kg, q=-1.602176634e-19 C)；α 粒子 alpha (m=6.6421562664e-27 kg, q=3.204353268e-19 C)；中子 neutron (m=1.6605390666e-27 kg, q=0 C)。自定义粒子 custom 需要题目明确给出质量和电荷量。',
 '不要从不按比例的示意图猜测长度或数值。只在题干、标注、坐标刻度或明确比例中有依据时填写数值。图形只可识别其形状；若尺寸不明，保留 null。',
 '未明确提及的参数一律返回 null，表示沿用当前实验值；不得自行补默认值。当前实验参数如下：'+JSON.stringify(currentContext(current)),
 '若题目明确描述改变现有实验，field.action / particle.action 用 update；明确要求添加新的区域或粒子时用 add；没有涉及则用 none。默认修改当前选中对象，不要删除其他对象。',
 '当前网页每次自动配置支持一个磁场区域和一个粒子。如果题目要求多个不同区域或多个粒子，请把需要用户确认的事项写入 questions，不要擅自丢弃对象。',
 '若磁场方向、电荷正负、入射方向或关键数值无法从文字/符号确定，放入 questions。普通的不重要不确定性放 warnings。',
 '只返回一个 JSON 对象，不要 Markdown，不要解释推理过程。严格结构：',
 '{"summary":"简短说明","field":{"action":"update|add|none","shape":"plane|halfplane|strip|rect|circle|triangle|polygon|null","B":null,"direction":"in|out|null","x":null,"y":null,"w":null,"h":null,"r":null,"angle":null,"width":null,"points":null,"name":null},"particle":{"action":"update|add|none","preset":"proton|electron|alpha|neutron|custom|null","label":null,"m":null,"q":null,"x":null,"y":null,"v":null,"angle":null},"questions":[],"warnings":[],"confidence":0.0}',
 '用户补充或口述内容：'+(text||'无，请从图片识别。')
 ].join('\\n');
}
async function gatewayFetch(url,options){const token=process.env.AI_GATEWAY_API_KEY||process.env.VERCEL_OIDC_TOKEN;if(!token)throw new Error('AI Gateway 未配置可用的服务凭证');const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),26000);try{return await fetch(url,{...options,signal:controller.signal});}finally{clearTimeout(timer);}}
async function parseRequest(body){
 const image=typeof body.imageData==='string'?body.imageData:'',text=typeof body.text==='string'?body.text.slice(0,5000):'';
 if(!image&&!text)throw new Error('请上传题目照片或输入实验条件');
 if(image&&!/^data:image\\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image))throw new Error('图片格式无效');
 if(image&&image.length>3.4*1024*1024)throw new Error('图片过大，请压缩后重新上传');
 const prompt=buildPrompt(text,body.current||{}),content=[{type:'text',text:prompt}];
 if(image)content.push({type:'image_url',image_url:{url:image}});
 const token=process.env.AI_GATEWAY_API_KEY||process.env.VERCEL_OIDC_TOKEN;
 const response=await gatewayFetch('https://ai-gateway.vercel.sh/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.AI_ASSISTANT_MODEL||'anthropic/claude-sonnet-5.5',temperature:0,max_tokens:2200,messages:[{role:'system',content:'你是严谨的高中物理实验参数抽取引擎。只返回符合用户指定结构的 JSON，不编造缺失条件。'},{role:'user',content}]})});
 const raw=await response.text();
 if(!response.ok){if(response.status===401)throw new Error('AI 服务认证失败，请检查 Vercel OIDC 配置。');if(response.status===402)throw new Error('AI 服务额度不足，请先检查 AI Gateway 余额或预算。');if(response.status===429)throw new Error('AI 服务请求较多，请稍后重试。');throw new Error('题目识别服务暂时不可用（'+response.status+'）');}
 let payload;try{payload=JSON.parse(raw);}catch{throw new Error('AI 服务返回格式异常');}
 const message=payload.choices&&payload.choices[0]&&payload.choices[0].message&&payload.choices[0].message.content;
 const textOut=Array.isArray(message)?message.map(x=>x.text||'').join('\\n'):message;
 if(typeof textOut!=='string')throw new Error('AI 没有返回参数内容');
 return sanitizeProposal(parseJson(textOut));
}
async function transcribeRequest(body){
 const audio=typeof body.audioBase64==='string'?body.audioBase64:'',mediaType=typeof body.mediaType==='string'?body.mediaType:'';
 const allowed=new Set(['audio/webm','audio/mp4','audio/mpeg','audio/wav','audio/ogg','audio/flac','audio/x-wav']);
 if(!audio||audio.length>3.8*1024*1024)throw new Error('录音为空或文件过大');
 if(!allowed.has(mediaType))throw new Error('不支持该录音格式，请使用 Safari 或 Chrome 重新录制');
 const token=process.env.AI_GATEWAY_API_KEY||process.env.VERCEL_OIDC_TOKEN;
 const response=await gatewayFetch('https://ai-gateway.vercel.sh/v4/ai/transcription-model',{method:'POST',headers:{Authorization:'Bearer '+token,'ai-gateway-protocol-version':'0.0.1','ai-transcription-model-specification-version':'4','ai-model-id':process.env.AI_TRANSCRIPTION_MODEL||'openai/gpt-transcribe','Content-Type':'application/json'},body:JSON.stringify({audio,mediaType})});
 const raw=await response.text();
 if(!response.ok){if(response.status===401)throw new Error('AI 服务认证失败，请检查 Vercel OIDC 配置。');if(response.status===402)throw new Error('AI 服务额度不足，请先检查 AI Gateway 余额或预算。');if(response.status===429)throw new Error('语音识别请求较多，请稍后重试。');throw new Error('语音转写暂时不可用（'+response.status+'）');}
 let result;try{result=JSON.parse(raw);}catch{throw new Error('语音服务返回格式异常');}
 return {text:String(result.text||'').slice(0,5000),language:result.language||null,durationInSeconds:result.durationInSeconds||null};
}
export default async function handler(req,res){
 if(!cors(req,res)){json(res,403,{message:'请求来源不被允许'});return;}
 if(req.method==='OPTIONS'){res.statusCode=204;res.end();return;}
 if(req.method==='GET'){json(res,200,{ok:true,enabled:process.env.AI_ASSISTANT_ENABLED==='true',features:['photo-question','voice-description']});return;}
 if(req.method!=='POST'){json(res,405,{message:'只支持 POST 请求'});return;}
 if(process.env.AI_ASSISTANT_ENABLED!=='true'){json(res,503,{code:'AI_DISABLED',message:'AI 识别服务尚未启用。'});return;}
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
