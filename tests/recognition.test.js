import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPerceptionPrompt, buildScenePrompt, normalizeEvidence, normalizeScene,
  validateScene, sceneToProposal, buildProposalFromResponses
} from '../api/recognition.js';

function evidence2024() {
  return normalizeEvidence({
    schemaVersion:'1.0',
    stemText:'直线 PQ 与水平面成 45°，PQ 两侧存在方向相反的匀强磁场。粒子从 a 点水平向右射出。',
    options:['A. B 可能为 3√2v/(kd)','B. B 可能为 √2v/(2kd)'],
    items:[
      {id:'e1',source:'stem',kind:'given',text:'PQ 与水平面成 45°，ab=d。',confidence:.99},
      {id:'e2',source:'diagram',kind:'boundary',text:'PQ 从左上向右下倾斜，与水平面夹角 45°。',confidence:.98},
      {id:'e3',source:'diagram',kind:'region',text:'PQ 右上侧区域画有点，表示磁场垂直纸面向外。',confidence:.98},
      {id:'e4',source:'diagram',kind:'region',text:'PQ 左下侧区域画有叉，表示磁场垂直纸面向里。',confidence:.98},
      {id:'e5',source:'diagram',kind:'vector',text:'粒子从 a 点水平向右运动。',confidence:.96},
      {id:'e6',source:'stem',kind:'given',text:'粒子带正电，比荷为 k。',confidence:.99}
    ],
    ambiguities:[],
    confidence:.97
  });
}

function scene2024() {
  const evidence=evidence2024();
  const scene=normalizeScene({
    schemaVersion:'1.0',
    problemType:'magnetic-particle-motion',
    coordinateSystem:{xAxis:'right',yAxis:'up',originLabel:'a',originReason:'以粒子起射点 a 为局部原点'},
    fields:[
      {id:'right',name:'PQ 右上侧磁场',geometry:{type:'halfplane',boundary:{point:{x:0,y:0},angleDeg:-45,side:'positive'}},direction:'out',magnitude:{symbol:'B',value:null,unit:'T'},sourceEvidence:['e2','e3']},
      {id:'left',name:'PQ 左下侧磁场',geometry:{type:'halfplane',boundary:{point:{x:0,y:0},angleDeg:-45,side:'negative'}},direction:'in',magnitude:{symbol:'B',value:null,unit:'T'},sourceEvidence:['e2','e4']}
    ],
    particles:[
      {id:'p1',label:'a 点正电粒子',species:'generic',chargeSign:'positive',mass:{symbol:'m',value:null,unit:'kg'},charge:{symbol:'q',value:null,unit:'C'},initial:{position:{x:0,y:0,pointLabel:'a'},speed:{symbol:'v',value:null,unit:'m/s'},direction:{angleDeg:0,description:'水平向右'}},sourceEvidence:['e5','e6']}
    ],
    relations:[
      {type:'shared-boundary',fieldIds:['right','left']},
      {type:'opposite-directions',fieldIds:['right','left']},
      {type:'equal-magnitude',fieldIds:['right','left']}
    ],
    constraints:[{type:'particle-on-boundary',particleId:'p1',fieldId:'right',pointLabel:'a'}],
    facts:['a、b 均位于 PQ 上，ab=d。','粒子带正电，比荷为 k=q/m。'],
    unknowns:['B、v、m、q 没有给出具体数值。'],
    assumptions:[],
    confidence:{overall:.96,geometry:.96,directions:.98,particle:.97}
  });
  return {evidence,scene};
}

test('perception prompt separates stem, diagram evidence and multiple-choice options',()=>{
  const prompt=buildPerceptionPrompt('PQ 两侧磁场方向相反，选项 A 假设速度为 3v。');
  assert.match(prompt,/选择题选项必须只放入 options/);
  assert.match(prompt,/不要建立运动方程/);
  assert.match(prompt,/source=option/);
});

test('scene prompt requires a separate half-plane for each side of a boundary',()=>{
  const {evidence}=scene2024();
  const prompt=buildScenePrompt('PQ 两侧方向相反。',evidence,{fieldCount:1});
  assert.match(prompt,/必须逐区建立两个 field/);
  assert.match(prompt,/shared-boundary/);
  assert.match(prompt,/source=option/);
});

test('2024 two-region question becomes two opposite half-planes sharing one boundary',()=>{
  const {evidence,scene}=scene2024();
  const validation=validateScene(scene,evidence);
  assert.equal(validation.canApply,true);
  assert.equal(validation.blockingIssues.length,0);
  const proposal=sceneToProposal(scene,evidence,validation);
  assert.equal(proposal.fields.length,2);
  assert.equal(proposal.fields[0].sceneId,'right');
  assert.equal(proposal.fields[1].sceneId,'left');
  assert.equal(proposal.fields[0].shape,'halfplane');
  assert.equal(proposal.fields[0].angle,-45);
  assert.equal(proposal.fields[0].direction,'out');
  assert.equal(proposal.fields[1].angle,135);
  assert.equal(proposal.fields[1].direction,'in');
  assert.equal(proposal.fields[0].B,null);
  assert.equal(proposal.particle.preset,'custom');
  assert.equal(proposal.particle.chargeSign,'positive');
  assert.equal(proposal.particle.angle,0);
  assert.equal(proposal.particle.demoValues,true);
  assert.equal(proposal.particle.m,null);
  assert.equal(proposal.particle.q,null);
  assert.equal(proposal.particle.v,null);
  assert.ok(proposal.assumptions.some(item=>item.includes('B、v、m、q')));
});

test('a shared-boundary relation is rejected when the two lines do not coincide',()=>{
  const {evidence,scene}=scene2024();
  scene.fields[1].geometry.boundary.point={x:0.01,y:0};
  const result=validateScene(scene,evidence);
  assert.equal(result.canApply,false);
  assert.ok(result.blockingIssues.some(item=>item.includes('共用分界线')));
});

test('a shared-boundary relation is rejected when both fields occupy the same side',()=>{
  const {evidence,scene}=scene2024();
  scene.fields[1].geometry.boundary.side='positive';
  const result=validateScene(scene,evidence);
  assert.equal(result.canApply,false);
  assert.ok(result.blockingIssues.some(item=>item.includes('同一侧')));
});

test('opposite-direction relation rejects fields with the same direction',()=>{
  const {evidence,scene}=scene2024();
  scene.fields[1].direction='out';
  const result=validateScene(scene,evidence);
  assert.equal(result.canApply,false);
  assert.ok(result.blockingIssues.some(item=>item.includes('方向相反')));
});

test('particle-on-boundary constraint checks the actual initial coordinate',()=>{
  const {evidence,scene}=scene2024();
  scene.particles[0].initial.position.y=.02;
  const result=validateScene(scene,evidence);
  assert.equal(result.canApply,false);
  assert.ok(result.blockingIssues.some(item=>item.includes('初始位置与题目指定的分界线不重合')));
});

test('unknown evidence references block application instead of being silently ignored',()=>{
  const {evidence,scene}=scene2024();
  scene.fields[0].sourceEvidence=['missing-evidence'];
  const result=validateScene(scene,evidence);
  assert.equal(result.canApply,false);
  assert.ok(result.blockingIssues.some(item=>item.includes('不存在的证据')));
});

test('symbolic magnetic and particle quantities remain symbolic and trigger review, not fabricated values',()=>{
  const {evidence,scene}=scene2024();
  const result=validateScene(scene,evidence);
  const proposal=sceneToProposal(scene,evidence,result);
  assert.equal(proposal.fields[0].B,null);
  assert.equal(proposal.particle.m,null);
  assert.equal(proposal.particle.q,null);
  assert.equal(proposal.particle.v,null);
  assert.equal(result.canApply,true);
  assert.equal(result.requiresConfirmation,true);
  assert.equal(result.status,'needs-review');
});

test('multiple-choice options remain separate from physical known conditions',()=>{
  const {evidence,scene}=scene2024();
  assert.equal(evidence.options.length,2);
  assert.ok(evidence.items.filter(item=>item.source==='option').length>=2);
  assert.equal(scene.facts.some(item=>item.includes('3√2v')),false);
  assert.equal(scene.relations.some(item=>item.type==='orbit-radius-ratio'),false);
});

test('low confidence requires review but does not erase otherwise valid scene data',()=>{
  const {evidence,scene}=scene2024();
  scene.confidence.overall=.62;
  const result=validateScene(scene,evidence);
  assert.equal(result.canApply,true);
  assert.equal(result.status,'needs-review');
  assert.ok(result.reviewIssues.some(item=>item.includes('低于 0.80')));
});

test('unknown field direction blocks application',()=>{
  const {evidence,scene}=scene2024();
  scene.fields[0].direction=null;
  const result=validateScene(scene,evidence);
  assert.equal(result.canApply,false);
  assert.ok(result.blockingIssues.some(item=>item.includes('磁场方向不明确')));
});

test('2025 circular-field question preserves named points and all-direction entry as facts',()=>{
  const evidence=normalizeEvidence({
    stemText:'半径为 R 的圆形区域内有垂直纸面向里的匀强磁场。正粒子以相同速率从 P 点向圆面内各个方向射入。',
    options:['A. 若速率为 BqR/m','B. 若速率为 2BqR/m'],
    items:[
      {id:'c1',source:'stem',kind:'given',text:'圆形磁场区域半径为 R。',confidence:.98},
      {id:'c2',source:'diagram',kind:'region',text:'圆形区域内全部为叉号，表示磁场向里。',confidence:.99},
      {id:'c3',source:'diagram',kind:'point',text:'P、Q、M、N 是圆周上的四个点，P 在下方。',confidence:.96},
      {id:'c4',source:'stem',kind:'given',text:'正粒子从 P 点向圆面内各个方向射入，速率相同。',confidence:.98}
    ],
    confidence:.96
  });
  const scene=normalizeScene({
    schemaVersion:'1.0',
    coordinateSystem:{xAxis:'right',yAxis:'up',originLabel:'O'},
    fields:[{id:'circle',name:'圆形磁场区域',geometry:{type:'circle',center:{x:0,y:0},radius:{symbol:'R',value:null,unit:'m'},markers:[{label:'P',positionAngleDeg:-90},{label:'Q',positionAngleDeg:90},{label:'M',positionAngleDeg:180},{label:'N',positionAngleDeg:0}]},direction:'in',magnitude:{symbol:'B',value:null,unit:'T'},sourceEvidence:['c1','c2','c3']}],
    particles:[{id:'p',label:'正电粒子',species:'generic',chargeSign:'positive',mass:{symbol:'m',value:null,unit:'kg'},charge:{symbol:'q',value:null,unit:'C'},initial:{position:{x:null,y:null,pointLabel:'P',boundaryMarker:'P',boundaryFieldId:'circle'},speed:{symbol:'v',value:null,unit:'m/s'},direction:{angleDeg:null,description:'从 P 点向圆面内各个方向'}},sourceEvidence:['c4','c3']}],
    relations:[],constraints:[],
    facts:['P、Q、M、N 为圆周上的指定点。','粒子以相同速率从 P 点向圆面内各个方向射入。'],
    unknowns:['R、B、m、q、v 的具体数值未给出。'],
    assumptions:['以圆心 O 为原点，圆半径使用演示尺度。'],
    confidence:{overall:.93,geometry:.95,directions:.99,particle:.91}
  });
  const result=validateScene(scene,evidence);
  const proposal=sceneToProposal(scene,evidence,result);
  assert.equal(result.canApply,true);
  assert.ok(proposal.facts.some(item=>item.includes('各个方向')));
  assert.ok(proposal.evidence.options.length===2);
  assert.equal(proposal.relation,null);
  assert.deepEqual(proposal.fields[0].markers,[{label:'P',positionAngle:-90},{label:'Q',positionAngle:90},{label:'M',positionAngle:180},{label:'N',positionAngle:0}]);
  assert.deepEqual(proposal.particle.anchor,{kind:'circleBoundaryPoint',fieldId:'circle',positionAngle:-90});
  assert.equal(proposal.fields[0].sceneId,'circle');
});

test('normalizes rectangle, circle and polygon geometry without estimating physical lengths',()=>{
  const evidence=normalizeEvidence({items:[{id:'e1',source:'stem',text:'如图所示。'}]});
  const scene=normalizeScene({
    fields:[
      {id:'r',geometry:{type:'rect',bounds:{x:0,y:0,width:2,height:1}},direction:'in',magnitude:{symbol:'B',value:null},sourceEvidence:['e1']},
      {id:'c',geometry:{type:'circle',center:{x:0,y:0},radius:{symbol:'R',value:null}},direction:'out',magnitude:{symbol:'B',value:null},sourceEvidence:['e1']},
      {id:'p',geometry:{type:'polygon',vertices:[{x:0,y:0},{x:1,y:0},{x:0,y:1}]},direction:'in',magnitude:{symbol:'B',value:null},sourceEvidence:['e1']}
    ],
    particles:[],relations:[],constraints:[],confidence:{overall:.9}
  });
  assert.equal(scene.fields[0].geometry.bounds.width.value,2);
  assert.equal(scene.fields[0].geometry.bounds.height.value,1);
});


test('the integrated response builder normalizes evidence, validates scene and creates a gated proposal',()=>{
  const {evidence,scene}=scene2024();
  const proposal=buildProposalFromResponses(evidence,scene);
  assert.equal(proposal.validation.canApply,true);
  assert.equal(proposal.validation.requiresConfirmation,true);
  assert.equal(proposal.pipeline.version,'scene-ir-1.0');
  assert.equal(proposal.fields.length,2);
  assert.equal(proposal.fields[1].angle,135);
});

test('a scene cannot cite a multiple-choice option as the source of a field',()=>{
  const {evidence,scene}=scene2024();
  const optionId=evidence.items.find(item=>item.source==='option').id;
  scene.fields[0].sourceEvidence=[optionId];
  const result=validateScene(scene,evidence);
  assert.equal(result.canApply,false);
  assert.ok(result.blockingIssues.some(item=>item.includes('选择题选项')));
});

test('the scene normalizer refuses to silently truncate too many field regions',()=>{
  const raw={fields:Array.from({length:9},(_,i)=>({id:'f'+i,geometry:{type:'plane'},direction:'in',magnitude:{symbol:'B',value:null},sourceEvidence:[]})),particles:[]};
  assert.throws(()=>normalizeScene(raw),/超过当前最多 8 个/);
});


test('converts common source units to SI before creating simulation parameters',()=>{
  const scene=normalizeScene({
    fields:[{id:'c',geometry:{type:'circle',center:{x:0,y:0},radius:{value:5,unit:'cm',symbol:'R'}},direction:'in',magnitude:{value:50,unit:'mT',symbol:'B'},sourceEvidence:['e1']}],
    particles:[{id:'p',species:'proton',chargeSign:'positive',mass:{value:1000,unit:'g',symbol:'m'},charge:{value:2,unit:'μC',symbol:'q'},initial:{position:{x:0,y:0},speed:{value:36,unit:'km/h',symbol:'v'},direction:{angleDeg:0}},sourceEvidence:['e1']}],
    relations:[],constraints:[],confidence:{overall:.95}
  });
  assert.equal(scene.fields[0].geometry.radius.value,.05);
  assert.equal(scene.fields[0].magnitude.value,.05);
  assert.equal(scene.particles[0].mass.value,1);
  assert.equal(scene.particles[0].charge.value,2e-6);
  assert.equal(scene.particles[0].initial.speed.value,10);
});

test('unsupported units block application rather than silently treating values as SI',()=>{
  const evidence=normalizeEvidence({items:[{id:'e1',source:'stem',text:'磁感应强度为 500 G。'}]});
  const scene=normalizeScene({
    fields:[{id:'f',geometry:{type:'plane'},direction:'in',magnitude:{value:500,unit:'gauss',symbol:'B'},sourceEvidence:['e1']}],
    particles:[],relations:[],constraints:[],confidence:{overall:.9}
  });
  const result=validateScene(scene,evidence);
  assert.equal(result.canApply,false);
  assert.ok(result.blockingIssues.some(item=>item.includes('单位无法换算为 T')));
});


test('duplicate evidence identifiers are repaired without collisions, including option IDs',()=>{
  const evidence=normalizeEvidence({
    options:['A','B'],
    items:[
      {id:'e2',source:'stem',text:'已知条件一'},
      {id:'e2',source:'diagram',text:'图示条件二'},
      {id:'option-1',source:'stem',text:'已知条件三'}
    ]
  });
  const ids=evidence.items.map(item=>item.id);
  assert.equal(new Set(ids).size,ids.length);
  assert.ok(evidence.items.some(item=>item.id==='e2-2'));
  assert.ok(evidence.items.some(item=>item.id==='option-2'&&item.source==='option'));
});

test('invalid orbit-radius reference keys and adjustment modes block unsafe auto-constraints',()=>{
  const {evidence,scene}=scene2024();
  scene.relations.push({type:'orbit-radius-ratio',fieldIds:[],measureKey:'not-a-real-length',ratio:2,source:'stem',adjust:'mystery'});
  const result=validateScene(scene,evidence);
  assert.equal(result.canApply,false);
  assert.ok(result.blockingIssues.some(item=>item.includes('参照长度、调整方式')));
});


test('malformed relation objects produce a blocked validation result instead of throwing',()=>{
  const {evidence,scene}=scene2024();
  scene.relations.push({type:'orbit-radius-ratio',measureKey:'not-a-real-length',ratio:2,source:'stem',adjust:'mystery'});
  const result=validateScene(scene,evidence);
  assert.equal(result.canApply,false);
  assert.ok(result.blockingIssues.some(item=>item.includes('参照长度、调整方式')));
});


function scene2025() {
  const evidence=normalizeEvidence({
    schemaVersion:'1.0',
    stemText:'半径为 R 的圆形磁场区域，P、Q 为竖直直径端点，M、N 为水平直径端点，正电粒子从 P 点向圆面内各个方向射入。',
    items:[
      {id:'c1',source:'stem',kind:'given',text:'圆形磁场区域半径为 R，磁场垂直圆面向里。',confidence:.99},
      {id:'c2',source:'diagram',kind:'point',text:'P、Q、M、N 分别为圆周下、上、左、右四个标记点。',confidence:.99}
    ],
    options:[],ambiguities:[],confidence:.96
  });
  const scene=normalizeScene({
    schemaVersion:'1.0',
    problemType:'magnetic-particle-motion',
    coordinateSystem:{xAxis:'right',yAxis:'up',originLabel:'圆心',originReason:'以圆心为局部原点'},
    fields:[{
      id:'circle',name:'圆形匀强磁场区域',
      geometry:{type:'circle',center:{x:0,y:0},radius:{symbol:'R',value:null,unit:'m'},markers:[
        {label:'Q',positionAngleDeg:90},{label:'M',positionAngleDeg:180},
        {label:'P',positionAngleDeg:270},{label:'N',positionAngleDeg:0}
      ]},
      direction:'in',magnitude:{symbol:'B',value:null,unit:'T'},sourceEvidence:['c1','c2']
    }],
    particles:[{
      id:'p1',label:'正电粒子',species:'generic',chargeSign:'positive',
      mass:{symbol:'m',value:null,unit:'kg'},charge:{symbol:'q',value:null,unit:'C'},
      initial:{
        position:{x:null,y:null,pointLabel:'P',boundaryMarker:'P',boundaryFieldId:'circle'},
        speed:{symbol:'v',value:null,unit:'m/s'},
        direction:{angleDeg:null,description:'从 P 点向圆面内各个方向射入'}
      },
      sourceEvidence:['c1','c2']
    }],
    relations:[],
    constraints:[{type:'particle-on-boundary',particleId:'p1',fieldId:'circle',pointLabel:'P'}],
    facts:['大量正电粒子从圆周下端点 P 向圆面内各个方向射入。'],
    unknowns:['B、R、m、q 和速率的具体数值未给出。'],
    assumptions:[],
    confidence:{overall:.94,geometry:.98,directions:.98,particle:.95}
  });
  return {evidence,scene};
}

test('circular field boundary-marker constraint accepts a particle anchored at P',()=>{
  const {evidence,scene}=scene2025();
  const validation=validateScene(scene,evidence);
  assert.equal(validation.canApply,true);
  assert.equal(validation.blockingIssues.length,0);
  const proposal=sceneToProposal(scene,evidence,validation);
  assert.deepEqual(proposal.particle.anchor,{kind:'circleBoundaryPoint',fieldId:'circle',positionAngle:270});
  assert.equal(proposal.particle.angle,null);
});
test('circular field boundary-marker constraint rejects a mismatched marker or field reference',()=>{
  const {evidence,scene}=scene2025();
  scene.particles[0].initial.position.boundaryMarker='N';
  const validation=validateScene(scene,evidence);
  assert.equal(validation.canApply,false);
  assert.ok(validation.blockingIssues.some(item=>item.includes('圆周标记点的约束引用无效')));
});
test('circular field boundary-marker constraint rejects a point not on a numeric circle radius',()=>{
  const {evidence,scene}=scene2025();
  scene.fields[0].geometry.radius.value=2;
  scene.particles[0].initial.position.x=0;
  scene.particles[0].initial.position.y=0;
  const validation=validateScene(scene,evidence);
  assert.equal(validation.canApply,false);
  assert.ok(validation.blockingIssues.some(item=>item.includes('不在指定圆形磁场的圆周上')));
});


test('circular boundary marker backfills the duplicate point label when a model omits it',()=>{
  const {evidence,scene}=scene2025();
  scene.particles[0].initial.position.pointLabel='';
  const normalized=normalizeScene(scene);
  assert.equal(normalized.particles[0].initial.position.pointLabel,'P');
  const validation=validateScene(normalized,evidence);
  assert.equal(validation.canApply,true);
  assert.equal(validation.blockingIssues.length,0);
});


test('open stepped boundary converts symbolic lengths and locates the starting marker without inventing ef',()=>{
 const evidence=normalizeEvidence({stemText:'ab=cd=2L，bc=de=L，质子从a点垂直ab入射',items:[{id:'e1',source:'stem',text:'ab=cd=2L，bc=de=L'},{id:'e2',source:'diagram',text:'开放折线，磁场在上方，a点向上入射'}]});
 const scene=normalizeScene({fields:[{id:'f',name:'折线',geometry:{type:'polyline',side:'above',scale:{symbol:'L',value:null,unit:'m'},vertices:[{label:'a',x:0,y:0},{label:'b',x:2,y:0},{label:'c',x:2,y:-1},{label:'d',x:4,y:-1},{label:'e',x:4,y:0}]},direction:'out',magnitude:{symbol:'B',value:null},sourceEvidence:['e1','e2']}],particles:[{id:'p',species:'proton',label:'质子',chargeSign:'positive',initial:{position:{boundaryMarker:'a',boundaryFieldId:'f'},direction:{angleDeg:90},speed:{symbol:'v',value:null}},sourceEvidence:['e1','e2']}],constraints:[{type:'particle-on-boundary',fieldId:'f',particleId:'p',pointLabel:'a'}],confidence:{overall:.9}});
 const check=validateScene(scene,evidence);assert.equal(check.canApply,true,check.blockingIssues.join(';'));
 const proposal=sceneToProposal(scene,evidence,check);assert.equal(proposal.fields[0].shape,'polyline');assert.equal(proposal.fields[0].side,'above');assert.deepEqual(proposal.fields[0].points[2],{label:'c',x:.04,y:-.02});assert.equal(proposal.fields[0].demoGeometry,true);assert.equal(proposal.particle.x,0);assert.equal(proposal.particle.y,0);assert.equal(proposal.particle.angle,90);assert.equal(proposal.particle.preset,'proton');
 scene.fields[0].geometry.vertices[3].x=1;assert.equal(validateScene(scene,evidence).canApply,false);
});
