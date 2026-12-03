export const RATIOS = {
  '9:16': [1080, 1920], '16:9': [1920, 1080], '4:3': [1440, 1080],
  '4:5': [1080, 1350], '3:4': [1080, 1440],
};
export const HOLD = 0.35;
export const EXPORT_FPS = 30;
const STEP_RATE = 10;
const closingLayers = new WeakMap();
const smoothstep = p => p * p * (3 - 2 * p);
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const defaultCrop = () => ({ x: .5, y: .5, zoom: 1 });
export const defaultNest = () => ({ x: .5, y: .5, size: .25 });
export const pairKey = (child, parent) => JSON.stringify([child.id, parent.id]);
const wrap = (index, count) => ((index % count) + count) % count;
export const parentIndex = (project, child) => wrap(child + 1, project.photos.length);
export const transitionCount = ({ photos, loop }) => photos.length < 2 ? 0 : photos.length - (loop ? 0 : 1);
export const getNest = (project, index) => (
  project.nests[pairKey(project.photos[index], project.photos[parentIndex(project, index)])] ?? defaultNest()
);
const singlePassDuration = ({ photos, speed }) =>
  photos.length < 2 ? 0 : (photos.length - 1) * speed + 2 * HOLD;
export const durationOf = project => {
  const duration = singlePassDuration(project);
  return duration && project.loop ? duration + project.speed - HOLD : duration;
};

export function timeForPhoto(project, index) {
  const forward = index ? HOLD + index * project.speed : 0;
  const duration = singlePassDuration(project);
  const seekTime = project.direction === 'in' ? duration - forward : forward;
  return project.loop ? Math.min(seekTime, duration - HOLD) : seekTime;
}

export function clampNest(nest) {
  const half = nest.size / 2;
  nest.x = clamp(nest.x, half, 1 - half);
  nest.y = clamp(nest.y, half, 1 - half);
  return nest;
}

export function cropGeometry(photo, ratio) {
  const { image, crop } = photo;
  const width = image.naturalWidth ?? image.width;
  const height = image.naturalHeight ?? image.height;
  const scale = Math.max(ratio / width, 1 / height) * crop.zoom;
  const fractionX = Math.min(1, ratio / (width * scale));
  const fractionY = Math.min(1, 1 / (height * scale));
  return { width, height, fractionX, fractionY,
    x: clamp(crop.x, fractionX / 2, 1 - fractionX / 2),
    y: clamp(crop.y, fractionY / 2, 1 - fractionY / 2) };
}

export function timeline(project, time) {
  const { photos, direction, speed } = project;
  if (photos.length < 2) return { index: 0, x: 0, y: 0, size: 1 };
  const duration = singlePassDuration(project);
  const last = photos.length - 1;
  const full = index => ({ index, x: 0, y: 0, size: 1 });
  const closingStart = duration - HOLD;
  const closingNest = project.loop ? getNest(project, last) : null;
  if (project.loop && time > closingStart) {
    const finalFrameTime = (Math.round(durationOf(project) * EXPORT_FPS) - 1) / EXPORT_FPS;
    if (time >= finalFrameTime - 1e-9) return full(direction === 'in' ? last : 0);
    const closingTime = time - closingStart;
    const scale = speed / (finalFrameTime - closingStart);
    const elapsed = direction === 'in' ? speed - closingTime : closingTime;
    // Ramp the compression in after the join so the camera starts at the incoming speed.
    const offset = (scale - 1) * closingTime * closingTime / (finalFrameTime - closingStart);
    const phase = clamp(sampleTime(project, elapsed + (direction === 'in' ? -offset : offset)) / speed, 0, 1);
    if (phase <= 1e-9) return full(last);
    return transitionView(project, last, phase,
      direction === 'out' ? getNest(project, last - 1) : null,
      direction === 'in' ? getNest(project, 0) : null);
  }
  const along = clamp(time, 0, duration);
  let elapsed = (direction === 'in' ? duration - along : along) - HOLD;
  if (elapsed <= 0) return full(0);
  if (elapsed >= last * speed - 1e-9) return full(last);
  elapsed = sampleTime(project, elapsed);
  const rawStep = elapsed / speed;
  const step = Math.min(last - 1, Math.floor(rawStep + 1e-9));
  const phase = clamp(rawStep - step, 0, 1);
  if (phase <= 1e-9) return full(step);
  return transitionView(project, step, phase,
    step > 0 ? getNest(project, step - 1) : direction === 'in' ? closingNest : null,
    step < last - 1 ? getNest(project, step + 1) : direction === 'out' ? closingNest : null);
}

function sampleTime(project, elapsed) {
  return project.motion === 'stepped' ? Math.floor(elapsed * STEP_RATE + 1e-9) / STEP_RATE : elapsed;
}

function transitionView(project, step, phase, previous, next) {
  const { easing } = project;
  const parent = parentIndex(project, step);
  const nest = getNest(project, step);
  let progress = easing === 'linear' ? phase : smoothstep(phase);
  if (easing === 'continuous') {
    // Match log-scale velocity on either side of each handoff.
    const distance = -Math.log(nest.size);
    const tangent = adjacent => {
      if (!adjacent) return 0;
      const neighbor = -Math.log(adjacent.size);
      return 2 * neighbor / (distance + neighbor);
    };
    progress += phase * (1 - phase) * (tangent(previous) * (1 - phase) - tangent(next) * phase);
  }
  const size = Math.exp((1 - progress) * Math.log(1 / nest.size));
  const viewport = 1 / size;
  const span = 1 - nest.size;
  const shift = (viewport - nest.size) / span;
  const continuous = easing === 'continuous';
  function jointSlope(from, to, axis) {
    // A flush inset can only expand inward without uncovering the canvas.
    if (to[axis] <= to.size / 2 + 1e-9) return .5;
    if (to[axis] >= 1 - to.size / 2 - 1e-9) return -.5;
    return (.5 - from[axis]) / (1 - from.size);
  }
  function center(axis) {
    const delta = .5 - nest[axis];
    let coordinate = nest[axis] + delta * shift;
    if (continuous && previous) {
      const incoming = jointSlope(previous, nest, axis);
      // Match the incoming direction, then bend toward the new target.
      coordinate += (incoming * span - delta) * shift * (1 - shift) ** 3;
    }
    if (continuous && next) {
      const outgoing = jointSlope(nest, next, axis);
      coordinate -= (outgoing * span - delta) * shift ** 3 * (1 - shift);
    }
    return clamp(coordinate, viewport / 2, 1 - viewport / 2);
  }
  const view = { index: parent, size,
    x: .5 - size * center('x'),
    y: .5 - size * center('y') };
  if (project.loop && parent === 0) {
    view.closingOpacity = 1 - smoothstep(clamp((phase - .5) / .3, 0, 1));
  }
  return view;
}

export function paintCrop(ctx, photo, ratio) {
  const crop = cropGeometry(photo, ratio);
  ctx.drawImage(photo.image,
    (crop.x - crop.fractionX / 2) * crop.width, (crop.y - crop.fractionY / 2) * crop.height,
    crop.fractionX * crop.width, crop.fractionY * crop.height,
    0, 0, ctx.canvas.width, ctx.canvas.height);
}

export function render(ctx, project, { time = 0, scene, cropOnly = false, showClosingInset = false, previewPhoto } = {}) {
  const { width, height } = ctx.canvas;
  const [ratioWidth, ratioHeight] = RATIOS[project.ratio];
  const outputFootprint = Math.max(width, height);
  ctx.clearRect(0, 0, width, height);
  if (!project.photos.length) return;
  const view = scene === undefined ? timeline(project, time) :
    { index: scene, x: 0, y: 0, size: 1, closingOpacity: showClosingInset ? 1 : 0 };
  function draw(target, index, x, y, size, closingOpacity = 0) {
    // Crop to the visible part before scaling, especially when a parent is enlarged.
    const left = Math.max(0, x);
    const top = Math.max(0, y);
    const right = Math.min(1, x + size);
    const bottom = Math.min(1, y + size);
    if (right <= left || bottom <= top) return;
    const photo = project.photos[index];
    const proxy = previewPhoto?.(photo);
    const crop = proxy ? { width: proxy.width, height: proxy.height, x: .5, y: .5, fractionX: 1, fractionY: 1 }
      : cropGeometry(photo, ratioWidth / ratioHeight);
    const sw = crop.fractionX * crop.width;
    const sh = crop.fractionY * crop.height;
    target.drawImage(proxy ?? photo.image,
      crop.x * crop.width + ((left - x) / size - .5) * sw,
      crop.y * crop.height + ((top - y) / size - .5) * sh,
      (right - left) / size * sw, (bottom - top) / size * sh,
      left * width, top * height, (right - left) * width, (bottom - top) * height);
    if (cropOnly || project.photos.length < 2 || (index === 0 && !closingOpacity)) return;
    const child = wrap(index - 1, project.photos.length);
    const nest = getNest(project, child);
    const childSize = size * nest.size;
    // Every child is clamped to its parent, so its bounds also satisfy every ancestor clip.
    if (childSize * outputFootprint < 1) return;
    const childX = x + size * (nest.x - nest.size / 2);
    const childY = y + size * (nest.y - nest.size / 2);
    if (index !== 0 || closingOpacity === 1) {
      draw(target, child, childX, childY, childSize);
      return;
    }
    // Composite the closing subtree once so all of its nested photos fade together.
    let layer = closingLayers.get(target);
    if (!layer) {
      layer = target.canvas.ownerDocument.createElement('canvas').getContext('2d');
      closingLayers.set(target, layer);
    }
    if (layer.canvas.width !== width) layer.canvas.width = width;
    if (layer.canvas.height !== height) layer.canvas.height = height;
    layer.clearRect(0, 0, width, height);
    layer.imageSmoothingQuality = target.imageSmoothingQuality;
    draw(layer, child, childX, childY, childSize);
    target.save();
    target.globalAlpha = closingOpacity;
    target.drawImage(layer.canvas, 0, 0);
    target.restore();
  }
  ctx.imageSmoothingQuality = previewPhoto ? 'low' : 'medium';
  draw(ctx, view.index, view.x, view.y, view.size, view.closingOpacity);
}
