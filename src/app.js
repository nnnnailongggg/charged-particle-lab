import {
  advanceParticle,
  createParticle,
  cyclotronPeriod,
  cyclotronRadius,
  lorentzForce,
  magneticFieldAt,
  pointInRegion,
  regionVertices
} from './physics.js';

const PROTON = { name: '质子', m: 1.6726219e-27, q: 1.602176634e-19, color: '#f7c86a' };
const ELECTRON = { name: '电子', m: 9.1093837e-31, q: -1.602176634e-19, color: '#63d4d2' };
const ALPHA = { name: 'α 粒子', m: 6.6446573e-27, q: 3.204353268e-19, color: '#b99aff' };
const DEFAULT_TIME_SCALE = 2e-7; // fallback for a zero-field experiment
const canvas = document.querySelector('#labCanvas');
const ctx = canvas.getContext('2d');
const frame = document.querySelector('#canvasFrame');
const inspector = document.querySelector('#inspectorContent');
const toastRegion = document.querySelector('#toastRegion');

const defaultRegion = { id: 'field-1', name: '磁场区域 A', type: 'rect', x: -0.2, y: -0.05, w: 0.4, h: 0.1, bz: -0.5 };
const defaultParticle = createParticle({ id: 'particle-1', ...PROTON, x: -0.25, y: 0, vx: 2e6, vy: 0 });
defaultParticle.start = { x: defaultParticle.x, y: defaultParticle.y, vx: defaultParticle.vx, vy: defaultParticle.vy };

const state = {
  regions: [{ ...defaultRegion }],
  particles: [defaultParticle],
  selected: { type: 'particle', id: defaultParticle.id },
  tool: 'select',
  running: false,
  showGrid: true,
  showVectors: true,
  view: { cx: 0, cy: 0, zoom: 1 },
  drawing: null,
  polygonPoints: [],
  drag: null,
  pointerWorld: { x: 0, y: 0 },
  speed: 1,
  simTime: 0,
  lastFrame: null,
  canvasSize: { width: 800, height: 600, scale: 900 },
  dpr: Math.min(window.devicePixelRatio || 1, 2)
};

const fmt = (value, digits = 3) => Number.isFinite(value) ? Number(value).toFixed(digits) : '—';
const sci = (value, digits = 3) => {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  return value.toExponential(digits - 1).replace('e', ' × 10^');
};
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const selectedObject = () => state.selected?.type === 'field'
  ? state.regions.find(item => item.id === state.selected.id)
  : state.selected?.type === 'particle'
    ? state.particles.find(item => item.id === state.selected.id)
    : null;
const activeParticle = () => state.selected?.type === 'particle' ? selectedObject() : null;
const activeRegion = () => state.selected?.type === 'field' ? selectedObject() : null;

function toast(message, type = 'info') {
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  toastRegion.append(node);
  setTimeout(() => node.remove(), 2500);
}

function updateCounts() {
  document.querySelector('#fieldCount').textContent = state.regions.length;
  document.querySelector('#particleCount').textContent = state.particles.length;
  document.querySelector('#canvasHint').classList.toggle('hidden', state.regions.length > 0);
  document.querySelector('#deleteSelected').disabled = !selectedObject();
}

function setTool(tool) {
  state.tool = tool;
  state.drawing = null;
  state.polygonPoints = [];
  document.querySelectorAll('[data-tool]').forEach(button => button.classList.toggle('active', button.dataset.tool === tool));
  const hints = {
    select: '拖动对象以调整位置 · 滚轮缩放画布 · Shift + 拖动平移',
    rect: '在画布中按住鼠标并拖动，绘制矩形磁场',
    circle: '在画布中点击圆心并拖动，设置圆形磁场半径',
    polygon: '依次点击多边形顶点，按 Enter 或双击完成',
    particle: '在画布中点击，放置一个新的带电粒子'
  };
  document.querySelector('#toolHint').textContent = hints[tool] || '';
  canvas.style.cursor = tool === 'select' ? 'default' : tool === 'particle' ? 'copy' : 'crosshair';
  draw();
}

function select(type, id) {
  state.selected = type && id ? { type, id } : null;
  renderInspector();
  updateCounts();
  draw();
}

function renderInspector() {
  const object = selectedObject();
  if (!object) {
    inspector.innerHTML = `
      <div class="empty-inspector">
        <div class="empty-icon">⌖</div>
        <b>选择一个实验对象</b>
        <p>点击磁场区域或带电粒子，在这里编辑精确参数。你也可以直接在画布中拖动对象。</p>
      </div>
      <div class="inspector-block" style="margin-top:14px">
        <div class="inspector-block-title">当前实验概况</div>
        <div class="metric-grid">
          <div class="metric"><small>磁场区域</small><b>${state.regions.length} 个</b></div>
          <div class="metric"><small>带电粒子</small><b>${state.particles.length} 个</b></div>
        </div>
      </div>`;
    return;
  }
  if (state.selected.type === 'field') {
    const field = object;
    const direction = field.bz >= 0 ? 'out' : 'in';
    let geometry = '';
    if (field.type === 'rect') {
      geometry = `
        <div class="field-grid">
          ${numberField('x', '左下角 x', field.x, 'm')}
          ${numberField('y', '左下角 y', field.y, 'm')}
          ${numberField('w', '宽度', field.w, 'm')}
          ${numberField('h', '高度', field.h, 'm')}
        </div>`;
    } else if (field.type === 'circle') {
      geometry = `<div class="field-grid">${numberField('cx', '圆心 x', field.cx, 'm')}${numberField('cy', '圆心 y', field.cy, 'm')}${numberField('r', '半径', field.r, 'm')}</div>`;
    } else {
      geometry = `<div class="metric-grid"><div class="metric"><small>顶点数量</small><b>${field.points.length}</b></div><div class="metric"><small>编辑方式</small><b>拖动顶点</b></div></div><p class="field-unit" style="margin-top:8px">在画布中拖动顶点手柄可调整多边形边界。</p>`;
    }
    inspector.innerHTML = `
      <div class="inspector-block">
        <div class="inspector-block-title"><span>磁场区域属性</span><span class="type-chip">${field.type.toUpperCase()}</span></div>
        <div class="field-grid">
          <div class="control-field full"><label>区域名称</label><input data-field="name" value="${escapeHtml(field.name)}" /></div>
        </div>
      </div>
      <div class="inspector-block">
        <div class="inspector-block-title">磁场参数</div>
        <div class="field-grid">
          ${numberField('bAbs', '磁感应强度 B', Math.abs(field.bz), 'T')}
          <div class="control-field"><label>磁场方向</label><select data-field="direction"><option value="out" ${direction === 'out' ? 'selected' : ''}>⊙ 垂直屏幕向外</option><option value="in" ${direction === 'in' ? 'selected' : ''}>⊗ 垂直屏幕向里</option></select></div>
        </div>
      </div>
      <div class="inspector-block">
        <div class="inspector-block-title">区域几何参数</div>
        ${geometry}
      </div>
      <div class="inspector-actions"><button class="small-action" id="duplicateField">复制区域</button><button class="small-action" id="flipField">反转磁场方向</button></div>`;
    document.querySelector('#duplicateField')?.addEventListener('click', duplicateSelectedField);
    document.querySelector('#flipField')?.addEventListener('click', () => { field.bz *= -1; renderInspector(); draw(); });
  } else {
    const p = object;
    const speed = Math.hypot(p.vx, p.vy);
    const bz = magneticFieldAt({ x: p.x, y: p.y }, state.regions);
    const radius = cyclotronRadius(p.m, p.q, speed, bz);
    const period = cyclotronPeriod(p.m, p.q, bz);
    const energy = 0.5 * p.m * speed * speed;
    inspector.innerHTML = `
      <div class="inspector-block">
        <div class="inspector-block-title"><span>粒子属性</span><span class="type-chip">CHARGED PARTICLE</span></div>
        <div class="field-grid">
          <div class="control-field full"><label>粒子名称</label><input data-field="name" value="${escapeHtml(p.name)}" /></div>
          ${numberField('x', '初始 / 当前 x', p.x, 'm')}
          ${numberField('y', '初始 / 当前 y', p.y, 'm')}
          ${numberField('m', '质量 m', p.m, 'kg')}
          ${numberField('q', '电荷量 q', p.q, 'C')}
        </div>
      </div>
      <div class="inspector-block">
        <div class="inspector-block-title">初速度分量</div>
        <div class="field-grid">
          ${numberField('speed', '初速度大小 v', Math.hypot(p.vx, p.vy), 'm/s')}
          ${numberField('angle', '方向角 θ（相对 +x）', Math.atan2(p.vy, p.vx) * 180 / Math.PI, '°')}
          ${numberField('vx', '水平分量 vx', p.vx, 'm/s')}
          ${numberField('vy', '竖直分量 vy', p.vy, 'm/s')}
        </div>
        <div class="inspector-actions"><button class="small-action" id="setVelocityRight">沿 +x 方向</button><button class="small-action" id="setVelocityUp">沿 +y 方向</button><button class="small-action" id="reverseVelocity">速度反向</button></div>
      </div>
      <div class="inspector-block">
        <div class="inspector-block-title">实时物理量</div>
        <div class="metric-grid">
          <div class="metric highlight"><small>速率 v</small><b data-metric="speed">${sci(speed, 4)} m/s</b></div>
          <div class="metric"><small>当前位置 B</small><b data-metric="field">${fmt(bz, 3)} T</b></div>
          <div class="metric"><small>轨道半径 r</small><b data-metric="radius">${Number.isFinite(radius) ? sci(radius, 4) + ' m' : '直线'}</b></div>
          <div class="metric"><small>周期 T</small><b data-metric="period">${Number.isFinite(period) ? sci(period, 4) + ' s' : '—'}</b></div>
          <div class="metric"><small>动能 Ek</small><b data-metric="energy">${sci(energy, 4)} J</b></div>
          <div class="metric"><small>粒子时间</small><b data-metric="particle-time">${sci(p.t || 0, 3)} s</b></div>
        </div>
      </div>
      <div class="inspector-actions"><button class="small-action" id="focusOrbit">聚焦轨道</button><button class="small-action" id="resetParticle">重置粒子</button><button class="small-action" id="duplicateParticle">复制粒子</button></div>`;
    document.querySelector('#setVelocityRight')?.addEventListener('click', () => setParticleVelocity(p, Math.hypot(p.vx, p.vy), 0));
    document.querySelector('#setVelocityUp')?.addEventListener('click', () => setParticleVelocity(p, 0, Math.hypot(p.vx, p.vy)));
    document.querySelector('#reverseVelocity')?.addEventListener('click', () => setParticleVelocity(p, -p.vx, -p.vy));
    document.querySelector('#resetParticle')?.addEventListener('click', () => resetParticle(p));
    document.querySelector('#duplicateParticle')?.addEventListener('click', () => duplicateParticle(p));
    document.querySelector('#focusOrbit')?.addEventListener('click', focusSelectedOrbit);
  }
}

function numberField(key, label, value, unit) {
  return `<div class="control-field"><label>${label}</label><input data-field="${key}" type="number" step="any" value="${Number(value)}" /><span class="field-unit">${unit}</span></div>`;
}

inspector.addEventListener('change', event => {
  const input = event.target.closest('[data-field]');
  if (!input) return;
  const object = selectedObject();
  if (!object) return;
  const key = input.dataset.field;
  if (key === 'direction' && state.selected.type === 'field') {
    object.bz = Math.abs(object.bz) * (input.value === 'out' ? 1 : -1);
  } else if (key === 'bAbs' && state.selected.type === 'field') {
    const sign = object.bz >= 0 ? 1 : -1;
    object.bz = Math.abs(Number(input.value)) * sign;
  } else if (key === 'name') {
    object.name = input.value;
  } else {
    const value = Number(input.value);
    if (!Number.isFinite(value)) return;
    if (['m', 'r', 'w', 'h', 'speed'].includes(key) && value <= 0) {
      toast(`${key} 必须大于 0`, 'error');
      renderInspector();
      return;
    }
    if (state.selected.type === 'particle' && (key === 'speed' || key === 'angle')) {
      const currentSpeed = Math.hypot(object.vx, object.vy);
      const currentAngle = Math.atan2(object.vy, object.vx);
      const speed = key === 'speed' ? value : currentSpeed;
      const angle = key === 'angle' ? value * Math.PI / 180 : currentAngle;
      object.vx = speed * Math.cos(angle);
      object.vy = speed * Math.sin(angle);
    } else {
      object[key] = value;
    }
    if (state.selected.type === 'particle') {
      object.start = { x: object.x, y: object.y, vx: object.vx, vy: object.vy };
      object.trail = [];
      object.t = 0;
      state.simTime = 0;
    }
  }
  renderInspector();
  draw();
});

function setParticleVelocity(p, vx, vy) {
  p.vx = vx; p.vy = vy;
  p.start = { x: p.x, y: p.y, vx, vy };
  p.trail = []; p.t = 0; state.simTime = 0;
  renderInspector(); draw();
}

function resetParticle(p) {
  p.x = p.start?.x ?? p.x; p.y = p.start?.y ?? p.y;
  p.vx = p.start?.vx ?? p.vx; p.vy = p.start?.vy ?? p.vy;
  p.t = 0; p.trail = [];
  state.simTime = 0;
  state.running = false;
  updateTransport(); renderInspector(); draw();
}

function focusSelectedOrbit() {
  const p = activeParticle();
  if (!p || !(p.m > 0) || p.q === 0) { toast('当前粒子无法形成圆周轨道', 'error'); return; }
  const bz = magneticFieldAt(p, state.regions);
  if (!bz) { toast('粒子当前不在磁场中，无法计算当前轨道', 'error'); return; }
  const speed = Math.hypot(p.vx, p.vy);
  const omega = p.q * bz / p.m;
  const radius = speed / Math.abs(omega);
  if (!Number.isFinite(radius) || radius <= 0) { toast('当前参数无法聚焦轨道', 'error'); return; }
  state.view.cx = p.x + p.vy / omega;
  state.view.cy = p.y - p.vx / omega;
  state.view.zoom = Math.min(20000, Math.max(.4, .2 / radius));
  resizeCanvas();
  toast('已将视图聚焦到粒子轨道', 'success');
}

function simulationTimeScale() {
  const maxB = state.regions.reduce((sum, region) => sum + Math.abs(Number(region.bz) || 0), 0);
  if (!(maxB > 0)) return DEFAULT_TIME_SCALE;
  let maxOmega = 0;
  for (const p of state.particles) {
    if (p.m > 0 && p.q !== 0) maxOmega = Math.max(maxOmega, Math.abs(p.q) * maxB / p.m);
  }
  if (!(maxOmega > 0)) return DEFAULT_TIME_SCALE;
  // About 0.15 rad per rendered frame at 60 fps for the fastest particle.
  return Math.min(1e-3, Math.max(1e-16, 9 / maxOmega));
}

function duplicateParticle(p) {
  const copy = createParticle({ ...p, id: undefined, x: p.x - 0.015, y: p.y - 0.015, color: p.color });
  copy.name = `${p.name} 副本`;
  copy.start = { x: copy.x, y: copy.y, vx: copy.vx, vy: copy.vy };
  state.particles.push(copy);
  select('particle', copy.id);
  toast('已复制粒子', 'success');
}

function duplicateSelectedField() {
  const field = activeRegion();
  if (!field) return;
  const copy = structuredClone(field);
  copy.id = `field-${Date.now()}`;
  copy.name = `${field.name} 副本`;
  if (copy.type === 'rect') { copy.x += 0.04; copy.y -= 0.04; }
  else if (copy.type === 'circle') { copy.cx += 0.04; copy.cy -= 0.04; }
  else copy.points = copy.points.map(p => ({ x: p.x + 0.04, y: p.y - 0.04 }));
  state.regions.push(copy);
  select('field', copy.id);
  toast('已复制磁场区域', 'success');
}

function addParticleAt(position, preset = PROTON) {
  const p = createParticle({ ...preset, x: position.x, y: position.y, vx: 2e6, vy: 0, color: preset.color });
  p.start = { x: p.x, y: p.y, vx: p.vx, vy: p.vy };
  state.particles.push(p);
  select('particle', p.id);
  toast(`已添加${preset.name}`, 'success');
  setTool('select');
}

function setPreset(kind) {
  state.running = false;
  state.simTime = 0;
  state.drawing = null;
  state.polygonPoints = [];
  const p = createParticle({ id: 'particle-1', ...PROTON, x: -0.25, y: 0, vx: 2e6, vy: 0 });
  p.start = { x: p.x, y: p.y, vx: p.vx, vy: p.vy };
  if (kind === 'single') {
    state.regions = [{ ...defaultRegion, x: -0.2, y: -0.05, w: 0.4, h: 0.1, bz: -0.5 }];
    p.x = -0.25; p.y = 0;
  } else if (kind === 'double') {
    state.regions = [
      { id: 'field-1', name: '磁场区域 A', type: 'rect', x: -0.17, y: -0.11, w: 0.19, h: 0.22, bz: -0.5 },
      { id: 'field-2', name: '磁场区域 B', type: 'rect', x: 0.02, y: -0.11, w: 0.19, h: 0.22, bz: 0.35 }
    ];
    p.x = -0.25; p.y = 0;
  } else {
    state.regions = [{ id: 'field-1', name: '圆形磁场区域', type: 'circle', cx: 0, cy: 0, r: 0.12, bz: -0.5 }];
    p.x = -0.22; p.y = 0;
  }
  p.start = { x: p.x, y: p.y, vx: p.vx, vy: p.vy };
  state.particles = [p];
  state.selected = { type: 'particle', id: p.id };
  setTool('select');
  renderInspector(); updateCounts(); updateTransport(); draw();
  toast(kind === 'single' ? '已载入单边界磁场实验' : kind === 'double' ? '已载入双区域磁场实验' : '已载入圆形有界磁场实验', 'success');
}

function resetAll() {
  state.running = false;
  state.regions = [{ ...defaultRegion }];
  const p = createParticle({ id: 'particle-1', ...PROTON, x: -0.25, y: 0, vx: 2e6, vy: 0 });
  p.start = { x: p.x, y: p.y, vx: p.vx, vy: p.vy };
  state.particles = [p];
  state.selected = { type: 'particle', id: p.id };
  state.simTime = 0;
  state.view = { cx: 0, cy: 0, zoom: 1 };
  setTool('select');
  renderInspector(); updateCounts(); updateTransport(); draw();
  toast('已恢复默认实验', 'success');
}

function resetAllParticles() {
  state.particles.forEach(resetParticle);
  state.simTime = 0;
  state.running = false;
  updateTransport(); draw();
}

function deleteSelected() {
  if (!state.selected) return;
  if (state.selected.type === 'field') state.regions = state.regions.filter(x => x.id !== state.selected.id);
  else state.particles = state.particles.filter(x => x.id !== state.selected.id);
  state.selected = null;
  state.running = false;
  renderInspector(); updateCounts(); draw();
  toast('已删除选中对象');
}

function updateParticleMetrics() {
  const p = activeParticle();
  if (!p) return;
  const speed = Math.hypot(p.vx, p.vy);
  const bz = magneticFieldAt({ x: p.x, y: p.y }, state.regions);
  const radius = cyclotronRadius(p.m, p.q, speed, bz);
  const period = cyclotronPeriod(p.m, p.q, bz);
  const energy = .5 * p.m * speed * speed;
  const values = {
    speed: `${sci(speed, 4)} m/s`,
    field: `${fmt(bz, 3)} T`,
    radius: Number.isFinite(radius) ? `${sci(radius, 4)} m` : '直线',
    period: Number.isFinite(period) ? `${sci(period, 4)} s` : '—',
    energy: `${sci(energy, 4)} J`,
    'particle-time': `${sci(p.t || 0, 3)} s`
  };
  for (const [key, value] of Object.entries(values)) {
    const node = inspector.querySelector(`[data-metric="${key}"]`);
    if (node) node.textContent = value;
  }
  for (const key of ['x', 'y']) {
    const input = inspector.querySelector(`[data-field="${key}"]`);
    if (input && document.activeElement !== input) input.value = p[key];
  }
}

function updateTransport() {
  const button = document.querySelector('#playButton');
  button.innerHTML = state.running ? '<span class="play-icon">Ⅱ</span><span>暂停模拟</span>' : '<span class="play-icon">▶</span><span>发射粒子</span>';
  document.querySelector('#simTime').textContent = `${(state.simTime * 1e6).toFixed(6)} μs`;
  document.querySelector('#engineStatus').textContent = state.running ? '物理引擎运行中' : '物理引擎就绪';
  document.querySelector('#speedValue').textContent = `${state.speed.toFixed(2)}×`;
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  state.dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * state.dpr);
  canvas.height = Math.round(rect.height * state.dpr);
  state.canvasSize.width = rect.width;
  state.canvasSize.height = rect.height;
  state.canvasSize.scale = Math.min((rect.width - 70) / 0.8, (rect.height - 70) / 0.5) * state.view.zoom;
  draw();
}

function worldToScreen(point) {
  const { width, height, scale } = state.canvasSize;
  return {
    x: width / 2 + (point.x - state.view.cx) * scale,
    y: height / 2 - (point.y - state.view.cy) * scale
  };
}
function screenToWorld(point) {
  const { width, height, scale } = state.canvasSize;
  return {
    x: (point.x - width / 2) / scale + state.view.cx,
    y: -(point.y - height / 2) / scale + state.view.cy
  };
}
function eventPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function pathForRegion(context, region) {
  context.beginPath();
  if (region.type === 'rect') {
    const a = worldToScreen({ x: region.x, y: region.y + region.h });
    const b = worldToScreen({ x: region.x + region.w, y: region.y });
    context.rect(a.x, a.y, b.x - a.x, b.y - a.y);
  } else if (region.type === 'circle') {
    const c = worldToScreen({ x: region.cx, y: region.cy });
    context.arc(c.x, c.y, region.r * state.canvasSize.scale, 0, Math.PI * 2);
  } else {
    const points = region.points.map(worldToScreen);
    if (points.length) {
      context.moveTo(points[0].x, points[0].y);
      points.slice(1).forEach(p => context.lineTo(p.x, p.y));
      context.closePath();
    }
  }
}

function drawGrid() {
  const { width, height, scale } = state.canvasSize;
  const c = ctx;
  c.fillStyle = '#081321'; c.fillRect(0, 0, width, height);
  if (!state.showGrid) return;
  const targetPx = 48;
  const options = [1e-7, 2e-7, 5e-7, 1e-6, 2e-6, 5e-6, 1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, .001, .002, .005, .01, .02, .05, .1, .2, .5];
  const step = options.find(x => x * scale >= targetPx) || 1;
  const left = state.view.cx - width / 2 / scale;
  const right = state.view.cx + width / 2 / scale;
  const bottom = state.view.cy - height / 2 / scale;
  const top = state.view.cy + height / 2 / scale;
  c.lineWidth = 1;
  c.strokeStyle = 'rgba(77,112,148,.13)';
  c.beginPath();
  for (let x = Math.ceil(left / step) * step; x <= right; x += step) {
    const sx = worldToScreen({ x, y: 0 }).x;
    c.moveTo(sx, 0); c.lineTo(sx, height);
  }
  for (let y = Math.ceil(bottom / step) * step; y <= top; y += step) {
    const sy = worldToScreen({ x: 0, y }).y;
    c.moveTo(0, sy); c.lineTo(width, sy);
  }
  c.stroke();
  c.strokeStyle = 'rgba(119,157,194,.45)'; c.lineWidth = 1.2;
  const origin = worldToScreen({ x: 0, y: 0 });
  c.beginPath(); c.moveTo(0, origin.y); c.lineTo(width, origin.y); c.moveTo(origin.x, 0); c.lineTo(origin.x, height); c.stroke();
  c.fillStyle = '#6f89a3'; c.font = '9px DM Mono, monospace';
  c.fillText('x / m', width - 38, origin.y - 8);
  c.fillText('y / m', origin.x + 7, 12);
  c.fillStyle = '#5f7891';
  const labelStep = step * (step * scale < 80 ? 2 : 1);
  for (let x = Math.ceil(left / labelStep) * labelStep; x <= right; x += labelStep) {
    if (Math.abs(x) < step * .3) continue;
    const sx = worldToScreen({ x, y: 0 }).x;
    c.fillText(x.toFixed(Math.max(2, Math.min(8, -Math.floor(Math.log10(labelStep)) + 1))), sx + 3, origin.y + 12);
  }
  for (let y = Math.ceil(bottom / labelStep) * labelStep; y <= top; y += labelStep) {
    if (Math.abs(y) < step * .3) continue;
    const sy = worldToScreen({ x: 0, y }).y;
    c.fillText(y.toFixed(Math.max(2, Math.min(8, -Math.floor(Math.log10(labelStep)) + 1))), origin.x + 6, sy - 4);
  }
}

function drawFieldPattern(region) {
  const c = ctx;
  pathForRegion(c, region);
  c.save(); c.clip();
  const { width, height, scale } = state.canvasSize;
  const bounds = region.type === 'rect'
    ? { left: region.x, right: region.x + region.w, bottom: region.y, top: region.y + region.h }
    : region.type === 'circle'
      ? { left: region.cx - region.r, right: region.cx + region.r, bottom: region.cy - region.r, top: region.cy + region.r }
      : (() => { const xs = region.points.map(p=>p.x), ys = region.points.map(p=>p.y); return { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) }; })();
  const spacing = Math.max(22, Math.min(32, scale * .027));
  const topLeft = worldToScreen({ x: bounds.left, y: bounds.top });
  const bottomRight = worldToScreen({ x: bounds.right, y: bounds.bottom });
  const x0 = Math.max(0, topLeft.x), x1 = Math.min(width, bottomRight.x);
  const y0 = Math.max(0, topLeft.y), y1 = Math.min(height, bottomRight.y);
  c.strokeStyle = region.bz >= 0 ? 'rgba(103,190,255,.56)' : 'rgba(113,168,238,.56)';
  c.fillStyle = region.bz >= 0 ? 'rgba(123,207,255,.8)' : 'rgba(142,190,255,.8)';
  c.lineWidth = 1.15;
  for (let x = x0 + spacing / 2; x < x1; x += spacing) {
    for (let y = y0 + spacing / 2; y < y1; y += spacing) {
      if (region.bz >= 0) {
        c.beginPath(); c.arc(x, y, 2.1, 0, Math.PI * 2); c.fill();
        c.beginPath(); c.arc(x, y, 4.2, 0, Math.PI * 2); c.stroke();
      } else {
        c.beginPath(); c.moveTo(x - 3.2, y - 3.2); c.lineTo(x + 3.2, y + 3.2); c.moveTo(x + 3.2, y - 3.2); c.lineTo(x - 3.2, y + 3.2); c.stroke();
      }
    }
  }
  c.restore();
}

function drawRegions() {
  for (const region of state.regions) {
    const selected = state.selected?.type === 'field' && state.selected.id === region.id;
    pathForRegion(ctx, region);
    ctx.fillStyle = region.bz >= 0 ? 'rgba(31,112,174,.19)' : 'rgba(41,93,170,.2)';
    ctx.fill();
    drawFieldPattern(region);
    pathForRegion(ctx, region);
    ctx.lineWidth = selected ? 2 : 1.25;
    ctx.strokeStyle = selected ? '#f4c96f' : (region.bz >= 0 ? 'rgba(91,190,244,.9)' : 'rgba(86,150,231,.82)');
    ctx.setLineDash(selected ? [] : [5, 4]);
    ctx.stroke(); ctx.setLineDash([]);
    let labelPoint;
    if (region.type === 'rect') labelPoint = worldToScreen({ x: region.x + .007, y: region.y + region.h - .007 });
    else if (region.type === 'circle') labelPoint = worldToScreen({ x: region.cx - region.r + .008, y: region.cy + region.r - .008 });
    else { const p = region.points.reduce((a,b)=>({x:Math.min(a.x,b.x),y:Math.max(a.y,b.y)}),{x:Infinity,y:-Infinity}); labelPoint = worldToScreen({ x: p.x + .006, y: p.y - .006 }); }
    ctx.font = '10px DM Mono, monospace'; ctx.fillStyle = '#c2ddf4';
    ctx.fillText(`${region.name}  ${Math.abs(region.bz).toFixed(2)} T ${region.bz >= 0 ? '⊙' : '⊗'}`, labelPoint.x + 5, labelPoint.y + 13);
    if (selected) drawRegionHandles(region);
  }
}

function drawHandle(point) {
  const s = worldToScreen(point);
  ctx.beginPath(); ctx.arc(s.x, s.y, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#f4c96f'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#14263a'; ctx.stroke();
}
function drawRegionHandles(region) {
  if (region.type === 'rect') {
    [
      { x: region.x, y: region.y }, { x: region.x + region.w, y: region.y },
      { x: region.x + region.w, y: region.y + region.h }, { x: region.x, y: region.y + region.h }
    ].forEach(drawHandle);
  } else if (region.type === 'circle') {
    drawHandle({ x: region.cx, y: region.cy }); drawHandle({ x: region.cx + region.r, y: region.cy });
  } else region.points.forEach(drawHandle);
}

function drawArrow(from, vector, color, label) {
  const start = worldToScreen(from);
  const length = Math.hypot(vector.x, vector.y);
  if (length < 1e-30) return;
  const end = { x: start.x + vector.x / length * 48, y: start.y - vector.y / length * 48 };
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 2.1;
  ctx.beginPath(); ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y); ctx.stroke();
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  ctx.beginPath();
  ctx.moveTo(end.x, end.y);
  ctx.lineTo(end.x - 8 * Math.cos(angle - .45), end.y - 8 * Math.sin(angle - .45));
  ctx.lineTo(end.x - 8 * Math.cos(angle + .45), end.y - 8 * Math.sin(angle + .45));
  ctx.closePath(); ctx.fill();
  ctx.font = '11px DM Mono, monospace'; ctx.fillText(label, end.x + 6, end.y - 5);
}

function drawParticle(particle) {
  const c = ctx;
  if (particle.trail.length > 1) {
    c.beginPath();
    const first = worldToScreen(particle.trail[0]); c.moveTo(first.x, first.y);
    for (let i = 1; i < particle.trail.length; i++) { const point = worldToScreen(particle.trail[i]); c.lineTo(point.x, point.y); }
    c.strokeStyle = particle.color; c.globalAlpha = .82; c.lineWidth = 2.1; c.shadowColor = particle.color; c.shadowBlur = 9; c.stroke(); c.shadowBlur = 0; c.globalAlpha = 1;
  }
  const s = worldToScreen(particle);
  c.beginPath(); c.arc(s.x, s.y, 7, 0, Math.PI * 2); c.fillStyle = particle.color; c.shadowColor = particle.color; c.shadowBlur = 18; c.fill(); c.shadowBlur = 0;
  c.beginPath(); c.arc(s.x, s.y, 11, 0, Math.PI * 2); c.strokeStyle = `${particle.color}88`; c.lineWidth = 1; c.stroke();
  c.fillStyle = '#07101c'; c.font = 'bold 9px Manrope'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(particle.q >= 0 ? '+' : '−', s.x, s.y + .4); c.textAlign = 'start'; c.textBaseline = 'alphabetic';
  const selected = state.selected?.type === 'particle' && state.selected.id === particle.id;
  if (selected) {
    c.beginPath(); c.arc(s.x, s.y, 15, 0, Math.PI * 2); c.strokeStyle = '#f3d18a'; c.setLineDash([3, 3]); c.stroke(); c.setLineDash([]);
    if (state.showVectors) {
      drawArrow(particle, { x: particle.vx, y: particle.vy }, '#f4c96f', 'v');
      const bz = magneticFieldAt(particle, state.regions);
      const force = lorentzForce(particle, bz);
      if (Math.hypot(force.x, force.y) > 1e-35) drawArrow(particle, force, '#ff8294', 'F');
      drawOrbitGuide(particle, bz);
    }
  }
}

function drawOrbitGuide(particle, bz) {
  const speed = Math.hypot(particle.vx, particle.vy);
  if (!bz || !particle.q || !particle.m || !speed) return;
  const omega = particle.q * bz / particle.m;
  const radius = speed / Math.abs(omega);
  if (!Number.isFinite(radius) || radius > 1.5) return;
  const center = { x: particle.x + particle.vy / omega, y: particle.y - particle.vx / omega };
  const c = worldToScreen(center);
  ctx.beginPath(); ctx.arc(c.x, c.y, radius * state.canvasSize.scale, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(245,199,107,.34)'; ctx.lineWidth = 1; ctx.setLineDash([5, 5]); ctx.stroke(); ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(c.x, c.y, 3, 0, Math.PI * 2); ctx.fillStyle = '#f4c96f'; ctx.fill();
  const p = worldToScreen(particle);
  ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(p.x, p.y); ctx.strokeStyle = 'rgba(245,199,107,.7)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.font = '9px DM Mono, monospace'; ctx.fillStyle = '#d6bd85'; ctx.fillText(`r ${radius.toFixed(3)} m`, (c.x + p.x) / 2 + 5, (c.y + p.y) / 2 - 5);
}

function draw() {
  if (!ctx || !state.canvasSize.width) return;
  ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  drawGrid();
  drawRegions();
  for (const p of state.particles) drawParticle(p);
  if (state.drawing) {
    const a = worldToScreen(state.drawing.start), b = worldToScreen(state.drawing.end);
    ctx.strokeStyle = '#f4c96f'; ctx.fillStyle = 'rgba(244,201,111,.08)'; ctx.lineWidth = 1.5; ctx.setLineDash([5,4]);
    ctx.beginPath();
    if (state.tool === 'rect') ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y);
    else if (state.tool === 'circle') ctx.arc(a.x, a.y, Math.hypot(b.x-a.x,b.y-a.y), 0, Math.PI*2);
    ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
  }
  if (state.polygonPoints.length) {
    ctx.beginPath();
    const first = worldToScreen(state.polygonPoints[0]); ctx.moveTo(first.x, first.y);
    state.polygonPoints.slice(1).forEach(p => { const s = worldToScreen(p); ctx.lineTo(s.x,s.y); });
    const pointer = worldToScreen(state.pointerWorld); ctx.lineTo(pointer.x,pointer.y);
    ctx.strokeStyle = '#f4c96f'; ctx.lineWidth = 1.5; ctx.setLineDash([5,4]); ctx.stroke(); ctx.setLineDash([]);
    state.polygonPoints.forEach(drawHandle);
  }
}

function hitTest(point) {
  const screen = worldToScreen(point);
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i], s = worldToScreen(p);
    if (Math.hypot(screen.x-s.x,screen.y-s.y) <= 14) return { type: 'particle', id: p.id };
  }
  for (let i = state.regions.length - 1; i >= 0; i--) {
    if (pointInRegion(point, state.regions[i])) return { type: 'field', id: state.regions[i].id };
  }
  return null;
}

function getRegionHandle(region, screenPoint) {
  const handles = region.type === 'rect'
    ? [
      { key: 'resize', point: { x: region.x + region.w, y: region.y + region.h } },
      { key: 'vertex-0', point: { x: region.x, y: region.y } },
      { key: 'vertex-1', point: { x: region.x + region.w, y: region.y } },
      { key: 'vertex-3', point: { x: region.x, y: region.y + region.h } }
    ]
    : region.type === 'circle'
      ? [{ key: 'radius', point: { x: region.cx + region.r, y: region.cy } }]
      : region.points.map((point, index) => ({ key: `vertex-${index}`, point }));
  for (const handle of handles) {
    const s = worldToScreen(handle.point);
    if (Math.hypot(s.x-screenPoint.x,s.y-screenPoint.y) <= 9) return handle.key;
  }
  return null;
}

function onPointerDown(event) {
  const screen = eventPoint(event), world = screenToWorld(screen);
  if (event.button === 1 || event.shiftKey) {
    state.drag = { kind: 'pan', screen, view: { ...state.view } };
    canvas.setPointerCapture(event.pointerId); return;
  }
  if (state.tool === 'rect' || state.tool === 'circle') {
    state.drawing = { start: world, end: world };
    canvas.setPointerCapture(event.pointerId); draw(); return;
  }
  if (state.tool === 'polygon') {
    state.polygonPoints.push(world); state.pointerWorld = world;
    canvas.setPointerCapture(event.pointerId); draw(); return;
  }
  if (state.tool === 'particle') { addParticleAt(world, PROTON); return; }
  const hit = hitTest(world);
  if (!hit) { select(null, null); state.drag = null; return; }
  select(hit.type, hit.id);
  if (hit.type === 'particle') {
    const p = selectedObject();
    state.drag = { kind: 'particle', id: p.id, offset: { x: p.x-world.x, y: p.y-world.y } };
  } else {
    const region = selectedObject();
    const handle = getRegionHandle(region, screen);
    if (handle) {
      state.drag = { kind: handle === 'resize' ? 'resize-rect' : handle === 'radius' ? 'resize-circle' : 'vertex', id: region.id, handle, original: structuredClone(region) };
    } else {
      state.drag = { kind: 'field', id: region.id, last: world };
    }
  }
  canvas.setPointerCapture(event.pointerId);
}

function onPointerMove(event) {
  const screen = eventPoint(event), world = screenToWorld(screen);
  state.pointerWorld = world;
  document.querySelector('#coordinateReadout').textContent = `x: ${world.x.toFixed(3)} m   y: ${world.y.toFixed(3)} m`;
  if (!state.drag) {
    if (state.drawing) { state.drawing.end = world; draw(); }
    else if (state.polygonPoints.length) draw();
    return;
  }
  const drag = state.drag;
  if (drag.kind === 'pan') {
    const dx = screen.x - drag.screen.x, dy = screen.y - drag.screen.y;
    state.view.cx = drag.view.cx - dx / state.canvasSize.scale;
    state.view.cy = drag.view.cy + dy / state.canvasSize.scale;
  } else if (drag.kind === 'particle') {
    const p = state.particles.find(x => x.id === drag.id);
    if (p) { p.x = world.x + drag.offset.x; p.y = world.y + drag.offset.y; p.start = { x: p.x, y: p.y, vx: p.vx, vy: p.vy }; p.trail = []; p.t = 0; }
  } else {
    const region = state.regions.find(x => x.id === drag.id);
    if (!region) return;
    if (drag.kind === 'field') {
      const dx = world.x - drag.last.x, dy = world.y - drag.last.y;
      moveRegion(region, dx, dy); drag.last = world;
    } else if (drag.kind === 'resize-rect') {
      const o = drag.original;
      region.w = Math.max(.005, world.x - o.x);
      region.h = Math.max(.005, world.y - o.y);
    } else if (drag.kind === 'resize-circle') {
      region.r = Math.max(.005, Math.hypot(world.x-region.cx, world.y-region.cy));
    } else if (drag.kind === 'vertex') {
      const index = Number(drag.handle.split('-')[1]);
      if (region.type === 'polygon') region.points[index] = world;
      else if (region.type === 'rect') {
        // Rectangular corner handles keep the opposite corner fixed.
        const o = drag.original;
        const corners = [{x:o.x,y:o.y},{x:o.x+o.w,y:o.y},{x:o.x+o.w,y:o.y+o.h},{x:o.x,y:o.y+o.h}];
        const fixed = corners[(index + 2) % 4];
        region.x = Math.min(fixed.x, world.x); region.y = Math.min(fixed.y, world.y);
        region.w = Math.max(.005, Math.abs(world.x-fixed.x)); region.h = Math.max(.005, Math.abs(world.y-fixed.y));
      }
    }
  }
  renderInspector(); draw();
}

function moveRegion(region, dx, dy) {
  if (region.type === 'rect') { region.x += dx; region.y += dy; }
  else if (region.type === 'circle') { region.cx += dx; region.cy += dy; }
  else region.points = region.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
}

function finishDrawing() {
  if (!state.drawing) return;
  const { start, end } = state.drawing;
  let region = null;
  if (state.tool === 'rect') {
    const x = Math.min(start.x,end.x), y = Math.min(start.y,end.y), w = Math.abs(end.x-start.x), h = Math.abs(end.y-start.y);
    if (w > .005 && h > .005) region = { type: 'rect', x,y,w,h };
  } else if (state.tool === 'circle') {
    const r = Math.hypot(end.x-start.x,end.y-start.y);
    if (r > .005) region = { type: 'circle', cx: start.x, cy: start.y, r };
  }
  if (region) {
    region.id = `field-${Date.now()}`; region.name = `磁场区域 ${String.fromCharCode(65 + state.regions.length)}`; region.bz = -0.5;
    state.regions.push(region); select('field', region.id); toast('磁场区域已创建，可在右侧设置 B 和方向', 'success');
  }
  state.drawing = null;
  setTool('select');
}

function finishPolygon() {
  if (state.polygonPoints.length >= 2) {
    const a = state.polygonPoints[state.polygonPoints.length - 1], b = state.polygonPoints[state.polygonPoints.length - 2];
    if (Math.hypot(a.x-b.x, a.y-b.y) < .004) state.polygonPoints.pop();
  }
  if (state.polygonPoints.length < 3) { toast('多边形至少需要 3 个顶点', 'error'); return; }
  const region = { id: `field-${Date.now()}`, name: `磁场区域 ${String.fromCharCode(65 + state.regions.length)}`, type: 'polygon', points: state.polygonPoints.map(p=>({...p})), bz: -0.5 };
  state.regions.push(region); state.polygonPoints = [];
  select('field', region.id); setTool('select'); toast('多边形磁场已创建', 'success');
}

function onPointerUp() {
  if (state.drawing) finishDrawing();
  state.drag = null;
}

canvas.addEventListener('pointerdown', onPointerDown);
canvas.addEventListener('pointermove', onPointerMove);
canvas.addEventListener('pointerup', onPointerUp);
canvas.addEventListener('pointercancel', onPointerUp);
canvas.addEventListener('dblclick', event => { if (state.tool === 'polygon') { event.preventDefault(); finishPolygon(); } });
canvas.addEventListener('wheel', event => {
  event.preventDefault();
  const screen = eventPoint(event), before = screenToWorld(screen);
  state.view.zoom = Math.min(20000, Math.max(.05, state.view.zoom * (event.deltaY < 0 ? 1.12 : .89)));
  const after = screenToWorld(screen);
  state.view.cx += before.x - after.x; state.view.cy += before.y - after.y;
  resizeCanvas();
}, { passive: false });

// Toolbar and side-panel actions.
document.querySelectorAll('[data-tool]').forEach(button => button.addEventListener('click', () => setTool(button.dataset.tool)));
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => addParticleAt({ x: -0.25 + state.particles.length * .025, y: state.particles.length * .018 }, button.dataset.preset === 'electron' ? ELECTRON : button.dataset.preset === 'alpha' ? ALPHA : PROTON)));
document.querySelector('#presetSingle').addEventListener('click', () => setPreset('single'));
document.querySelector('#presetDouble').addEventListener('click', () => setPreset('double'));
document.querySelector('#presetCircular').addEventListener('click', () => setPreset('circle'));
document.querySelector('#deleteSelected').addEventListener('click', deleteSelected);
document.querySelector('#resetExperiment').addEventListener('click', resetAll);
document.querySelector('#resetButton').addEventListener('click', resetAllParticles);
document.querySelector('#playButton').addEventListener('click', () => { state.running = !state.running; state.lastFrame = null; updateTransport(); });
document.querySelector('#stepButton').addEventListener('click', () => {
  state.running = false;
  const dt = simulationTimeScale() / 60 * state.speed;
  state.particles.forEach(p => advanceParticle(p, state.regions, dt));
  state.simTime += dt; updateTransport(); renderInspector(); draw();
});
document.querySelector('#speedRange').addEventListener('input', event => { state.speed = Number(event.target.value); updateTransport(); });
document.querySelector('#toggleGrid').addEventListener('click', event => { state.showGrid = !state.showGrid; event.currentTarget.setAttribute('aria-pressed', String(state.showGrid)); draw(); });
document.querySelector('#fitView').addEventListener('click', () => { state.view = { cx: 0, cy: 0, zoom: 1 }; resizeCanvas(); });
document.querySelector('#fullscreen').addEventListener('click', async () => {
  try { if (!document.fullscreenElement) await frame.requestFullscreen(); else await document.exitFullscreen(); }
  catch { toast('当前浏览器不支持全屏操作', 'error'); }
});

document.addEventListener('keydown', event => {
  if (['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName)) return;
  const key = event.key.toLowerCase();
  if (key === 'v') setTool('select');
  else if (key === 'r') setTool('rect');
  else if (key === 'c') setTool('circle');
  else if (key === 'p') setTool('polygon');
  else if (key === 'a') setTool('particle');
  else if (key === 'delete' || key === 'backspace') deleteSelected();
  else if (key === 'enter' && state.tool === 'polygon') finishPolygon();
  else if (key === 'escape') { state.drawing = null; state.polygonPoints = []; state.drag = null; setTool('select'); }
  else if (key === ' ') { event.preventDefault(); state.running = !state.running; updateTransport(); }
});

function animate(now) {
  if (state.running) {
    if (state.lastFrame == null) state.lastFrame = now;
    const elapsed = Math.min(.05, Math.max(0, (now - state.lastFrame) / 1000));
    state.lastFrame = now;
    const dt = elapsed * simulationTimeScale() * state.speed;
    if (dt > 0) {
      state.particles.forEach(p => advanceParticle(p, state.regions, dt));
      state.simTime += dt;
      updateTransport();
      if (state.selected?.type === 'particle') updateParticleMetrics();
      draw();
    }
  } else state.lastFrame = null;
  requestAnimationFrame(animate);
}

const observer = new ResizeObserver(resizeCanvas);
observer.observe(frame);
renderInspector(); updateCounts(); updateTransport();
resizeCanvas();
requestAnimationFrame(animate);
