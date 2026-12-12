import {matchesContainer} from './image-container.js?v=1.10.1';
import {validProposal} from './ai-contract.js?v=1.10.2';

export function assistantUrl(hostname,override){
  return override || (hostname.endsWith('.github.io')
    ? 'https://charged-particle-lab.vercel.app/api/assistant' : '/api/assistant');
}
const $=id=>document.getElementById(id);
const shapeNames={plane:'无限大匀强磁场',halfplane:'单边界磁场',strip:'平行双边界磁场',rect:'矩形磁场',circle:'圆形磁场',triangle:'三角形磁场',polygon:'复合边界 / 圆弧区域',arcCorner:'直角边界 + 四分之一圆弧外侧区域'};
const fmt=(v,d=4)=>Number.isFinite(Number(v))?String(Number(Number(v).toFixed(d))):'未提供';
function setStatus(message,type=''){const el=$('aiStatus');el.textContent=message;el.className='ai-status'+(type?' '+type:'');}
async function compressImage(file){
  if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error('请选择 PNG、JPEG 或 WebP 图片。HEIC / HEIF 请先转换格式。');
  if(!file.size||file.size>20*1024*1024)throw new Error('照片为空或超过 20 MiB，请先裁剪。');
  if(!matchesContainer(new Uint8Array(await file.arrayBuffer()),file.type))throw new Error('图片损坏或文件格式不匹配。');
  const maxBytes=2.45*1024*1024,url=URL.createObjectURL(file);
  try{
    const image=new Image();image.src=url;
    await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('图片读取失败，请换一张照片。'));});
    if(image.naturalWidth*image.naturalHeight>50000000 || Math.max(image.naturalWidth,image.naturalHeight)>12000)
      throw new Error('照片分辨率过高，请先裁剪。');
    const supported=['image/jpeg','image/png'];
    if(supported.includes(file.type)&&file.size<=maxBytes&&Math.max(image.naturalWidth,image.naturalHeight)<=2600){
      return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('图片读取失败。'));reader.readAsDataURL(file);});
    }
    const maxSide=2400,scale=Math.min(1,maxSide/Math.max(image.naturalWidth,image.naturalHeight));
    let width=Math.max(1,Math.round(image.naturalWidth*scale)),height=Math.max(1,Math.round(image.naturalHeight*scale));
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    const encode=(type,quality)=>new Promise(resolve=>canvas.toBlob(resolve,type,quality));
    let blob=null;
    for(let attempt=0;attempt<7;attempt++){
      canvas.width=width;canvas.height=height;
      ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.drawImage(image,0,0,width,height);
      if(file.type==='image/png'&&attempt===0){
        blob=await encode('image/png');
        if(blob&&blob.size<=maxBytes)break;
      }
      const quality=[.92,.88,.84,.80,.76,.72][Math.min(attempt,5)];
      blob=await encode('image/jpeg',quality);
      if(blob&&blob.size<=maxBytes)break;
      const shrink=Math.max(.9,1400/Math.max(width,height));width=Math.max(1,Math.round(width*shrink));height=Math.max(1,Math.round(height*shrink));
    }
    if(!blob||blob.size>maxBytes)throw new Error('图片仍然过大，请裁剪后重新上传。');
    return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('图片读取失败。'));reader.readAsDataURL(blob);});
  }finally{URL.revokeObjectURL(url);}
}
function blobToBase64(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');reader.onerror=()=>reject(new Error('录音读取失败。'));reader.readAsDataURL(blob);});}
async function convertRecordingToWav(blob){
  const AudioContextClass=window.AudioContext||window.webkitAudioContext;
  if(!AudioContextClass)throw new Error('当前浏览器不支持音频转换，请更新浏览器。');
  const context=new AudioContextClass();
  try{
    const decoded=await context.decodeAudioData(await blob.arrayBuffer());
    const sourceRate=decoded.sampleRate,targetRate=16000,ratio=sourceRate/targetRate;
    const length=Math.ceil(decoded.length/ratio),mono=new Float32Array(length);
    const channels=Array.from({length:decoded.numberOfChannels},(_,i)=>decoded.getChannelData(i));
    for(let i=0;i<length;i++){
      const position=i*ratio,index=Math.floor(position),fraction=position-index;
      let sum=0;
      for(const channel of channels){
        const a=channel[Math.min(index,channel.length-1)]||0;
        const b=channel[Math.min(index+1,channel.length-1)]||0;
        sum+=a+(b-a)*fraction;
      }
      mono[i]=sum/channels.length;
    }
    const bytes=44+mono.length*2,buffer=new ArrayBuffer(bytes),view=new DataView(buffer);
    const write=(offset,value)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
    write(0,'RIFF');view.setUint32(4,bytes-8,true);write(8,'WAVE');write(12,'fmt ');view.setUint32(16,16,true);
    view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,targetRate,true);
    view.setUint32(28,targetRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);write(36,'data');view.setUint32(40,mono.length*2,true);
    for(let i=0;i<mono.length;i++){const sample=Math.max(-1,Math.min(1,mono[i]));view.setInt16(44+i*2,sample<0?sample*0x8000:sample*0x7fff,true);}
    return new Blob([buffer],{type:'audio/wav'});
  }finally{try{await context.close();}catch{}}
}
function requestError(code,message){
  return Object.assign(new Error(message),{code});
}

// Budget from the browser: 52s processing + 8s platform/return margin.
// Allow for binary upload at 2 Mbit/s (Base64 bytes), capped at 15s.
export function clientBudget(payload){
  if(!payload)return 8000;
  const size=payload.imageData?.length||payload.audioBase64?.length||0;
  return (payload.action==='transcribe'?34000:60000)+Math.min(15000,Math.ceil(size/250000)*1000);
}
export async function apiRequest(payload,signal){
  const url=assistantUrl(window.location.hostname,window.PHYSICS_LAB_AI_API);
  const health=payload===undefined;
  const controller=new AbortController();
  if(signal?.aborted)throw requestError('CANCELLED','请求已取消。');
  const timer=setTimeout(()=>controller.abort(),clientBudget(payload));
  const cancel=()=>{clearTimeout(timer);controller.abort();};
  signal?.addEventListener('abort',cancel,{once:true});
  let response,raw;
  try{
    response=await fetch(url,{
      ...(health ? {method:'GET',headers:{Accept:'application/json'}} :
        {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),
      signal:controller.signal
    });
    raw=await response.text();
    if(controller.signal.aborted)throw controller.signal.reason;
  }catch(error){
    if(signal?.aborted)throw requestError('CANCELLED','请求已取消。');
    if(controller.signal.aborted || error.name==='AbortError'){
      throw requestError('CLIENT_TIMEOUT',health?'AI 服务检查超时。':payload.action==='transcribe'?'语音转写超时，请缩短录音。':'AI 识别等待超时，请裁剪题图后重试。');
    }
    throw requestError('NETWORK_ERROR','无法连接 AI 服务，请检查网络或稍后再试。');
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
  if(signal?.aborted)throw requestError('CANCELLED','请求已取消。');

  let data;
  try{data=JSON.parse(raw);}
  catch{
    if(response.ok)throw requestError('RESPONSE_INVALID_JSON','AI 服务响应不是有效 JSON，请稍后重试。');
  }
  if(!response.ok){
    if(response.status===504 && !['UPSTREAM_TIMEOUT','VOICE_TIMEOUT'].includes(data?.code)){
      throw requestError('GATEWAY_TIMEOUT','服务器处理超时（504），本次没有应用任何实验参数。请稍后重试。');
    }
    const message=typeof data?.message==='string' && data.message;
    throw requestError(typeof data?.code==='string'?data.code:'HTTP_ERROR',
      message||'AI 服务请求失败（'+response.status+'）');
  }
  if(data?.ok!==true || (health && typeof data.enabled!=='boolean') ||
      (payload?.action==='transcribe' && (typeof data.text!=='string'||!data.text.trim()))){
    throw requestError('RESPONSE_INVALID','AI 服务响应结构异常，请稍后重试。');
  }
  if(payload?.action==='parse' && !validProposal(data.proposal)){
    throw requestError('SCENE_INVALID','AI 没有返回有效的物理配置，请重新识别。');
  }
  return data;
}
function addCard(title,lines){
  const card=document.createElement('div');card.className='ai-parameter-card';
  const heading=document.createElement('b');heading.textContent=title;card.append(heading);
  for(const line of lines){const row=document.createElement('span');row.textContent=line;card.append(row);}
  $('aiParameterList').append(card);
}
function renderNotice(container,items,title=''){
  container.replaceChildren();
  if(title&&items.length){const heading=document.createElement('b');heading.textContent=title;container.append(heading);}
  for(const item of items){const row=document.createElement('div');row.textContent='• '+String(item??'');container.append(row);}
  container.hidden=!items.length;
}
function renderProposal(proposal){
  $('aiSummary').textContent=proposal.summary||'已完成参数提取，请核对下方结果。';
  const list=$('aiParameterList');list.replaceChildren();
  let count=0;
  const intent=proposal.plan?.intent;
  if(intent)addCard('应用方式',[{new:'建立新题，替换上次 AI 场景',retry:'按上次 AI 对象逐区更新',edit:'修改当前实验',add:'主动新增，保留现有对象'}[intent]]);
  if(proposal.clearRelation){addCard('比例关系',['解除已有比例约束']);count++;}
  const f=proposal.field;
  if(f&&f.action!=='none'){
    const lines=[];
    if(f.clearMarkers)lines.push('清除圆周标注');
    if(f.quadrant)lines.push('象限：'+f.quadrant);
    if(f.shape)lines.push('区域：'+(shapeNames[f.shape]||f.shape));
    if(Array.isArray(f.markers)&&f.markers.length)lines.push('圆周标注点：'+f.markers.map(marker=>marker.label).join('、')+'（随半径 R 自动定位）');
    if(f.shape==='arcCorner'){
      const quadrants={NE:'第一象限',NW:'第二象限',SW:'第三象限',SE:'第四象限'};
      lines.push('边界结构：两条互相垂直的直线边界 + 四分之一圆弧 bc');
      lines.push('圆弧圆心：P（ab、cd 延长线的交点），不是入射点 O');
      lines.push('磁场范围：'+(quadrants[f.quadrant]||'指定象限')+'内、四分之一圆弧外侧');
      if(proposal.particle?.anchor?.kind==='arcCornerO')lines.push('几何关系：PO = '+proposal.particle.anchor.offsetRadius+'R');
      lines.push('圆弧半径 R：'+(f.r!==null&&f.r!==undefined?fmt(f.r)+' m':'题目只给符号 R；应用时使用可修改的演示尺度'));
    }
    if(f.arc){
      lines.push('边界：圆弧区域（扇形近似，可调整圆心、半径和角度）');
      lines.push('圆弧半径 R：'+(f.r!==null&&f.r!==undefined?fmt(f.r)+' m':'题目未给数值，保留原半径或使用演示初值 0.045 m'));
      if(f.arc.startAngle!==null&&f.arc.startAngle!==undefined&&f.arc.endAngle!==null&&f.arc.endAngle!==undefined)lines.push('圆弧角度：'+fmt(f.arc.startAngle,1)+'° 至 '+fmt(f.arc.endAngle,1)+'°');
    }else if(f.r!==null&&f.r!==undefined)lines.push('半径：'+fmt(f.r)+' m');
    if(f.B!==null&&f.B!==undefined)lines.push('磁感应强度：'+fmt(f.B,5)+' T');
    else lines.push('磁感应强度 B：沿用当前值或使用演示初值');
    if(f.direction)lines.push('方向：'+(f.direction==='in'?'垂直纸面向里':'垂直纸面向外'));
    if(f.x!==null&&f.x!==undefined)lines.push('参考点 x：'+fmt(f.x)+' m');
    if(f.y!==null&&f.y!==undefined)lines.push('参考点 y：'+fmt(f.y)+' m');
    if(f.w!==null&&f.w!==undefined)lines.push('宽度：'+fmt(f.w)+' m');
    if(f.h!==null&&f.h!==undefined)lines.push('高度：'+fmt(f.h)+' m');
    if(f.angle!==null&&f.angle!==undefined)lines.push('边界方向角：'+fmt(f.angle,2)+'°');
    const canApply=['clearMarkers','markers','quadrant','shape','B','direction','x','y','w','h','r','angle','width','points','arc','name'].some(key=>f[key]!==null&&f[key]!==undefined);
    if(lines.length&&canApply){addCard((f.action==='add'?'新增':'更新')+'磁场区域',lines);count++;}
  }
  const multiFields=Array.isArray(proposal.fields)?proposal.fields:[];
  multiFields.forEach((field,index)=>{
    if(!field||field.action==='none')return;
    const lines=[];
    lines.push('区域：'+(shapeNames[field.shape]||field.shape));
    if(field.r!=null)lines.push('半径：'+fmt(field.r)+' m');
    if(field.name)lines.push('名称：'+field.name);
    if(field.direction)lines.push('方向：'+(field.direction==='in'?'垂直纸面向里（⊗）':'垂直纸面向外（⊙）'));
    if(field.shape==='halfplane'&&field.angle!=null)lines.push('边界方向角：'+fmt(field.angle,2)+'°（与其他区域共用分界线时需保持同一参考点和直线）');
    if(field.B!==null&&field.B!==undefined)lines.push('磁感应强度：'+fmt(field.B,5)+' T');
    else lines.push('磁感应强度 B：题目未给具体数值，应用时使用可编辑演示值');
    if(field.x!==null&&field.x!==undefined&&field.y!==null&&field.y!==undefined)lines.push('边界参考点：('+fmt(field.x)+', '+fmt(field.y)+') m');
    addCard((field.action==='add'?'新增':'更新')+'磁场区域 '+(index+1),lines);count++;
  });
  const p=proposal.particle;
  if(p&&p.action!=='none'){
    const lines=[];
    if(p.clearAnchor)lines.push('解除入射锚点');
    if(p.label)lines.push('粒子：'+p.label);
    if(p.chargeSign)lines.push('电性：'+({positive:'正电',negative:'负电',neutral:'不带电'}[p.chargeSign]));
    if(p.v!==null&&p.v!==undefined)lines.push('速度大小：'+fmt(p.v,5)+' m/s');
    else lines.push('速度大小：题目未给数值，沿用当前速度或使用演示初值');
    if(p.angle!==null&&p.angle!==undefined)lines.push('初速度方向：'+fmt(p.angle,2)+'°');
    if(p.anchor?.fieldIndex!=null)lines.push('锚定磁场区域：'+(p.anchor.fieldIndex+1));
    if(p.anchor?.kind==='arcCornerO')lines.push('初始位置：O 点，PO = '+(p.anchor.offsetRadius||2)+'R（随圆弧半径自动变化）');
    if(p.anchor?.kind==='circleBoundaryPoint')lines.push('初始位置：P 点（圆形磁场圆周边界，随半径 R 自动变化）');
    if(p.x!==null&&p.x!==undefined)lines.push('初始位置 x：'+fmt(p.x)+' m');
    if(p.y!==null&&p.y!==undefined)lines.push('初始位置 y：'+fmt(p.y)+' m');
    if(p.m!==null&&p.m!==undefined)lines.push('质量：'+Number(p.m).toExponential(3)+' kg');
    else lines.push('质量 m：题目未给数值，沿用当前参数或使用演示初值');
    if(p.q!==null&&p.q!==undefined)lines.push('电荷量：'+Number(p.q).toExponential(3)+' C');
    else lines.push('电荷量 q：题目未给数值，沿用当前参数或使用演示初值');
    if(p.demoValues===true)lines.push('数值说明：题目只给符号量；应用后填入明确标记的可编辑演示值，不代表题目已知条件。');
    const canApply=['clearAnchor','preset','label','chargeSign','m','q','x','y','v','angle','anchor'].some(key=>p[key]!==null&&p[key]!==undefined);
    if(lines.length&&canApply){addCard((p.action==='add'?'新增':'更新')+'粒子',lines);count++;}
  }
  const relation=proposal.relation;
  if(relation&&relation.enabled){
    const measureNames={radius:'圆形磁场半径 R',diameter:'圆形磁场直径 2R',arcRadius:'圆弧半径 R',width:'矩形宽度',height:'矩形高度',diagonal:'矩形对角线',stripWidth:'条带宽度'};
    const reference=measureNames[relation.measureKey]||'边 '+relation.measureKey.slice(4);
    const region=relation.fieldIndex==null?'':'区域 '+(relation.fieldIndex+1)+' 的';
    const adjustNames={speed:'自动调整粒子速度 v',field:'自动调整磁感应强度 B',none:'保持题目给定的 v、B，只检查比例'};
    addCard('几何比例关系',[`轨迹半径 r = ${fmt(relation.ratio,4)} × ${region+reference}`,'来源：题干明确给定',adjustNames[relation.adjust]||adjustNames.speed,'应用后会自动锁定关系，后续修改几何尺寸时同步重新计算']);
    count++;
  }
  if(Array.isArray(proposal.facts)&&proposal.facts.length){addCard('题目条件（保留）',proposal.facts);}
  renderNotice($('aiAssumptions'),proposal.assumptions||[],'参数说明');
  renderNotice($('aiQuestions'),proposal.questions||[],'可选核对项（不会阻止应用）');
  const warnings=(proposal.warnings||[]).slice();
  if(Number.isFinite(proposal.confidence)&&proposal.confidence<.7)warnings.push('整体识别置信度偏低，请特别核对题目中的数值、几何和方向。');
  renderNotice($('aiWarnings'),warnings,'识别提示');
  $('aiApplyButton').disabled=!count;
  $('aiApplyRunButton').disabled=!count;
  $('aiApplyButton').textContent='应用到当前实验';
  $('aiApplyRunButton').textContent='应用并开始演示';
  $('aiResultPanel').hidden=false;
  if(!count)setStatus('暂未识别到可应用的磁场或粒子配置，请检查题目说明。','error');
  else setStatus('参数已生成。未给出的数值不会阻止应用：将沿用当前值或采用可修改的演示初值。','success');
}
export function initAIAssistant({getCurrentConfig,onApply}={}){
  const dialog=$('aiAssistantDialog');if(!dialog)return;
  let mode='photo',imageData='',imageId=0,processing=false;
  let requestId=0,controller=null,result=null,recording=null;
  const run=$('aiRunButton'),input=$('aiTextInput'),record=$('aiRecordButton');
  const stopTracks=stream=>stream?.getTracks().forEach(track=>track.stop());

  function releaseRecording(){
    const session=recording;
    recording=null;
    if(session){
      clearTimeout(session.timer);
      const recorder=session.recorder;
      recorder.ondataavailable=recorder.onerror=recorder.onstop=null;
      try{if(recorder.state!=='inactive')recorder.stop();}finally{stopTracks(session.stream);}
    }
    record.classList.remove('recording');
    record.textContent='● 开始录音';
    $('aiRecordState').textContent='';
  }
  function invalidate(){
    requestId++;
    controller?.abort();
    controller=null;
    result=null;
    releaseRecording();
    $('aiResultPanel').hidden=true;
    $('aiApplyButton').disabled=$('aiApplyRunButton').disabled=true;
    run.disabled=processing;
    run.textContent='识别并生成参数';
    setStatus('');
  }
  function begin(){
    invalidate();
    controller=new AbortController();
    return {id:requestId,imageId,mode,text:input.value,signal:controller.signal};
  }
  function current(job){
    return job.id===requestId && job.imageId===imageId && job.mode===mode &&
      job.text===input.value && dialog.open && !job.signal.aborted;
  }
  function leave(){
    if(processing){imageId++;processing=false;}
    invalidate();
  }
  function setMode(next){
    leave();
    mode=next;
    document.querySelectorAll('[data-ai-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.aiMode===mode)));
    $('aiPhotoPanel').hidden=mode!=='photo';$('aiVoicePanel').hidden=mode!=='voice';
  }
  function closeDialog(){leave();dialog.close();}
  dialog.addEventListener('cancel',leave);
  dialog.addEventListener('close',()=>{if(!dialog.open)leave();});
  $('aiAssistantOpen').addEventListener('click',async()=>{
    if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');
    const job=begin();
    if(!window.PHYSICS_LAB_AI_API && (location.hostname==='127.0.0.1'||location.hostname==='localhost')){setStatus('本地界面测试模式');return;}
    setStatus('正在检查 AI 服务……');
    try{
      const data=await apiRequest(undefined,job.signal);
      if(!current(job))return;
      if(data.enabled)setStatus('DeepSeek AI 已连接，可以开始识题或语音设置。','success');
      else setStatus('DeepSeek API 尚未配置或尚未启用。配置完成后即可识别。');
    }catch{if(current(job))setStatus('DeepSeek API 暂时无法连接，请稍后重试。');}
  });
  $('aiAssistantClose').addEventListener('click',closeDialog);
  dialog.addEventListener('click',e=>{if(e.target===dialog)closeDialog();});
  document.querySelectorAll('[data-ai-mode]').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.aiMode)));
  input.addEventListener('input',invalidate);
  $('aiIntent').addEventListener('change',invalidate);

  function clearImage(){
    imageId++;imageData='';processing=false;
    invalidate();
    $('aiImagePreview').removeAttribute('src');
    $('aiImagePreviewWrap').hidden=true;$('aiUploadZone').hidden=false;
  }
  $('aiRemoveImage').addEventListener('click',clearImage);
  $('aiImageInput').addEventListener('change',async e=>{
    const file=e.target.files?.[0];if(!file)return;
    e.target.value='';
    clearImage();
    const id=imageId;
    processing=run.disabled=true;
    setStatus('正在处理照片……');
    try{
      const data=await compressImage(file);
      if(id!==imageId)return;
      imageData=data;
      $('aiImagePreview').src=data;$('aiImagePreviewWrap').hidden=false;$('aiUploadZone').hidden=true;
      setStatus('照片已准备好。可以直接识别，也可以补充文字说明。','success');
    }catch(error){if(id===imageId)setStatus(error.message,'error');}
    finally{if(id===imageId)processing=run.disabled=false;}
  });

  async function transcribe(blob,job){
    setStatus('正在转换录音格式……');
    const wav=await convertRecordingToWav(blob);
    if(!current(job))return;
    if(wav.size>2.85*1024*1024)throw new Error('录音文件过大，请缩短录音。');
    const audioBase64=await blobToBase64(wav);
    if(!current(job))return;
    const data=await apiRequest({action:'transcribe',audioBase64,mediaType:'audio/wav'},job.signal);
    if(!current(job))return;
    input.value=data.text.trim();
    $('aiRecordState').textContent='转写完成';
    setStatus('语音已转成文字。你可以修改转写内容，再点击“识别并生成参数”。','success');
  }
  record.addEventListener('click',async()=>{
    if(recording){
      if(recording.recorder.state==='recording')recording.recorder.stop();
      return;
    }
    if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){setStatus('当前浏览器不支持录音。请使用最新版 Safari/Chrome，并允许麦克风权限。','error');return;}
    const job=begin();
    let stream;
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(!current(job)){stopTracks(stream);return;}
      const mime=['audio/mp4','audio/webm;codecs=opus','audio/webm'].find(t=>MediaRecorder.isTypeSupported(t));
      const recorder=new MediaRecorder(stream,mime?{mimeType:mime}:{});
      const chunks=[];
      recording={recorder,stream};
      record.classList.add('recording');record.textContent='■ 停止录音';$('aiRecordState').textContent='正在录音，最长 30 秒';
      recorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};
      recorder.onerror=()=>{
        if(recording?.recorder!==recorder)return;
        invalidate();setStatus('录音失败，请检查麦克风权限。','error');
      };
      recorder.onstop=async()=>{
        if(recording?.recorder!==recorder)return;
        releaseRecording();
        if(!current(job))return;
        $('aiRecordState').textContent='正在转写语音……';
        try{
          const blob=new Blob(chunks,{type:recorder.mimeType||'audio/webm'});
          if(!blob.size)throw new Error('录音内容为空，请重试。');
          await transcribe(blob,job);
        }catch(error){
          if(current(job)){setStatus(error.message,'error');$('aiRecordState').textContent='转写失败，可重新录音';}
        }
      };
      recorder.start(250);
      recording.timer=setTimeout(()=>{if(recorder.state==='recording')recorder.stop();},30000);
      setStatus('请清楚说出粒子种类、速度、方向和磁场条件。');
    }catch(error){
      if(!current(job))return;
      if(recording)releaseRecording();else stopTracks(stream);
      setStatus(error.name==='NotAllowedError'?'麦克风权限被拒绝，请在浏览器设置中允许使用麦克风。':'无法启动录音。','error');
    }
  });
  run.addEventListener('click',async()=>{
    if(processing)return;
    const job=begin(),text=job.text.trim(),photo=mode==='photo'?imageData:'';
    if(!text&&!photo){setStatus(mode==='photo'?'请先拍摄或选择一道物理题目。':'请先录音，或输入实验条件。','error');return;}
    run.disabled=true;run.textContent='正在识别……';
    try{
      const data=await apiRequest({action:'parse',intent:$('aiIntent').value,text,imageData:photo,current:getCurrentConfig?.()||{}},job.signal);
      if(!current(job))return;
      renderProposal(data.proposal);
      result={job,proposal:data.proposal};
    }catch(error){if(current(job))setStatus(error.message,'error');}
    finally{
      if(job.id===requestId){run.disabled=false;run.textContent='识别并生成参数';}
    }
  });
  function applyProposal(startAfter){
    const button=startAfter?$('aiApplyRunButton'):$('aiApplyButton');
    if(!result||!current(result.job)||button.disabled)return;
    try{
      onApply(result.proposal,{start:startAfter});
      $('aiApplyButton').disabled=true;$('aiApplyRunButton').disabled=true;
      if(startAfter){closeDialog();}
      else setStatus('参数已应用，实验配置和轨迹已更新。你可以直接开始演示，也可以在实验编辑器中调整未给定的数值。','success');
    }catch(error){setStatus(error.message||'参数应用失败，请检查识别结果。','error');}
  }
  $('aiApplyButton').addEventListener('click',()=>applyProposal(false));
  $('aiApplyRunButton').addEventListener('click',()=>applyProposal(true));
  $('aiEditButton').addEventListener('click',()=>{invalidate();input.focus();});
  setMode('photo');
}
