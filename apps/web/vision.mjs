export function colorBin(red, green, blue) {
  const total = red + green + blue;
  if (!total) return 0;
  const r = Math.min(15, Math.floor(16 * red / total));
  const g = Math.min(15, Math.floor(16 * green / total));
  const light = Math.min(7, Math.floor(total / 96));
  return (r * 16 + g) * 8 + light;
}

// Each connected component is a separate detection, even when pieces share a class.
export function detectColorComponents(data, width, height, model) {
  const classes = model?.classes ?? ['Verde'];
  const mask = new Uint16Array(width * height);
  const queue = new Uint32Array(mask.length);
  const minimumArea = Math.max(12, Math.ceil(mask.length * 0.002));
  for (let pixel = 0; pixel < mask.length; pixel++) {
    const i = pixel * 4;
    const red = data[i], green = data[i + 1], blue = data[i + 2];
    mask[pixel] = model
      ? model.bins[colorBin(red, green, blue)]
      : Number(green >= 35 && green - red >= 14 && blue - red >= 8 && green >= blue - 6);
  }

  const detections = [];
  for (let start = 0; start < mask.length; start++) {
    const classification = mask[start];
    if (!classification) continue;
    let head = 0, tail = 1;
    queue[0] = start;
    mask[start] = 0;
    let left = width, top = height, right = 0, bottom = 0;
    const sums = [0, 0, 0];
    while (head < tail) {
      const pixel = queue[head++];
      const x = pixel % width, y = Math.floor(pixel / width);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (let channel = 0; channel < 3; channel++) sums[channel] += data[pixel * 4 + channel];
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx;
          if (mask[next] !== classification) continue;
          mask[next] = 0;
          queue[tail++] = next;
        }
      }
    }
    const boxWidth = right - left + 1, boxHeight = bottom - top + 1;
    if (tail < minimumArea || boxWidth < 3 || boxHeight < 3) continue;
    detections.push({ label: classes[classification - 1], rgb: sums.map(sum => Math.round(sum / tail)),
      bounds: [left, top, boxWidth, boxHeight] });
  }
  return detections;
}
