import {runSceneTests} from './ai-scene-browser.mjs';
import {runAssistantBrowserTests} from './ai-browser.mjs';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8' };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (pathname === '/favicon.ico') { res.writeHead(204);res.end();return; }
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filename = path.resolve(root, relative);
    if (!filename.startsWith(root + path.sep) && filename !== path.join(root, 'index.html')) {
      res.writeHead(403);res.end('Forbidden');return;
    }
    const body = await readFile(filename);
    res.writeHead(200, { 'content-type': mime[path.extname(filename)] || 'application/octet-stream', 'cache-control':'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404);res.end('Not found');
  }
});
await new Promise(resolve => server.listen(4173, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH, headless:true, args:['--no-sandbox'] });
const page = await browser.newPage({ viewport:{ width:1440, height:1000 }, deviceScaleFactor:1 });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });

async function assertCanvasPainted(selector, label) {
  await page.waitForFunction(sel => {
    const c=document.querySelector(sel);
    const r=c?.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2); return c && r && r.width>100 && r.height>100 && Math.abs(c.width-Math.round(r.width*dpr))<3 && Math.abs(c.height-Math.round(r.height*dpr))<3;
  }, selector);
  const stats = await page.$eval(selector, canvas => {
    const ctx=canvas.getContext('2d');
    const {data}=ctx.getImageData(0,0,canvas.width,canvas.height);
    let changed=0;
    for(let i=0;i<data.length;i+=4) {
      if(data[i+3]>0 && (data[i]<240 || data[i+1]<240 || data[i+2]<240)) changed++;
    }
    const r=canvas.getBoundingClientRect();return {width:canvas.width,height:canvas.height,cssWidth:r.width,cssHeight:r.height,changed};
  });
  assert.ok(stats.changed>80, label + ' canvas appears blank: ' + JSON.stringify(stats));
}

try {
  await page.goto('http://127.0.0.1:4173/', { waitUntil:'networkidle' });
  assert.equal(await page.title(), '带电粒子运动实验室 · PHYSICS LAB');
  const runtimeError = page.locator('#runtimeError');
  const startupError = (await runtimeError.allTextContents()).join(' | ');
  assert.equal(await runtimeError.count(), 0, 'startup should not show runtime error. Message: ' + startupError + ' Console: ' + errors.join(' | '));
  await assertCanvasPainted('#planeCanvas','2D');

  const desktop = await page.evaluate(() => {
    const rect = selector => {
      const el=document.querySelector(selector),r=el?.getBoundingClientRect();
      return r?{width:r.width,height:r.height}:null;
    };
    return {
      width:innerWidth,
      scrollWidth:document.documentElement.scrollWidth,
      intro:rect('.intro-row'),
      workspaceHead:rect('.workspace-head'),
      subnav:rect('.subnav'),
      control:rect('#magnet-plane .control-panel'),
      canvas:rect('#planeCanvasWrap'),
      keypad:rect('#relationMathKeypad'),
      keypadDisplay:getComputedStyle(document.querySelector('#relationMathKeypad')).display,
      keypadColumns:getComputedStyle(document.querySelector('.ratio-keypad-grid')).gridTemplateColumns,
      controlPosition:getComputedStyle(document.querySelector('#magnet-plane .control-panel')).position,
      topbarPosition:getComputedStyle(document.querySelector('.topbar')).position
    };
  });
  assert.ok(desktop.scrollWidth<=desktop.width+1,'desktop page has horizontal overflow: '+JSON.stringify(desktop));
  assert.ok(desktop.intro?.height>50,'desktop intro should be visible: '+JSON.stringify(desktop));
  assert.ok(desktop.workspaceHead?.height>45,'desktop workspace title and actions should be visible: '+JSON.stringify(desktop));
  assert.ok(desktop.subnav?.height>35,'desktop experiment tabs should be visible: '+JSON.stringify(desktop));
  assert.ok(desktop.control?.width>=330,'desktop parameter rail is too narrow: '+JSON.stringify(desktop));
  assert.ok(desktop.canvas?.width>=650&&desktop.canvas?.height>=450,'desktop experiment canvas is too small: '+JSON.stringify(desktop));
  assert.equal(desktop.keypadDisplay,'grid','desktop math keypad should be visible');
  assert.equal(desktop.controlPosition,'sticky','desktop parameter rail should remain accessible while scrolling');
  assert.equal(desktop.topbarPosition,'sticky','desktop top navigation should remain accessible while scrolling');
  assert.equal(await page.locator('.section-heading').first().isVisible(),true,'desktop control section headings should be visible');
  await page.locator('#relationMathKeypad [data-ratio-action="sqrt"]').click();
  assert.equal(await page.locator('#relationRatioInput').inputValue(),'√()','desktop symbol toolbar should insert a root template');
  await page.locator('#relationMathKeypad [data-ratio-action="clear"]').click();

  await page.setViewportSize({width:1280,height:800});
  await page.waitForTimeout(120);
  const laptop=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,canvas:document.querySelector('#planeCanvasWrap').getBoundingClientRect().width,control:document.querySelector('#magnet-plane .control-panel').getBoundingClientRect().width}));
  assert.ok(laptop.scrollWidth<=laptop.width+1,'1280px laptop layout has horizontal overflow: '+JSON.stringify(laptop));
  assert.ok(laptop.canvas>=600&&laptop.control>=320,'1280px laptop layout is cramped: '+JSON.stringify(laptop));
  await page.setViewportSize({width:1440,height:1000});
  await page.waitForTimeout(120);

  // Experiment navigation must reveal both alternate desktop workspaces.
  await page.locator('[data-magnet-mode="helix"]').click();
  await assertCanvasPainted('#helixCanvas','desktop 3D helix');
  assert.equal(await page.locator('#magnet-helix').isVisible(),true,'desktop 3D workspace should be visible');
  await page.locator('[data-magnet-mode="beam"]').click();
  await assertCanvasPainted('#beamCanvas','desktop particle beam');
  assert.equal(await page.locator('#magnet-beam').isVisible(),true,'desktop particle beam workspace should be visible');
  await page.locator('[data-magnet-mode="plane"]').click();
  await assertCanvasPainted('#planeCanvas','desktop 2D workspace restored');


  const aiOpen=page.locator('#aiAssistantOpen');
  assert.equal(await aiOpen.count(),1,'AI assistant entry should be visible');
  await aiOpen.click();
  assert.equal(await page.locator('#aiAssistantDialog').evaluate(el=>el.open),true,'AI assistant dialog should open');
  // Serve a failed recognition then a valid response, without sending a real photo.
  const aiResponses=[
    {status:200,contentType:'text/html',body:'<html>not JSON</html>'},
    {json:{ok:true,proposal:{facts:['只有说明']}}},
    {json:{ok:true,proposal:{field:{action:'update',shape:'circle',r:.02},facts:['圆形区域']}}}
  ];
  await page.route('**/api/assistant',route=>route.fulfill(aiResponses.shift()));
  await page.locator('#aiImageInput').setInputFiles({
    name:'fixture.png',mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGklEQVR42mP8//8/AymAiYFEMKphVMPQ0QAAVW0DHfeH1GIAAAAASUVORK5CYII=','base64')
  });
  await page.waitForFunction(()=>document.querySelector('#aiStatus').textContent.includes('照片已准备好'));
  for(const expected of ['有效 JSON','有效的物理配置','参数已生成']){
    const request=page.waitForRequest('**/api/assistant');
    await page.locator('#aiRunButton').click();
    assert.match((await request).postDataJSON().imageData,/^data:image\/png;base64,/);
    await page.waitForFunction(()=>!document.querySelector('#aiRunButton').disabled);
    assert.ok((await page.locator('#aiStatus').textContent()).includes(expected));
    assert.equal(await page.locator('#aiResultPanel').isVisible(),expected==='参数已生成');
  }
  assert.equal(await page.locator('#aiApplyButton').isEnabled(),true);
  await page.unroute('**/api/assistant');
  await page.locator('#aiAssistantClose').click();
  assert.equal(await page.locator('#aiAssistantDialog').evaluate(el=>el.open),false,'AI assistant dialog should close');


  assert.equal(await page.locator('#fieldEditor [data-field-key="B"]').inputValue(), '0.05',
    'default field strength should not have trailing zeros');
  // Capture only the geometric preview circles; the field and particle marks are ignored.
  await page.evaluate(()=>{
    window.__orbitCircles=[];
    const ctx=document.querySelector('#planeCanvas').getContext('2d'),arc=ctx.arc.bind(ctx);
    ctx.arc=function(x,y,r,a,b,...rest){
      if(this.getLineDash().join(',')==='6,5')window.__orbitCircles.push({x,y,r});
      return arc(x,y,r,a,b,...rest);
    };
  });
  const clearCircles=()=>page.evaluate(()=>{window.__orbitCircles=[];});
  const getCircle=()=>page.evaluate(()=>window.__orbitCircles.at(-1));
  const circleButton=page.locator('#circleToggle');
  await circleButton.click();
  assert.equal(await circleButton.getAttribute('aria-pressed'),'true');
  const initialCircle=await getCircle();assert.ok(initialCircle?.r>0,'circle must preview before entry');
  await page.locator('label[for="settingsParticle"]').click();
  const speedInput=page.locator('#particleEditor [data-particle-key="v"]');
  await clearCircles();await speedInput.fill('400000');
  const doubled=await getCircle();assert.ok(Math.abs(doubled.r/initialCircle.r-2)<.01,'speed input must scale circle immediately');
  await speedInput.fill('200000');await speedInput.press('Tab');
  const yInput=page.locator('#particleEditor [data-particle-key="ycm"]');
  await clearCircles();await yInput.fill('0.5');
  const moved=await getCircle();assert.ok(Math.abs(moved.y-initialCircle.y)>5,'source position must translate circle');
  await yInput.fill('0');await yInput.press('Tab');
  await page.locator('label[for="settingsField"]').click();
  const bInput=page.locator('#fieldEditor [data-field-key="B"]');
  await clearCircles();await bInput.fill('0.1');await bInput.press('Tab');
  const smaller=await getCircle();assert.ok(Math.abs(smaller.r/initialCircle.r-.5)<.01,'field change must update radius');
  await bInput.fill('0.05');await bInput.press('Tab');
  await clearCircles();await circleButton.click();assert.equal(await circleButton.getAttribute('aria-pressed'),'false');
  assert.equal(await getCircle(),undefined,'disabled circle should not draw');
  const fieldRows = page.locator('#fieldList [data-field-id]');
  const fieldCount = await fieldRows.count();
  assert.ok(fieldCount > 0, 'the initial field list is empty');
  await page.locator('#newFieldShape').selectOption('circle');
  await page.locator('#addField').click();
  assert.equal(await fieldRows.count(), fieldCount + 1, 'adding a magnetic field did not add a row');
  assert.equal(await page.locator('#fieldEditor [data-field-key="r"]').isVisible(), true,
    'the selected circular field should expose an editable radius');

  assert.equal(await page.locator('.relation-heading').isVisible(), true,
    'geometric ratio controls should remain visible in the classroom layout');
  assert.equal(await page.locator('#relationMeasureSelect').inputValue(), 'radius',
    'a circular field should default to its radius as the reference length');
  assert.equal(await page.locator('#relationRatioInput').inputValue(), '',
    'an inactive ratio should not display a prefilled hypothesis');
  assert.equal(await page.locator('#relationApply').isDisabled(), true,
    'ratio locking should wait for an explicit multiplier');
  const ratioInput=page.locator('#relationRatioInput');
  const ratioPreview=page.locator('#relationRatioPreview');
  await ratioInput.fill('√2');
  assert.match(await ratioPreview.textContent(), /1\.4142136/,
    'square-root notation should be evaluated and previewed');
  assert.equal(await page.locator('#relationApply').isDisabled(), false,
    'a valid square-root expression should enable ratio locking');
  await ratioInput.fill('sqrt(3)/2');
  assert.match(await ratioPreview.textContent(), /0\.8660254/,
    'sqrt() fractions should be evaluated');
  await ratioInput.fill('2√5');
  assert.match(await ratioPreview.textContent(), /4\.472136/,
    'implicit multiplication with a square root should be evaluated');
  await ratioInput.fill('3/2');
  assert.match(await ratioPreview.textContent(), /1\.5/,
    'ordinary fractions should be evaluated');
  await ratioInput.fill('sqrt(');
  assert.equal(await page.locator('#relationApply').isDisabled(), true,
    'an incomplete expression must not be applied');
  await ratioInput.fill('3');
  assert.equal(await page.locator('#relationApply').isDisabled(), false,
    'entering a valid numeric multiplier should enable ratio locking');
  await page.locator('#relationAdjustSelect').selectOption('speed');
  await page.locator('#relationApply').click();
  assert.match(await page.locator('#relationStatus').textContent(), /已锁定/,
    'the geometric ratio should become an active constraint');
  const locked = await page.evaluate(() => {
    const value = selector => Number(document.querySelector(selector)?.value);
    const m=value('#particleEditor [data-particle-key="m"]');
    const q=value('#particleEditor [data-particle-key="q"]');
    const v=value('#particleEditor [data-particle-key="v"]');
    const B=value('#fieldEditor [data-field-key="B"]');
    const R=value('#fieldEditor [data-field-key="r"]');
    return {ratio:m*v/(Math.abs(q)*B*R),speedDisabled:document.querySelector('#particleEditor [data-particle-key="v"]')?.disabled};
  });
  assert.ok(Math.abs(locked.ratio-3)<.02,
    'the simulated orbit radius must equal three times the circle-field radius: '+JSON.stringify(locked));
  assert.equal(locked.speedDisabled,true,'the derived speed should be read-only while the ratio is locked');

  await page.locator('label[for="settingsParticle"]').click();
  const particleRows = page.locator('#particleList [data-particle-id]');
  const particleCount = await particleRows.count();
  assert.ok(particleCount > 0, 'the initial particle list is empty');
  await page.locator('#newParticlePreset').selectOption('electron');
  await page.locator('#addParticle').click();
  assert.equal(await particleRows.count(), particleCount + 1, 'adding an electron did not add a row');
  assert.match(await page.locator('#particleList .particle-row.active').textContent(), /电子/);

  await page.locator('label[for="settingsField"]').click();
  await page.locator('#newFieldShape').selectOption('arcCorner');
  await page.locator('#addField').click();
  assert.equal(await page.locator('#fieldEditor .geometry-model-note').isVisible(), true,
    'quarter-circle exterior corner should expose its geometry model');
  await page.locator('#fieldEditor [data-field-key="r"]').fill('0.06');
  await page.locator('#fieldEditor [data-field-key="r"]').press('Tab');
  await assertCanvasPainted('#planeCanvas','quarter-circle corner field');

  const time = page.locator('#timeSlider');
  assert.equal(await time.inputValue(), '0');
  await page.locator('#playBtn').click();
  await page.waitForFunction(() => Number(document.querySelector('#timeSlider')?.value) > 0,
    undefined, { timeout: 5000 });
  await assertCanvasPainted('#planeCanvas','2D simulation');
  await page.locator('#resetBtn').click();
  assert.equal(await time.inputValue(), '0', 'reset should return the timeline to zero');
  assert.equal(await page.locator('#simTimeLabel').textContent(), '0 μs');

  await page.setViewportSize({ width:390, height:844 });
  await page.waitForTimeout(150);
  const mobile = await page.evaluate(() => ({
    width:innerWidth,
    scrollWidth:document.documentElement.scrollWidth,
    canvas:document.querySelector('#planeCanvas').getBoundingClientRect().width,
    keypad:document.querySelector('#relationMathKeypad').getBoundingClientRect().width,
    keypadDisplay:getComputedStyle(document.querySelector('#relationMathKeypad')).display,
    transportPosition:getComputedStyle(document.querySelector('#magnet-plane .transport-bar')).position
  }));
  assert.ok(mobile.scrollWidth <= mobile.width + 1, 'mobile page has horizontal overflow: ' + JSON.stringify(mobile));
  assert.ok(mobile.canvas > 250, 'mobile canvas is too narrow: ' + JSON.stringify(mobile));
  assert.equal(mobile.keypadDisplay,'grid','mobile math keypad should be visible');
  assert.ok(mobile.keypad > 250,'mobile math keypad should use the available width');
  assert.equal(mobile.transportPosition,'sticky','mobile playback controls should remain easy to reach');

  // Exercise the on-screen keypad exactly as a phone user would.
  await ratioInput.fill('');
  await page.locator('#relationMathKeypad [data-ratio-action="sqrt"]').click();
  assert.equal(await ratioInput.inputValue(),'√()','root key should insert an editable radical template');
  assert.equal(await ratioInput.evaluate(el=>el.selectionStart),2,'root key should place the caret inside the radical');
  await page.locator('#relationMathKeypad [data-ratio-key="3"]').click();
  assert.equal(await ratioInput.inputValue(),'√(3)','number key should fill the radical');
  await page.locator('#relationMathKeypad [data-ratio-action="right"]').click();
  await page.locator('#relationMathKeypad [data-ratio-key="fraction"]').click();
  await page.locator('#relationMathKeypad [data-ratio-key="2"]').click();
  assert.equal(await ratioInput.inputValue(),'√(3)/2','fraction key should insert the fraction line at the caret');
  assert.match(await ratioPreview.textContent(),/0\.8660254/,'keypad expression should be evaluated immediately');
  await page.locator('#relationMathKeypad [data-ratio-action="backspace"]').click();
  assert.equal(await ratioInput.inputValue(),'√(3)/','backspace should delete the character before the caret');
  await page.locator('#relationMathKeypad [data-ratio-action="clear"]').click();
  assert.equal(await ratioInput.inputValue(),'','clear key should empty the expression');

  await page.setViewportSize({ width:320, height:740 });
  await page.waitForTimeout(100);
  const narrow = await page.evaluate(() => ({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,canvas:document.querySelector('#planeCanvas').getBoundingClientRect().width,keypad:document.querySelector('#relationMathKeypad').getBoundingClientRect().width}));
  assert.ok(narrow.scrollWidth <= narrow.width + 1, '320px mobile page has horizontal overflow: ' + JSON.stringify(narrow));
  assert.ok(narrow.canvas > 250, '320px mobile canvas is too narrow: ' + JSON.stringify(narrow));
  assert.ok(narrow.keypad > 250, '320px mobile keypad is too narrow: ' + JSON.stringify(narrow));

  await runAssistantBrowserTests(browser);
  await runSceneTests(browser);
  assert.deepEqual(errors, [], 'browser console/runtime errors: ' + errors.join(' | '));
  process.stdout.write('Browser smoke passed: 2D fields, geometric ratio locking, keypad expression entry, playback/reset, and responsive mobile layout.\n');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
