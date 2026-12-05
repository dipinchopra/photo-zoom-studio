const COLORS = {
  Warm: '#f1a464',
  Cool: '#6fa9e4',
  Fade: '#b59c87',
};
const textures = [];

function grainTexture(index) {
  if (textures[index]) return textures[index];
  const tile = document.createElement('canvas');
  tile.width = tile.height = 192;
  const ctx = tile.getContext('2d');
  const pixels = ctx.createImageData(tile.width, tile.height);
  let seed = (index + 1) * 2654435761;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const gray = seed & 255;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = gray;
    pixels.data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  textures[index] = tile;
  return tile;
}

export function applyMontageFilters(ctx, color, grain, step, outputWidth) {
  if (color === 'Original' && !grain) return;
  const { width, height } = ctx.canvas;
  ctx.save();
  if (color === 'Mono') {
    ctx.globalCompositeOperation = 'color';
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, width, height);
  } else if (COLORS[color]) {
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = .65;
    ctx.fillStyle = COLORS[color];
    ctx.fillRect(0, 0, width, height);
    if (color === 'Fade') {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = .19;
      ctx.fillRect(0, 0, width, height);
    }
  }
  if (grain) {
    const texture = grainTexture(step % 6);
    const pattern = ctx.createPattern(texture, 'repeat');
    const scale = Math.max(.1, 2 * width / outputWidth);
    pattern.setTransform(new DOMMatrix().scale(scale));
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = .55 * grain / 100;
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();
}
