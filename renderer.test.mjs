import assert from 'node:assert/strict';
import { timeline, durationOf, pairKey, HOLD } from './renderer.mjs';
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
    const first = timeline(loop, 0);
    assert.equal(first.index, direction === 'out' ? 0 : photos.length - 1);
    assert.equal(timeline(loop, loopDuration / 2).index, direction === 'out' ? photos.length - 1 : 0);
    assert.deepEqual(timeline(loop, loopDuration - 1 / 30), first);
    assert.deepEqual(timeline(loop, loopDuration), first);
    const outward = timeline(loop, .53);
    const returning = timeline(loop, loopDuration - .53);
    assert.equal(outward.index, returning.index);
    for (const key of ['x', 'y', 'size']) assert.ok(Math.abs(outward[key] - returning[key]) < 1e-9);
  }
}
console.log('Diagonal handoffs, reverse playback, viewport coverage, stepped motion, and loop seams passed.');
