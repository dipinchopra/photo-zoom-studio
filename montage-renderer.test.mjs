import assert from 'node:assert/strict';
import { gestureCrop, montageDuration, montageFrame, photoCrop, videoSampleTime } from './montage-renderer.mjs';

const photo = { crop: { x: .5, y: .5, zoom: 1 }, asset: {} };
const video = { duration: .7, trimStart: .2, trimEnd: .95, asset: { duration: 1 } };
const project = { items: [photo, video, photo], fps: 8, duration: .3 };

assert.equal(montageDuration(project), 1.3);
assert.equal(montageFrame(project, .3).item, video);
assert.equal(montageFrame(project, 1).item, photo);
assert.equal(montageFrame(project, 1.3), undefined);

for (const time of [.3, 10 / 30, 11 / 30, 12 / 30]) {
  assert.equal(montageFrame(project, time).sampled, 0);
}
const next = montageFrame(project, 13 / 30);
assert.equal(next.sampled, .125);
assert.equal(videoSampleTime(video, next.sampled, .5), .2625);
assert.equal(videoSampleTime(video, next.sampled, 2), .45);
assert.equal(montageFrame(project, .425).sampled, .125);
assert.equal(videoSampleTime(video, 3, 1), videoSampleTime(video, 3, 2));
assert.ok(videoSampleTime(video, 3, 2) < video.trimEnd);

const frameA = montageFrame(project, .13);
const frameB = montageFrame(project, .24);
const frameC = montageFrame(project, .25);
for (const effect of ['Zoom In', 'Zoom Out', 'Pan', 'Film Jitter']) {
  assert.deepEqual(photoCrop(photo.crop, effect, frameA), photoCrop(photo.crop, effect, frameB));
  assert.notDeepEqual(photoCrop(photo.crop, effect, frameA), photoCrop(photo.crop, effect, frameC));
}
console.log('Mixed segments, hard-cut boundaries, timestamp sampling, source speed, trim holds and photo motion passed.');

const square = { item: { asset: { width: 100, height: 100 } }, sampled: 0, step: 0, duration: 1 };
const center = { x: .5, y: .5 };
const zoomed = gestureCrop(square, 'Still', 1, photo.crop, center, center, 2);
assert.deepEqual(zoomed, { x: .5, y: .5, zoom: 2 });
assert.deepEqual(gestureCrop(square, 'Still', 1, zoomed, center, { x: .75, y: .25 }, 1),
  { x: .375, y: .625, zoom: 2 });
assert.deepEqual(gestureCrop(square, 'Still', 1, zoomed, center, { x: 2, y: -1 }, 10),
  { x: .125, y: .875, zoom: 4 });
