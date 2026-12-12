import {PARTICLE_PRESETS} from './physics.js';

// Shared boundary between model normalization, the API and the review panel.
export const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const optional = (value, check) => value == null || check(value);
const strings = value => Array.isArray(value) && value.every(s => typeof s === 'string');
const ranges = {
  B:[0,100], x:[-100,100], y:[-100,100], w:[.0001,100], h:[.0001,100], r:[.0001,100],
  width:[.0001,100], angle:[-3600,3600], m:[1e-40,1e-12], q:[-1e-12,1e-12], v:[0,1e9]
};
const numeric = (object, keys) => keys.every(key => optional(object[key], value => {
  const [min,max] = ranges[key];
  return Number.isFinite(value) && value >= min && value <= max;
}));
const validAction = action => typeof action === 'string' &&
  ['none','update','modify','change','edit','修改','更新','add','create','new','新增','添加'].includes(action.trim().toLowerCase());
const fieldNumbers = ['B','x','y','w','h','r','angle','width'];
const particleNumbers = ['m','q','x','y','v','angle'];
const shapes = ['plane','halfplane','strip','rect','circle','triangle','polygon','arcCorner'];
const flag = v => typeof v==='boolean';
const id = v => typeof v==='string' && !!v.trim() && v.length<=80;
const active = item => item?.action === 'add' || item?.action === 'update';

// Normalize only declared numeric slots, never labels, free text or expressions.
const symbols={B:'B',r:'R',m:'m',q:'q',v:'v'};
const blank=v=>typeof v==='string'?v.trim()||null:v;
const empty=v=>v==null || (Array.isArray(v)&&!v.length);
function normalizedObject(value,keys,notes){
  if(!isRecord(value))return blank(value);
  const item=Object.fromEntries(Object.entries(value).map(([k,v])=>[k,blank(v)]));
  for(const k of keys){
    const v=item[k];
    if(typeof v!=='string')continue;
    if(symbols[k]===v){
      notes.push('题目只给符号 '+v+'，未指定数值。');
      item[k]=null;
    }else if(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v)){
      const n=Number(v);
      if(Number.isFinite(n) && (n!==0 || !/[1-9]/.test(v.split(/e/i)[0])))item[k]=n;
    }
  }
  return item;
}
function noData(item){
  return isRecord(item) && Object.entries(item).every(([key,v])=>
    key==='action'||empty(v)||(['clearMarkers','clearAnchor'].includes(key)&&v===false)||(key==='demoValues'&&v===false));
}
export function normalizeModelOutput(raw){
  const notes=[],warnings=[];
  function field(value){
    const f=normalizedObject(value,fieldNumbers,notes);
    if(!isRecord(f))return f;
    if(Array.isArray(f.markers)){
      f.markers=f.markers.map(m=>normalizedObject(m,['positionAngle'],notes))
        .filter(m=>{
          if(m==null || (isRecord(m) && (m.label==null || m.positionAngle==null))){
            warnings.push('圆周标注缺少名称或位置角，已略过该标注，请核对。');
            return false;
          }
          return true;
        });
    }
    if(Array.isArray(f.points))f.points=f.points.map(p=>normalizedObject(p,['x','y'],notes));
    if(f.arc!=null){
      f.arc=normalizedObject(f.arc,['cx','cy','startAngle','endAngle'],notes);
      if(noData(f.arc))f.arc=null;
    }
    return f;
  }
  const value={...raw,field:field(raw.field),particle:normalizedObject(raw.particle,particleNumbers,notes),
    relation:normalizedObject(raw.relation,['ratio'],notes)};
  for(const key of ['summary','confidence','fields','facts','warnings','questions','assumptions']){
    value[key]=blank(value[key]);
  }
  if(isRecord(value.particle?.anchor)){
    value.particle.anchor=normalizedObject(value.particle.anchor,['positionAngle','offsetRadius'],notes);
    if(noData(value.particle.anchor))value.particle.anchor=null;
  }
  if(Array.isArray(raw.fields)){
    const regions=raw.fields.map(field);
    value.fields=regions.filter(f=>!(noData(f)&&(!f.action||f.action==='none')));
    // An explicit index refers to the original list, including unused slots.
    for(const ref of [value.particle?.anchor,value.relation]){
      if(Number.isInteger(ref?.fieldIndex) && regions.length){
        ref.fieldIndex=value.fields.indexOf(regions[ref.fieldIndex]);
      }
    }
  }
  if(warnings.length && (value.warnings==null||strings(value.warnings))){
    value.warnings=[...new Set([...warnings,...(value.warnings||[])])];
  }
  if(notes.length && (value.assumptions==null||strings(value.assumptions))){
    value.assumptions=[...new Set([...(value.assumptions||[]),...notes])];
  }
  return value;
}

export function conflictingActions(value){
  const items=[value.field,...(value.fields||[]),value.particle];
  return items.some(item=>item?.action?.toLowerCase()==='none' && !noData(item)) ||
    Boolean(value.fields?.length && value.field && (!noData(value.field) ||
      (value.field.action&&value.field.action!=='none')));
}

function validField(field) {
  return isRecord(field) && numeric(field, fieldNumbers) &&
    optional(field.clearMarkers,flag) && optional(field.targetId,id) && optional(field.action, validAction) && ['shape','direction','quadrant','name'].every(k => optional(field[k], v => typeof v === 'string')) &&
    optional(field.points, points => Array.isArray(points) && points.length<=90 && points.every(p =>
      isRecord(p) && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x)<=100 && Math.abs(p.y)<=100)) &&
    optional(field.markers, markers => Array.isArray(markers) && markers.length<=12 && markers.every(m =>
      isRecord(m) && typeof m.label === 'string' && m.label.trim() && Number.isFinite(m.positionAngle) && Math.abs(m.positionAngle)<=3600)) &&
    optional(field.arc, arc => isRecord(arc) && ['cx','cy','startAngle','endAngle'].every(k => optional(arc[k], Number.isFinite)) &&
      optional(arc.cx,n=>Math.abs(n)<=100) && optional(arc.cy,n=>Math.abs(n)<=100) &&
      optional(arc.startAngle,n=>Math.abs(n)<=3600) && optional(arc.endAngle,n=>Math.abs(n)<=3600) &&
      optional(arc.clockwise, v => typeof v === 'boolean') && optional(arc.closure, v => ['sector','segment'].includes(v)));
}

function validParticle(p) {
  return isRecord(p) && numeric(p, particleNumbers) &&
    optional(p.clearAnchor,flag) && optional(p.targetId,id) && optional(p.action, validAction) && ['preset','label','chargeSign'].every(k => optional(p[k], v => typeof v === 'string')) &&
    optional(p.demoValues, v => typeof v === 'boolean') &&
    optional(p.anchor, a => isRecord(a) && ['arcCornerO','circleBoundaryPoint'].includes(a.kind) &&
      optional(a.fieldIndex, v=>Number.isInteger(v)&&v>=0) &&
      optional(a.offsetRadius, v=>Number.isFinite(v)&&v>=1&&v<=10) &&
      optional(a.positionAngle, v=>Number.isFinite(v)&&Math.abs(v)<=3600));
}

// Structural validation only. Applicability comes from getFieldReferenceMeasure.
export function isMeasureKey(key) {
  return typeof key === 'string' && /^(radius|diameter|arcRadius|width|height|diagonal|stripWidth|side[A-Z]{2})$/.test(key);
}

// Check types before sanitizing so invalid input cannot become a partial update.
export function validStructure(value) {
  return isRecord(value) && optional(value.clearRelation,flag) && optional(value.summary, s => typeof s === 'string') &&
    optional(value.confidence, v => Number.isFinite(v) && v >= 0 && v <= 1) &&
    ['facts','warnings','questions','assumptions'].every(k => optional(value[k], strings)) &&
    optional(value.field, validField) && optional(value.particle, validParticle) &&
    optional(value.fields, fs => Array.isArray(fs) && fs.length <= 8 && fs.every(validField)) &&
    optional(value.relation, r => isRecord(r) && typeof r.enabled === 'boolean' &&
      (!r.enabled || (r.type === 'orbit_radius_ratio' && typeof r.measureKey === 'string' &&
        isMeasureKey(r.measureKey) && optional(r.fieldIndex,n=>Number.isInteger(n)&&n>=0) &&
        optional(r.particleIndex,n=>n===0) && optional(r.fieldId,id) && optional(r.particleId,id) &&
        Number.isFinite(r.ratio) && r.ratio >= .0001 && r.ratio <= 10000 && optional(r.adjust, a => ['speed','field','none'].includes(a)))));
}

function usableField(f) {
  if (!active(f) || !optional(f.direction, d => ['in','out'].includes(d))) return false;
  if (f.arc && (f.shape!=='polygon'||f.points?.length||!Number.isFinite(f.arc.startAngle)||!Number.isFinite(f.arc.endAngle)))return false;
  if (f.shape == null) return f.action === 'update' && (f.clearMarkers || f.markers?.length || f.quadrant!=null || f.direction != null || fieldNumbers.some(k => f[k] != null));
  if (!shapes.includes(f.shape)) return false;
  if (f.shape === 'triangle') return f.points?.length === 3;
  if (f.shape === 'polygon') return f.points?.length >= 3 || (Number.isFinite(f.arc?.startAngle) && Number.isFinite(f.arc?.endAngle));
  return true;
}

export function validProposal(value) {
  if (!validStructure(value)||conflictingActions(value)) return false;
  const {field, fields = [], particle, relation} = value;
  if (!Array.isArray(fields) || !fields.every(f => f.shape && usableField(f))) return false;
  const hasField = field != null && field.action !== 'none';
  if (hasField && (fields.length || !usableField(field))) return false;
  const hasParticle = particle != null && particle.action !== 'none';
  if (hasParticle && (!active(particle) ||
      !optional(particle.preset, v => ['proton','electron','alpha','neutron','custom'].includes(v)) ||
      !optional(particle.chargeSign, v => ['positive','negative','neutral'].includes(v)) ||
      !(particle.clearAnchor || particle.preset || particle.chargeSign || particle.anchor || particleNumbers.some(k => particle[k] != null)))) return false;
  if(!consistentParticle(particle))return false;
  if(value.plan!=null){
    const {intent,fieldIds,particleId,key}=value.plan;
    if(!['edit','retry','new','add'].includes(intent) || !Array.isArray(fieldIds) ||
       fieldIds.length!==(fields.length || Number(hasField)) || !fieldIds.every(v=>optional(v,id)) ||
       !optional(particleId,id) || !/^[a-f0-9]{64}$/.test(key))return false;
  }
  if(value.clearRelation && relation?.enabled || particle?.clearAnchor && particle.anchor ||
    [field,...fields].some(f=>f?.clearMarkers && f.markers?.length))return false;
  if(particle?.anchor){
    const a=particle.anchor,regions=fields.length?fields:[field];
    const target=regions[a.fieldIndex??0];
    if(!hasParticle || (fields.length>1 && a.fieldIndex==null))return false;
    if(a.kind==='circleBoundaryPoint' && (target?.shape!=='circle'||!Number.isFinite(a.positionAngle)))return false;
    if(a.kind==='arcCornerO' && target?.shape!=='arcCorner')return false;
  }
  if (relation?.enabled && relation.source != null && relation.source !== 'stem') return false;
  return Boolean(hasField || fields.length || hasParticle || relation?.enabled || value.clearRelation);
}

// Accept rounded schoolbook constants, but never a different species or polarity.
export function consistentParticle(p){
  if(!p)return true;
  const base=Object.hasOwn(PARTICLE_PRESETS,p.preset)?PARTICLE_PRESETS[p.preset]:null;
  const q=p.q??base?.q;
  if(p.chargeSign && q!=null && Math.sign(q)!==({positive:1,negative:-1,neutral:0})[p.chargeSign])return false;
  return !base || ['m','q'].every(k=>p[k]==null || Math.abs(p[k]-base[k])<=.01*Math.abs(base[k]));
}

export function protectedAdjustment(adjust, givenV, givenB){
  if(adjust==='none' || (givenV && givenB))return 'none';
  if(givenV)return 'field';
  if(givenB)return 'speed';
  return adjust||'speed';
}
