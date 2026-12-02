import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HOME_POSE, LIMITS, validStep, sensorColorReading, classifyColor, selectSector, selectSensorSector, verifyPlacement, occupancy, validateConfig, sampledColor, visiblePieces, stabilizeVisiblePieces, freshImage, freshFrame } from '../apps/web/sorting-domain.mjs';
import { createSortingStore } from '../apps/server/sorting.mjs';
const origin=[90,90,90,90];
const preset={id:'p',name:'Destino',steps:[{angles:origin,waitMs:150},{angles:[80,90,90,90],waitMs:300},{angles:origin,waitMs:150}]};
const background=Array(192).fill(0);
const sector={id:'s',name:'Setor',region:[0,0,.5,.5],presetId:'p',colorId:'r',background,enabled:true};
const red={id:'r',name:'Coral',displayColor:'#ff0000',visualClass:'Vermelho',shape:'box',samples:[[200,40,30]]};
const config={colors:[red],presets:[preset],sectors:[sector]};
test('home pose and claw range match the mechanical configuration',()=>{
  assert.deepEqual(HOME_POSE,[135,15,180,100]);
  assert.deepEqual(LIMITS[3],[80,100]);
  assert.equal(validStep({angles:HOME_POSE,waitMs:150}),true);
  for (const [angle,valid] of [[79,false],[80,true],[100,true],[101,false]]) {
    assert.equal(validStep({angles:[135,15,180,angle],waitMs:150}),valid);
  }
});
test('shows the measured sample and keeps the piece color when live sampling pauses', () => {
  const d={hardware:true, calibrated:true, valid:true, stable:true, rgb:[202,42,31], timestamp:1000, mode:'MANUAL'};
  const live=sensorColorReading(d,[red],null,1100);
  assert.deepEqual(live.rgb,d.rgb);
  assert.equal(live.label,red.name);
  const captured={...d,sorting:true,ticket:4,ticketRgb:[201,41,29],mode:'RUNNING',valid:false};
  assert.deepEqual(sensorColorReading(captured,[red],null,1100).rgb,captured.ticketRgb);
  assert.deepEqual(sensorColorReading({...captured,mode:'WAITING'},[red],captured.ticketRgb,1100).rgb,captured.ticketRgb);
  assert.equal(sensorColorReading({...captured,mode:'WAITING'},[red],null,1100).rgb,null);
  assert.equal(sensorColorReading({...captured,sortTesting:true},[red],null,1100).rgb,null);
  assert.equal(sensorColorReading(captured,[red],null,4000).rgb,null);
  assert.equal(sensorColorReading(null,[red],captured.ticketRgb,1100).rgb,null);
  const raw={...d,calibrated:false,rgb:[0,0,0],raw:[100,200,50,400]};
  assert.deepEqual(sensorColorReading(raw,[red],null,1100).rgb,[128,255,64]);
  assert.equal(sensorColorReading(raw,[red],null,1100).label,'Prévia sem calibração');
  assert.equal(sensorColorReading({...raw,valid:false},[red],null,1100).rgb,null);
  const white={...d,rgb:[255,255,255],raw:[400,600,1200,1800]};
  assert.deepEqual(sensorColorReading(white,[],null,1100).rgb,[255,255,255]);
  assert.equal(sensorColorReading({...raw,raw:[0,0,0,0]},[red],null,1100).rgb,null);
  assert.deepEqual(sensorColorReading({...d,rgb:[0,0,0]},[],null,1100).rgb,[0,0,0]);
  assert.notEqual(sensorColorReading({...d,stable:false},[red],null,1100).label,red.name);
});

test('display color comes from sensor samples',()=>{
  assert.equal(sampledColor([]),null);
  assert.equal(sampledColor([[200,40,30]]),'#c8281e');
  assert.equal(sampledColor([[0,10,255],[10,20,0]]),'#050f80');
});
test('frequency signatures distinguish the measured dark green and black without relying on displayed RGB',()=>{
  const readings = [
    ['black',[0,0,0],[2611,2835,3875,9348]],
    ['green',[4,15,3],[2811,3611,4098,10245]],
    ['pink',[255,15,20],[15520,3597,5322,22059]],
    ['yellow',[175,92,34],[10960,7524,6261,24606]],
    ['white',[255,255,255],[14720,15768,21586,52690]],
  ];
  const colors = readings.map(([id,rgb,raw])=>({...red,id,name:id,samples:[rgb],rawSamples:[raw],sampleLedPercent:100}));
  validateConfig({colors,presets:[],sectors:[]});
  for (const [id,rgb,raw] of readings) {
    assert.equal(classifyColor(colors,rgb,raw,100).id,id);
    assert.equal(classifyColor(colors,rgb,raw.map(x=>Math.round(x*1.02)),100).id,id);
  }
  const [black,green]=colors;
  const midpoint=black.rawSamples[0].map((v,i)=>Math.round((v+green.rawSamples[0][i])/2));
  assert.equal(classifyColor(colors,[2,7,1],midpoint,100),null);
  assert.equal(classifyColor(colors,[0,0,0],black.rawSamples[0],50),null);
  assert.equal(classifyColor(colors,[0,0,0]),null);
  assert.equal(classifyColor([black,red],[0,0,0],black.rawSamples[0],100),null);
});
test('camera detections use registered sensor RGB or directly captured camera RGB',()=>{
  const registered={...red,displayColor:'#c8281e',shape:'circle'};
  const detections=[{label:'Vermelho',rgb:[255,0,0]},{label:'Azul',rgb:[0,0,255]}];
  const pieces=visiblePieces(detections,[registered],true);
  assert.deepEqual(pieces[0],{name:'Coral',displayColor:'#c8281e',shape:'circle',label:'Vermelho',rgbSource:'sensor'});
  assert.equal(pieces[1].displayColor,'#0000ff');
  assert.equal(pieces[1].rgbSource,'camera');
  assert.equal(visiblePieces(detections,[registered],false)[0].rgbSource,'camera');
  assert.equal(visiblePieces(detections,[registered,{...registered,id:'other'}],true)[0].rgbSource,'camera');
  const trainedByFrequency={...registered,rawSamples:[[15520,3597,5322,22059]],sampleLedPercent:100};
  const corrected=visiblePieces([{label:'Azul',rgb:[203,42,28]}],[trainedByFrequency],true)[0];
  assert.equal(corrected.name,'Coral');
  assert.equal(corrected.displayColor,'#c8281e');
  assert.equal(corrected.rgbSource,'sensor');
  const unknown=visiblePieces([{label:'Azul',rgb:[203,42,28]}],[trainedByFrequency,{...trainedByFrequency,id:'other'}],true)[0];
  assert.equal(unknown.rgbSource,'camera');
  assert.equal(unknown.displayColor,'#cb2a1c');
  const frame={trained:false,requestedAt:900,timestamp:950};
  assert.equal(freshImage(frame,0,1000),true);
  assert.equal(freshFrame(frame,0,1000),false);
  assert.equal(freshImage(frame,0,3000),false);
});
test('virtual markers ignore isolated missing or changing detections',()=>{
  const redPieces=visiblePieces([{label:'Vermelho',rgb:[200,40,30]}],[red],true);
  const bluePieces=visiblePieces([{label:'Azul',rgb:[0,0,255]}],[red],true);
  assert.deepEqual(stabilizeVisiblePieces([],[],redPieces),[]);
  assert.deepEqual(stabilizeVisiblePieces([],redPieces,redPieces),redPieces);
  assert.deepEqual(stabilizeVisiblePieces(redPieces,redPieces,[]),redPieces);
  assert.deepEqual(stabilizeVisiblePieces(redPieces,[],[]),[]);
  assert.deepEqual(stabilizeVisiblePieces(redPieces,redPieces,bluePieces),redPieces);
  assert.deepEqual(stabilizeVisiblePieces(redPieces,bluePieces,bluePieces),bluePieces);
  const noisy=visiblePieces([{label:'Azul',rgb:[3,6,250]}],[red],true);
  assert.deepEqual(stabilizeVisiblePieces(bluePieces,bluePieces,noisy),bluePieces);
});
test('registered color and safe region selection',()=>{
  validateConfig(config);
  assert.equal(classifyColor(config.colors,[201,42,30]).id,'r');
  assert.equal(classifyColor(config.colors,[10,200,20]),null);
  assert.equal(classifyColor([red,{...red,id:'r2'}],[200,40,30]),null);
  const frames=[1,2].map(frameId=>({frameId,trained:true,requestedAt:900,timestamp:950,regions:[{id:'s',state:'FREE',labels:[]}]}));
  assert.equal(selectSector(config,[],frames,800,'r',origin,1000).id,'s');
  assert.equal(selectSector(config,[],frames,900,'r',origin,1000),null);
  assert.equal(selectSector(config,[{sectorId:'s',state:'UNKNOWN'}],frames,800,'r',origin,1000),null);
  assert.equal(selectSector(config,[],[frames[0],frames[0]],800,'r',origin,1000),null);
  assert.equal(selectSector(config,[],frames,800,'r',[80,90,90,90],1000),null);
  for(const f of frames) f.regions=[{id:'s',state:'OCCUPIED',labels:['Vermelho']}];
  assert.equal(verifyPlacement(frames,'s','Vermelho',800,1000),true);
  assert.equal(verifyPlacement(frames,'s','Azul',800,1000),false);
  assert.equal(occupancy([],background,background),'FREE');
  assert.equal(occupancy([],Array(192).fill(20),background),'UNKNOWN');
  assert.equal(occupancy(['Vermelho'],background,background),'OCCUPIED');
  assert.throws(()=>validateConfig({...config,sectors:[sector,{...sector,id:'s2'}]}),/sobrepostos/);
});
test('a registered color selects only its assigned free sectors and cannot reserve another color',()=>{
  const blue={...red,id:'b',name:'Azul',visualClass:'Azul',samples:[[10,20,240]]};
  const bluePreset={...preset,id:'pb',steps:[preset.steps[0],{angles:[120,90,90,90],waitMs:150},preset.steps[0]]};
  const blueSector={...sector,id:'sb',region:[.5,0,1,.5],colorId:'b',presetId:'pb'};
  const mapped={colors:[red,blue],presets:[preset,bluePreset],sectors:[sector,blueSector]};
  validateConfig(mapped);
  const frames=[1,2].map(frameId=>({frameId,trained:true,requestedAt:900,timestamp:950,regions:mapped.sectors.map(s=>({id:s.id,state:'FREE'}))}));
  const detected=classifyColor(mapped.colors,[12,21,238]);
  assert.equal(detected.id,'b');
  assert.equal(selectSector(mapped,[],frames,800,detected.id,origin,1000).presetId,'pb');
  assert.equal(selectSector(mapped,[{sectorId:'sb',state:'OCCUPIED'}],frames,800,'b',origin,1000),null);
  assert.throws(()=>validateConfig({...mapped,sectors:[{...sector,colorId:null}]}),/Associe uma cor/);
  assert.throws(()=>validateConfig({...mapped,sectors:[{...sector,colorId:'missing'}]}),/Cor do setor inexistente/);
  const store=createSortingStore(':memory:');
  try {
    const saved=store.change(0,'configure',mapped);
    assert.throws(()=>store.change(saved.revision,'reserve',{cycleId:'wrong',sectorId:'s',colorId:'b',ticket:1}),/Reserva indisponivel/);
    const reserved=store.change(saved.revision,'reserve',{cycleId:'right',sectorId:'sb',colorId:'b',ticket:1});
    assert.equal(reserved.allocations[0].preset.id,'pb');
    assert.equal(store.read().config.sectors[1].colorId,'b');
  } finally {store.close();}
});
test('sensor mode routes without camera background but retains reservation and origin checks',()=>{
  const mapped={...config,sectors:[{...sector,background:null}]};
  assert.equal(selectSensorSector(mapped,[],'r',origin).id,'s');
  assert.equal(selectSensorSector(mapped,[],'missing',origin),null);
  assert.equal(selectSensorSector(mapped,[],'r',[80,90,90,90]),null);
  for(const state of ['RESERVED','OCCUPIED','UNKNOWN']) {
    assert.equal(selectSensorSector(mapped,[{sectorId:'s',state}],'r',origin),null);
    assert.equal(selectSensorSector(mapped,[{sectorId:'s',state}],'r',origin,true)?.id,state==='RESERVED'?undefined:'s');
  }
  assert.equal(selectSensorSector(mapped,[],'missing',origin,true),null);
  assert.equal(selectSensorSector(mapped,[],'r',[80,90,90,90],true),null);
  const twoSectors={...mapped,sectors:[mapped.sectors[0],{...mapped.sectors[0],id:'s2',region:[.5,0,1,.5]}]};
  assert.equal(selectSensorSector(twoSectors,[{sectorId:'s',state:'UNKNOWN'}],'r',origin,true).id,'s2');
  const store=createSortingStore(':memory:');
  try {
    const saved=store.change(0,'configure',mapped);
    const payload={cycleId:'sensor-cycle',sectorId:'s',colorId:'r',ticket:1};
    assert.throws(()=>store.change(saved.revision,'reserve',payload),/Reserva indisponivel/);
    const reserved=store.change(saved.revision,'reserve',{...payload,mode:'sensor'});
    assert.equal(reserved.allocations[0].mode,'sensor');
    assert.throws(()=>store.change(reserved.revision,'reserve',{...payload,cycleId:'second',ticket:2,mode:'sensor',reuse:true}),/Reserva indisponivel/);
    assert.throws(()=>store.change(reserved.revision,'finish',{cycleId:payload.cycleId,state:'OCCUPIED'}),/sem confirmacao visual/);
    const finished=store.change(reserved.revision,'finish',{cycleId:payload.cycleId,state:'UNKNOWN'});
    assert.equal(selectSensorSector(mapped,finished.allocations,'r',origin),null);
    const second={...payload,cycleId:'second',ticket:2};
    assert.throws(()=>store.change(finished.revision,'reserve',{...second,mode:'sensor'}),/Reserva indisponivel/);
    assert.throws(()=>store.change(finished.revision,'reserve',{...second,reuse:true}),/somente no modo sensor/);
    assert.throws(()=>store.change(finished.revision,'reserve',{...second,mode:'sensor',reuse:'true'}),/somente no modo sensor/);
    assert.throws(()=>store.change(finished.revision,'reserve',{...payload,mode:'sensor',reuse:true}),/Reserva indisponivel/);
    const reused=store.change(finished.revision,'reserve',{...second,mode:'sensor',reuse:true});
    assert.equal(reused.allocations[1].reuse,true);
    assert.throws(()=>store.change(reused.revision,'release',{sectorId:'s'}),/Ciclo em andamento/);
    const completed=store.change(reused.revision,'finish',{cycleId:second.cycleId,state:'UNKNOWN'});
    assert.deepEqual(completed.allocations.map(a=>a.state),['UNKNOWN','UNKNOWN']);
    const released=store.change(completed.revision,'release',{sectorId:'s'});
    assert.deepEqual(released.allocations.map(a=>a.state),['RELEASED','RELEASED']);
    assert.equal(selectSensorSector(mapped,released.allocations,'r',origin).id,'s');
  } finally {store.close();}
});
test('legacy sectors keep their routes and require explicit color association before enabling',()=>{
  const directory=mkdtempSync(join(tmpdir(),'a3-sorting-'));
  const path=join(directory,'sorting.sqlite');
  const initial=createSortingStore(path);initial.close();
  const legacy=structuredClone(config);delete legacy.sectors[0].colorId;
  legacy.presets[0].steps[1].angles[3]=75;
  const db=new DatabaseSync(path);
  db.prepare('UPDATE sorting_state SET data=? WHERE id=1').run(JSON.stringify({config:legacy,allocations:[]}));
  db.close();
  const store=createSortingStore(path);
  try {
    const state=store.read();
    assert.deepEqual(state.config.sectors[0],{...sector,colorId:null,enabled:false});
    assert.deepEqual(state.config.presets[0].steps[1].angles,[80,90,90,80]);
    validateConfig(state.config);
    assert.throws(()=>store.change(state.revision,'reserve',{cycleId:'legacy',sectorId:'s',colorId:'r',ticket:1}));
    assert.equal(store.change(state.revision,'configure',config).config.sectors[0].colorId,'r');
  } finally {store.close();rmSync(directory,{recursive:true,force:true});}
});
test('atomic reservation, conflict, placement and release',()=>{
  const store=createSortingStore(':memory:');
  try{
    const state=store.change(0,'configure',config);
    assert.equal(state.config.colors[0].displayColor,'#c8281e');
    assert.equal(store.read().config.colors[0].displayColor,'#c8281e');
    const reserved=store.change(state.revision,'reserve',{cycleId:'cycle',sectorId:'s',colorId:'r',ticket:1});
    assert.equal(reserved.allocations[0].state,'RESERVED');
    assert.throws(()=>store.change(state.revision,'reserve',{cycleId:'other',sectorId:'s',colorId:'r',ticket:2}));
    assert.throws(()=>store.change(reserved.revision,'configure',config));
    const finished=store.change(reserved.revision,'finish',{cycleId:'cycle',state:'OCCUPIED'});
    assert.throws(()=>store.change(finished.revision,'reserve',{cycleId:'other',sectorId:'s',colorId:'r',ticket:2}));
    const released=store.change(finished.revision,'release',{cycleId:'cycle'});
    assert.equal(released.allocations[0].state,'RELEASED');
    assert.equal(store.change(released.revision,'reserve',{cycleId:'other',sectorId:'s',colorId:'r',ticket:2}).allocations[1].state,'RESERVED');
  }finally{store.close();}
});
test('interrupted reservation survives restart as unknown',()=>{
  const directory=mkdtempSync(join(tmpdir(),'a3-sorting-'));
  const path=join(directory,'sorting.sqlite');
  let store=createSortingStore(path);
  try {
    const configured=store.change(0,'configure',config);
    store.change(configured.revision,'reserve',{cycleId:'interrupted',sectorId:'s',colorId:'r',ticket:1});
    store.close();
    store=createSortingStore(path);
    const recovered=store.read();
    assert.equal(recovered.allocations[0].state,'UNKNOWN');
    assert.throws(()=>store.change(recovered.revision,'reserve',{cycleId:'next',sectorId:'s',colorId:'r',ticket:2}));
  } finally {store.close();rmSync(directory,{recursive:true,force:true});}
});
test('a draft without movement cannot reserve a sector',()=>{
  const store=createSortingStore(':memory:');
  try {
    const draft={...preset,steps:[preset.steps[0],preset.steps[0]]};
    const state=store.change(0,'configure',{...config,presets:[draft]});
    assert.throws(()=>store.change(state.revision,'reserve',{cycleId:'draft',sectorId:'s',colorId:'r',ticket:1}));
  } finally {store.close();}
});
test('a mapped sector can be saved before teaching its movement',()=>{
  const store=createSortingStore(':memory:');
  try {
    const draft={...sector,presetId:null,colorId:null,enabled:false};
    const state=store.change(0,'configure',{...config,presets:[],sectors:[draft]});
    assert.equal(store.read().config.sectors[0].presetId,null);
    assert.throws(()=>validateConfig({...state.config,sectors:[{...draft,enabled:true}]}),/Associe um preset/);
    assert.throws(()=>store.change(state.revision,'reserve',{cycleId:'draft',sectorId:'s',colorId:'r',ticket:1}));
    const linked=store.change(state.revision,'configure',config);
    assert.equal(linked.config.sectors[0].presetId,'p');
    assert.equal(store.change(linked.revision,'reserve',{cycleId:'linked',sectorId:'s',colorId:'r',ticket:1}).allocations[0].state,'RESERVED');
  } finally {store.close();}
});
