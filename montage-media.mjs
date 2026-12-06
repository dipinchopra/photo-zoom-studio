import { decodePhoto } from './storage.mjs?v=20261206-04';

function waitForMedia(video, event, signal, timeoutMs = 10_000) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const listeners = new AbortController();
    const finish = error => {
      clearTimeout(timeout);
      listeners.abort();
      signal?.removeEventListener('abort', aborted);
      if (error) reject(error);
      else resolve();
    };
    const aborted = () => finish(signal.reason);
    const timeout = setTimeout(() => finish(new Error('Video decoding timed out.')), timeoutMs);
    const options = { once: true, signal: listeners.signal };
    video.addEventListener(event, () => finish(), options);
    video.addEventListener('error', () => finish(new Error('This video could not be decoded.')), options);
    signal?.addEventListener('abort', aborted, { once: true });
  });
}

function scaledCanvas(source, width, height, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function thumbnail(source, width, height) {
  return scaledCanvas(source, width, height, 144 / Math.max(width, height)).toDataURL('image/jpeg', .8);
}

export async function loadMontageMedia(blob) {
  if (blob.type.startsWith('image/') ||
      (!blob.type.startsWith('video/') && /\.(avif|bmp|gif|heic|heif|jpe?g|png|webp)$/i.test(blob.name))) {
    const { url, image } = await decodePhoto({ blob });
    const { naturalWidth, naturalHeight } = image;
    try {
      // Full-resolution camera photos can exhaust canvas memory in a 20-item mobile montage.
      const scale = Math.min(1, 2560 / Math.max(naturalWidth, naturalHeight),
        Math.sqrt(4_000_000 / (naturalWidth * naturalHeight)));
      const source = scale < 1 ? scaledCanvas(image, naturalWidth, naturalHeight, scale) : image;
      const width = source.naturalWidth ?? source.width;
      const height = source.naturalHeight ?? source.height;
      const poster = thumbnail(source, width, height);
      if (source !== image) URL.revokeObjectURL(url);
      return { url: source === image ? url : null, source, width, height, poster };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  try {
    const loaded = waitForMedia(video, 'loadedmetadata');
    video.src = url;
    await loaded;
    if (!(Number.isFinite(video.duration) && video.duration > 0 && video.videoWidth)) {
      throw new Error('The video needs a finite duration and a video track.');
    }
    const { videoWidth: width, videoHeight: height } = video;
    let poster;
    try {
      // Safari may honor metadata preload without decoding a displayable frame.
      await seekMontageVideo(video, Math.min(.001, video.duration / 2), undefined, 1200);
      poster = thumbnail(video, width, height);
    } catch {
      // A slow thumbnail must not discard an otherwise valid clip.
    }
    return { url, source: video, poster, width, height, duration: video.duration };
  } catch (error) {
    releaseMontageMedia({ url, source: video, duration: 0 });
    throw error;
  }
}

export function releaseMontageMedia(asset) {
  if (asset.duration !== undefined) {
    asset.source.removeAttribute('src');
    asset.source.load();
  }
  if (asset.url) URL.revokeObjectURL(asset.url);
  else asset.source.width = asset.source.height = 1;
}

export async function seekMontageVideo(video, time, signal, timeoutMs) {
  if (video.readyState < 2) {
    // Force a real seek when only metadata is available, including at time zero.
    time = Math.max(time, Math.min(.001, video.duration / 2));
  }
  if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - time) < .0000001) return;
  const ready = waitForMedia(video, 'seeked', signal, timeoutMs);
  // If a thumbnail seek is still running, wait for it rather than restarting it.
  if (!video.seeking || video.currentTime !== time) video.currentTime = time;
  await ready;
}
