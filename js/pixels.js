import {clamp} from './utils.js';

// A conservative local unsharp mask. No character recognition or generated detail.
export function adjustPixels(data, width, height, {brightness = 0, contrast = 0, sharpness = 0} = {}) {
  if (data.length !== width * height * 4) throw new Error('画像データの寸法が一致しません。');
  const c = clamp(contrast, -30, 60) * 1.28;
  const factor = (259 * (c + 255)) / (255 * (259 - c));
  const delta = clamp(brightness, -30, 30) * 1.6;
  if (brightness || contrast) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = factor * (data[i] - 128) + 128 + delta;
      data[i+1] = factor * (data[i+1] - 128) + 128 + delta;
      data[i+2] = factor * (data[i+2] - 128) + 128 + delta;
    }
  }
  if (!sharpness || width < 3 || height < 3) return data;
  const result = new Uint8ClampedArray(data), amount = clamp(sharpness, 0, 60) / 60 * .9;
  const stride = width * 4;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = (y * width + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const i = p + ch;
        const blurred = (4*data[i] + 2*(data[i-4]+data[i+4]+data[i-stride]+data[i+stride]) + data[i-stride-4]+data[i-stride+4]+data[i+stride-4]+data[i+stride+4]) / 16;
        const detail = data[i] - blurred;
        if (Math.abs(detail) >= 2.5) result[i] = data[i] + amount * detail;
      }
    }
  }
  return result;
}

export function cropGeometry(width, height, edit) {
  const rotation = ((edit.rotation % 360) + 360) % 360;
  const swapped = rotation === 90 || rotation === 270;
  const rw = swapped ? height : width, rh = swapped ? width : height;
  const crop = edit.crop || {x:0,y:0,w:1,h:1};
  const x = clamp(Math.round(crop.x * rw),0,rw-1), y = clamp(Math.round(crop.y * rh),0,rh-1);
  const w = clamp(Math.round(crop.w * rw),1,rw-x), h = clamp(Math.round(crop.h * rh),1,rh-y);
  return {rotation,rw,rh,x,y,w,h};
}
