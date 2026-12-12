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
const active = item => item?.action === 'add' || item?.action === 'update';

function validField(field) {
  return isRecord(field) && numeric(field, fieldNumbers) &&
    optional(field.action, validAction) && ['shape','direction','quadrant','name'].every(k => optional(field[k], v => typeof v === 'string')) &&
    optional(field.points, points => Array.isArray(points) && points.every(p =>
      isRecord(p) && Number.isFinite(p.x) && Number.isFinite(p.y))) &&
    optional(field.markers, markers => Array.isArray(markers) && markers.every(m =>
      isRecord(m) && typeof m.label === 'string' && Number.isFinite(m.positionAngle))) &&
    optional(field.arc, arc => isRecord(arc) && ['cx','cy','startAngle','endAngle'].every(k => optional(arc[k], Number.isFinite)) &&
      optional(arc.clockwise, v => typeof v === 'boolean') && optional(arc.closure, v => ['sector','segment'].includes(v)));
}

function validParticle(p) {
  return isRecord(p) && numeric(p, particleNumbers) &&
    optional(p.action, validAction) && ['preset','label','chargeSign'].every(k => optional(p[k], v => typeof v === 'string')) &&
    optional(p.demoValues, v => typeof v === 'boolean') &&
    optional(p.anchor, a => isRecord(a) && ['arcCornerO','circleBoundaryPoint'].includes(a.kind) &&
      optional(a.offsetRadius, Number.isFinite) && optional(a.positionAngle, Number.isFinite));
}

// Check types before sanitizing so invalid input cannot become a partial update.
export function validStructure(value) {
  return isRecord(value) && optional(value.summary, s => typeof s === 'string') &&
    optional(value.confidence, v => Number.isFinite(v) && v >= 0 && v <= 1) &&
    ['facts','warnings','questions','assumptions'].every(k => optional(value[k], strings)) &&
    optional(value.field, validField) && optional(value.particle, validParticle) &&
    optional(value.fields, fs => Array.isArray(fs) && fs.length <= 8 && fs.every(validField)) &&
    optional(value.relation, r => isRecord(r) && typeof r.enabled === 'boolean' &&
      (!r.enabled || (r.type === 'orbit_radius_ratio' && typeof r.measureKey === 'string' &&
        /^(radius|arcRadius|width|height|diagonal|stripWidth|side[A-Z]{2})$/.test(r.measureKey) &&
        Number.isFinite(r.ratio) && r.ratio >= .0001 && r.ratio <= 10000 && optional(r.adjust, a => ['speed','field','none'].includes(a)))));
}

function usableField(f) {
  if (!active(f) || !optional(f.direction, d => ['in','out'].includes(d))) return false;
  if (f.shape == null) return f.action === 'update' && (f.direction != null || fieldNumbers.some(k => f[k] != null));
  if (!shapes.includes(f.shape)) return false;
  if (f.shape === 'triangle') return f.points?.length === 3;
  if (f.shape === 'polygon') return f.points?.length >= 3 || (Number.isFinite(f.arc?.startAngle) && Number.isFinite(f.arc?.endAngle));
  return true;
}

export function validProposal(value) {
  if (!validStructure(value)) return false;
  const {field, fields = [], particle, relation} = value;
  if (!Array.isArray(fields) || !fields.every(f => f.shape && usableField(f))) return false;
  const hasField = field != null && field.action !== 'none';
  if (hasField && (fields.length || !usableField(field))) return false;
  const hasParticle = particle != null && particle.action !== 'none';
  if (hasParticle && (!active(particle) ||
      !optional(particle.preset, v => ['proton','electron','alpha','neutron','custom'].includes(v)) ||
      !optional(particle.chargeSign, v => ['positive','negative','neutral'].includes(v)) ||
      !(particle.preset || particle.chargeSign || particleNumbers.some(k => particle[k] != null)))) return false;
  if (relation?.enabled && relation.source != null && relation.source !== 'stem') return false;
  return Boolean(hasField || fields.length || hasParticle || relation?.enabled);
}
