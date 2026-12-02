import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseColorStatus, colorLocked, mappingReady, visionDecision } from '../apps/web/color-sensor.mjs';

const status = () => ({ seq: 1, valid: true, stable: true, hardware: true,
  raw: [100,200,300,400], rgb: [0,127,255], black: true, white: true,
  calibrated: true, empty: true, present: false, class: 0, mode: 'MANUAL',
  fault: '', slot: 0, step: 0, threshold: 20, rejected: 0, aborted: 0,
  draft: 0, slots: Array.from({length: 6}, () => [0,0,0]) });
const encode = data => 'COLOR ' + JSON.stringify(data);

test('parses a complete color status and rejects legacy or malformed lines', () => {
  const data = status();
  assert.deepEqual(parseColorStatus(encode(data)), data);
  for (const ledPercent of [-1, 0, 50, 100]) assert.equal(parseColorStatus(encode({...data, ledPercent})).ledPercent, ledPercent);
  for (const line of ['STATUS', 'COLOR {', 'COLOR null', 'COLOR ' + ' '.repeat(1020)]) {
    assert.equal(parseColorStatus(line), null);
  }
  for (const changes of [{ raw: [1,2,3] }, { rgb: [0,0,256] }, { valid: 1 },
    { ledPercent: 101 }, { ledPercent: -2 }, { ledPercent: '50' }, { class: 7 }, { threshold: 9 }, { mode: 'OTHER' }, { fault: '<script>' },
    { slots: [[33,0,0]] }, { seq: -1 }]) {
    assert.equal(parseColorStatus(encode({...data,...changes})), null);
  }
});

test('locks manual operations in every active color mode', () => {
  for (const mode of ['WAITING','DETECTING','AWAIT_VISION','RUNNING','WAIT_CLEAR','TESTING']) {
    assert.equal(colorLocked({mode}), true);
  }
  for (const mode of ['MANUAL','FAULT']) assert.equal(colorLocked({mode}), false);
  assert.equal(colorLocked(null), false);
});

test('vision ticket status requires protocol and valid token', () => {
  const data = {...status(), mode:'AWAIT_VISION', slot:1, vision:true, visionProtocol:1, ticket:42};
  assert.deepEqual(parseColorStatus(encode(data)), data);
  for (const changes of [{ticket:0},{slot:0},{vision:false},{visionProtocol:undefined}]) {
    assert.equal(parseColorStatus(encode({...data,...changes})), null);
  }
});

test('mapping requires unique sections, trained camera class and stored movement', () => {
  const mappings = [{region:0,label:'Vermelho'},...Array.from({length:5},()=>({region:-1,label:''}))];
  const slots = [[2,1,0],...Array.from({length:5},()=>[0,0,0])];
  assert.equal(mappingReady(mappings,['Vermelho'],slots),true);
  assert.equal(mappingReady(mappings,['Azul'],slots),false);
  assert.equal(mappingReady(mappings,['Vermelho'],status().slots),false);
  assert.equal(mappingReady([mappings[0],mappings[0],...mappings.slice(2)],['Vermelho'],slots),false);
});

test('vision authorizes only fresh post-ticket images and rejects any detected occupation', () => {
  const mapping = {region:0,label:'Vermelho'};
  const snapshot = {trained:true, timestamp:1500, requestedAt:1400, classes:['Vermelho','Azul'], regions:[{labels:[]},{labels:['Azul']},{labels:[]}]};
  assert.equal(visionDecision(mapping,snapshot,1300,1600),'free');
  assert.equal(visionDecision(mapping,snapshot,1400,1600),'wait');
  assert.equal(visionDecision(mapping,snapshot,1300,3400),'wait');
  assert.equal(visionDecision(mapping,{...snapshot,trained:false},1300,1600),'wait');
  assert.equal(visionDecision({...mapping,region:1},snapshot,1300,1600),'deny');
  assert.equal(visionDecision(null,snapshot,1300,1600),'deny');
});
