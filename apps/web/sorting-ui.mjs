import { classifyColor, frequencyTrainingReady, selectSector, selectSensorSector, verifyPlacement, freshFrame, freshImage, visiblePieces, stabilizeVisiblePieces, validRoute, executableRoute, samePose, sampledColor, LIMITS } from './sorting-domain.mjs';
import { colorLocked } from './color-sensor.mjs';

const el = (tag, text='', cls='') => {
  const node=document.createElement(tag); node.textContent=text; node.className=cls; return node;
};
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
const now = () => Date.now();
const stateNames={FREE:'Livre',OCCUPIED:'Ocupado',UNKNOWN:'Verificar',RESERVED:'Reservado'};
const modes={MANUAL:'Manual',WAITING:'Aguardando peça',DETECTING:'Confirmando cor',AWAIT_VISION:'Consultando prateleira',RUNNING:'Executando rota',WAIT_CLEAR:'Aguardando retirada',FAULT:'Falha',TESTING:'Testando preset'};

export function mountSorting({command,stop,request,sendSort,configure,capturePose}) {
  const root=document.getElementById('color-workspace');
  const usb=document.getElementById('control-panel');
  root.innerHTML=`
    <div class="page-heading"><h1>Separação automática</h1><a href="#treinamento">Treinar visão</a></div>
    <p id="color-connection" role="status">Conecte o ESP32.</p>
    <p id="color-feedback" role="status"></p>
    <div class="color-grid">
      <section class="card color-card"><h2>Sensores</h2><p id="sort-ir"></p><div class="color-live"><div id="color-swatch" aria-hidden="true"></div><div><strong id="detected-color" aria-live="polite"></strong><p id="color-reading"></p></div></div><p id="color-raw" class="hint"></p><div class="sort-field"><label for="sensor-led">Brilho dos LEDs</label>
        <input id="sensor-led" type="range" min="0" max="100" step="1" value="100" disabled>
        <output id="sensor-led-value" for="sensor-led">—</output>
        <button type="button" id="sensor-led-apply" disabled>Aplicar brilho</button>
        <small id="sensor-led-status" role="status"></small></div><p id="color-calibration"></p><p class="hint">Mantenha as referências a 3 cm, com o mesmo brilho e iluminação da peça. Aguarde a leitura estabilizar.</p><div class="color-actions"><button data-cal="BLACK">Capturar preto</button><button data-cal="WHITE">Capturar branco</button><button data-cal="EMPTY">Capturar vazio</button><button data-cal="CALRESET">Reiniciar calibração</button></div><details><summary>Referências medidas (R, G, B, C em Hz)</summary><label class="sort-field">Preto<input id="cal-black-hz" value="2611,2835,3875,9348"></label><label class="sort-field">Branco<input id="cal-white-hz" value="14720,15768,21586,52690"></label><p class="hint">Valores das peças medidas a 3 cm. Confirme o mesmo brilho antes de aplicar.</p><button data-cal="CALREF">Aplicar frequências</button></details></section>
      <section class="card color-card"><h2>Operação</h2><label class="sort-field">Modo de separação<select id="sort-operation-mode"><option value="vision">Sensor + câmera</option><option value="sensor">Somente sensor de cor</option></select></label><div id="sort-reuse-option" hidden><label><input type="checkbox" id="sort-reuse"> Ignorar ocupação registrada</label><p class="hint">Permite reutilizar setores já alocados. Verifique fisicamente o espaço antes de armar.</p></div><p id="sort-mode-hint" class="hint"></p><p id="color-mode"></p><p id="vision-health"></p><p id="color-fault"></p><div class="color-actions"><button id="sort-arm" class="primary">Armar automático</button><button id="sort-stop" class="stop">Solicitar parada</button></div><p id="sort-readiness" class="hint" role="status"></p><p class="hint">A origem precisa coincidir com todos os presets habilitados. Confirme a retirada da peça antes de iniciar outro ciclo.</p></section>
      <section class="card color-card"><h2>Cores cadastradas</h2><div id="sort-colors"></div><button id="sort-add-color">Cadastrar cor</button></section>
      <section class="card color-card"><h2>Setores e rotas</h2><div id="sort-sectors"></div><button id="sort-add-sector">Demarcar setor</button><p class="hint">Demarque a região, associe a cor e o preset de movimento. Capture a referência apenas com o setor vazio.</p></section>
      <section class="card color-card color-wide"><h2>Prateleira virtual</h2><div class="sort-views"><div><h3>Mapa dos setores</h3><div id="sort-map" class="sort-map" aria-label="Posição das peças na prateleira"></div></div><div><h3>Câmera ao vivo</h3><div class="sort-preview"><img id="sort-preview" alt="Quadro atual da câmera" hidden draggable="false"><div id="sort-overlay" hidden></div><div id="sort-draw-layer" hidden><div id="sort-draw-rect" hidden></div></div><div id="sort-preview-empty" class="sort-preview-empty"><span>Aguardando imagem da câmera</span><a href="#treinamento">Abrir treinamento</a></div></div><p id="sort-draw-status" class="hint" role="status" hidden></p></div></div><div id="sort-shelf" class="sort-shelf"></div><p class="hint">Formato cadastrado da peça e posição confirmada pela visão. A análise de fundo é uma estimativa de ocupação.</p></section>
    </div>`;
  const presets=el('section','','card color-card sort-presets');
  presets.innerHTML='<h2>Presets de alocação</h2><p class="hint">O novo preset começa na pose atual. Capture as próximas poses na ordem desejada. O retorno à origem fica no final da sequência.</p><div id="sort-presets"></div><button id="sort-add-preset">Novo preset</button><p id="sort-preset-feedback" role="status"></p>';
  usb.append(presets);
  const byId=id=>document.getElementById(id);
  const previewImage=byId('sort-preview');
  let previewFrame=null;
  const drawLayer=byId('sort-draw-layer'),drawRect=byId('sort-draw-rect'),drawButton=byId('sort-add-sector'),drawStatus=byId('sort-draw-status');
  let drawing=false,drag=null;
  function renderPreview(){
    const recent=previewFrame && now()-previewFrame.timestamp<3000;
    if(!recent){
      previewFrame=null;
      previewImage.hidden=true;
      previewImage.removeAttribute('src');
    }
    const visible=Boolean(recent && previewImage.complete && previewImage.naturalWidth>0);
    previewImage.hidden=!visible;
    byId('sort-overlay').hidden=!visible;
    byId('sort-preview-empty').hidden=visible;
    syncDrawing();
  }
  previewImage.addEventListener('load',renderPreview);
  previewImage.addEventListener('error',renderPreview);
  let data=null, status={}, frames=[], latestFrame=null, busy=false, active=null, generation=0, handled='', test=null, aborting=false, autoArmed=false, shelfKey='';
  let operationMode='vision', reuse=false;
  const usesVision=()=>operationMode==='vision';
  let overlayKey='', displayRevision=null;
  const displayPieces=new Map();
  const notice=(msg,error=false)=>{
    for(const id of ['color-feedback','sort-preset-feedback']) { const n=byId(id);n.textContent=msg;n.dataset.error=String(error); }
  };
  const locked=()=>busy || aborting || autoArmed || Boolean(active || test || colorLocked(status.color));
  const healthy=()=>status.connection==='ONLINE' && status.color?.sortProtocol===1 && now()-status.color.timestamp<1500 && !status.stopping;
  const poseText=angles=>['B','A1','A2','G'].map((joint,i)=>joint+' '+angles[i]+'°').join(' · ');
  function automaticIssues(checkingArm=false){
    const issues=[], d=status.color;
    if((busy&&!checkingArm)||aborting||autoArmed||active||test||colorLocked(d))issues.push('Desarme ou aguarde a operação atual.');
    if(!healthy())issues.push('Conecte o ESP32 e aguarde a telemetria do firmware A3.');
    if(!status.latest||now()-status.latest.timestamp>=1500)issues.push('Aguarde a pose atualizada do ESP32.');
    if(d&&!d.hardware)issues.push('O ESP32 não confirmou o sensor de cor.');
    if(d&&!d.calibrated)issues.push('Calibre o sensor de cor: preto e branco.');
    if(d?.ir||d?.irRaw)issues.push('Retire a peça da frente do IR.');
    if(status.colorBusy||status.latest?.moving)issues.push('Aguarde o braço parar.');
    if(!data)return [...issues,'Aguarde a configuração.'];
    const visionReady=freshFrame(latestFrame)&&latestFrame.revision===data.revision;
    if(usesVision()&&!visionReady)issues.push('Conecte a câmera e aguarde imagens recentes com o modelo treinado.');
    const {colors,sectors,presets}=data.config;
    if(d&&(!frequencyTrainingReady(colors,d.ledPercent)||colors.some(c=>c.rawSamples?.length)&&!Array.isArray(d.ticketRaw)))issues.push('Recapture as amostras com o mesmo brilho e firmware atualizado.');
    const enabled=sectors.filter(s=>s.enabled);
    if(!enabled.length)issues.push(sectors.length?'Habilite e salve um setor em Setores e rotas.':'Demarque e habilite um setor.');
    for(const s of enabled){
      const c=colors.find(c=>c.id===s.colorId),p=presets.find(p=>p.id===s.presetId);
      if(!c?.samples.length)issues.push(s.name+': cadastre amostras da cor associada.');
      else if(usesVision()&&visionReady&&!latestFrame.classes.includes(c.visualClass))issues.push(s.name+': treine a classe '+c.visualClass+' na câmera.');
      if(usesVision()&&!s.background)issues.push(s.name+': capture o fundo vazio.');
      if(!executableRoute(p?.steps))issues.push(s.name+': selecione um preset com movimento e retorno à origem.');
      else if(healthy()&&!samePose(p.steps[0].angles,status.latest?.angles))issues.push(s.name+': retorne à origem '+poseText(p.steps[0].angles)+'.');
    }
    return issues;
  }
  function presetIssue(preset){
    if(locked())return 'Desarme ou aguarde a operação atual.';
    if(status.connection!=='ONLINE')return 'Conecte o ESP32 pelo Controle USB.';
    if(status.color?.sortProtocol!==1)return 'O firmware não confirmou o protocolo de alocação.';
    if(status.stopping||status.colorBusy||status.latest?.moving)return 'Aguarde o braço parar.';
    if(!healthy()||!status.latest||now()-status.latest.timestamp>=1500)return 'Aguarde a telemetria atualizada do ESP32.';
    if(!validRoute(preset.steps))return 'Salve de 2 a 32 poses válidas, com a última igual à origem.';
    if(!executableRoute(preset.steps))return 'Adicione e salve pelo menos uma pose diferente da origem.';
    if(!samePose(preset.steps[0].angles,status.latest.angles))return 'Retorne à origem pelos controles manuais antes de testar.';
    return '';
  }
  function cancelDrawing(){
    drawing=false;
    drag=null;
    drawRect.hidden=true;
  }
  function syncDrawing(){
    if(!data||locked()||!previewFrame||root.hidden)cancelDrawing();
    drawButton.disabled=!data||locked()||(usesVision()&&!drawing&&previewImage.hidden);
    drawButton.textContent=drawing?'Cancelar demarcação':usesVision()?'Demarcar setor':'Adicionar setor manual';
    drawButton.setAttribute('aria-pressed',String(drawing));
    drawLayer.hidden=!drawing||previewImage.hidden;
    drawStatus.hidden=!drawing;
    drawStatus.textContent=drawing?'Clique e arraste sobre a imagem para delimitar o setor. Solte para salvar.':'';
  }
  function point(event){
    const bounds=drawLayer.getBoundingClientRect();
    const clamp=value=>Math.round(Math.max(0,Math.min(1,value))*10000)/10000;
    return [clamp((event.clientX-bounds.left)/bounds.width),clamp((event.clientY-bounds.top)/bounds.height)];
  }
  function rectangle(start,end){
    return [Math.min(start[0],end[0]),Math.min(start[1],end[1]),Math.max(start[0],end[0]),Math.max(start[1],end[1])];
  }
  drawLayer.addEventListener('pointerdown',event=>{
    if(!drawing||locked()||drag||event.button!==0)return;
    event.preventDefault();
    drag={pointerId:event.pointerId,start:point(event)};
    drawLayer.setPointerCapture(event.pointerId);
    drawRect.hidden=true;
  });
  drawLayer.addEventListener('pointermove',event=>{
    if(drag?.pointerId!==event.pointerId)return;
    const [l,t,r,b]=rectangle(drag.start,point(event));
    Object.assign(drawRect.style,{left:l*100+'%',top:t*100+'%',width:(r-l)*100+'%',height:(b-t)*100+'%'});
    drawRect.hidden=false;
  });
  drawLayer.addEventListener('pointerup',event=>{
    if(drag?.pointerId!==event.pointerId)return;
    const region=rectangle(drag.start,point(event));
    drag=null;drawRect.hidden=true;
    if(region[2]-region[0]<0.025||region[3]-region[1]<0.025){notice('Desenhe uma região maior.',true);return;}
    if(data.config.sectors.some(s=>region[0]<s.region[2]&&region[2]>s.region[0]&&region[1]<s.region[3]&&region[3]>s.region[1])){notice('A região se sobrepõe a outro setor.',true);return;}
    cancelDrawing();
    void act(()=>edit(c=>c.sectors.push({id:id(),name:'Setor '+(c.sectors.length+1),region,presetId:null,colorId:null,background:null,enabled:false})));
  });
  drawLayer.addEventListener('lostpointercapture',()=>{drag=null;drawRect.hidden=true;});
  window.addEventListener('keydown',event=>{if(event.key==='Escape'&&drawing){cancelDrawing();syncDrawing();}});
  function adopt(value, redraw=true) {
    const previous=JSON.stringify(data?.config);
    data=value; configure(value);
    if(previous!==JSON.stringify(value.config)){frames=[];latestFrame=null;}
    if(redraw) renderEditors();
    renderLive();
  }
  async function load(){const r=await fetch('/api/sorting',{cache:'no-store'});if(!r.ok)throw new Error('Banco de configuração indisponível');adopt(await r.json());}
  async function change(action,payload,redraw=true) {
    const r=await fetch('/api/sorting',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:data.revision,action,payload})});
    const result=await r.json();
    if(!r.ok) { await load(); throw new Error(result.error || 'Falha ao salvar'); }
    adopt(result,redraw);return result;
  }
  const button=(label,fn)=>{const b=el('button',label);b.type='button';b.addEventListener('click',()=>void act(fn));return b;};
  const input=(value,type='text')=>{const n=el('input');n.type=type;n.value=value;return n;};
  const field=(label,control)=>{const n=el('label',label,'sort-field');n.append(control);return n;};
  const select=(values,value)=>{const n=el('select');for(const [id,label] of values){const o=el('option',label);o.value=id;n.append(o);}n.value=value;return n;};
  async function act(fn){try{await fn();}catch(e){notice(e.message,true);}}
  async function edit(fn){if(locked())throw new Error('Desarme antes de editar');const c=structuredClone(data.config);fn(c);busy=true;renderLive();try{await change('configure',c);notice('Configuração salva.');}finally{busy=false;renderLive();}}
  async function captureStep(){
    if(locked()||!healthy())throw new Error('Conecte o ESP32 em modo manual para capturar.');
    busy=true;notice('Aguardando confirmação da pose atual pelo ESP32…');renderLive();
    try{return {angles:await capturePose(),waitMs:150};}
    finally{busy=false;renderLive();}
  }
  function remove(key,id){return edit(c=>{c[key]=c[key].filter(x=>x.id!==id);});}
  const id=()=>crypto.randomUUID();
  function renderEditors(){
    if(!data)return;
    const {colors,sectors,presets}=data.config;
    const colorList=byId('sort-colors');colorList.replaceChildren();
    for(const color of colors){
      const box=el('div','','sort-editor');
      const name=input(color.name),visual=input(color.visualClass),shape=select([['box','Quadrado'],['circle','Círculo'],['triangle','Triângulo']],color.shape);
      const colorField=el('span','','sort-color-picker');
      const captured=sampledColor(color.samples);
      const display=el('span','','sort-color-swatch');
      display.style.backgroundColor=captured??'transparent';
      display.dataset.captured=String(Boolean(captured));
      colorField.append(display,el('span',captured?captured.toUpperCase():'Sem captura','sort-color-value'));
      const colorDetails=()=>({name:name.value,visualClass:visual.value,shape:shape.value});
      const save=()=>edit(c=>Object.assign(c.colors.find(x=>x.id===color.id),colorDetails()));
      box.append(field('Nome',name),field('Classe treinada',visual),field('Cor capturada',colorField),field('Formato',shape),el('p',color.samples.length+' amostra(s) RGB · '+(color.rawSamples?.length??0)+' assinatura(s) de frequência'),
        button('Salvar',save),button('Capturar RGB',()=>edit(c=>{
          if(!healthy()||!status.color.valid||!status.color.stable||!status.color.calibrated)throw new Error('Aguarde RGB calibrado e estável');
          const x=c.colors.find(x=>x.id===color.id);
          const d=status.color;
          if(Array.isArray(d.ticketRaw)&&Number.isInteger(d.ledPercent)&&d.ledPercent>=0){
            if(x.rawSamples?.length&&x.sampleLedPercent!==d.ledPercent)throw new Error('Limpe as amostras anteriores antes de treinar com outro brilho.');
            (x.rawSamples??=[]).push([...d.raw]);
            x.sampleLedPercent=d.ledPercent;
          }
          Object.assign(x,colorDetails());x.samples.push([...d.rgb]);
        })),button('Limpar amostras',()=>edit(c=>{const x=c.colors.find(x=>x.id===color.id);x.samples=[];x.rawSamples=[];})),button('Excluir',()=>remove('colors',color.id)));
      colorList.append(box);
    }
    const sectorList=byId('sort-sectors');sectorList.replaceChildren();
    for(const sector of sectors){
      const box=el('div','','sort-editor');
      const name=input(sector.name),preset=select([['','Sem movimento associado'],...presets.map(x=>[x.id,x.name+(executableRoute(x.steps)?(presets.filter(p=>p.name===x.name).length>1?' ('+x.steps.length+' poses)':''):' (rascunho sem movimento)')])],sector.presetId??'');
      const color=select([['','Sem cor associada'],...colors.map(x=>[x.id,x.name])],sector.colorId??'');
      const coords=sector.region.map(v=>input(Math.round(v*10000)/100,'number'));
      const enabled=input('','checkbox');enabled.checked=sector.enabled;
      const region=()=>coords.map(n=>Math.round(Number(n.value)*100)/10000);
      const applySector=s=>{
        const r=region();
        if(enabled.checked&&!preset.value)throw new Error('Associe um preset antes de habilitar o setor');
        if(enabled.checked&&!color.value)throw new Error('Associe uma cor antes de habilitar o setor');
        if(JSON.stringify(r)!==JSON.stringify(s.region))s.background=null;
        Object.assign(s,{name:name.value,colorId:color.value||null,presetId:preset.value||null,region:r,enabled:enabled.checked});
      };
      const captureStatus=el('p','','hint');captureStatus.dataset.sectorReadiness=sector.id;
      box.append(field('Nome',name),field('Cor associada',color),field('Preset',preset),...coords.map((n,i)=>field(['Esquerda %','Topo %','Direita %','Base %'][i],n)),field('Habilitado',enabled),
        el('p',sector.background?'Referência vazia salva':'Sem referência vazia'),
        captureStatus,
        button('Salvar',()=>edit(c=>applySector(c.sectors.find(x=>x.id===sector.id)))),
        button('Capturar fundo vazio',()=>edit(c=>{
          if(JSON.stringify(region())!==JSON.stringify(sector.region))throw new Error(sector.name+': salve a nova região antes de capturar o fundo.');
          if(!freshFrame(latestFrame)||latestFrame.revision!==data.revision)throw new Error(sector.name+': aguarde a câmera com modelo treinado e imagem atualizada.');
          const r=latestFrame.regions.find(r=>r.id===sector.id);
          if(!r)throw new Error(sector.name+': região não encontrada na imagem atual.');
          if(r.labels.length)throw new Error(sector.name+': câmera detectou '+[...new Set(r.labels)].join(', ')+'. Retire as peças; se o setor estiver vazio, retreine o fundo da câmera.');
          if(!window.confirm('Confirma que este setor está fisicamente vazio?'))throw new Error('Captura cancelada pelo operador.');
          const s=c.sectors.find(x=>x.id===sector.id);
          applySector(s);
          s.background=[...r.signature];
        })),button('Excluir',()=>remove('sectors',sector.id)));
      sectorList.append(box);
    }
    const presetList=byId('sort-presets');presetList.replaceChildren();
    for(const preset of presets){
      const box=el('div','','sort-editor'),name=input(preset.name),steps=structuredClone(preset.steps.slice(0,-1)),rows=el('div');
      const returnDwell=input(preset.steps.at(-1).waitMs,'number');returnDwell.min=150;returnDwell.max=10000;
      const returnPose=el('span','','hint');
      const syncReturn=()=>{returnPose.textContent=poseText(steps[0].angles);};
      const readiness=el('p','','hint');readiness.dataset.presetReadiness=preset.id;
      function draw(){
        rows.replaceChildren();
        steps.forEach((step,i)=>{
          const row=el('div','','sort-pose');
          row.append(el('strong',String(i+1)));
          step.angles.forEach((v,j)=>{
            const n=input(v,'number');n.min=LIMITS[j][0];n.max=LIMITS[j][1];n.addEventListener('input',()=>{step.angles[j]=Number(n.value);if(i===0)syncReturn();});row.append(field(['B','A1','A2','G'][j],n));
          });
          const dwell=input(step.waitMs,'number');dwell.min=150;dwell.max=10000;dwell.addEventListener('input',()=>step.waitMs=Number(dwell.value));row.append(field('ms',dwell));
          row.append(button('↑',()=>{if(locked())return;if(i>0){[steps[i-1],steps[i]]=[steps[i],steps[i-1]];draw();}}),
            button('↓',()=>{if(locked())return;if(i+1<steps.length){[steps[i+1],steps[i]]=[steps[i],steps[i+1]];draw();}}),
            button('Remover',()=>{if(!locked()&&steps.length>1){steps.splice(i,1);draw();}}));rows.append(row);
        });
        syncReturn();
      }
      draw();
      const returnRow=el('div','','sort-pose sort-return');returnRow.append(el('strong','Retorno à origem'),returnPose,field('ms',returnDwell));
      const sequence=el('div');sequence.append(rows,returnRow);
      box.append(field('Nome',name),el('p',executableRoute(preset.steps)?'Rota salva':'Rascunho: ensine coleta, destino e retorno.'),sequence,button('Capturar pose atual',async()=>{
        if(steps.length>=31)throw new Error('Limite de 32 poses, incluindo o retorno.');
        const step=await captureStep();steps.push(step);draw();notice('Pose '+steps.length+' capturada: '+poseText(step.angles)+'. Salve o preset para gravar.');
      }),
        button('Adicionar etapa',()=>{if(locked())return;if(steps.length>=31)throw new Error('Limite de 32 poses, incluindo o retorno.');steps.push(structuredClone(steps.at(-1)));draw();}),
        button('Salvar preset',()=>edit(c=>{
          const route=[...structuredClone(steps),{angles:[...steps[0].angles],waitMs:Number(returnDwell.value)}];
          if(!validRoute(route))throw new Error('Revise os ângulos e durações antes de salvar.');
          Object.assign(c.presets.find(x=>x.id===preset.id),{name:name.value,steps:route});
        })),
        button('Duplicar',()=>edit(c=>c.presets.push({...structuredClone(preset),id:id(),name:preset.name+' (cópia)'}))),
        button('Testar preset salvo',()=>testPreset(preset)),button('Excluir',()=>remove('presets',preset.id)),readiness);
      presetList.append(box);
    }
  }
  const ledSlider = byId('sensor-led');
  const ledApply = byId('sensor-led-apply');
  const ledValue = byId('sensor-led-value');
  let lastLedSession, lastLedPercent;
  function renderLed() {
    const percent = status.color?.ledPercent;
    const available = healthy() && Number.isInteger(percent) && percent >= 0;
    if (available && (lastLedSession !== status.sessionId || lastLedPercent !== percent)) {
      ledSlider.value = String(percent);
    }
    lastLedSession = available ? status.sessionId : null;
    lastLedPercent = available ? percent : null;
    ledSlider.disabled = !available || locked() || status.colorBusy;
    ledApply.disabled = ledSlider.disabled || Number(ledSlider.value) === percent;
    ledValue.textContent = available ? ledSlider.value + '%' : '—';
    byId('sensor-led-status').textContent = available ? 'Confirmado pelo ESP32: ' + percent + '%'
      : !healthy() ? 'Aguardando ESP32.' : percent === -1 ? 'Saída PWM indisponível.' : 'Atualize o firmware para ajustar o brilho.';
  }
  ledSlider.oninput = renderLed;
  ledApply.onclick = () => void act(async () => {
    if (ledApply.disabled) return;
    const percent = Number(ledSlider.value), sid = status.sessionId, g = generation;
    busy = true;
    renderLive();
    try {
      await command('COLOR LED ' + percent);
      await waitFor(() => status.color?.ledPercent === percent, g, sid);
      notice('Brilho confirmado: ' + percent + '%.');
    } finally { busy = false; renderLive(); }
  });
  function renderLive(){
    renderLed();
    renderPreview();
    const d=status.color;
    byId('color-connection').textContent=healthy()?'TCS3200 e IR · protocolo ativo':status.connection==='ONLINE'?'Instale o firmware A3 atualizado.':'Conecte o ESP32.';
    byId('sort-ir').textContent=d?'IR: '+(d.ir?'Peça detectada':'Livre')+' · ADC '+(d.irAnalog??'—'):'IR: —';
    const reading = d && now() - d.timestamp < 1500 ? status.colorReading : null;
    const name = reading?.label ?? 'Aguardando leitura do ESP32';
    if (byId('detected-color').textContent !== name) byId('detected-color').textContent = name;
    byId('color-reading').textContent = reading?.note ?? '';
    byId('color-raw').textContent = healthy() && d.valid ? 'Frequência (Hz): R ' + d.raw[0] + ' · G ' + d.raw[1] + ' · B ' + d.raw[2] + ' · C ' + d.raw[3] + (d.stable ? ' · Estável' : ' · Estabilizando') : '';
    byId('color-swatch').style.backgroundColor = reading?.rgb ? 'rgb(' + reading.rgb.join(',') + ')' : 'transparent';
    byId('color-calibration').textContent=d?'Preto: '+(d.black?'OK':'—')+' · Branco: '+(d.white?'OK':'—')+' · Vazio: '+(d.empty?'OK':'—'):'—';
    byId('color-mode').textContent=modes[d?.mode]??'Desconectado';byId('color-fault').textContent=d?.fault??'';
    byId('sort-operation-mode').disabled=locked();
    byId('sort-reuse-option').hidden=usesVision();
    byId('sort-reuse').disabled=usesVision()||locked();
    byId('sort-reuse').checked=reuse;
    byId('sort-mode-hint').textContent=usesVision()?'A câmera confirma a disponibilidade e a posição da peça.':'O TCS3200 seleciona o preset. Verifique os setores fisicamente; a posição final fica sem confirmação visual.';
    byId('vision-health').textContent=!usesVision()?'Câmera opcional neste modo.':freshFrame(latestFrame)?'Visão ativa · '+latestFrame.classes.join(', '):'Aguardando câmera e modelo treinado.';
    const issues=automaticIssues();
    byId('sort-arm').disabled=issues.length>0;
    const readiness=autoArmed?'Automático armado.':issues.join(' · ')||'Pronto para armar automático.';
    if(byId('sort-readiness').textContent!==readiness)byId('sort-readiness').textContent=readiness;
    byId('sort-stop').disabled=status.connection!=='ONLINE';
    root.querySelectorAll('[data-cal]').forEach(b=>b.disabled=locked()||!healthy()||status.colorBusy||(b.dataset.cal==='CALREF'?(!Array.isArray(d?.ticketRaw)||d.ledPercent<0):b.dataset.cal!=='CALRESET'&&!d?.stable));
    for(const scope of [byId('sort-colors'),byId('sort-sectors'),byId('sort-presets')])scope.querySelectorAll('input,select,button').forEach(n=>n.disabled=locked());
    for(const n of ['sort-add-color','sort-add-preset'])byId(n).disabled=!data||locked();
    if(!data)return;
    for(const node of byId('sort-sectors').querySelectorAll('[data-sector-readiness]')){
      const sector=data.config.sectors.find(s=>s.id===node.dataset.sectorReadiness);
      if(!sector)continue;
      const r=freshFrame(latestFrame)&&latestFrame.revision===data.revision&&latestFrame.regions.find(r=>r.id===sector.id);
      const message=!usesVision()?'Modo sensor: verifique fisicamente o setor.':!r?'Aguardando imagem atualizada da câmera.':r.labels.length?'Câmera detecta: '+[...new Set(r.labels)].join(', ')+'. Para capturar o fundo, a região deve estar vazia.':sector.background?'Referência disponível.':'Região sem peças detectadas. Confirme que está vazia e capture o fundo.';
      if(node.textContent!==message)node.textContent=message;
    }
    for(const node of byId('sort-presets').querySelectorAll('[data-preset-readiness]')){
      const preset=data.config.presets.find(p=>p.id===node.dataset.presetReadiness);
      if(!preset)continue;
      const current=status.connection==='ONLINE'&&status.latest&&now()-status.latest.timestamp<1500?poseText(status.latest.angles):'indisponível';
      node.textContent='Origem salva: '+poseText(preset.steps[0].angles)+' | Pose atual: '+current+' | '+(presetIssue(preset)||'Pronto para testar o preset salvo.');
    }
    const shelf=byId('sort-shelf'),overlay=byId('sort-overlay'),map=byId('sort-map');
    const live=freshImage(latestFrame)&&latestFrame.revision===data.revision;
    const trained=live&&latestFrame.trained;
    if(!live||displayRevision!==data.revision){displayPieces.clear();displayRevision=data.revision;}
    const pair=frames.filter(f=>f.revision===data.revision&&freshImage(f)).slice(-2);
    if(live&&pair.length===2&&pair[0].frameId!==pair[1].frameId&&pair[0].trained===pair[1].trained){
      for(const region of latestFrame.regions){
        const before=pair[0].regions.find(r=>r.id===region.id);
        if(!before)continue;
        displayPieces.set(region.id,stabilizeVisiblePieces(displayPieces.get(region.id)??[],visiblePieces(before.detections,data.config.colors,trained),visiblePieces(region.detections,data.config.colors,trained)));
      }
    }
    const observations=new Map(live?latestFrame.regions.map(r=>[r.id,{
      state:trained?r.state:r.labels.length?'OCCUPIED':'UNKNOWN',
      pieces:displayPieces.get(r.id)??[],
    }]):[]);
    const detections=live?latestFrame.detections??[]:[];
    const nextOverlayKey=JSON.stringify([data.revision,detections]);
    if(nextOverlayKey!==overlayKey){
      overlayKey=nextOverlayKey;overlay.replaceChildren();
      for(const sector of data.config.sectors){
        const [l,t,r,b]=sector.region;
        const rect=el('div',sector.name,'sort-rect');Object.assign(rect.style,{left:l*100+'%',top:t*100+'%',width:(r-l)*100+'%',height:(b-t)*100+'%'});overlay.append(rect);
      }
      for(const detection of detections){
        const [x,y,w,h]=detection.bounds;
        const rect=el('div','','sort-detection');
        Object.assign(rect.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'});
        rect.append(el('span',detection.label));overlay.append(rect);
      }
    }
    const key=JSON.stringify([data.revision,locked(),trained,[...observations]]);
    if(key===shelfKey)return;
    shelfKey=key;shelf.replaceChildren();map.replaceChildren();
    for(const sector of data.config.sectors){
      const allocations=data.allocations.filter(a=>a.sectorId===sector.id&&['RESERVED','OCCUPIED','UNKNOWN'].includes(a.state));
      const a=allocations.find(a=>a.state==='RESERVED')??allocations.at(-1);
      const observation=observations.get(sector.id);
      const state=a?.state??observation?.state??'UNKNOWN';
      const pieces=observation?.pieces??[];
      const card=el('div','','sort-sector');card.append(el('strong',sector.name),el('p',stateNames[state]));
      const assignedColor=data.config.colors.find(c=>c.id===sector.colorId);
      card.append(el('p','Cor associada: '+(assignedColor?.name??'Não definida'),'hint'));
      if(a){card.append(el('p','Alocação: '+a.color.name+(allocations.length>1?' · '+allocations.length+' registros':'')));if(a.state!=='RESERVED'){const b=button('Liberar setor',async()=>{if(locked()||!window.confirm('Confirma que retirou fisicamente todas as peças deste setor?'))return;busy=true;renderLive();try{await change('release',{sectorId:sector.id});notice('Setor liberado.');}finally{busy=false;renderLive();}});b.disabled=locked();card.append(b);}}
      card.append(el('p',observation?'Câmera: '+(trained?stateNames[observation.state]:pieces.length?'Peça visível · modelo não treinado':'Sem confirmação'):'Câmera indisponível ou desatualizada','hint'));
      for(const color of pieces){
        const piece=el('span','','sort-piece '+color.shape);piece.style.background=color.displayColor;
        const label=el('span',color.name+' · '+(color.rgbSource==='unavailable'?'RGB indisponível':color.displayColor.toUpperCase()));
        piece.title=color.rgbSource==='sensor'?'RGB cadastrado no sensor':color.rgbSource==='camera'?'RGB capturado pela câmera':'RGB indisponível';
        const row=el('div','','sort-detected-piece');row.append(piece,label);card.append(row);
      }
      shelf.append(card);
      const [l,t,rgt,b]=sector.region;
      const bounds={left:l*100+'%',top:t*100+'%',width:(rgt-l)*100+'%',height:(b-t)*100+'%'};
      const tile=el('div',sector.name,'sort-map-tile');Object.assign(tile.style,bounds);tile.dataset.state=state;tile.title=[sector.name,stateNames[state],...pieces.map(color=>color.name+(color.rgbSource==='unavailable'?'':' '+color.displayColor.toUpperCase())),...(a?['Alocação: '+a.color.name]:[])].join(' · ');map.append(tile);
      const markers=el('div','','sort-map-pieces');
      for(const color of pieces){const piece=el('span','','sort-piece '+color.shape);piece.style.background=color.displayColor;piece.title=color.name;markers.append(piece);}
      tile.append(markers);
    }
  }
  byId('sort-add-color').onclick=()=>void act(()=>edit(c=>c.colors.push({id:id(),name:'Nova cor',displayColor:'#808080',visualClass:latestFrame?.classes[0]??'Classe',shape:'box',samples:[]})));
  byId('sort-add-preset').onclick=()=>void act(async()=>{
    const origin=await captureStep();
    await edit(c=>c.presets.push({id:id(),name:'Novo preset',steps:[origin,structuredClone(origin)]}));
  });
  drawButton.onclick=()=>{
    if(drawing){cancelDrawing();syncDrawing();return;}
    if(!data||locked())return;
    if(!usesVision()){
      void act(()=>edit(c=>{
        for(let y=0;y<10;y++)for(let x=0;x<10;x++){
          const region=[x/10,y/10,(x+1)/10,(y+1)/10];
          if(c.sectors.some(s=>region[0]<s.region[2]&&region[2]>s.region[0]&&region[1]<s.region[3]&&region[3]>s.region[1]))continue;
          c.sectors.push({id:id(),name:'Setor '+(c.sectors.length+1),region,presetId:null,colorId:null,background:null,enabled:false});
          return;
        }
        throw new Error('Sem espaço no mapa. Ajuste as regiões existentes.');
      }));
      return;
    }
    if(previewImage.hidden)return;
    drawing=true;syncDrawing();
    drawLayer.scrollIntoView({block:'center',behavior:'instant'});
  };
  byId('sort-operation-mode').onchange=event=>{
    if(locked()){event.target.value=operationMode;return;}
    operationMode=event.target.value;
    if(usesVision())reuse=false;
    cancelDrawing();syncDrawing();renderLive();
  };
  byId('sort-reuse').onchange=event=>{
    if(!locked()&&!usesVision())reuse=event.target.checked;
    renderLive();
  };
  for(const b of root.querySelectorAll('[data-cal]'))b.onclick=()=>void act(async()=>{
    if(!healthy()||locked()||status.colorBusy)throw new Error('Sensor indisponível');
    const op=b.dataset.cal;
    let argument='';
    if(op==='CALREF'){
      const refs=['cal-black-hz','cal-white-hz'].map(id=>byId(id).value.split(',').map(s=>s.trim()));
      if(refs.some(values=>values.length!==4||values.some(v=>!/^\d{1,7}$/.test(v)||Number(v)>1000000))||refs[1].some((v,i)=>Number(v)-Number(refs[0][i])<50))throw new Error('Informe quatro frequências válidas por referência; branco deve superar preto em cada canal.');
      if(!window.confirm('Confirma que as duas referências foram medidas a 3 cm com o brilho atual de '+status.color.ledPercent+'%?'))return;
      argument=' '+refs.flat().map(Number).join(',');
    }
    if(op!=='EMPTY'&&data?.config.colors.some(c=>c.samples.length)){
      if(!window.confirm('Alterar a calibração exige recapturar todas as amostras RGB. Continuar?'))return;
      await edit(c=>c.colors.forEach(color=>{color.samples=[];color.rawSamples=[];}));
    }
    const sid=status.sessionId, g=generation;
    let reply;
    const onAck=event=>{const match=/^COLOR_ACK (OK|ERROR) ([A-Z_]+)$/.exec(event.detail);if(match)reply=match;};
    busy=true;renderLive();
    notice('Aguardando confirmação da calibração pelo ESP32.');
    window.addEventListener('a3:color-line',onAck);
    try {
      await command('COLOR '+op+argument);
      await waitFor(()=>reply,g,sid);
      if(reply[1]!=='OK') {
        const errors={CALIBRATION:'Referências incompatíveis. Reinicie a calibração e capture preto e branco a 3 cm.',UNSTABLE:'Leitura instável. Mantenha a peça parada e tente novamente.',STORAGE:'Falha ao salvar a calibração no ESP32.',BUSY:'Aguarde o ESP32 ficar livre.'};
        throw new Error(errors[reply[2]]??('Calibração rejeitada: '+reply[2]));
      }
      const messages={BLACK:'Referência preta salva.',WHITE:'Referência branca salva.',EMPTY:'Referência vazia salva.',CALRESET:'Calibração reiniciada.',CALREF:'Referências de preto e branco salvas.'};
      notice(messages[op]);
    } finally {
      window.removeEventListener('a3:color-line',onAck);
      busy=false;renderLive();
    }
  });
  function guard(g,sid){
    if(g!==generation||status.stopping)throw new Error('Operação cancelada.');
    if(status.sessionId!==sid)throw new Error('Sessão USB alterada.');
    if(!healthy())throw new Error('Telemetria do ESP32 indisponível ou expirada.');
  }
  async function waitFor(predicate,g,sid,ms=3500){const end=now()+ms;while(now()<end){guard(g,sid);const value=predicate();if(value)return value;await delay(50);}throw new Error('Tempo limite de confirmação');}
  const recent=(after,revision)=>frames.filter(f=>f.revision===revision&&freshFrame(f,after)).slice(-2);
  async function transfer(preset,ticket,sid,g,mode,beforeRun=()=>{}){
    for(const [i,step] of preset.steps.entries()){guard(g,sid);await sendSort('SORT STEP '+ticket+' '+i+' '+step.angles.join(' ')+' '+step.waitMs,sid,mode,ticket);}
    guard(g,sid);await beforeRun();guard(g,sid);await sendSort('SORT RUN '+ticket,sid,mode,ticket);
  }
  async function abort(reason){
    if(aborting)return;
    aborting=true;generation++;const pending=active;active=null;test=null;autoArmed=false;
    if(!status.stopping)stop();
    try{
      if(pending){
        // Resolve an in-flight reservation before reconciling its persisted state.
        await pending.reservePromise?.catch(()=>{});
        await load();
        if(data.allocations.some(a=>a.cycleId===pending.cycleId&&a.state==='RESERVED')){
          try{await change('finish',{cycleId:pending.cycleId,state:'UNKNOWN'},false);}
          catch(e){if(data.allocations.some(a=>a.cycleId===pending.cycleId&&a.state==='RESERVED'))throw e;}
        }
      }
    }catch(e){reason+=' · Reserva pendente: '+e.message;}
    finally{aborting=false;notice(reason,true);renderLive();}
  }
  byId('sort-stop').onclick=()=>void abort('Operação interrompida.');
  byId('sort-arm').onclick=()=>void act(async()=>{
    const issues=automaticIssues();
    if(issues.length)throw new Error(issues.join(' · '));
    const sid=status.sessionId;
    if(!window.confirm('Armar o braço físico? Confirme a origem, a área livre e os meios de parada.'+(!usesVision()?(reuse?' Sem câmera: a ocupação registrada será ignorada. Confirme que todos os destinos, inclusive os já utilizados, estão fisicamente livres para receber a peça sem colisão.':' Sem câmera: confirme também que todos os setores de destino sem alocação estão fisicamente vazios.') :'')))return;
    const g=++generation, confirmedAt=now();
    busy=true;renderLive();
    notice(usesVision()?'Revalidando a câmera e a telemetria após a confirmação.':'Revalidando a telemetria após a confirmação.');
    try{
      const end=confirmedAt+6000;
      while(true){
        if(g!==generation)return;
        if(status.stopping||status.sessionId!==sid||status.connection!=='ONLINE')throw new Error('Sessão USB interrompida durante a confirmação.');
        const usbReady=healthy()&&status.color.timestamp>confirmedAt&&status.latest?.timestamp>confirmedAt&&now()-status.latest.timestamp<1500;
        const visionReady=!usesVision()||(freshFrame(latestFrame,confirmedAt)&&latestFrame.revision===data.revision);
        if(usbReady&&visionReady)break;
        if(now()>=end)throw new Error(!usbReady?'ESP32 não forneceu telemetria atualizada após a confirmação.':'Câmera não forneceu imagem atualizada após a confirmação.');
        await delay(50);
      }
      guard(g,sid);
      const currentIssues=automaticIssues(true);
      if(currentIssues.length)throw new Error(currentIssues.join(' · '));
      autoArmed=true;
      await sendSort('SORT ARM',sid);
      await waitFor(()=>status.color?.sorting&&status.color?.mode==='WAITING',g,sid);
      notice('Automático armado.');
    }catch(e){
      if(g===generation){if(autoArmed)await abort(e.message);else notice(e.message,true);}
    }finally{busy=false;renderLive();}
  });
  async function testPreset(preset){
    const issue=presetIssue(preset);
    if(issue)throw new Error(issue);
    if(!window.confirm('Executar preset salvo no braço físico? Mantenha a área livre.'))return;
    const sid=status.sessionId,g=++generation;test={sid,ticket:null};busy=true;renderLive();
    try{await sendSort('SORT TESTBEGIN '+preset.steps.length,sid);const d=await waitFor(()=>status.color?.mode==='TESTING'&&status.color.ticket&&status.color,g,sid);test.ticket=d.ticket;await transfer(preset,d.ticket,sid,g,'TESTING');}
    catch(e){if(g===generation)await abort(e.message);}finally{busy=false;renderLive();}
  }
  async function cycle(d){
    const sid=status.sessionId,g=++generation,after=d.timestamp,ticket=d.ticket;
    busy=true;renderLive();
    try{
      const color=classifyColor(data.config.colors,d.ticketRgb,d.ticketRaw,d.ledPercent);
      if(!color){await sendSort('SORT DENY '+ticket,sid,'AWAIT_VISION',ticket);notice('Cor não cadastrada ou ambígua.',true);return;}
      notice('Cor detectada: '+color.name+'. Verificando setor associado.');
      if(!data.config.sectors.some(s=>s.enabled&&s.colorId===color.id)){await sendSort('SORT DENY '+ticket,sid,'AWAIT_VISION',ticket);notice('Nenhum setor habilitado para a cor '+color.name+'.',true);return;}
      const mode=operationMode;
      let sector;
      if(mode==='vision'){
        const pair=await waitFor(()=>{const f=recent(after,data.revision);return f.length===2&&f.every(x=>x.classes.includes(color.visualClass))&&f;},g,sid,3000);
        sector=selectSector(data.config,data.allocations,pair,after,color.id,status.latest?.angles);
      }else{
        sector=selectSensorSector(data.config,data.allocations,color.id,status.latest?.angles,reuse);
      }
      if(!sector){await sendSort('SORT DENY '+ticket,sid,'AWAIT_VISION',ticket);notice(mode==='vision'?'Não há setor livre confirmado para '+color.name+'.':'Não há setor disponível para '+color.name+'. Verifique a pose de origem e '+(reuse?'a rota e as reservas.':'as alocações. Para reutilizar um setor, desarme e marque Ignorar ocupação registrada.'),true);return;}
      const cycleId=id(),preset=data.config.presets.find(p=>p.id===sector.presetId);
      const reservation={cycleId,sectorId:sector.id,color,preset,sid,ticket,g,mode};
      active=reservation;
      reservation.reservePromise=change('reserve',{cycleId,sectorId:sector.id,colorId:color.id,ticket,mode,reuse:mode==='sensor'&&reuse},false);
      await reservation.reservePromise;
      guard(g,sid);
      await sendSort('SORT BEGIN '+ticket+' '+preset.steps.length,sid,'AWAIT_VISION',ticket);
      await transfer(preset,ticket,sid,g,'AWAIT_VISION',mode==='vision'?()=>waitFor(()=>{const f=recent(after,data.revision);return f.length===2&&f.every(x=>x.regions.some(r=>r.id===sector.id&&r.state==='FREE'));},g,sid,2200):undefined);
      notice('Alocando '+color.name+' em '+sector.name);
    }catch(e){if(g===generation)await abort(e.message);}
    finally{busy=false;renderLive();}
  }
  async function completed(a){
    if(active!==a||a.completing)return;
    a.completing=true;busy=true;const after=now();
    try{
      if(a.mode==='vision'){
        await waitFor(()=>{const f=recent(after,data.revision);return f.length===2&&verifyPlacement(f,a.sectorId,a.color.visualClass,after)&&f;},a.g,a.sid,4000);
      }
      await change('finish',{cycleId:a.cycleId,state:a.mode==='vision'?'OCCUPIED':'UNKNOWN'},false);
      await waitFor(()=>status.color?.mode==='WAIT_CLEAR',a.g,a.sid);guard(a.g,a.sid);await sendSort('SORT CONFIRM '+a.ticket,a.sid,'WAIT_CLEAR',a.ticket);
      active=null;notice(a.mode==='vision'?'Peça alocada e confirmada.':'Preset concluído. Posição da peça sem confirmação visual.');
    }catch(e){if(a.g===generation)await abort(e.message);}
    finally{busy=false;renderLive();}
  }
  window.addEventListener('a3:usb-state',e=>{
    status=e.detail;const d=status.color;
    if(!aborting&&(active||test||autoArmed)&&(!healthy()||status.stopping||d?.mode==='FAULT')){void abort(d?.mode==='FAULT'?'Falha do firmware: '+(d.fault||'motivo indisponível'):status.stopping?'Operação interrompida.':'Comunicação USB indisponível ou expirada.');return;}
    if(active&&!active.completing&&d?.mode!=='AWAIT_VISION'&&d?.mode!=='RUNNING'){void abort('Ciclo expirado ou interrompido.');return;}
    if(test?.ticket&&d?.mode!=='TESTING'){void abort('Teste interrompido sem confirmação.');return;}
    if(autoArmed&&!busy&&!d?.sorting){void abort('Firmware desarmado.');return;}
    if(data&&!busy&&!aborting&&!active&&!test&&autoArmed&&healthy()&&d.sorting&&d.mode==='AWAIT_VISION'){
      const key=status.sessionId+':'+d.ticket;if(key!==handled){handled=key;void cycle(d);}
    }
    renderLive();
  });
  window.addEventListener('a3:sort-line',e=>{
    const {line,sessionId}=e.detail;const m=line.match(/^SORT_EVENT (DONE|TESTED|ABORTED) (\d+)$/);if(!m)return;
    const current=active??test;if(!current||current.sid!==sessionId||current.ticket!==Number(m[2]))return;
    if(m[1]==='ABORTED')void abort('Firmware interrompeu a operação.');
    else if(m[1]==='TESTED'&&test){test=null;busy=false;notice('Teste concluído.');renderLive();}
    else if(m[1]==='DONE'&&active)void completed(active);
  });
  window.addEventListener('a3:shelf-vision',e=>{
    const f=e.detail;latestFrame=f?{...f,regions:f.sortingRegions??[]}:null;
    previewFrame=typeof f?.preview==='string' && f.preview ? f : null;
    if(previewFrame && !drag && previewImage.getAttribute('src')!==f.preview)previewImage.src=f.preview;
    if(latestFrame){frames=[...frames.filter(x=>x.frameId!==f.frameId),latestFrame].slice(-5);}
    else {frames=[];if(usesVision()&&!aborting&&(active||autoArmed)&&!status.stopping)void abort('Câmera indisponível.');}
    renderLive();
  });
  setInterval(()=>{if(!aborting&&(active||test||autoArmed)&&!healthy())void abort('Comunicação USB expirada.');else if(usesVision()&&!aborting&&!status.stopping&&(active||autoArmed)&&!freshFrame(latestFrame))void abort('Visão expirada durante a movimentação.');renderLive();},500);
  request();void act(load);
}
