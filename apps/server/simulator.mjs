import { performance } from 'node:perf_hooks';

const demo = [
  { name: 'Origem', shoulder: 40, elbow: 55 },
  { name: 'Alcançar', shoulder: 25, elbow: 20 },
  { name: 'Elevar', shoulder: 65, elbow: 35 },
  { name: 'Retornar', shoulder: 40, elbow: 55 },
];
const segmentMs = 2000;
let poses = demo;
let startedAt = null;

export function snapshot() {
  const duration = (poses.length - 1) * segmentMs;
  const elapsed = startedAt === null ? 0 : Math.min(performance.now() - startedAt, duration);
  const step = Math.min(Math.floor(elapsed / segmentMs) + 1, poses.length - 1);
  const from = poses[step - 1];
  const to = poses[step];
  const fraction = (elapsed - (step - 1) * segmentMs) / segmentMs;
  const interpolate = key => from[key] + (to[key] - from[key]) * fraction;
  return {
    status: startedAt === null ? 'ready' : elapsed < duration ? 'running' : 'completed',
    pose: startedAt === null ? from.name : to.name,
    shoulder: interpolate('shoulder'),
    elbow: interpolate('elbow'),
    progress: Math.round(100 * elapsed / duration),
  };
}

export function validSequence(sequence) {
  const angle = value => Number.isInteger(value) && value >= 0 && value <= 180;
  return Array.isArray(sequence) && sequence.length >= 2 && sequence.length <= 16 &&
    sequence.every(p => p && typeof p.name === 'string' && p.name.trim().length > 0 &&
      p.name.length <= 40 && angle(p.shoulder) && angle(p.elbow));
}

export function startPreset(sequence = demo) {
  if (!validSequence(sequence)) throw new RangeError('Sequência inválida');
  if (snapshot().status === 'running') return false;
  poses = sequence.map(({ name, shoulder, elbow }) => ({ name, shoulder, elbow }));
  startedAt = performance.now();
  return true;
}
