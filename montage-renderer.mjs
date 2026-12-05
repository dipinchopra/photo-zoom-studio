import { RATIOS, clamp, cropGeometry } from './renderer.mjs?v=20261206-01';

export const MONTAGE_RATIOS = { ...RATIOS, '1:1': [1080, 1080] };
export const segmentDuration = (project, item) => item.duration ?? project.duration;

export function montageDuration(project) {
  return project.items.reduce((total, item) => total + Math.round(segmentDuration(project, item) * 10), 0) / 10;
}

export function montageFrame(project, time) {
  let start = 0;
  for (const item of project.items) {
    const duration = segmentDuration(project, item);
    const end = start + Math.round(duration * 10);
    if (time < end / 10) {
      const elapsed = Math.max(0, time - start / 10);
      const step = Math.floor(elapsed * project.fps + 1e-9);
      return { item, step, sampled: step / project.fps, duration };
    }
    start = end;
  }
}

export function videoSampleTime(item, sampled, speed) {
  const end = Math.min(item.trimEnd, item.asset.duration);
  // The trim's exclusive endpoint can belong to the following source frame.
  return Math.min(item.trimStart + sampled * speed, Math.max(item.trimStart, end - .000001));
}

export function photoCrop(crop, effect, { sampled, step, duration }) {
  const progress = clamp(sampled / duration, 0, 1);
  switch (effect) {
    case 'Zoom In': return { ...crop, zoom: crop.zoom * (1 + .2 * progress) };
    case 'Zoom Out': return { ...crop, zoom: crop.zoom * (1.2 - .2 * progress) };
    case 'Pan': return { ...crop, zoom: crop.zoom * 1.18, x: crop.x + .12 * (progress - .5) };
    case 'Film Jitter': return { ...crop, zoom: crop.zoom * 1.08,
      x: crop.x + .025 * Math.sin(step * 17.3), y: crop.y + .025 * Math.cos(step * 11.7) };
    default: return crop;
  }
}

export function gestureCrop(frame, effect, ratio, crop, from, to, scale) {
  const image = frame.item.asset;
  const before = cropGeometry({ image, crop: photoCrop(crop, effect, frame) }, ratio);
  const zoom = clamp(crop.zoom * scale, 1, 4);
  const animated = photoCrop({ ...crop, zoom }, effect, frame);
  const after = cropGeometry({ image, crop: animated }, ratio);
  const reframe = (axis, fraction) => {
    const source = before[axis] + (from[axis] - .5) * before[fraction];
    const half = after[fraction] / 2;
    const center = clamp(source - (to[axis] - .5) * after[fraction], half, 1 - half);
    return clamp(center - (animated[axis] - crop[axis]), 0, 1);
  };
  return { zoom, x: reframe('x', 'fractionX'), y: reframe('y', 'fractionY') };
}

export function paintMontage(ctx, image, dimensions, crop, ratio) {
  const { width, height, fractionX, fractionY, x, y } = cropGeometry({ image: dimensions, crop }, ratio);
  ctx.drawImage(image, width * (x - fractionX / 2), height * (y - fractionY / 2),
    width * fractionX, height * fractionY, 0, 0, ctx.canvas.width, ctx.canvas.height);
}
