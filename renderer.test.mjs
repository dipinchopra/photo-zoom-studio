import assert from 'node:assert/strict';
import { timeline, durationOf, pairKey, HOLD, EXPORT_FPS, timeForPhoto, render, defaultCrop } from './renderer.mjs';
const photos = Array.from({length:4}, (_,i) => ({ id:i }));
const settings = [{x:.12,y:.88,size:.24},{x:.91,y:.09,size:.18},{x:.30,y:.70,size:.60}];
const nests = Object.fromEntries(settings.map((nest,i) => [pairKey(photos[i],photos[i+1]),nest]));
const plan = {photos,nests,speed:1.2,direction:'out',easing:'continuous'};
const total = durationOf(plan);
function globalView(time) {
  const view = timeline(plan,time);
  let width = 1/view.size;
  let x = (.5-view.x)*width;
  let y = (.5-view.y)*width;
  for(let n=view.index;n<photos.length-1;n++) {
    const nest = settings[n];
    x = nest.x+(x-.5)*nest.size;
    y = nest.y+(y-.5)*nest.size;
    width *= nest.size;
  }
  return [x,y,width];
}
for (const step of [1,2]) {
  const at = HOLD+step*plan.speed;
  const h = 1e-6;
  const [a,b,c] = [at-h,at,at+h].map(globalView);
  for(let axis=0;axis<3;axis++) assert.ok(Math.abs((b[axis]-a[axis])/h-(c[axis]-b[axis])/h)<1e-4,
    'Mismatch across diagonal join ' + step + ', axis ' + axis);
}
for (let i=0;i<=300;i++) {
  const t=total*i/300;
  const view=timeline(plan,t);
  assert.ok(view.x<=1e-12 && view.y<=1e-12 && view.x+view.size>=1-1e-12 && view.y+view.size>=1-1e-12);
  assert.deepEqual(timeline({...plan,direction:'in'},t),timeline(plan,total-t));
}
const stepped = { ...plan, motion: 'stepped' };
assert.equal(durationOf(stepped), total);
for (let frame = 0; frame < 90; frame += 1) {
  const step = Math.floor(frame / 3);
  const time = HOLD + frame / 30;
  assert.deepEqual(timeline(stepped, time), timeline(stepped, HOLD + step / 10));
  assert.deepEqual(timeline({ ...stepped, direction: 'in' }, total - time), timeline(stepped, time));
}
assert.notDeepEqual(timeline(stepped, HOLD + .1), timeline(stepped, HOLD + .2));
assert.deepEqual(timeline(stepped, total - HOLD), timeline(plan, total));
const renderPhotos = photos.map(photo => ({ ...photo, crop: defaultCrop(), image: { width: 1080, height: 1920 } }));
function drawnPhotos(project, options) {
  const images = [];
  const ctx = {
    canvas: { width: 1080, height: 1920 },
    clearRect() {},
    drawImage(image) { images.push(project.photos.findIndex(photo => photo.image === image)); },
  };
  render(ctx, project, options);
  return images;
}

for (const direction of ['out', 'in']) {
  for (const motion of ['smooth', 'stepped']) {
    const loop = { ...plan, photos: renderPhotos, ratio: '9:16', loop: true, direction, motion };
    const loopDuration = durationOf(loop);
    const finalFrame = (Math.round(loopDuration * EXPORT_FPS) - 1) / EXPORT_FPS;
    const unlooped = { ...loop, loop: false };
    const opening = timeline(unlooped, 0);
    const closingStart = durationOf(unlooped) - HOLD;
    assert.ok(Math.abs(loopDuration - (closingStart + plan.speed)) < 1e-9);
    assert.deepEqual(timeline(loop, HOLD / 2), timeline(unlooped, HOLD / 2));
    assert.deepEqual(timeline(loop, closingStart), timeline(unlooped, closingStart));
    assert.notDeepEqual(timeline(loop, closingStart + .15), timeline(loop, closingStart));
    for (const time of [0, finalFrame, loopDuration]) {
      assert.deepEqual(timeline(loop, time), opening);
      assert.deepEqual(drawnPhotos(loop, { time }), drawnPhotos(unlooped, { time: 0 }));
    }
    for (const index of [0, 1, 2, 3]) {
      assert.equal(timeForPhoto(loop, index), Math.min(timeForPhoto(unlooped, index), closingStart));
    }
    assert.deepEqual(drawnPhotos(loop, { scene: 0, showClosingInset: true }), [0, 3, 2, 1, 0]);
  }
}

const closing = { ...plan, loop: true, nests: { ...nests, [pairKey(photos[3], photos[0])]: { x: .68, y: .34, size: .25 } } };
const endOfPass = durationOf(plan) - HOLD;
const finalTime = durationOf(closing) - 1 / EXPORT_FPS;
const atClosingPhase = phase => timeline(closing, endOfPass + (finalTime - endOfPass) * phase);
const deltaTime = 1e-6;
const incomingScale = timeline(closing, endOfPass - deltaTime).size;
const outgoingScale = timeline(closing, endOfPass + deltaTime).size * .25;
const incomingVelocity = (1 - incomingScale) / deltaTime;
const outgoingVelocity = (outgoingScale - 1) / deltaTime;
assert.ok(incomingVelocity < -.1);
assert.ok(Math.abs(incomingVelocity - outgoingVelocity) < 1e-4);
assert.equal(atClosingPhase(.25).closingOpacity, 1);
assert.ok(atClosingPhase(.67).closingOpacity > 0 && atClosingPhase(.67).closingOpacity < 1);
assert.equal(atClosingPhase(.92).closingOpacity, 0);
console.log('Diagonal handoffs, stepped motion, uninterrupted loop return and matching endpoints passed.');
