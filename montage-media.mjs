import { decodePhoto } from './storage.mjs?v=20261206-01';

function waitForMedia(video, event, signal) {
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
    const timeout = setTimeout(() => finish(new Error('Video decoding timed out.')), 10_000);
    const options = { once: true, signal: listeners.signal };
    video.addEventListener(event, () => finish(), options);
    video.addEventListener('error', () => finish(new Error('This video could not be decoded.')), options);
    signal?.addEventListener('abort', aborted, { once: true });
  });
}

export async function loadMontageMedia(blob) {
  if (blob.type.startsWith('image/')) {
    const { url, image } = await decodePhoto({ blob });
    return { url, source: image, width: image.naturalWidth, height: image.naturalHeight };
  }
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    const loaded = waitForMedia(video, 'loadeddata');
    video.src = url;
    await loaded;
    if (!(Number.isFinite(video.duration) && video.duration > 0 && video.videoWidth)) {
      throw new Error('The video needs a finite duration and a video track.');
    }
    const poster = document.createElement('canvas');
    const scale = 144 / Math.max(video.videoWidth, video.videoHeight);
    poster.width = Math.max(1, Math.round(video.videoWidth * scale));
    poster.height = Math.max(1, Math.round(video.videoHeight * scale));
    poster.getContext('2d').drawImage(video, 0, 0, poster.width, poster.height);
    return { url, source: video, poster: poster.toDataURL('image/jpeg', .8),
      width: video.videoWidth, height: video.videoHeight, duration: video.duration };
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
  URL.revokeObjectURL(asset.url);
}

export async function seekMontageVideo(video, time, signal) {
  if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - time) < .0000001) return;
  const ready = waitForMedia(video, 'seeked', signal);
  video.currentTime = time;
  await ready;
}
