import {validProposal} from './ai-contract.js';

export function assistantUrl(hostname,override){
  return override || (hostname.endsWith('.github.io')
    ? 'https://charged-particle-lab.vercel.app/api/assistant' : '/api/assistant');
}
const $=id=>document.getElementById(id);
const shapeNames={plane:'无限大匀强磁场',halfplane:'单边界磁场',strip:'平行双边界磁场',rect:'矩形磁场',circle:'圆形磁场',triangle:'三角形磁场',polygon:'复合边界 / 圆弧区域',arcCorner:'直角边界 + 四分之一圆弧外侧区域'};
const fmt=(v,d=4)=>Number.isFinite(Number(v))?String(Number(Number(v).toFixed(d))):'未提供';
function setStatus(message,type=''){const el=$('aiStatus');el.textContent=message;el.className='ai-status'+(type?' '+type:'');}
async function compressImage(file){
  if(!file.type.startsWith('image/'))throw new Error('请选择图片文件。');
  const maxBytes=2.45*1024*1024,url=URL.createObjectURL(file);
  try{
    const image=new Image();image.src=url;
    await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('图片读取失败，请换一张照片。'));});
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

export async function apiRequest(payload){
  const url=assistantUrl(window.location.hostname,window.PHYSICS_LAB_AI_API);
  const health=payload===undefined;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),health?8000:55000);
  let response,raw;
  try{
    response=await fetch(url,{
      ...(health ? {method:'GET',headers:{Accept:'application/json'}} :
        {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),
      signal:controller.signal
    });
    raw=await response.text();
  }catch(error){
    if(controller.signal.aborted || error.name==='AbortError'){
      throw requestError('CLIENT_TIMEOUT',health?'AI 服务检查超时。':'AI 识别等待超过 55 秒，已停止等待。请裁剪题图后重试。');
    }
    throw requestError('NETWORK_ERROR','无法连接 AI 服务，请检查网络或稍后再试。');
  }finally{clearTimeout(timer);}

  let data;
  try{data=JSON.parse(raw);}
  catch{
    if(response.ok)throw requestError('RESPONSE_INVALID_JSON','AI 服务响应不是有效 JSON，请稍后重试。');
  }
  if(!response.ok){
    if(response.status===504 && data?.code!=='UPSTREAM_TIMEOUT'){
      throw requestError('GATEWAY_TIMEOUT','服务器处理超时（504），本次没有应用任何实验参数。请稍后重试。');
    }
    const message=typeof data?.message==='string' && data.message;
    throw requestError(typeof data?.code==='string'?data.code:'HTTP_ERROR',
      message||'AI 服务请求失败（'+response.status+'）');
  }
  if(data?.ok!==true || (health && typeof data.enabled!=='boolean') ||
      (payload?.action==='transcribe' && typeof data.text!=='string')){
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
  const f=proposal.field;
  if(f&&f.action!=='none'){
    const lines=[];
    if(f.shape)lines.push('区域：'+(shapeNames[f.shape]||f.shape));
    if(f.shape==='circle'&&Array.isArray(f.markers)&&f.markers.length)lines.push('圆周标注点：'+f.markers.map(marker=>marker.label).join('、')+'（随半径 R 自动定位）');
    if(f.shape==='arcCorner'){
      const quadrants={NE:'第一象限',NW:'第二象限',SW:'第三象限',SE:'第四象限'};
      lines.push('边界结构：两条互相垂直的直线边界 + 四分之一圆弧 bc');
      lines.push('圆弧圆心：P（ab、cd 延长线的交点），不是入射点 O');
      lines.push('磁场范围：'+(quadrants[f.quadrant]||'指定象限')+'内、四分之一圆弧外侧');
      lines.push('几何关系：Pb = R，Ob = R，因此 PO = 2R');
      lines.push('圆弧半径 R：'+(f.r!==null&&f.r!==undefined?fmt(f.r)+' m':'题目只给符号 R；应用时使用可修改的演示尺度'));
    }
    if(f.arc){
      lines.push('边界：圆弧区域（扇形近似，可调整圆心、半径和角度）');
      lines.push('圆弧半径 R：'+(f.r!==null&&f.r!==undefined?fmt(f.r)+' m':'题目未给数值，应用时使用演示初值 0.045 m'));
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
    const canApply=['shape','B','direction','x','y','w','h','r','angle','width','points','arc','name'].some(key=>f[key]!==null&&f[key]!==undefined);
    if(lines.length&&canApply){addCard((f.action==='add'?'新增':'更新')+'磁场区域',lines);count++;}
  }
  const multiFields=Array.isArray(proposal.fields)?proposal.fields:[];
  multiFields.forEach((field,index)=>{
    if(!field||field.action==='none')return;
    const lines=[];
    lines.push('区域：'+(shapeNames[field.shape]||field.shape));
    if(field.name)lines.push('名称：'+field.name);
    if(field.direction)lines.push('方向：'+(field.direction==='in'?'垂直纸面向里（⊗）':'垂直纸面向外（⊙）'));
    if(field.shape==='halfplane')lines.push('边界方向角：'+fmt(field.angle,2)+'°（与其他区域共用分界线时需保持同一参考点和直线）');
    if(field.B!==null&&field.B!==undefined)lines.push('磁感应强度：'+fmt(field.B,5)+' T');
    else lines.push('磁感应强度 B：题目未给具体数值，应用时使用可编辑演示值');
    if(field.x!==null&&field.x!==undefined&&field.y!==null&&field.y!==undefined)lines.push('边界参考点：('+fmt(field.x)+', '+fmt(field.y)+') m');
    addCard((field.action==='add'?'新增':'更新')+'磁场区域 '+(index+1),lines);count++;
  });
  const p=proposal.particle;
  if(p&&p.action!=='none'){
    const lines=[];
    if(p.label)lines.push('粒子：'+p.label);
    if(p.chargeSign)lines.push('电性：'+({positive:'正电',negative:'负电',neutral:'不带电'}[p.chargeSign]));
    if(p.v!==null&&p.v!==undefined)lines.push('速度大小：'+fmt(p.v,5)+' m/s');
    else lines.push('速度大小：题目未给数值，沿用当前速度或使用演示初值');
    if(p.angle!==null&&p.angle!==undefined)lines.push('初速度方向：'+fmt(p.angle,2)+'°');
    if(p.anchor?.kind==='arcCornerO')lines.push('初始位置：O 点，PO = '+(p.anchor.offsetRadius||2)+'R（随圆弧半径自动变化）');
    if(p.anchor?.kind==='circleBoundaryPoint')lines.push('初始位置：P 点（圆形磁场圆周边界，随半径 R 自动变化）');
    if(p.x!==null&&p.x!==undefined)lines.push('初始位置 x：'+fmt(p.x)+' m');
    if(p.y!==null&&p.y!==undefined)lines.push('初始位置 y：'+fmt(p.y)+' m');
    if(p.m!==null&&p.m!==undefined)lines.push('质量：'+Number(p.m).toExponential(3)+' kg');
    else lines.push('质量 m：题目未给数值，沿用当前参数或使用演示初值');
    if(p.q!==null&&p.q!==undefined)lines.push('电荷量：'+Number(p.q).toExponential(3)+' C');
    else lines.push('电荷量 q：题目未给数值，沿用当前参数或使用演示初值');
    if(p.demoValues===true)lines.push('数值说明：题目只给符号量；应用后填入明确标记的可编辑演示值，不代表题目已知条件。');
    const canApply=['preset','label','chargeSign','m','q','x','y','v','angle'].some(key=>p[key]!==null&&p[key]!==undefined);
    if(lines.length&&canApply){addCard((p.action==='add'?'新增':'更新')+'粒子',lines);count++;}
  }
  const relation=proposal.relation;
  if(relation&&relation.enabled){
    const measureNames={radius:'圆形磁场半径 R',arcRadius:'圆弧半径 R',width:'矩形宽度',height:'矩形高度',diagonal:'矩形对角线',stripWidth:'条带宽度',sideAB:'边 AB',sideBC:'边 BC',sideCD:'边 CD',sideDE:'边 DE',sideEF:'边 EF',sideFG:'边 FG',sideGH:'边 GH',sideHI:'边 HI',sideIJ:'边 IJ',sideJK:'边 JK',sideKL:'边 KL',sideLM:'边 LM',sideMN:'边 MN',sideNO:'边 NO',sideOP:'边 OP',sidePQ:'边 PQ',sideQR:'边 QR',sideRS:'边 RS',sideST:'边 ST',sideTU:'边 TU',sideUV:'边 UV',sideVW:'边 VW',sideWX:'边 WX',sideXY:'边 XY',sideYZ:'边 YZ',sideZA:'边 ZA'};
    const adjustNames={speed:'自动调整粒子速度 v',field:'自动调整磁感应强度 B',none:'保持题目给定的 v、B，只检查比例'};
    addCard('几何比例关系',[`轨迹半径 r = ${fmt(relation.ratio,4)} × ${measureNames[relation.measureKey]||'所选几何长度'}`,'来源：题干明确给定',adjustNames[relation.adjust]||adjustNames.speed,'应用后会自动锁定关系，后续修改几何尺寸时同步重新计算']);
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
  let mode='photo',imageData='',proposal=null,recorder=null,stream=null,chunks=[],stopTimer=null,recording=false,cancelRecording=false;
  function stopTracks(){if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}}
  function setMode(next){
    mode=next;
    document.querySelectorAll('[data-ai-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.aiMode===mode)));
    $('aiPhotoPanel').hidden=mode!=='photo';$('aiVoicePanel').hidden=mode!=='voice';
    $('aiResultPanel').hidden=true;
  }
  function closeDialog(){
    cancelRecording=true;
    if(recorder&&recorder.state==='recording')recorder.stop();
    stopTracks();dialog.close();
  }
  $('aiAssistantOpen').addEventListener('click',async()=>{
    if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');
    if(location.hostname==='127.0.0.1'||location.hostname==='localhost'){setStatus('本地界面测试模式；AI 接口将在正式网站连接。');return;}
    setStatus('正在检查 AI 服务……');
    try{
      const data=await apiRequest();
      if(data.enabled)setStatus('DeepSeek AI 已连接，可以开始识题或语音设置。','success');
      else setStatus('DeepSeek API 尚未配置或尚未启用。配置完成后即可识别。');
    }catch{setStatus('DeepSeek API 暂时无法连接，请稍后重试。');}
  });
  $('aiAssistantClose').addEventListener('click',closeDialog);
  dialog.addEventListener('click',e=>{if(e.target===dialog)closeDialog();});
  document.querySelectorAll('[data-ai-mode]').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.aiMode)));
  $('aiImageInput').addEventListener('change',async e=>{
    const file=e.target.files&&e.target.files[0];if(!file)return;
    try{
      setStatus('正在处理照片……');
      imageData=await compressImage(file);
      $('aiImagePreview').src=imageData;$('aiImagePreviewWrap').hidden=false;$('aiUploadZone').hidden=true;
      $('aiResultPanel').hidden=true;setStatus('照片已准备好。可以直接识别，也可以补充文字说明。','success');
    }catch(error){setStatus(error.message,'error');}
    e.target.value='';
  });
  $('aiRemoveImage').addEventListener('click',()=>{imageData='';$('aiImagePreview').removeAttribute('src');$('aiImagePreviewWrap').hidden=true;$('aiUploadZone').hidden=false;});
  async function transcribe(blob){
    setStatus('正在转换录音格式……');
    const wav=await convertRecordingToWav(blob);
    if(wav.size>7.5*1024*1024)throw new Error('录音文件过大，请缩短录音。');
    const audioBase64=await blobToBase64(wav);
    const data=await apiRequest({action:'transcribe',audioBase64,mediaType:'audio/wav'});
    if(!data.text)throw new Error('没有识别出语音内容，请重新录制。');
    $('aiTextInput').value=data.text;
    setStatus('语音已转成文字。你可以修改转写内容，再点击“识别并生成参数”。','success');
  }
  $('aiRecordButton').addEventListener('click',async()=>{
    if(recording){recorder?.stop();return;}
    if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia||typeof MediaRecorder==='undefined'){setStatus('当前浏览器不支持录音。请使用最新版 Safari/Chrome，并允许麦克风权限。','error');return;}
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      const types=['audio/mp4','audio/webm;codecs=opus','audio/webm'];
      const mime=types.find(t=>MediaRecorder.isTypeSupported(t));
      recorder=new MediaRecorder(stream,mime?{mimeType:mime}:{});
      chunks=[];cancelRecording=false;recording=true;$('aiRecordButton').classList.add('recording');$('aiRecordButton').textContent='■ 停止录音';$('aiRecordState').textContent='正在录音，最长 30 秒';
      recorder.ondataavailable=e=>{if(e.data&&e.data.size)chunks.push(e.data);};
      recorder.onerror=()=>{recording=false;stopTracks();$('aiRecordButton').classList.remove('recording');$('aiRecordButton').textContent='● 开始录音';setStatus('录音失败，请检查麦克风权限。','error');};
      recorder.onstop=async()=>{
        recording=false;if(stopTimer)clearTimeout(stopTimer);stopTimer=null;stopTracks();
        $('aiRecordButton').classList.remove('recording');$('aiRecordButton').textContent='● 开始录音';
        if(cancelRecording){chunks=[];$('aiRecordState').textContent='录音已取消';return;}
        $('aiRecordState').textContent='正在转写语音……';
        try{const blob=new Blob(chunks,{type:recorder.mimeType||'audio/webm'});if(!blob.size)throw new Error('录音内容为空，请重试。');await transcribe(blob);}
        catch(error){setStatus(error.message,'error');$('aiRecordState').textContent='转写失败，可重新录音';}
      };
      recorder.start(250);stopTimer=setTimeout(()=>{if(recorder&&recorder.state==='recording')recorder.stop();},30000);
      setStatus('请清楚说出粒子种类、速度、方向和磁场条件。');
    }catch(error){stopTracks();recording=false;setStatus(error.name==='NotAllowedError'?'麦克风权限被拒绝，请在浏览器设置中允许使用麦克风。':'无法启动录音：'+error.message,'error');}
  });
  $('aiRunButton').addEventListener('click',async()=>{
    const text=$('aiTextInput').value.trim();
    if(!text&&!imageData){setStatus(mode==='photo'?'请先拍摄或选择一道物理题目。':'请先录音，或输入实验条件。','error');return;}
    $('aiRunButton').disabled=true;$('aiRunButton').textContent='正在识别……';$('aiResultPanel').hidden=true;proposal=null;
    try{
      const current=typeof getCurrentConfig==='function'?getCurrentConfig():{};
      const data=await apiRequest({action:'parse',text,imageData:mode==='photo'?imageData:'',current});
      proposal=data.proposal;
      renderProposal(proposal);
    }catch(error){setStatus(error.message,'error');}
    finally{$('aiRunButton').disabled=false;$('aiRunButton').textContent='识别并生成参数';}
  });
  function applyProposal(startAfter){
    const button=startAfter?$('aiApplyRunButton'):$('aiApplyButton');
    if(!proposal||button.disabled)return;
    try{
      onApply(proposal,{start:startAfter});
      $('aiApplyButton').disabled=true;$('aiApplyRunButton').disabled=true;
      if(startAfter){closeDialog();}
      else setStatus('参数已应用，实验配置和轨迹已更新。你可以直接开始演示，也可以在实验编辑器中调整未给定的数值。','success');
    }catch(error){setStatus(error.message||'参数应用失败，请检查识别结果。','error');}
  }
  $('aiApplyButton').addEventListener('click',()=>applyProposal(false));
  $('aiApplyRunButton').addEventListener('click',()=>applyProposal(true));
  $('aiEditButton').addEventListener('click',()=>{$('aiResultPanel').hidden=true;$('aiTextInput').focus();});
  setMode('photo');
}
