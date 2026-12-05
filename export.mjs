import { durationOf, EXPORT_FPS as FPS, RATIOS, render } from './renderer.mjs?v=20261206-01';

export function exportMovie(project, signal, onProgress) {
  return encodeMovie(RATIOS[project.ratio], durationOf(project),
    (ctx, time) => render(ctx, project, { time }), signal, onProgress);
}

export async function encodeMovie([width, height], duration, draw, signal, onProgress) {
  const { BufferTarget, CanvasSource, Mp4OutputFormat, Output, canEncodeVideo } =
    await import('./vendor/mediabunny.min.mjs');
  signal.throwIfAborted();
  if (!(await canEncodeVideo('avc', { width, height }))) {
    throw new Error('H.264 encoding is unavailable at this size. Try a browser with WebCodecs H.264 encoding.');
  }
  signal.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  const source = new CanvasSource(canvas, { codec: 'avc', bitrate: 9_000_000 });
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  output.addVideoTrack(source, { frameRate: FPS });
  const cancel = () => { void output.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await output.start();
    const frameCount = Math.round(duration * FPS);
    for (let frame = 0; frame < frameCount; frame += 1) {
      signal.throwIfAborted();
      const drawn = draw(ctx, frame / FPS);
      if (drawn) await drawn;
      signal.throwIfAborted();
      await source.add(frame / FPS, 1 / FPS);
      onProgress((frame + 1) / frameCount);
      if (frame % 4 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    signal.throwIfAborted();
    source.close();
    await output.finalize();
    signal.throwIfAborted();
    return new Blob([output.target.buffer], { type: 'video/mp4' });
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    canvas.width = canvas.height = 1;
  }
}
