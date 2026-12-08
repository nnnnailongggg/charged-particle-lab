import test from 'node:test';
import assert from 'node:assert/strict';
import {parseJson,sanitizeProposal,buildPrompt,extractCompletion} from '../api/assistant.js';

test('parses a fenced JSON response from the model',()=>{
 const fence=String.fromCharCode(96).repeat(3);
 const value=parseJson(fence+'json\n{"summary":"ok","field":{"action":"none"}}\n'+fence);
 assert.equal(value.summary,'ok');
});

test('sanitizes supported field and particle parameters and rejects invalid ranges',()=>{
 const p=sanitizeProposal({
  summary:'质子进入矩形磁场',
  field:{action:'update',shape:'rect',B:.05,direction:'in',w:.09,h:.07,x:-.045,y:-.035,angle:99999},
  particle:{action:'update',preset:'proton',m:1.67262192369e-27,q:1.602176634e-19,v:200000,angle:30,x:-.075,y:0},
  questions:[],warnings:[],confidence:.92
 });
 assert.equal(p.field.B,.05);
 assert.equal(p.field.angle,null);
 assert.equal(p.particle.v,200000);
 assert.equal(p.particle.angle,30);
});

test('does not trust unknown shapes, unsupported presets or out-of-range coordinates',()=>{
 const p=sanitizeProposal({
  field:{action:'update',shape:'hexagon',x:1e6,points:[{x:0,y:0},{x:1,y:0},{x:0,y:1}]},
  particle:{action:'update',preset:'unknown',v:-1,m:0,q:0},
  confidence:.4
 });
 assert.equal(p.field.shape,null);
 assert.equal(p.field.x,null);
 assert.equal(p.particle.preset,null);
 assert.equal(p.particle.v,null);
 assert.equal(p.particle.m,null);
 assert.ok(p.warnings.length>0);
});

test('prompt preserves omitted settings and defines coordinate and field directions',()=>{
 const prompt=buildPrompt('发射质子，速度 2e5 m/s',{selectedField:{B:.05,direction:'in'}});
 assert.match(prompt,/未明确提及的参数一律返回 null/);
 assert.match(prompt,/x 向右、y 向上/);
 assert.match(prompt,/垂直纸面向里 -> in/);
});

test('detects an empty JSON-mode completion so the API can retry safely',()=>{
 const result=extractCompletion({choices:[{finish_reason:'stop',message:{content:'   '}}]});
 assert.equal(result.text,'   ');
 assert.equal(result.finishReason,'stop');
 assert.equal(result.refusal,null);
 assert.throws(()=>parseJson(result.text),/空内容/);
});

test('extracts text and finish reason from a DeepSeek completion',()=>{
 const result=extractCompletion({choices:[{finish_reason:'stop',message:{content:'{"summary":"ok"}'}}]});
 assert.equal(result.text,'{"summary":"ok"}');
 assert.equal(result.finishReason,'stop');
});
