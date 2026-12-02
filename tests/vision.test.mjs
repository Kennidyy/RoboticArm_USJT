import test from 'node:test';
import assert from 'node:assert/strict';
import { colorBin, detectColorComponents } from '../apps/web/vision.mjs';

const width = 100, height = 80;
const red = [255, 0, 0];
const bins = Array(2048).fill(0);
bins[colorBin(...red)] = 1;
const model = { classes: ['Vermelho'], bins };

function image(rectangles) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [left, top, w, h] of rectangles) {
    for (let y = top; y < top + h; y++) {
      for (let x = left; x < left + w; x++) data.set(red, (y * width + x) * 4);
    }
  }
  return data;
}

test('separates two pieces of the same color and discards isolated pixels', () => {
  const boxes = [[2, 4, 13, 10], [71, 45, 15, 21]];
  const detections = detectColorComponents(image([...boxes, [90, 2, 1, 1]]), width, height, model);
  assert.deepEqual(detections.map(d => d.bounds), boxes);
  assert.ok(detections.every(d => d.label === 'Vermelho' && d.rgb.join(',') === red.join(',')));
});

test('detects a piece at the frame edge without a fixed shelf region', () => {
  const boxes = [[90, 70, 10, 10]];
  assert.deepEqual(detectColorComponents(image(boxes), width, height, model).map(d => d.bounds), boxes);
  assert.deepEqual(detectColorComponents(image([]), width, height, model), []);
});
