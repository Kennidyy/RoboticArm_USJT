import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { emptyConfig, validateConfig, executableRoute, sampledColor } from '../web/sorting-domain.mjs';

function syncSampledColors(config) {
  for (const color of config.colors) color.displayColor=sampledColor(color.samples)??'#808080';
  return config;
}

function normalizeStoredConfig(config) {
  for (const preset of config.presets) {
    for (const step of preset.steps) {
      if (Number.isInteger(step.angles[3]) && step.angles[3]>=75 && step.angles[3]<80) step.angles[3]=80;
    }
  }
  for (const sector of config.sectors) {
    if (!Object.hasOwn(sector,'colorId')) {
      sector.colorId=null;
      sector.enabled=false;
    }
  }
  return syncSampledColors(config);
}

export function createSortingStore(path) {
  if(path!==':memory:') mkdirSync(dirname(path),{recursive:true});
  const db=new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS sorting_state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL)');
  db.prepare('INSERT OR IGNORE INTO sorting_state VALUES(1,0,?)').run(JSON.stringify({config:emptyConfig(),allocations:[]}));
  const read=()=>{const row=db.prepare('SELECT revision,data FROM sorting_state WHERE id=1').get();const state=JSON.parse(row.data);normalizeStoredConfig(state.config);return {revision:row.revision,...state};};
  function update(revision, fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const state=read();
      if(state.revision!==revision) throw new Error('Configuracao alterada em outra sessao');
      fn(state);
      const next=state.revision+1;
      db.prepare('UPDATE sorting_state SET revision=?,data=? WHERE id=1').run(next,JSON.stringify({config:state.config,allocations:state.allocations}));
      db.exec('COMMIT');
      return {...state,revision:next};
    } catch(e) { db.exec('ROLLBACK'); throw e; }
  }
  const prior=read();
  if(prior.allocations.some(a=>a.state==='RESERVED')) update(prior.revision,s=>s.allocations.forEach(a=>{if(a.state==='RESERVED') {a.state='UNKNOWN';a.updatedAt=Date.now();}}));
  return {
    read,close:()=>db.close(),
    change(revision,action,payload) {
      return update(revision,s=>{
        const active=s.allocations.find(a=>a.state==='RESERVED');
        if(action==='configure') {
          if(active) throw new Error('Ciclo em andamento');
          validateConfig(payload);
          for(const a of s.allocations.filter(a=>['OCCUPIED','UNKNOWN'].includes(a.state))) {
            const before=s.config.sectors.find(x=>x.id===a.sectorId),after=payload.sectors.find(x=>x.id===a.sectorId);
            if(!after || JSON.stringify(before.region)!==JSON.stringify(after.region)) throw new Error('Libere o setor antes de alterar sua regiao');
          }
          s.config=syncSampledColors(structuredClone(payload));
        } else if(action==='reserve') {
          const {cycleId,sectorId,colorId,ticket,mode='vision',reuse=false}=payload;
          if(!['vision','sensor'].includes(mode))throw new Error('Modo de alocacao invalido');
          if(typeof reuse!=='boolean' || reuse && mode!=='sensor')throw new Error('Reutilizacao permitida somente no modo sensor');
          const sector=s.config.sectors.find(x=>x.id===sectorId && x.enabled && (mode==='sensor'||x.background));
          const color=s.config.colors.find(x=>x.id===colorId && x.samples.length);
          const preset=s.config.presets.find(x=>x.id===sector?.presetId);
          if(active || !sector || !color || sector.colorId!==colorId || !preset || !executableRoute(preset.steps) || typeof cycleId!=='string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(cycleId) || !Number.isInteger(ticket) || ticket<1 ||
            s.allocations.some(a=>a.cycleId===cycleId || a.sectorId===sectorId && (a.state==='RESERVED' || !reuse && ['OCCUPIED','UNKNOWN'].includes(a.state)))) throw new Error('Reserva indisponivel');
          s.allocations.push({cycleId,sectorId,colorId,ticket,color,preset,mode,reuse,state:'RESERVED',createdAt:Date.now(),updatedAt:Date.now()});
        } else if(action==='finish') {
          const a=s.allocations.find(a=>a.cycleId===payload.cycleId && a.state==='RESERVED');
          if(!a || !['OCCUPIED','UNKNOWN','CANCELLED'].includes(payload.state)) throw new Error('Ciclo invalido');
          if(a.mode==='sensor'&&payload.state==='OCCUPIED')throw new Error('Posicao sem confirmacao visual');
          a.state=payload.state;a.updatedAt=Date.now();
        } else if(action==='release') {
          if(active) throw new Error('Ciclo em andamento');
          const records=s.allocations.filter(a=>['OCCUPIED','UNKNOWN'].includes(a.state) && (payload.sectorId ? a.sectorId===payload.sectorId : a.cycleId===payload.cycleId));
          if(!records.length) throw new Error('Alocacao invalida');
          for(const a of records){a.state='RELEASED';a.updatedAt=Date.now();}
        } else throw new Error('Acao invalida');
      });
    }
  };
}
let store;
export async function handleSorting(req,res) {
  if(new URL(req.url,'http://localhost').pathname!=='/api/sorting') return false;
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
  try {
    store??=createSortingStore(resolve(process.env.SORTING_DATA_PATH??'data/sorting.sqlite'));
    if(req.method==='GET') {res.end(JSON.stringify(store.read()));return true;}
    if(req.method!=='POST' || req.headers['content-type']!=='application/json') {res.writeHead(415).end('{}');return true;}
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>1024*1024){res.writeHead(413).end('{}');return true;}chunks.push(chunk);}
    const {revision,action,payload}=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    res.end(JSON.stringify(store.change(revision,action,payload)));
  } catch(e){res.writeHead(409).end(JSON.stringify({error:e.message}));}
  return true;
}
