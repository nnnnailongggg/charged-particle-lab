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
const browser = await chromium.launch({ headless:true, args:['--no-sandbox'] });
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
  const startupError = await page.locator('#runtimeError').textContent().catch(() => '');
  assert.equal(await page.locator('#runtimeError').count(), 0, 'startup should not show runtime error. Message: ' + startupError + ' Console: ' + errors.join(' | '));
  await assertCanvasPainted('#planeCanvas','2D');

  await page.locator('[data-magnet-mode="helix"]').click();
  await page.waitForFunction(() => document.querySelector('#magnet-helix')?.classList.contains('active'));
  await assertCanvasPainted('#helixCanvas','3D helix');
  await page.locator('#helixParticle').selectOption('electron');
  await assertCanvasPainted('#helixCanvas','electron helix');

  await page.locator('[data-magnet-mode="beam"]').click();
  await page.waitForFunction(() => document.querySelector('#magnet-beam')?.classList.contains('active'));
  await assertCanvasPainted('#beamCanvas','beam focus');
  assert.equal(await page.locator('#beamPreset').inputValue(), 'focus');
  await page.locator('#beamDivergeQuick').click();
  assert.equal(await page.locator('#beamPreset').inputValue(), 'diverge');
  await page.waitForFunction(() => document.querySelector('#beamReadout').textContent.includes('磁发散'));
  await assertCanvasPainted('#beamCanvas','beam divergence');
  await page.locator('#beamFocusQuick').click();
  assert.equal(await page.locator('#beamPreset').inputValue(), 'focus');
  await page.waitForFunction(() => document.querySelector('#beamReadout').textContent.includes('磁聚焦'));

  await page.locator('[data-magnet-mode="plane"]').click();
  await page.waitForFunction(() => document.querySelector('#magnet-plane')?.classList.contains('active'));
  await page.setViewportSize({ width:390, height:844 });
  await page.waitForTimeout(150);
  const mobile = await page.evaluate(() => ({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,canvas:document.querySelector('#planeCanvas').getBoundingClientRect().width}));
  assert.ok(mobile.scrollWidth <= mobile.width + 1, 'mobile page has horizontal overflow: ' + JSON.stringify(mobile));
  assert.ok(mobile.canvas > 250, 'mobile canvas is too narrow: ' + JSON.stringify(mobile));

  assert.deepEqual(errors, [], 'browser console/runtime errors: ' + errors.join(' | '));
  process.stdout.write('Browser smoke passed: 2D, 3D (proton/electron), beam focus/divergence, mobile layout.\n');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
