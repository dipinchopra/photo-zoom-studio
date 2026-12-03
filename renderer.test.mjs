import assert from 'node:assert/strict';
import { timeline, durationOf, pairKey, HOLD, timeForPhoto } from './renderer.mjs';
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
for (const direction of ['out', 'in']) {
  for (const motion of ['smooth', 'stepped']) {
    const loop = { ...plan, loop: true, direction, motion };
    const loopDuration = durationOf(loop);
    const orderedIndices = direction === 'out' ? [0, 1, 2, 3] : [3, 2, 1, 0];
    assert.equal(loopDuration, photos.length * plan.speed);
    for (const [step, index] of orderedIndices.entries()) {
      assert.equal(timeForPhoto(loop, index), step * plan.speed);
      assert.deepEqual(timeline(loop, step * plan.speed), { index, x: 0, y: 0, size: 1 });
    }
    assert.deepEqual(timeline(loop, loopDuration), timeline(loop, 0));
    assert.notDeepEqual(timeline(loop, loopDuration - 4 / 30), timeline(loop, 0));
  }
}

const cyclic = { ...plan, loop: true, nests: { ...nests, [pairKey(photos[3], photos[0])]: { x: .68, y: .34, size: .25 } } };
const epsilon = 1e-6;
function viewportInOpeningScene(view) {
  let width = 1 / view.size;
  let x = (.5 - view.x) * width;
  let y = (.5 - view.y) * width;
  if (view.index === 1) {
    const nest = settings[0];
    x = .5 + (x - nest.x) / nest.size;
    y = .5 + (y - nest.y) / nest.size;
    width /= nest.size;
  }
  return [x, y, width];
}
const before = viewportInOpeningScene(timeline(cyclic, durationOf(cyclic) - epsilon));
const after = viewportInOpeningScene(timeline(cyclic, epsilon));
for (const [axis, origin] of [.5, .5, 1].entries()) {
  assert.ok(Math.abs((origin - before[axis]) / epsilon - (after[axis] - origin) / epsilon) < 1e-4);
}
console.log('Diagonal handoffs, reverse playback, stepped motion, and seamless circular playback passed.');
