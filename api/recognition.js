const SHAPES = new Set(['plane','halfplane','strip','rect','circle','triangle','polygon','arcCorner','polyline']);
const DIRECTIONS = new Set(['in','out']);
const ORBIT_MEASURE_KEYS = new Set(['radius','arcRadius','width','height','diagonal','stripWidth',...Array.from({length:26},(_,i)=>'side'+String.fromCharCode(65+i)+String.fromCharCode(65+(i+1)%26))]);
const ORBIT_ADJUST_MODES = new Set(['speed','field','none']);
const CHARGE_SIGNS = new Set(['positive','negative','neutral']);
const QUADRANTS = new Set(['NE','NW','SW','SE']);
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const numberOrNull = value => value === null || value === undefined || value === '' ? null : (Number.isFinite(Number(value)) ? Number(value) : null);
const cleanText = (value, max = 240) => typeof value === 'string' ? value.trim().slice(0,max) : '';
const textArray = (value, max = 24) => Array.isArray(value) ? value.slice(0,max).map(item => cleanText(item,240)).filter(Boolean) : [];
const point = value => isObject(value) ? {x:numberOrNull(value.x),y:numberOrNull(value.y)} : {x:null,y:null};
const UNIT_ALIASES = {
  m:{m:1,cm:.01,mm:.001,km:1000},
  T:{T:1,tesla:1,mT:.001,uT:.000001,'μT':.000001},
  kg:{kg:1,g:.001,mg:.000001},
  C:{C:1,coulomb:1,mC:.001,uC:.000001,'μC':.000001,nC:.000000001},
  'm/s':{'m/s':1,'km/s':1000,'cm/s':.01,'km/h':1/3.6}
};
const quantity = (raw, defaultUnit) => {
  if (finite(raw)) return {value:raw,symbol:null,unit:defaultUnit,unitUnsupported:false};
  if (typeof raw === 'string') return {value:null,symbol:cleanText(raw,24) || null,unit:defaultUnit,unitUnsupported:false};
  if (!isObject(raw)) return {value:null,symbol:null,unit:defaultUnit,unitUnsupported:false};
  const value=numberOrNull(raw.value),symbol=cleanText(raw.symbol,24)||null,inputUnit=cleanText(raw.unit,16)||defaultUnit;
  if (value===null) return {value:null,symbol,unit:defaultUnit,unitUnsupported:false};
  const factor=UNIT_ALIASES[defaultUnit]?.[inputUnit];
  if (factor===undefined) return {value:null,symbol:symbol||String(value),unit:inputUnit,unitUnsupported:true};
  return {value:value*factor,symbol,unit:defaultUnit,unitUnsupported:false};
};
const uniqueStrings = value => [...new Set(textArray(value,16))];

export function buildPerceptionPrompt(text) {
  return [
    '你正在执行高中物理题目的第一阶段：视觉与文字证据提取。你不是解题者，不要建立运动方程，不要生成实验参数。',
    '请逐字提取题干、公式、单位、图中标签和选择题选项。题干已知条件、图示观察、选项假设必须分开。',
    '图示观察必须描述可见事实：磁场符号是点（⊙）还是叉（⊗），位于哪条边界的哪一侧；边界是直线、线段、圆弧、开放折线还是闭合曲线；开放折线必须记录顶点先后顺序、水平/竖直方向、题干给出的各段长度比例及磁场在哪一侧；区分图示画幅边缘和真实边界；点、速度箭头和角度标注的位置及方向。',
    '不要把图示按比例测量；不要从像素猜测长度、速度、磁感应强度或角度。只有图中明确标注的角度/数值才记录为数值。',
    '对于看不清、可能有歧义的符号，写入 ambiguities，不得猜测。',
    '为每条证据分配唯一 id（e1、e2……）。source 只能是 stem、diagram、option、user_text；kind 可用 given、region、boundary、point、vector、label、formula、other。',
    '选择题选项必须只放入 options，并为每条选项证据标记 source=option；绝不能混入 stemText 或 given 类型证据。',
    '只返回 JSON，不要 Markdown，不要解释。结构：',
    '{"schemaVersion":"1.0","stemText":"题干文字，不含选项","options":["选项A原文","选项B原文"],"items":[{"id":"e1","source":"stem|diagram|option|user_text","kind":"given|region|boundary|point|vector|label|formula|other","text":"一条可核对的原始证据或客观图示观察","confidence":0.0}],"ambiguities":["具体不确定内容"],"confidence":0.0}',
    '用户补充文字：' + (text || '无，请从图片提取。')
  ].join('\n');
}

export function buildScenePrompt(text, evidence, current = {}) {
  return [
    '你正在执行高中物理题目的第二阶段：把已提取的证据转换成结构化 Physics Scene IR（物理场景中间表示）。',
    '不要直接输出旧版实验参数。先描述物理对象、空间区域、几何关系、初始条件、题目事实和未知量。',
    '只能使用 evidence.items 中存在的 id 作为 sourceEvidence；不要编造证据 id。题干与图示共同条件才能进入 scene；source=option 的证据只能留在 options，不得成为 fields、particles、relations 或 constraints 的依据。',
    '空间坐标约定：x 向右，y 向上，角度从 +x 轴逆时针为正。若粒子从边界上的点 a 射出且没有绝对坐标，优先将 a 设为原点 (0,0)，并在 coordinateSystem.originLabel 中写 a。不得从示意图像素推算物理长度。',
    '半平面磁场：geometry.type="halfplane"；geometry.boundary.point 是边界线上参考点；geometry.boundary.angleDeg 是沿边界切线方向角；geometry.boundary.side="positive" 表示切线左法线一侧，"negative" 表示另一侧。方向 in/out 独立记录。',
    '如果直线 PQ 两侧分别有磁场，必须逐区建立两个 field；共享边界用 relation type="shared-boundary"，相反磁场方向用 "opposite-directions"，大小相等用 "equal-magnitude"。不能合并成单个半平面。',
    '粒子只说“带正电/带负电粒子”而未说明物种时 species="generic"，不能擅自写 proton/electron。题目只给 m、q、v、B 等符号时，对应 quantity.value 必须为 null，symbol 保留字母。所有有数值的物理量统一换算成 SI 单位：长度 m、磁感应强度 T、质量 kg、电荷量 C、速度 m/s；quantity.unit 必须填写换算后的 SI 单位，不能把 cm、mT、g、μC 等原始数值直接冒充 SI 数值。',
    '图中速度箭头水平向右时 direction.angleDeg=0；斜向上/下按坐标约定填写。粒子位置在某边界点时，必须在 position.pointLabel 保留点名。若粒子从圆周标记点 P、Q、M、N 等射入，position.boundaryMarker 填对应点名，boundaryFieldId 填圆形磁场 id；坐标可留 null，由程序按圆周标记角度自动定位。',
    '保留不能直接转换为单一参数的条件，例如“从 P 点向各个方向射入”“a、b 均在 PQ 上且 ab=d”“忽略重力”。选择题选项中的假设不能作为题干事实。',
    '每个 field 和 particle 都必须填写 sourceEvidence。若证据不足，降低 confidence 并写入 unknowns，不要虚构。',
    '只返回 JSON。结构：',
    '{"schemaVersion":"1.0","problemType":"magnetic-particle-motion","coordinateSystem":{"xAxis":"right","yAxis":"up","originLabel":"a","originReason":"将起射点作为局部原点"},"fields":[{"id":"field-1","name":"区域名称","geometry":{"type":"halfplane","boundary":{"point":{"x":0,"y":0},"angleDeg":-45,"side":"positive"}},"direction":"out","magnitude":{"symbol":"B","value":null,"unit":"T"},"sourceEvidence":["e1"]}],"particles":[{"id":"particle-1","label":"正电粒子","species":"generic","chargeSign":"positive","mass":{"symbol":"m","value":null,"unit":"kg"},"charge":{"symbol":"q","value":null,"unit":"C"},"initial":{"position":{"x":0,"y":0,"pointLabel":"a"},"speed":{"symbol":"v","value":null,"unit":"m/s"},"direction":{"angleDeg":0,"description":"水平向右"}},"sourceEvidence":["e2"]}],"relations":[{"type":"shared-boundary","fieldIds":["field-1","field-2"]},{"type":"opposite-directions","fieldIds":["field-1","field-2"]},{"type":"equal-magnitude","fieldIds":["field-1","field-2"]}],"constraints":[{"type":"particle-on-boundary","particleId":"particle-1","fieldId":"field-1","pointLabel":"a"}],"facts":["a、b 均在 PQ 上，ab=d"],"unknowns":["B 的具体数值未给出"],"assumptions":[],"confidence":{"overall":0.9,"geometry":0.9,"directions":0.9,"particle":0.9}}',
    '开放的阶梯/折线边界禁止用封闭 polygon 或 arcCorner 冒充。若边界从左到右单调（可含竖直段），两端水平延伸，使用 geometry.type="polyline"，geometry.side="above" 或 "below"，geometry.vertices=[{label:"a",x:0,y:0},{label:"b",x:2,y:0},{label:"c",x:2,y:-1},{label:"d",x:4,y:-1},{label:"e",x:4,y:0}]（这里只是格式示例，不是通用题目答案）。坐标是相对于 geometry.scale={symbol:"L",value:null,unit:"m"} 的无量纲倍数，必须根据题干长度关系和图示方向推导，绝不能按像素估算。没有具体 L 时程序统一使用 0.02m 的演示尺度；若尺度已知则填写其 SI 数值。未知的水平尾段长度不必猜测，用最后一个已知顶点表示水平延伸，并在 assumptions 说明延伸假设。若不能确认水平延伸或边界不适合该模型，不要强行使用。粒子从折线顶点发射时 position.boundaryFieldId 为区域 id，position.boundaryMarker 和 pointLabel 为顶点名称，x/y 留 null 由程序计算；添加 particle-on-boundary 约束。明确质子/电子才采用相应物种，未明确时 generic。',
    'geometry.type 支持 plane、halfplane、strip、rect、circle、triangle、polygon、arcCorner、polyline。rect 使用 geometry.bounds={x,y,width,height}；circle 使用 geometry.center={x,y}、geometry.radius={symbol,value,unit} 和可选 geometry.markers=[{label,positionAngleDeg}]；strip 使用 geometry.boundary 与 geometry.width；triangle/polygon 使用 geometry.vertices=[{x,y},...]；arcCorner 使用 geometry.center、geometry.radius、geometry.quadrant。',
    '原始题目补充文字：' + (text || '无'),
    '第一阶段证据 JSON：' + JSON.stringify(evidence),
    '当前实验已有对象（仅供决定更新/新增，不是题目证据）：' + JSON.stringify(current)
  ].join('\n');
}

export function normalizeEvidence(raw) {
  if (!isObject(raw)) throw new Error('第一阶段没有返回有效的证据对象');
  const used = new Set();
  const items = (Array.isArray(raw.items) ? raw.items : []).slice(0,80).map((item,index) => {
    const source = ['stem','diagram','option','user_text'].includes(item?.source) ? item.source : 'other';
    const baseId = cleanText(item?.id,24) || ('e' + (index + 1));
    let id = baseId, suffix = 2;
    while (used.has(id)) id = baseId + '-' + suffix++; 
    used.add(id);
    return {
      id,
      source,
      kind:cleanText(item?.kind,24) || 'other',
      text:cleanText(item?.text,400),
      confidence:numberOrNull(item?.confidence)
    };
  }).filter(item => item.text);
  const stemText = cleanText(raw.stemText,5000);
  const options = textArray(raw.options,12);
  for (const option of options) {
    const found = items.some(item => item.source === 'option' && item.text === option);
    if (!found) {
      let optionIndex=1;
      while(used.has('option-'+optionIndex))optionIndex++;
      const id = 'option-' + optionIndex;
      items.push({id,source:'option',kind:'other',text:option,confidence:null});
      used.add(id);
    }
  }
  return {
    schemaVersion:'1.0',
    stemText,
    options,
    items,
    ambiguities:textArray(raw.ambiguities,16),
    confidence:numberOrNull(raw.confidence)
  };
}

function normalizeGeometry(raw) {
  const geometry = isObject(raw) ? raw : {};
  const type = cleanText(geometry.type,24);
  if (type === 'halfplane' || type === 'strip') {
    const boundary = isObject(geometry.boundary) ? geometry.boundary : {};
    return {
      type,
      boundary:{
        point:point(boundary.point),
        angleDeg:numberOrNull(boundary.angleDeg),
        side:cleanText(boundary.side,16)
      },
      width:quantity(geometry.width,'m')
    };
  }
  if (type === 'rect') {
    const bounds = isObject(geometry.bounds) ? geometry.bounds : {};
    return {type,bounds:{x:numberOrNull(bounds.x),y:numberOrNull(bounds.y),width:quantity(bounds.width,'m'),height:quantity(bounds.height,'m')}};
  }
  if (type === 'circle') {
    const markers=(Array.isArray(geometry.markers)?geometry.markers:[]).slice(0,12).map(marker=>({label:cleanText(marker?.label,8),positionAngleDeg:numberOrNull(marker?.positionAngleDeg)})).filter(marker=>marker.label&&marker.positionAngleDeg!==null);
    return {type,center:point(geometry.center),radius:quantity(geometry.radius,'m'),markers};
  }
  if (type === 'polyline') {
    return {type,side:cleanText(geometry.side,12),scale:quantity(geometry.scale,'m'),vertices:(Array.isArray(geometry.vertices)?geometry.vertices:[]).slice(0,90).map(v=>({...point(v),label:cleanText(v?.label,8)}))};
  }
  if (type === 'triangle' || type === 'polygon') {
    const vertices = Array.isArray(geometry.vertices) ? geometry.vertices.slice(0,90).map(point) : [];
    return {type,vertices};
  }
  if (type === 'arcCorner') {
    return {type,center:point(geometry.center),radius:quantity(geometry.radius,'m'),quadrant:cleanText(geometry.quadrant,4)};
  }
  if (type === 'plane') return {type};
  return {type:type || null};
}

const polylineScale = g => g.scale.value ?? .02;
function validPolyline(g) {
  const v=g.vertices;
  return ['above','below'].includes(g.side)&&!g.scale.unitUnsupported&&(g.scale.value===null||g.scale.value>0)&&v.length>=2&&v.every(p=>finite(p.x)&&finite(p.y))&&v[0].x<v.at(-1).x&&v.every((p,i)=>!i||(p.x>=v[i-1].x&&(p.x!==v[i-1].x||p.y!==v[i-1].y)))&&v.every((p,i)=>i<2||p.x!==v[i-1].x||v[i-1].x!==v[i-2].x)&&new Set(v.filter(p=>p.label).map(p=>p.label)).size===v.filter(p=>p.label).length;
}
function polylineMarker(position,field) {
  if(field?.geometry.type!=='polyline'||!position.boundaryMarker||!validPolyline(field.geometry))return null;
  const v=field.geometry.vertices.find(p=>p.label===position.boundaryMarker);
  const scale=polylineScale(field.geometry);
  return v?{x:v.x*scale,y:v.y*scale}:null;
}
function normalizeParticle(raw) {
  const item = isObject(raw) ? raw : {};
  const initial = isObject(item.initial) ? item.initial : {};
  const position = isObject(initial.position) ? initial.position : {};
  const speedRaw = initial.speed ?? item.speed;
  const directionRaw = isObject(initial.direction) ? initial.direction : {};
  return {
    id:cleanText(item.id,48),
    label:cleanText(item.label,60),
    species:cleanText(item.species,24) || 'generic',
    chargeSign:cleanText(item.chargeSign,16),
    mass:quantity(item.mass,'kg'),
    charge:quantity(item.charge,'C'),
    initial:{
      position:{...point(position),pointLabel:cleanText(position.pointLabel,16)||cleanText(position.boundaryMarker,16),boundaryMarker:cleanText(position.boundaryMarker,16),boundaryFieldId:cleanText(position.boundaryFieldId,48),positionAngleDeg:numberOrNull(position.positionAngleDeg)},
      speed:quantity(speedRaw,'m/s'),
      direction:{angleDeg:numberOrNull(directionRaw.angleDeg),description:cleanText(directionRaw.description,80)}
    },
    sourceEvidence:uniqueStrings(item.sourceEvidence)
  };
}

export function normalizeScene(raw) {
  if (!isObject(raw)) throw new Error('第二阶段没有返回有效的物理场景对象');
  if (Array.isArray(raw.fields) && raw.fields.length > 8) throw new Error('识别到的磁场区域超过当前最多 8 个的支持范围，未应用任何配置。');
  if (Array.isArray(raw.particles) && raw.particles.length > 8) throw new Error('识别到的粒子超过当前最多 8 个的支持范围，未应用任何配置。');
  const coordinate = isObject(raw.coordinateSystem) ? raw.coordinateSystem : {};
  const confidence = isObject(raw.confidence) ? raw.confidence : {};
  return {
    schemaVersion:cleanText(raw.schemaVersion,16) || '1.0',
    problemType:cleanText(raw.problemType,48) || 'magnetic-particle-motion',
    coordinateSystem:{
      xAxis:cleanText(coordinate.xAxis,16) || 'right',
      yAxis:cleanText(coordinate.yAxis,16) || 'up',
      originLabel:cleanText(coordinate.originLabel,16),
      originReason:cleanText(coordinate.originReason,120)
    },
    fields:(Array.isArray(raw.fields)?raw.fields:[]).slice(0,8).map((field,index)=>({
      id:cleanText(field?.id,48) || ('field-' + (index+1)),
      name:cleanText(field?.name,60) || ('磁场区域 ' + (index+1)),
      geometry:normalizeGeometry(field?.geometry),
      direction:cleanText(field?.direction,12),
      magnitude:quantity(field?.magnitude,'T'),
      sourceEvidence:uniqueStrings(field?.sourceEvidence)
    })),
    particles:(Array.isArray(raw.particles)?raw.particles:[]).slice(0,8).map((particle,index)=>{const normalized=normalizeParticle(particle);normalized.id=normalized.id||('particle-'+(index+1));return normalized;}),
    relations:(Array.isArray(raw.relations)?raw.relations:[]).slice(0,24).map(relation=>({
      type:cleanText(relation?.type,32),
      fieldIds:uniqueStrings(relation?.fieldIds),
      particleId:cleanText(relation?.particleId,48),
      fieldId:cleanText(relation?.fieldId,48),
      pointLabel:cleanText(relation?.pointLabel,16),
      measureKey:cleanText(relation?.measureKey,32),
      ratio:numberOrNull(relation?.ratio),
      source:cleanText(relation?.source,16),
      adjust:cleanText(relation?.adjust,16)
    })),
    constraints:(Array.isArray(raw.constraints)?raw.constraints:[]).slice(0,24).map(item=>({
      type:cleanText(item?.type,32),
      particleId:cleanText(item?.particleId,48),
      fieldId:cleanText(item?.fieldId,48),
      pointLabel:cleanText(item?.pointLabel,16)
    })),
    facts:textArray(raw.facts,24),
    unknowns:textArray(raw.unknowns,24),
    assumptions:textArray(raw.assumptions,24),
    confidence:{
      overall:numberOrNull(confidence.overall),
      geometry:numberOrNull(confidence.geometry),
      directions:numberOrNull(confidence.directions),
      particle:numberOrNull(confidence.particle)
    }
  };
}

function lineMatches(a,b) {
  if (!a || !b || !finite(a.angleDeg) || !finite(b.angleDeg) || !finite(a.point?.x) || !finite(a.point?.y) || !finite(b.point?.x) || !finite(b.point?.y)) return false;
  const diff = Math.abs((((a.angleDeg-b.angleDeg)%180)+180)%180);
  const angleError = Math.min(diff,180-diff);
  const rad = a.angleDeg*Math.PI/180;
  const nx = -Math.sin(rad), ny = Math.cos(rad);
  const distance = Math.abs((b.point.x-a.point.x)*nx + (b.point.y-a.point.y)*ny);
  return angleError < 1e-3 && distance < 1e-6;
}

export function validateScene(scene, evidence) {
  const errors = [], warnings = [];
  const evidenceById = new Map((evidence?.items || []).map(item=>[item.id,item]));
  const fieldById = new Map((scene?.fields || []).map(field=>[field.id,field]));
  const particleById = new Map((scene?.particles || []).map(particle=>[particle.id,particle]));
  const refCheck = (refs,label) => {
    if (!refs.length) warnings.push(label + '没有关联识别依据，需要人工核对。');
    for (const ref of refs) {
      const item=evidenceById.get(ref);
      if (!item) errors.push(label + '引用了不存在的证据 ' + ref + '。');
      else if (item.source==='option') errors.push(label + '错误引用了选择题选项作为物理依据：' + ref + '。');
    }
  };
  if (scene?.schemaVersion !== '1.0') errors.push('物理场景版本不受支持。');
  if (!scene?.fields?.length && !scene?.particles?.length) errors.push('没有识别到可配置的磁场或粒子。');
  if ((scene?.fields?.length || 0) > 8) errors.push('磁场区域数量超过当前支持上限。');
  if (new Set((scene?.fields||[]).map(item=>item.id)).size !== (scene?.fields||[]).length) errors.push('磁场区域标识重复，无法安全建立区域关系。');
  if (new Set((scene?.particles||[]).map(item=>item.id)).size !== (scene?.particles||[]).length) errors.push('粒子标识重复，无法安全建立初始条件关系。');

  for (const field of scene?.fields || []) {
    const geometry = field.geometry || {};
    if (!SHAPES.has(geometry.type)) errors.push(field.name + '的区域形状无法识别。');
    if (!DIRECTIONS.has(field.direction)) errors.push(field.name + '的磁场方向不明确，不能安全应用。');
    if (field.magnitude.unitUnsupported) errors.push(field.name + '的磁感应强度单位无法换算为 T，不能安全应用。');
    if (field.magnitude.value !== null && (!finite(field.magnitude.value) || field.magnitude.value < 0)) errors.push(field.name + '的磁感应强度数值无效。');
    if (field.magnitude.value === null && !field.magnitude.symbol) warnings.push(field.name + '的磁感应强度没有数值或符号，需人工补充。');
    if (field.magnitude.value === null && field.magnitude.symbol) warnings.push(field.name + '的 ' + field.magnitude.symbol + ' 只有符号量，模拟时使用可编辑演示值。');
    refCheck(field.sourceEvidence,field.name);

    if (geometry.type === 'halfplane' || geometry.type === 'strip') {
      const line = geometry.boundary;
      if (!finite(line?.point?.x) || !finite(line?.point?.y) || !finite(line?.angleDeg)) errors.push(field.name + '缺少有效的分界直线位置或方向。');
      if (!['positive','negative'].includes(line?.side)) errors.push(field.name + '没有说明磁场位于分界线的哪一侧。');
      if (geometry.type === 'strip' && geometry.width.unitUnsupported) errors.push(field.name + '的条带宽度单位无法换算为 m。');
      if (geometry.type === 'strip' && geometry.width.value !== null && geometry.width.value <= 0) errors.push(field.name + '的条带宽度必须大于零。');
      if (geometry.type === 'strip' && geometry.width.value === null) warnings.push(field.name + '的条带宽度未给出具体数值，应用时需要演示尺度。');
    }
    if (geometry.type === 'rect') {
      const b = geometry.bounds;
      if (![b?.x,b?.y].every(finite)) errors.push(field.name + '的矩形参考位置不明确。');
      if (b.width.unitUnsupported || b.height.unitUnsupported) errors.push(field.name + '的矩形尺寸单位无法换算为 m。');
      if ((b.width.value !== null && b.width.value <= 0) || (b.height.value !== null && b.height.value <= 0)) errors.push(field.name + '的矩形尺寸必须大于零。');
      if (b.width.value === null || b.height.value === null) warnings.push(field.name + '的矩形尺寸未给出具体数值，应用时使用可修改的演示尺度。');
    }
    if (geometry.type === 'circle') {
      if (![geometry.center?.x,geometry.center?.y].every(finite)) errors.push(field.name + '缺少有效圆心坐标。');
      if (geometry.radius.unitUnsupported) errors.push(field.name + '的半径单位无法换算为 m。');
      if (geometry.radius.value !== null && geometry.radius.value <= 0) errors.push(field.name + '的半径必须大于零。');
      if (geometry.radius.value === null) warnings.push(field.name + '的半径未给出具体数值，应用时使用可修改的演示尺度。');
      const labels=new Set();
      for (const marker of geometry.markers) {
        if (labels.has(marker.label)) errors.push(field.name + '的圆周标注点名称重复：' + marker.label + '。');
        labels.add(marker.label);
      }
    }
    if (geometry.type === 'polyline') {
      if(!validPolyline(geometry))errors.push(field.name+'的开放折线必须从左至右排列、顶点完整、尺度有效且磁场侧明确。');
      else warnings.push(field.name+'按开放折线及两端水平延伸演示；'+(geometry.scale.value===null?'长度单位 '+(geometry.scale.symbol||'L')+' 使用 0.02 m 演示尺度。':'请核对边界延伸假设。'));
    }
    if (geometry.type === 'triangle' || geometry.type === 'polygon') {
      if (geometry.vertices.length < 3 || geometry.vertices.some(p=>!finite(p.x)||!finite(p.y))) errors.push(field.name + '的顶点坐标不完整。');
    }
    if (geometry.type === 'arcCorner') {
      if (![geometry.center?.x,geometry.center?.y].every(finite)) errors.push(field.name + '缺少圆弧圆心。');
      if (geometry.radius.unitUnsupported) errors.push(field.name + '的圆弧半径单位无法换算为 m。');
      if (geometry.radius.value !== null && geometry.radius.value <= 0) errors.push(field.name + '的圆弧半径必须大于零。');
      if (geometry.radius.value === null) warnings.push(field.name + '的圆弧半径未给出具体数值，应用时使用可修改的演示尺度。');
      if (!QUADRANTS.has(geometry.quadrant)) errors.push(field.name + '的圆弧象限不明确。');
    }
  }

  for (const particle of scene?.particles || []) {
    if (!CHARGE_SIGNS.has(particle.chargeSign)) errors.push((particle.label || particle.id) + '的电性不明确。');
    const position=particle.initial.position;
    const anchoredCircle=position.boundaryMarker&&fieldById.get(position.boundaryFieldId)?.geometry.type==='circle'&&fieldById.get(position.boundaryFieldId)?.geometry.markers.some(marker=>marker.label===position.boundaryMarker);
    const anchoredPolyline=polylineMarker(position,fieldById.get(position.boundaryFieldId));
    if (![position.x,position.y].every(finite)&&!anchoredCircle&&!anchoredPolyline) errors.push((particle.label || particle.id) + '的初始位置不明确。');
    if (particle.mass.unitUnsupported) errors.push((particle.label || particle.id) + '的质量单位无法换算为 kg。');
    if (particle.charge.unitUnsupported) errors.push((particle.label || particle.id) + '的电荷量单位无法换算为 C。');
    if (particle.initial.speed.unitUnsupported) errors.push((particle.label || particle.id) + '的速度单位无法换算为 m/s。');
    if (particle.mass.value !== null && particle.mass.value <= 0) errors.push((particle.label || particle.id) + '的质量必须大于零。');
    if (particle.charge.value !== null && ((particle.chargeSign==='positive'&&particle.charge.value<=0)||(particle.chargeSign==='negative'&&particle.charge.value>=0)||(particle.chargeSign==='neutral'&&particle.charge.value!==0))) errors.push((particle.label || particle.id) + '的电荷数值与电性标注不一致。');
    if (particle.initial.speed.value !== null && particle.initial.speed.value < 0) errors.push((particle.label || particle.id) + '的速度大小不能为负数。');
    if (particle.initial.direction.angleDeg !== null && !finite(particle.initial.direction.angleDeg)) errors.push((particle.label || particle.id) + '的初速度方向无效。');
    if (particle.mass.value === null && particle.species === 'generic') warnings.push((particle.label || particle.id) + '的质量只有符号量或未给出，将使用标注的演示值。');
    if (particle.charge.value === null && particle.species === 'generic') warnings.push((particle.label || particle.id) + '的电荷量只有符号量或未给出，将使用标注的演示值。');
    if (particle.initial.speed.value === null) warnings.push((particle.label || particle.id) + '的速度大小未给出具体数值，模拟时使用可修改的演示值。');
    if (particle.initial.direction.angleDeg === null) warnings.push((particle.label || particle.id) + '的初速度方向尚未确定，需要在应用前核对。');
    refCheck(particle.sourceEvidence,(particle.label || particle.id));
  }

  for (const relation of scene?.relations || []) {
    const pair = (Array.isArray(relation.fieldIds)?relation.fieldIds:[]).map(id=>fieldById.get(id));
    if (relation.type === 'shared-boundary') {
      if (pair.length !== 2 || pair.some(item=>!item)) errors.push('共享边界关系引用的磁场区域无效。');
      else if (!lineMatches(pair[0].geometry.boundary,pair[1].geometry.boundary)) errors.push('两个磁场被声明为共用分界线，但其直线位置或方向不一致。');
      else if (pair[0].geometry.boundary.side === pair[1].geometry.boundary.side) errors.push('两个磁场共用分界线，但被设置在同一侧，不能表示分界线两侧的两个区域。');
    }
    if (relation.type === 'opposite-directions') {
      if (pair.length !== 2 || pair.some(item=>!item)) errors.push('相反方向关系引用的磁场区域无效。');
      else if (pair[0].direction === pair[1].direction) errors.push('两个磁场被声明为方向相反，但方向设置相同。');
    }
    if (relation.type === 'equal-magnitude') {
      if (pair.length !== 2 || pair.some(item=>!item)) errors.push('等磁感应强度关系引用的磁场区域无效。');
      else {
        const a=pair[0].magnitude,b=pair[1].magnitude;
        if (a.value!==null&&b.value!==null&&Math.abs(a.value-b.value)>1e-9*Math.max(1,a.value,b.value)) errors.push('两个磁场被声明为大小相等，但数值不同。');
        if (a.value===null&&b.value===null&&a.symbol&&b.symbol&&a.symbol!==b.symbol) errors.push('两个磁场被声明为大小相等，但符号量不同。');
        if ((a.value===null)!==(b.value===null)) warnings.push('两个磁场被声明为大小相等，但只有一侧给出了数值，等大小关系尚不能数值验证。');
      }
    }
    if (relation.type === 'orbit-radius-ratio') {
      if (relation.source !== 'stem') warnings.push('轨迹半径比例缺少题干来源证明，未转换为自动约束。');
      else if (!ORBIT_MEASURE_KEYS.has(relation.measureKey) || !ORBIT_ADJUST_MODES.has(relation.adjust || 'speed') || !finite(relation.ratio) || relation.ratio <= 0) errors.push('题干中的轨迹半径比例关系缺少有效的参照长度、调整方式或正比例系数，不能安全应用。');
    }
  }

  for (const constraint of scene?.constraints || []) {
    if (constraint.type === 'particle-on-boundary') {
      const particle=particleById.get(constraint.particleId),field=fieldById.get(constraint.fieldId);
      if (!particle || !field) {
        errors.push('粒子位于边界上的约束引用无效。');
      } else if (['halfplane','strip'].includes(field.geometry.type)) {
        const line=field.geometry.boundary,p=particle.initial.position,rad=line.angleDeg*Math.PI/180;
        const distance=Math.abs((p.x-line.point.x)*(-Math.sin(rad))+(p.y-line.point.y)*Math.cos(rad));
        if (distance>1e-6) errors.push('粒子初始位置与题目指定的分界线不重合。');
      } else if (field.geometry.type === 'polyline') {
        const position=particle.initial.position, marker=polylineMarker(position,field);
        if(!marker||position.boundaryFieldId!==field.id||position.pointLabel!==constraint.pointLabel||position.boundaryMarker!==constraint.pointLabel)errors.push('开放折线入射点引用无效。');
        else if(finite(position.x)&&finite(position.y)&&Math.hypot(position.x-marker.x,position.y-marker.y)>1e-7)errors.push('粒子坐标与折线标记点不一致。');
      } else if (field.geometry.type === 'circle') {
        const position=particle.initial.position;
        const markerLabel=constraint.pointLabel;
        const marker=field.geometry.markers.find(item=>item.label===markerLabel);
        if (!marker || position.pointLabel!==markerLabel || position.boundaryMarker!==markerLabel || position.boundaryFieldId!==field.id) {
          errors.push('粒子位于圆周标记点的约束引用无效。');
        } else if (finite(position.positionAngleDeg) && Math.abs(((position.positionAngleDeg-marker.positionAngleDeg+540)%360)-180)>1e-6) {
          errors.push('粒子初始位置与题目指定的圆周标记点不一致。');
        } else if (finite(field.geometry.radius.value) && finite(position.x) && finite(position.y)) {
          const radialDistance=Math.hypot(position.x-field.geometry.center.x,position.y-field.geometry.center.y);
          if (Math.abs(radialDistance-field.geometry.radius.value)>1e-6*Math.max(1,field.geometry.radius.value)) errors.push('粒子初始位置不在指定圆形磁场的圆周上。');
        }
      } else {
        errors.push('粒子位于边界上的约束引用无效。');
      }
    }
  }

  if (scene?.confidence?.overall === null) warnings.push('模型没有提供整体置信度，需要人工重点核对。');
  else if (scene?.confidence?.overall < 0.8) warnings.push('整体识别置信度低于 0.80，需要人工重点核对。');
  if (scene?.unknowns?.length) warnings.push('仍有未确定条件：' + scene.unknowns.join('；'));
  if (scene?.assumptions?.length) warnings.push('模型使用了假设：' + scene.assumptions.join('；'));

  const canApply = errors.length === 0 && ((scene?.fields?.length || 0) > 0 || (scene?.particles?.length || 0) > 0);
  return {
    status:!canApply?'blocked':(warnings.length?'needs-review':'ready'),
    canApply,
    requiresConfirmation:true,
    blockingIssues:[...new Set(errors)],
    reviewIssues:[...new Set(warnings)]
  };
}

function fieldToLegacy(field,index) {
  const geometry=field.geometry||{},patch={sceneId:field.id,action:index===0?'update':'add',shape:geometry.type,B:field.magnitude.value,direction:field.direction,name:field.name,demoGeometry:(geometry.type==='strip'&&geometry.width.value===null)||(geometry.type==='rect'&&(geometry.bounds.width.value===null||geometry.bounds.height.value===null))||(geometry.type==='circle'&&geometry.radius.value===null)||(geometry.type==='arcCorner'&&geometry.radius.value===null)};
  if (geometry.type==='halfplane' || geometry.type==='strip') {
    const boundary=geometry.boundary,sideOffset=boundary.side==='negative'?180:0;
    patch.x=boundary.point.x;patch.y=boundary.point.y;patch.angle=boundary.angleDeg+sideOffset;
    if (geometry.type==='strip') {patch.width=geometry.width.value;patch.demoGeometry=geometry.width.value===null;}
  } else if (geometry.type==='rect') {
    patch.x=geometry.bounds.x;patch.y=geometry.bounds.y;patch.w=geometry.bounds.width.value;patch.h=geometry.bounds.height.value;
  } else if (geometry.type==='circle') {
    patch.x=geometry.center.x;patch.y=geometry.center.y;patch.r=geometry.radius.value;patch.markers=geometry.markers.map(marker=>({label:marker.label,positionAngle:marker.positionAngleDeg}));
  } else if (geometry.type==='polyline') {
    const scale=polylineScale(geometry);
    patch.points=geometry.vertices.map(v=>({x:v.x*scale,y:v.y*scale,label:v.label}));patch.side=geometry.side;patch.demoGeometry=geometry.scale.value===null;patch.x=patch.points[0]?.x;patch.y=patch.points[0]?.y;
  } else if (geometry.type==='triangle' || geometry.type==='polygon') {
    patch.points=geometry.vertices;
  } else if (geometry.type==='arcCorner') {
    patch.x=geometry.center.x;patch.y=geometry.center.y;patch.r=geometry.radius.value;patch.quadrant=geometry.quadrant;
  }
  return patch;
}

function particleToLegacy(particle,index,scene) {
  const species=particle.species;
  const preset=['proton','electron','alpha','neutron'].includes(species)?species:'custom';
  const initial=particle.initial;
  const generic=preset==='custom';
  const position=initial.position;
  const circleField=position.boundaryFieldId?scene.fields.find(field=>field.id===position.boundaryFieldId):scene.fields.find(field=>field.geometry.type==='circle');
  const marker=circleField?.geometry.markers?.find(item=>item.label===position.boundaryMarker);
  const polyPoint=polylineMarker(position,scene.fields.find(field=>field.id===position.boundaryFieldId));
  const anchor=marker?{kind:'circleBoundaryPoint',fieldId:circleField.id,positionAngle:marker.positionAngleDeg}:null;
  return {
    action:index===0?'update':'add',
    preset,
    label:particle.label || '自定义粒子',
    chargeSign:particle.chargeSign,
    m:particle.mass.value,
    q:particle.charge.value,
    x:polyPoint?.x??initial.position.x,
    y:polyPoint?.y??initial.position.y,
    v:initial.speed.value,
    angle:initial.direction.angleDeg,
    anchor,
    demoValues:particle.mass.value===null || particle.charge.value===null || initial.speed.value===null
  };
}

export function sceneToProposal(scene,evidence,validation) {
  const fields=scene.fields.map(fieldToLegacy);
  const particles=scene.particles.map((particle,index)=>particleToLegacy(particle,index,scene));
  const ratio=scene.relations.find(item=>item.type==='orbit-radius-ratio'&&item.source==='stem'&&ORBIT_MEASURE_KEYS.has(item.measureKey)&&ORBIT_ADJUST_MODES.has(item.adjust||'speed')&&finite(item.ratio)&&item.ratio>0);
  const relation=ratio?{enabled:true,type:'orbit_radius_ratio',source:'stem',measureKey:ratio.measureKey,ratio:ratio.ratio,adjust:ratio.adjust||'speed'}:null;
  const firstParticle=particles[0]||{action:'none'};
  return {
    summary:'已将题目整理为可核对的物理场景。请先检查识别依据和场景关系，再应用参数。',
    field:fields.length?{action:'none'}:{action:'none'},
    fields,
    particle:firstParticle,
    particles,
    relation,
    facts:scene.facts,
    assumptions:[...scene.assumptions,...scene.unknowns.map(item=>'未确定：'+item)],
    questions:[],
    warnings:[...validation.blockingIssues,...validation.reviewIssues],
    confidence:scene.confidence.overall ?? 0,
    evidence,
    scene,
    validation,
    pipeline:{version:'scene-ir-1.0',stages:['visual-evidence','physics-scene','deterministic-validation']}
  };
}


export function buildProposalFromResponses(evidenceRaw,sceneRaw) {
  const evidence=normalizeEvidence(evidenceRaw);
  const scene=normalizeScene(sceneRaw);
  const validation=validateScene(scene,evidence);
  return sceneToProposal(scene,evidence,validation);
}
