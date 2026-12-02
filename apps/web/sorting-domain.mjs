export const LIMITS = [[0,180],[15,180],[0,180],[80,100]];
export const HOME_POSE = [135,15,180,100];
export const emptyConfig = () => ({colors:[],presets:[],sectors:[]});
const int = (v,min,max) => Number.isInteger(v) && v >= min && v <= max;
const name = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 80;
const id = v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v);
const rgb = v => Array.isArray(v) && v.length === 3 && v.every(x=>int(x,0,255));
const frequencies = v => Array.isArray(v) && v.length === 4 && v.every(x=>int(x,0,1_000_000)) && v[3]>0;
export function sampledColor(samples) {
  if (!samples.length) return null;
  return '#' + [0,1,2].map(i=>Math.round(samples.reduce((sum,s)=>sum+s[i],0)/samples.length).toString(16).padStart(2,'0')).join('');
}
const unique = values => new Set(values).size === values.length;
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
export const validStep = s => s && Array.isArray(s.angles) && s.angles.length === 4 &&
  s.angles.every((v,i)=>int(v,...LIMITS[i])) && int(s.waitMs,150,10000);
export const samePose = (a,b) => a?.length === 4 && b?.length === 4 && a.every((v,i)=>v===b[i]);
export const validRoute = steps => Array.isArray(steps) && steps.length >= 2 && steps.length <= 32 &&
  steps.every(validStep) && samePose(steps[0].angles,steps.at(-1).angles);
export const executableRoute = steps => validRoute(steps) && steps.some(step=>!samePose(step.angles,steps[0].angles));
export function validateConfig(c) {
  assert(c && ['colors','presets','sectors'].every(k=>Array.isArray(c[k]) && c[k].length<=64),'Configuracao invalida');
  for (const list of [c.colors,c.presets,c.sectors]) {
    assert(list.every(x=>x && id(x.id) && name(x.name)) && unique(list.map(x=>x.id)),'Identificadores ou nomes invalidos');
  }
  for (const x of c.colors) {
    assert(/^#[0-9a-f]{6}$/i.test(x.displayColor) && name(x.visualClass) && ['box','circle','triangle'].includes(x.shape),'Cor invalida');
    assert(Array.isArray(x.samples) && x.samples.length<=32 && x.samples.every(rgb),'Amostras invalidas');
    if (x.rawSamples !== undefined) {
      assert(Array.isArray(x.rawSamples) && x.rawSamples.length<=x.samples.length && x.rawSamples.every(frequencies),'Frequencias invalidas');
      assert(!x.rawSamples.length || int(x.sampleLedPercent,0,100),'Brilho das amostras invalido');
    }
  }
  for (const x of c.presets) assert(validRoute(x.steps),'Preset deve ter 2 a 32 poses validas e retornar a origem');
  for (const x of c.sectors) {
    const r=x.region;
    assert(Array.isArray(r) && r.length===4 && r.every(v=>Number.isFinite(v)&&v>=0&&v<=1) &&
      r[2]-r[0]>=0.025 && r[3]-r[1]>=0.025,'Regiao invalida');
    assert(x.presetId===null || c.presets.some(p=>p.id===x.presetId),'Preset do setor inexistente');
    assert(!x.enabled || x.presetId!==null,'Associe um preset antes de habilitar o setor');
    assert(x.colorId===null || c.colors.some(color=>color.id===x.colorId),'Cor do setor inexistente');
    assert(!x.enabled || x.colorId!==null,'Associe uma cor antes de habilitar o setor');
    assert(x.background===null || (Array.isArray(x.background) && x.background.length===192 &&
      x.background.every(v=>int(v,0,255))),'Referencia vazia invalida');
    assert(typeof x.enabled==='boolean','Estado de setor invalido');
  }
  for (let i=0;i<c.sectors.length;i++) for (let j=0;j<i;j++) {
    const a=c.sectors[i].region,b=c.sectors[j].region;
    assert(!(a[0]<b[2]&&a[2]>b[0]&&a[1]<b[3]&&a[3]>b[1]),'Setores sobrepostos');
  }
  return c;
}
export function frequencyTrainingReady(colors, ledPercent) {
  const trained = colors.filter(c=>c.samples.length);
  return trained.every(c=>!c.rawSamples?.length) ||
    trained.every(c=>c.rawSamples?.length && c.sampleLedPercent===ledPercent);
}
export function classifyColor(colors, sample, raw, ledPercent) {
  if (!rgb(sample)) return null;
  const trained = colors.filter(c=>c.samples.length);
  if (trained.some(c=>c.rawSamples?.length)) {
    if (!frequencies(raw) || !frequencyTrainingReady(trained, ledPercent)) return null;
    const ranked = trained.map(color=>{
      const center = raw.map((_,i)=>color.rawSamples.reduce((sum,s)=>sum+s[i],0)/color.rawSamples.length);
      // Relative error gives dark pieces comparable weight to bright pieces.
      const distance = Math.sqrt(center.reduce((sum,v,i)=>sum+((raw[i]-v)/Math.max(50,v,raw[i]))**2,0)/4);
      return {color,distance};
    }).sort((a,b)=>a.distance-b.distance);
    return ranked[0].distance<=0.12 && (!ranked[1] || ranked[1].distance-ranked[0].distance>=0.05) ? ranked[0].color : null;
  }
  return matchRgbColor(trained, sample);
}

function matchRgbColor(colors, sample) {
  if (!rgb(sample)) return null;
  const ranked=colors.filter(c=>c.samples.length).map(c=>{
    const center=[0,1,2].map(i=>c.samples.reduce((sum,s)=>sum+s[i],0)/c.samples.length);
    return {color:c,distance:center.reduce((sum,v,i)=>sum+(v-sample[i])**2,0)};
  }).sort((a,b)=>a.distance-b.distance);
  return ranked.length && ranked[0].distance<=3*45**2 &&
    (!ranked[1] || ranked[1].distance-ranked[0].distance>=900) ? ranked[0].color : null;
}
// These references only name the preview. Sorting still requires trained samples.
const previewTones = [
  ['preto',[0,0,0]], ['cinza',[128,128,128]], ['branco',[255,255,255]],
  ['vermelho',[220,30,35]], ['laranja',[240,130,25]], ['amarelo',[235,220,35]],
  ['verde',[35,150,55]], ['azul',[35,75,200]], ['roxo',[135,55,165]],
  ['rosa',[235,135,180]], ['marrom',[125,75,40]], ['ciano',[40,200,205]],
];
function previewTone(sample) {
  let nearest, best = Infinity;
  for (const [name, reference] of previewTones) {
    const distance = sample.reduce((sum, v, i) => sum + (v - reference[i]) ** 2, 0);
    if (distance < best) { nearest = name; best = distance; }
  }
  return nearest;
}

export function sensorColorReading(d, colors, lastPiece, now = Date.now(), lastRaw = null) {
  const empty = label => ({label, rgb:null, note:''});
  if (!d || now - d.timestamp >= 1500) return empty('Aguardando leitura do ESP32');
  if (!d.hardware) return empty('Sensor de cor indisponível');
  const automatic = d.sorting && !d.sortTesting;
  let sample, source, stable, raw;
  if (automatic && d.ticket > 0 && ['AWAIT_VISION','RUNNING'].includes(d.mode)) {
    sample = d.ticketRgb; raw = d.ticketRaw; source = 'Peça detectada'; stable = true;
  } else if (automatic && ['WAIT_CLEAR','WAITING'].includes(d.mode)) {
    if (!lastPiece) return empty('Aguardando peça');
    sample = lastPiece; raw = lastRaw; source = 'Última peça detectada'; stable = true;
  } else {
    if (!d.valid) return empty(d.mode === 'DETECTING' ? 'Lendo a peça…' : 'Sem leitura válida');
    if (!d.calibrated) {
      const channels = d.raw.slice(0, 3);
      const peak = Math.max(...channels);
      return {label:'Prévia sem calibração',
        rgb:peak > 0 ? channels.map(value => Math.round(255 * value / peak)) : null,
        note:'Prévia sem luminosidade real. Capture preto e branco a 3 cm para corrigir o RGB.'};
    }
    sample = d.rgb; raw = d.raw; stable = d.stable; source = stable ? 'Leitura atual' : 'Estabilizando';
  }
  const registered = stable && classifyColor(colors, sample, raw, d.ledPercent);
  return {label: registered ? registered.name : 'Tom aproximado: ' + previewTone(sample),
    rgb:sample, note:source + ' · RGB ' + sample.join(' / ')};
}

export const freshImage=(frame,after=0,now=Date.now())=>Boolean(frame &&
  frame.requestedAt>after && frame.requestedAt<=now && now-frame.requestedAt<2000 &&
  now-frame.timestamp>=0 && now-frame.timestamp<2000);
export const freshFrame=(frame,after=0,now=Date.now())=>Boolean(frame?.trained && freshImage(frame,after,now));
export function visiblePieces(detections, colors, trained) {
  return (detections??[]).map(detection=>{
    const matches=trained?colors.filter(color=>color.visualClass===detection.label && color.samples.length):[];
    // Camera frames have RGB, but no TCS3200 frequency signature.
    const registered=trained?(matchRgbColor(colors,detection.rgb)??(matches.length===1?matches[0]:null)):null;
    const measured=rgb(detection.rgb)?[detection.rgb]:[];
    const displayColor=registered?sampledColor(registered.samples):sampledColor(measured);
    return {
      name:registered?.name??detection.label,
      displayColor:displayColor??'#808080',
      shape:registered?.shape??'box',
      label:detection.label,
      rgbSource:registered?'sensor':measured.length?'camera':'unavailable',
    };
  });
}

// Presentation only: require two agreeing camera frames before changing markers.
// The allocation and movement guards continue to use the original frames.
export function stabilizeVisiblePieces(previous, first, second) {
  const ordered=pieces=>[...pieces].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const agrees=(a,b)=>a.length===b.length && ordered(a).every((piece,i)=>{
    const other=ordered(b)[i];
    return ['name','label','shape','rgbSource'].every(key=>piece[key]===other[key]) &&
      [1,3,5].every(offset=>Math.abs(parseInt(piece.displayColor.slice(offset,offset+2),16)-parseInt(other.displayColor.slice(offset,offset+2),16))<=16);
  });
  if(!agrees(first,second) || agrees(previous,second))return previous;
  return second;
}
function eligibleSector(config, allocations, colorId, angles, accepts, reuse=false) {
  if (!config.colors.some(c=>c.id===colorId && c.samples.length)) return null;
  return config.sectors.find(s=>s.enabled && s.colorId===colorId &&
    !allocations.some(a=>a.sectorId===s.id && (a.state==='RESERVED' || !reuse && ['OCCUPIED','UNKNOWN'].includes(a.state))) &&
    accepts(s) &&
    config.presets.some(p=>p.id===s.presetId && executableRoute(p.steps) && samePose(p.steps[0].angles,angles))) ?? null;
}
export function selectSector(config, allocations, frames, after, colorId, angles, now=Date.now()) {
  if (frames.length!==2 || frames[0].frameId===frames[1].frameId || !frames.every(f=>freshFrame(f,after,now))) return null;
  return eligibleSector(config,allocations,colorId,angles,s=>s.background && frames.every(f=>f.regions.some(r=>r.id===s.id && r.state==='FREE')));
}
export function selectSensorSector(config, allocations, colorId, angles, reuse=false) {
  const free=eligibleSector(config,allocations,colorId,angles,()=>true);
  return free ?? (reuse ? eligibleSector(config,allocations,colorId,angles,()=>true,true) : null);
}
export function verifyPlacement(frames,sectorId,label,after,now=Date.now()) {
  return frames.length===2 && frames[0].frameId!==frames[1].frameId && frames.every(f=>freshFrame(f,after,now) &&
    f.regions.some(r=>r.id===sectorId && r.state==='OCCUPIED' && r.labels.includes(label)));
}
export function signature(ctx,region,width,height) {
  const [l,t,r,b]=region;
  const result=[];
  for(let row=0;row<8;row++) for(let col=0;col<8;col++) {
    const x=Math.floor((l+(r-l)*col/8)*width),y=Math.floor((t+(b-t)*row/8)*height);
    const endX=Math.floor((l+(r-l)*(col+1)/8)*width),endY=Math.floor((t+(b-t)*(row+1)/8)*height);
    const data=ctx.getImageData(x,y,Math.max(1,endX-x),Math.max(1,endY-y)).data;
    for(let c=0;c<3;c++){let sum=0;for(let i=c;i<data.length;i+=4)sum+=data[i];result.push(Math.round(sum/(data.length/4)));}
  }
  return result;
}
export function occupancy(labels, current, reference) {
  if(labels.length) return 'OCCUPIED';
  if(!reference || !current || current.length!==reference.length) return 'UNKNOWN';
  for(let i=0;i<current.length;i+=3) {
    const delta=[0,1,2].reduce((sum,c)=>sum+Math.abs(current[i+c]-reference[i+c]),0)/3;
    if(delta>15) return 'UNKNOWN';
  }
  return 'FREE';
}
