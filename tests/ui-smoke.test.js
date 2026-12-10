import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const desktopCss = readFileSync(new URL('../desktop.css', import.meta.url), 'utf8');
const deploy = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
const api = readFileSync(new URL('../api/assistant.js', import.meta.url), 'utf8');
const physics = readFileSync(new URL('../src/physics.js', import.meta.url), 'utf8');
const assistant = readFileSync(new URL('../src/ai-assistant.js', import.meta.url), 'utf8');

test('all experiment tabs have matching panels and the direct beam controls exist', () => {
  for (const mode of ['plane', 'helix', 'beam']) {
    assert.match(html, new RegExp('data-magnet-mode="' + mode + '"'));
    assert.match(html, new RegExp('id="magnet-' + mode + '"'));
  }
  assert.match(html, /id="beamFocusQuick"/);
  assert.match(html, /id="beamDivergeQuick"/);
});

test('mode navigation is installed before other modules and uses event delegation', () => {
  assert.match(app, /function bindModeNavigation\(\)/);
  assert.match(app, /document\.addEventListener\('click'/);
  assert.ok(app.indexOf("runInitStep('实验导航',bindModeNavigation)") < app.indexOf("runInitStep('基础粒子与磁场'"));
  assert.match(app, /function activateMagnetMode\(mode\)/);
});

test('hidden canvases are not initialised at zero size and active mode is redrawn after layout', () => {
  assert.match(app, /if\(rect\.width<2\|\|rect\.height<2\)return \{ctx,w:0,h:0\}/);
  assert.match(app, /requestAnimationFrame\(\(\)=>requestAnimationFrame\(/);
  assert.match(app, /function observeCanvasResize\(\)/);
  assert.match(app, /function drawActiveMode\(\)/);
});

test('light theme keeps experiment tabs visible and readable', () => {
  assert.match(css, /\.magnet-mode\.active\{display:block!important\}/);
  assert.match(css, /\.subtab\{font-size:14px/);
  assert.match(css, /\.field-control label,\.editor-field label\{font-size:12px/);
});


test('3D drawing uses the exact signed helix state for both charge signs',()=>{
  assert.match(app,/helixStateAt\(\{\.\.\.params,t\}\)/);
  assert.match(app,/particleState\.vx\*velocityScale/);
  assert.match(app,/particleState\.vy\*velocityScale/);
});

test('essential physical values and units are not hidden by the light theme',()=>{
  assert.match(css,/\.field-row small,\.particle-row small,\.selected-info small,\.metric-card small\{/);
  assert.match(css,/display:block!important;font-size:11px!important/);
});

test('beam controls are simplified without duplicate action buttons',()=>{
  assert.match(html,/<details class="beam-advanced-settings">/);
  assert.match(html,/id="beamFocusQuick"/);
  assert.match(html,/id="beamDivergeQuick"/);
  assert.doesNotMatch(html,/id="applyBeamPreset"/);
  assert.doesNotMatch(html,/id="beamDivergePreset"/);
  assert.doesNotMatch(app,/beamDivergePreset|applyBeamPreset/);
});

test('AI assistant allows incomplete symbolic values and offers apply or apply-and-play',()=>{
  const assistant = readFileSync(new URL('../src/ai-assistant.js', import.meta.url), 'utf8');
  assert.match(html,/id="aiApplyButton"[^>]*>应用到当前实验/);
  assert.match(html,/id="aiApplyRunButton"[^>]*>应用并开始演示/);
  assert.match(html,/id="aiAssumptions"/);
  assert.match(assistant,/\$\('aiApplyButton'\)\.disabled=!count/);
  assert.match(assistant,/\$\('aiApplyRunButton'\)\.disabled=!count/);
  assert.doesNotMatch(assistant,/const unresolved=/);
  assert.match(app,/function applyAssistantProposal\(proposal,\{start=false\}=\{\}\)/);
  assert.match(app,/makeArcSectorPoints/);
});

test('quarter-circle magnetic field radius and angle remain editable after applying AI config',()=>{
  assert.match(app,/arcStartAngle/);
  assert.match(app,/arcEndAngle/);
  assert.match(app,/圆弧半径 R/);
  assert.match(app,/f\.points=makeArcSectorPoints/);
});

test('geometric ratio controls support circle, rectangle, triangle and polygon references',()=>{
  assert.match(html,/id="relationFieldSelect"/);
  assert.match(html,/id="relationParticleSelect"/);
  assert.match(html,/id="relationMeasureSelect"/);
  assert.match(html,/id="relationRatioInput"/);
  assert.match(html,/id="relationAdjustSelect"/);
  assert.match(app,/function commitRelationFromControls\(\)/);
  assert.match(app,/function applyRelationConstraint\(\)/);
  assert.match(app,/getFieldReferenceMeasures/);
  assert.match(app,/solveOrbitRadiusRatio/);
  assert.match(app,/reapplyRelationAfterEdit/);
  assert.match(app,/relation:\{\.\.\.state\.relation\}/);
});

test('AI geometric ratios can be reviewed and applied as locked experiment constraints',()=>{
  const assistant=readFileSync(new URL('../src/ai-assistant.js',import.meta.url),'utf8');
  const api=readFileSync(new URL('../api/assistant.js',import.meta.url),'utf8');
  assert.match(assistant,/几何比例关系/);
  assert.match(api,/orbit_radius_ratio/);
  assert.match(api,/measureKey/);
  assert.match(app,/config\.relation=\{enabled:true/);
});

test('ratio-constraint heading and polygon-side guidance survive the classroom theme',()=>{
  assert.match(html,/class="relation-heading"/);
  assert.match(html,/class="relation-help"/);
  assert.match(css,/\.minimal-lab \.relation-heading\{display:flex!important/);
  assert.match(css,/\.minimal-lab \.relation-help/);
});

test('quarter-circle exterior corner is a first-class editable field geometry',()=>{
  assert.match(app,/shape==='arcCorner'/);
  assert.match(app,/function syncGeometryAnchors\(\)/);
  assert.match(app,/2R 自动定位/);
  assert.match(app,/kind==='arcCornerO'/);
  assert.match(physics,/kind:'ray'/);
  assert.match(physics,/kind:'arc'/);
  assert.match(html,/value="arcCorner"/);
  assert.match(css,/geometry-model-note/);
  assert.match(api,/arcCorner/);
  assert.match(api,/Ob=R/);
});

test('AI preview renders problem facts separately from applied field and particle parameters',()=>{
  const assistant=readFileSync(new URL('../src/ai-assistant.js',import.meta.url),'utf8');
  assert.match(assistant,/题目条件（保留）/);
  assert.match(assistant,/proposal\.facts/);
});


test('AI image uploads preserve readable source images and use higher-resolution adaptive compression',()=>{
  assert.match(assistant,/maxBytes=2\.45\*1024\*1024/);
  assert.match(assistant,/Math\.max\(image\.naturalWidth,image\.naturalHeight\)<=2600/);
  assert.match(assistant,/const maxSide=2400/);
  assert.match(assistant,/image\/png/);
  assert.match(assistant,/const shrink=Math\.max\(\.9,1400\/Math\.max\(width,height\)\)/);
});

test('geometric ratio control has no prefilled hypothesis before a user enables it',()=>{
  assert.match(html,/id="relationRatioInput" type="text" value=""[^>]*placeholder="如 √2、sqrt\(3\)\/2、3\/2"/);
  assert.match(html,/id="relationRatioPreview"/);
  assert.match(html,/id="relationMathKeypad"/);
  assert.match(html,/data-ratio-action="sqrt"/);
  assert.match(html,/data-ratio-key="fraction"/);
  assert.match(html,/inputmode="none"/);
  assert.match(app,/function bindRelationMathKeypad\(\)/);
  assert.match(app,/setRangeText\('√\(\)'/);
  assert.match(app,/parseMathExpression/);
  assert.match(app,/relation:\{enabled:false,fieldId:'field-1',particleId:'p-1',measureKey:'width',ratio:null/);
  assert.match(app,/ratio:savedRelation\.enabled===true[^,]+\?Number\(savedRelation\.ratio\):null/);
});

test('desktop workspace restores experiment context and exposes a compact math toolbar',()=>{
  assert.match(html,/desktop\.css\?v=1\.0\.0/);
  assert.match(deploy,/cp index\.html dynamic\.html styles\.css desktop\.css site\//);
  assert.match(desktopCss,/grid-template-columns: minmax\(340px, 380px\) minmax\(0, 1fr\)/);
  assert.match(desktopCss,/\.intro-row\s*\{\s*display: flex !important/);
  assert.match(desktopCss,/\.subnav\s*\{\s*display: flex !important/);
  assert.match(desktopCss,/\.relation-math-keypad\s*\{\s*display: grid/);
  assert.match(desktopCss,/position: sticky/);
});

test('mobile math keypad supports cursor-aware root, fraction, delete and clear actions',()=>{
  assert.match(app,/data-ratio-action/);
  assert.match(app,/selectionStart/);
  assert.match(app,/setRangeText/);
  assert.match(css,/\.ratio-keypad-grid\{display:grid;grid-template-columns:repeat\(4/);
  assert.match(css,/position:sticky;bottom:0/);
  assert.match(css,/grid-template-areas:"label label label"/);
});

test('ratio apply button enables only after a valid multiplier is entered',()=>{
  assert.match(app,/relationRatioInput'\)\.addEventListener\('input'/);
  assert.match(app,/function readRelationRatioInput\(\)/);
  assert.match(app,/updateRelationRatioPreview\(\)/);
  assert.match(app,/!parsed\.valid/);
});
