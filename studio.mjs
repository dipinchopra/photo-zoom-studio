import { createMontage } from './montage.mjs?v=20261206-05';
import { RATIOS, clamp, clampNest, cropGeometry, defaultCrop, defaultNest, durationOf, getNest, paintCrop, pairKey, parentIndex, render, timeline, timeForPhoto, transitionCount } from './renderer.mjs?v=20261206-04';
import { decodePhoto, loadProject, releasePhoto, saveProject } from './storage.mjs?v=20261206-04';

const $ = id => document.getElementById(id);
const canvas = $('canvas');
const ctx = canvas.getContext('2d', { alpha: false });
const frame = $('frame');
const stage = $('stage');
const inset = $('inset');
const workspace = $('workspace');
const fullscreen = $('fullscreen');
let expandedPreview = false;
const appearance = $('appearance');
const appearanceKey = 'photo-zoom-appearance';
function applyAppearance(ios) {
  document.documentElement.dataset.appearance = ios ? 'ios' : 'default';
  appearance.setAttribute('aria-pressed', ios);
}
try {
  applyAppearance(localStorage.getItem(appearanceKey) === 'ios');
} catch {
  applyAppearance(false);
}
appearance.onclick = () => {
  const ios = appearance.getAttribute('aria-pressed') !== 'true';
  applyAppearance(ios);
  try {
    localStorage.setItem(appearanceKey, ios ? 'ios' : 'default');
  } catch {
    // The toggle still works for the current session.
  }
};
let project = { schemaVersion: 2, photos: [], nests: {}, ratio: '9:16', direction: 'out', speed: 1.2, easing: 'continuous', motion: 'smooth', loop: false };
let mode = 'motion';
let sheetOpen = false;
let selected = 0;
let position = 0;
let animation = null;
let gesture = null;
let draggedPhoto = null;
let exportController = null;
let saveTimer;
let noticeTimer;
let assetTask = false;
let storageWarning = false;
let previewCache = new WeakMap();

const formatTime = seconds => '0:' + seconds.toFixed(2).padStart(5, '0');
const isSample = () => project.photos.length > 0 && project.photos.every(photo => photo.source);
const activePhoto = () => project.photos[selected];
const activePair = () => project.loop && selected === 0 ? project.photos.length - 1 : Math.max(0, selected - 1);
const ensureNest = index => {
  const key = pairKey(project.photos[index], project.photos[parentIndex(project, index)]);
  return project.nests[key] ??= defaultNest();
};

function notice(message) {
  const el = $('notice');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { el.hidden = true; }, 4300);
}

function persist() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const snapshot = {
    ...project,
    nests: structuredClone(project.nests),
    photos: project.photos.map(({ image, url, crop, ...photo }) => ({ ...photo, crop: { ...crop } })),
  };
  saveProject(snapshot).catch(() => {
    if (storageWarning) return;
    storageWarning = true;
    notice('This browser could not save the project. Keep this tab open while editing.');
  });
}

function changed() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 250);
}
window.addEventListener('pagehide', () => { if (saveTimer) persist(); });

function preview() {
  if (!project.photos.length) return;
  const crop = mode === 'crop';
  const placement = mode === 'placement' && project.photos.length > 1;
  const opts = crop ? { scene: selected, cropOnly: true } : placement ? {
    scene: parentIndex(project, activePair()), showClosingInset: project.loop && activePair() === project.photos.length - 1,
  } :
    { time: position, previewPhoto };
  render(ctx, project, opts);
  if (animation !== null) return;
  inset.hidden = !placement;
  if (placement) {
    const nest = getNest(project, activePair());
    Object.assign(inset.style, { width: nest.size * 100 + '%', height: nest.size * 100 + '%',
      left: (nest.x - nest.size / 2) * 100 + '%', top: (nest.y - nest.size / 2) * 100 + '%' });
  }

}

function previewPhoto(photo) {
  if (!previewCache.has(photo)) {
    const proxy = document.createElement('canvas');
    proxy.width = canvas.width;
    proxy.height = canvas.height;
    const proxyContext = proxy.getContext('2d');
    proxyContext.imageSmoothingQuality = 'medium';
    const [width, height] = RATIOS[project.ratio];
    paintCrop(proxyContext, photo, width / height);
    previewCache.set(photo, proxy);
  }
  return previewCache.get(photo);
}

function fitFrame() {
  if (frame.hidden || $('zoomStudio').hidden) return;
  const [width, height] = RATIOS[project.ratio];
  const scale = Math.min((stage.clientWidth - 24) / width, (stage.clientHeight - 24) / height);
  const displayWidth = Math.max(1, width * scale);
  const displayHeight = Math.max(1, height * scale);
  const density = Math.min(devicePixelRatio || 1, 2, 840 / Math.max(displayWidth, displayHeight));
  frame.style.width = displayWidth + 'px';
  frame.style.height = displayHeight + 'px';
  const pixelWidth = Math.max(1, Math.round(displayWidth * density));
  const pixelHeight = Math.max(1, Math.round(displayHeight * density));
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    previewCache = new WeakMap();
  }
  preview();
}

function updateTransport() {
  const total = durationOf(project);
  const editablePreview = total > 0 && mode === 'motion' && animation === null && !expandedPreview;
  canvas.tabIndex = editablePreview ? 0 : -1;
  if (editablePreview) canvas.setAttribute('role', 'button');
  else canvas.removeAttribute('role');
  canvas.setAttribute('aria-label', editablePreview ? 'Edit inset at the current preview position' : 'Nested photo zoom preview');
  $('seek').max = total;
  $('seek').value = position;
  $('seek').disabled = !total;
  $('clock').value = formatTime(position);
  $('total').value = formatTime(total);
  $('play').disabled = !total;
  fullscreen.disabled = !total;
  $('play').textContent = animation === null ? '▶' : '⏸';
  $('play').setAttribute('aria-label', animation === null ? 'Play' : 'Pause');
}

function updatePlayhead() {
  $('seek').value = position;
  $('clock').value = formatTime(position);
}

function stop() {
  if (animation !== null) cancelAnimationFrame(animation);
  animation = null;
  updateTransport();
}

function renderStrip() {
  const strip = $('photos');
  strip.replaceChildren();
  project.photos.forEach((photo, index) => {
    const tile = document.createElement('div');
    tile.className = 'photo-tile';
    const button = document.createElement('button');
    button.className = 'photo' + (index === selected ? ' selected' : '');
    button.draggable = true;
    button.dataset.index = index;
    button.title = photo.name;
    button.setAttribute('aria-label', photo.name + ', photo ' + (index + 1));
    button.setAttribute('aria-pressed', index === selected);
    const thumb = document.createElement('img');
    thumb.src = photo.url;
    thumb.alt = '';
    thumb.draggable = false;
    const remove = document.createElement('button');
    remove.className = 'remove-photo';
    remove.setAttribute('aria-label', 'Remove ' + photo.name);
    remove.title = 'Remove photo';
    remove.textContent = '×';
    remove.hidden = index !== selected;
    button.append(thumb);
    tile.append(button, remove);
    strip.append(tile);
  });
}

function syncPhotoStrip() {
  const showPair = mode === 'placement' && project.photos.length > 1;
  const pair = activePair();
  for (const [index, tile] of Array.from($('photos').children).entries()) {
    const thumbnail = tile.querySelector('.photo');
    const active = index === selected;
    thumbnail.classList.toggle('selected', active);
    thumbnail.classList.toggle('paired', showPair && (index === pair || index === parentIndex(project, pair)));
    thumbnail.setAttribute('aria-pressed', active);
    tile.querySelector('.remove-photo').hidden = !active;
  }
}

function updateSettings() {
  for (const button of document.querySelectorAll('button[data-direction], button[data-mode]')) {
    const { direction, mode: buttonMode } = button.dataset;
    button.setAttribute('aria-pressed', direction === project.direction || (buttonMode === mode && sheetOpen));
  }
  for (const panel of ['motion', 'placement', 'crop']) $(panel).hidden = panel !== mode;
  frame.dataset.mode = mode;
  $('sheetTitle').textContent = { motion: 'Motion', placement: 'Placement', crop: 'Crop' }[mode];
  $('ratio').value = project.ratio;
  for (const button of document.querySelectorAll('[data-motion]')) {
    button.setAttribute('aria-pressed', button.dataset.motion === project.motion);
  }
  $('loop').checked = project.loop;
  $('duration').value = project.speed;
  $('durationValue').value = project.speed.toFixed(1) + ' s';
  $('export').disabled = project.photos.length < 2 || assetTask;
  $('upload').hidden = project.photos.length >= 10;
  $('upload').disabled = assetTask;
  for (const button of document.querySelectorAll('.remove-photo')) button.disabled = assetTask;
  $('zoom').disabled = $('resetCrop').disabled = !activePhoto();
  $('zoom').value = activePhoto()?.crop.zoom ?? 1;
  $('zoomValue').value = Number($('zoom').value).toFixed(2) + '×';
  const pair = activePair();
  const hasPair = project.photos.length > 1;
  const nest = hasPair ? getNest(project, pair) : defaultNest();
  $('placementEmpty').hidden = hasPair;
  $('size').value = nest.size;
  $('sizeValue').value = Math.round(nest.size * 100) + '%';
  for (const [id, key] of [['posX', 'x'], ['posY', 'y']]) {
    const slider = $(id);
    slider.min = nest.size / 2;
    slider.max = 1 - nest.size / 2;
    slider.value = nest[key];
  }
  for (const id of ['size', 'posX', 'posY', 'center', 'apply']) $(id).disabled = project.photos.length < 2;
}

function refresh({ strip = false, resize = false } = {}) {
  const count = project.photos.length;
  selected = clamp(selected, 0, Math.max(0, count - 1));
  frame.hidden = !count;
  $('empty').hidden = Boolean(count);
  if (strip) renderStrip();
  syncPhotoStrip();
  updateSettings();
  updateTransport();
  if (resize) fitFrame();
  else preview();
}

function setSheet(open) {
  sheetOpen = open;
  $('controls').hidden = !open;
  $('sheetHandle').setAttribute('aria-expanded', open);
  $('sheetHandle').setAttribute('aria-label', open ? 'Collapse editing controls' : 'Expand editing controls');
  updateSettings();
}

function pickMode(value) {
  stop();
  mode = value;
  $('controls').scrollTop = 0;
  refresh();
}

function resetSequence() {
  stop();
  position = 0;
  $('controls').scrollTop = 0;
  refresh({ strip: true, resize: true });
  changed();
}

async function updateAssets(action) {
  if (assetTask) return;
  assetTask = true;
  updateSettings();
  try {
    await action();
  } finally {
    assetTask = false;
    updateSettings();
  }
}

function addPhotos(files) {
  return updateAssets(async () => {
    const replaceSample = isSample();
    const capacity = replaceSample ? 10 : 10 - project.photos.length;
    if (capacity === 0) return notice('This project already has 10 photos.');
    const candidates = Array.from(files).slice(0, capacity);
    const results = await Promise.allSettled(candidates.map(blob => decodePhoto({
      id: crypto.randomUUID(), name: blob.name, crop: defaultCrop(), blob,
    })));
    const photos = results.filter(result => result.status === 'fulfilled').map(result => result.value);
    if (photos.length) {
      if (replaceSample) {
        project.photos.forEach(releasePhoto);
        project.photos = [];
        project.nests = {};
      }
      selected = project.photos.length;
      project.photos.push(...photos);
      mode = 'motion';
      resetSequence();
    }
    const failed = candidates.length - photos.length;
    if (failed) notice(failed + (failed === 1 ? ' photo could' : ' photos could') + ' not be opened.');
    else if (files.length > capacity) notice('Only the first ' + capacity + ' photos fit in this project.');
  });
}

function movePhoto(from, to) {
  if (from === to || !project.photos[from] || !project.photos[to] || assetTask) return;
  const [photo] = project.photos.splice(from, 1);
  project.photos.splice(to, 0, photo);
  selected = to;
  resetSequence();
}

const ratioPicker = $('ratio');
ratioPicker.replaceChildren(...Object.keys(RATIOS).map(ratio => new Option(ratio, ratio)));
ratioPicker.onchange = () => {
  project.ratio = ratioPicker.value;
  previewCache = new WeakMap();
  const [width, height] = RATIOS[project.ratio];
  for (const photo of project.photos) {
    const { x, y } = cropGeometry(photo, width / height);
    Object.assign(photo.crop, { x, y });
  }
  refresh({ resize: true });
  changed();
};
document.querySelectorAll('.tabs button').forEach(button => {
  button.onclick = () => {
    const next = button.dataset.mode;
    const open = mode !== next || !sheetOpen;
    pickMode(next);
    setSheet(open);
  };
});
const sheetHandle = $('sheetHandle');
let sheetGesture = null;
let sheetSwipeTime = -Infinity;
sheetHandle.onpointerdown = event => {
  if (event.button !== 0 || sheetGesture) return;
  sheetGesture = { id: event.pointerId, y: event.clientY };
  sheetHandle.setPointerCapture(event.pointerId);
};
sheetHandle.onpointerup = event => {
  if (event.pointerId !== sheetGesture?.id) return;
  const distance = event.clientY - sheetGesture.y;
  sheetGesture = null;
  if (Math.abs(distance) < 20) return;
  sheetSwipeTime = performance.now();
  setSheet(distance < 0);
};
sheetHandle.onlostpointercapture = () => { sheetGesture = null; };
sheetHandle.onclick = event => {
  if (event.detail && performance.now() - sheetSwipeTime < 400) return;
  setSheet(!sheetOpen);
};
document.querySelectorAll('[data-direction]').forEach(button => {
  button.onclick = () => {
    if (project.direction === button.dataset.direction) return;
    project.direction = button.dataset.direction;
    stop();
    position = 0;
    refresh();
    changed();
  };
});
$('duration').oninput = event => {
  stop();
  project.speed = Number(event.target.value);
  position = Math.min(position, durationOf(project));
  refresh();
  changed();
};
document.querySelectorAll('[data-motion]').forEach(button => {
  button.onclick = () => {
    project.motion = button.dataset.motion;
    refresh();
    changed();
  };
});
$('loop').onchange = event => {
  stop();
  project.loop = event.target.checked;
  position = 0;
  selected = project.direction === 'in' ? Math.max(0, project.photos.length - 1) : 0;
  refresh();
  changed();
};
$('size').oninput = event => editNest({ size: Number(event.target.value) });
$('posX').oninput = event => editNest({ x: Number(event.target.value) });
$('posY').oninput = event => editNest({ y: Number(event.target.value) });
$('center').onclick = () => editNest({ x: .5, y: .5 });
$('apply').onclick = () => {
  const { size } = getNest(project, activePair());
  for (let index = 0; index < transitionCount(project); index += 1) {
    clampNest(Object.assign(ensureNest(index), { size }));
  }
  refresh();
  changed();
};
function editNest(updates) {
  clampNest(Object.assign(ensureNest(activePair()), updates));
  updateSettings();
  preview();
  changed();
}
function editCrop(updates) {
  const photo = activePhoto();
  Object.assign(photo.crop, updates);
  const [width, height] = RATIOS[project.ratio];
  const { x, y } = cropGeometry(photo, width / height);
  Object.assign(photo.crop, { x, y });
  previewCache.delete(photo);
  updateSettings();
  preview();
  changed();
}
$('zoom').oninput = event => editCrop({ zoom: Number(event.target.value) });
$('resetCrop').onclick = () => editCrop(defaultCrop());

function openPausedInset() {
  if (expandedPreview || mode !== 'motion' || animation !== null || project.photos.length < 2) return;
  const scene = timeline(project, position).index;
  selected = project.loop ? scene : Math.max(1, scene);
  pickMode('placement');
  setSheet(true);
}

canvas.onclick = openPausedInset;
canvas.onkeydown = event => {
  if (canvas.tabIndex !== 0 || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  openPausedInset();
};

frame.onpointerdown = event => {
  if (event.button !== 0 || gesture || (mode !== 'placement' && mode !== 'crop')) return;
  if (mode === 'placement' && !inset.contains(event.target)) return;
  const rect = frame.getBoundingClientRect();
  const kind = mode === 'crop' ? 'crop' : event.target === inset ? 'move' : 'resize';
  const model = kind === 'crop' ? activePhoto().crop : getNest(project, activePair());
  gesture = { kind, rect, id: event.pointerId, startX: event.clientX, startY: event.clientY, ...model };
  frame.setPointerCapture(event.pointerId);
  event.preventDefault();
};
frame.onpointermove = event => {
  if (!gesture || gesture.id !== event.pointerId) return;
  const { rect, startX, startY, x, y, size, kind } = gesture;
  const dx = (event.clientX - startX) / rect.width;
  const dy = (event.clientY - startY) / rect.height;
  if (kind === 'move') editNest({ x: x + dx, y: y + dy });
  else if (kind === 'resize') editNest({ x, y, size: clamp(size + dx + dy, .12, .6) });
  else {
    const geometry = cropGeometry(activePhoto(), rect.width / rect.height);
    editCrop({ x: x - dx * geometry.fractionX, y: y - dy * geometry.fractionY });
  }
};
frame.onlostpointercapture = () => { gesture = null; };
frame.addEventListener('wheel', event => {
  if (mode !== 'crop' || !activePhoto()) return;
  event.preventDefault();
  editCrop({ zoom: clamp(activePhoto().crop.zoom * Math.exp(-event.deltaY * .002), 1, 4) });
}, { passive: false });

$('photos').onclick = event => {
  const remove = event.target.closest('.remove-photo');
  if (remove) {
    removeSelectedPhoto();
    return;
  }
  const button = event.target.closest('.photo');
  if (!button) return;
  const index = Number(button.dataset.index);
  stop();
  selected = index;
  if (mode === 'motion') {
    position = clamp(timeForPhoto(project, index), 0, durationOf(project));
  }
  refresh();
};
$('photos').ondragstart = event => {
  const button = event.target.closest('.photo');
  if (!button || assetTask) return event.preventDefault();
  draggedPhoto = Number(button.dataset.index);
  event.dataTransfer.setData('text/plain', button.title);
  event.dataTransfer.effectAllowed = 'move';
};
$('photos').ondragover = event => {
  const target = event.target.closest('.photo');
  if (draggedPhoto === null || !target) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  target.classList.add('drag-over');
};
$('photos').ondragleave = event => event.target.closest('.photo')?.classList.remove('drag-over');
$('photos').ondragend = () => {
  draggedPhoto = null;
  document.querySelectorAll('.drag-over').forEach(button => button.classList.remove('drag-over'));
};
$('photos').ondrop = event => {
  const target = event.target.closest('.photo');
  if (draggedPhoto === null || !target) return;
  event.preventDefault();
  movePhoto(draggedPhoto, Number(target.dataset.index));
  draggedPhoto = null;
};
const filePicker = $('files');
let receiveFiles = addPhotos;
function chooseFiles({ accept, multiple, directory = false }, receive) {
  receiveFiles = receive;
  filePicker.accept = accept;
  filePicker.multiple = multiple;
  filePicker.toggleAttribute('webkitdirectory', directory);
  filePicker.value = '';
  filePicker.click();
}
$('upload').onclick = () => chooseFiles({ accept: 'image/*', multiple: true }, addPhotos);
filePicker.onchange = () => {
  const files = Array.from(filePicker.files);
  filePicker.value = '';
  if (files.length) void receiveFiles(files);
};
function removeSelectedPhoto() {
  if (!activePhoto() || assetTask) return;
  const [removed] = project.photos.splice(selected, 1);
  releasePhoto(removed);
  for (const key of Object.keys(project.nests)) {
    if (JSON.parse(key).includes(removed.id)) delete project.nests[key];
  }
  resetSequence();
  const next = $('photos').querySelector('.photo.selected') ?? $('upload');
  next.focus({ preventScroll: true });
}
stage.ondragover = event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  stage.classList.add('dragging');
};
stage.ondragleave = event => {
  if (!stage.contains(event.relatedTarget)) stage.classList.remove('dragging');
};
stage.ondrop = event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  stage.classList.remove('dragging');
  void addPhotos(Array.from(event.dataTransfer.files));
};

$('play').onclick = () => {
  if (animation !== null) return stop();
  if (mode !== 'motion') pickMode('motion');
  const total = durationOf(project);
  if (position >= total) position = 0;
  for (const photo of project.photos) previewPhoto(photo);
  let origin = performance.now() - position * 1000;
  let lastPlayhead = -Infinity;
  function tick(now) {
    const elapsed = (now - origin) / 1000;
    if (project.loop && elapsed >= total) {
      origin += Math.floor(elapsed / total) * total * 1000;
    }
    position = clamp((now - origin) / 1000, 0, total);
    animation = position < total ? requestAnimationFrame(tick) : null;
    if (animation === null) updateTransport();
    else if (now - lastPlayhead > 60) {
      updatePlayhead();
      lastPlayhead = now;
    }
    preview();
  }
  animation = requestAnimationFrame(tick);
  updateTransport();
};
$('seek').oninput = event => {
  const time = Number(event.target.value);
  stop();
  mode = 'motion';
  position = time;
  refresh();
};

function setExpandedPreview(expanded) {
  expandedPreview = expanded;
  workspace.classList.toggle('expanded-preview', expanded);
  document.querySelector('.topbar').inert = expanded;
  document.querySelector('.inspector').inert = expanded;
  const label = expanded ? 'Exit full-screen preview' : 'Full-screen preview';
  fullscreen.setAttribute('aria-label', label);
  fullscreen.title = label;
  fullscreen.querySelector('.expand-icon').toggleAttribute('hidden', expanded);
  fullscreen.querySelector('.collapse-icon').toggleAttribute('hidden', !expanded);
  refresh({ resize: true });
}

fullscreen.onclick = async () => {
  if (expandedPreview) {
    if (document.fullscreenElement === workspace) {
      await document.exitFullscreen();
    } else {
      setExpandedPreview(false);
    }
    return;
  }
  if (mode !== 'motion') pickMode('motion');
  setExpandedPreview(true);
  try {
    await workspace.requestFullscreen?.();
    if (!expandedPreview && document.fullscreenElement === workspace) await document.exitFullscreen();
  } catch {
    // The expanded viewport remains available on browsers without element fullscreen.
  }
};
document.addEventListener('fullscreenchange', () => {
  if (expandedPreview && document.fullscreenElement !== workspace) setExpandedPreview(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && expandedPreview && !document.fullscreenElement) setExpandedPreview(false);
});

const dialog = $('exportDialog');
let exportJob;
const saveExport = $('saveExport');
dialog.addEventListener('close', () => {
  if (saveExport.hasAttribute('href')) {
    const url = saveExport.href;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    saveExport.removeAttribute('href');
  }
  saveExport.hidden = true;
});
function showExport({ size, duration, filename, note = '', renderMovie, saveWithTap = false }) {
  const [width, height] = size;
  exportJob = { filename, renderMovie, saveWithTap };
  $('startExport').hidden = false;
  $('startExport').textContent = saveWithTap ? 'Create MP4' : 'Download MP4';
  $('exportDetails').textContent = width + ' × ' + height + ' · 30 fps · ' + duration.toFixed(2) + ' s · Silent';
  $('exportNote').textContent = note;
  $('exportNote').hidden = !note;
  $('renderProgress').hidden = $('exportStatus').hidden = true;
  dialog.showModal();
}
$('export').onclick = () => {
  stop();
  showExport({
    size: RATIOS[project.ratio], duration: durationOf(project),
    filename: 'photo-zoom-' + project.ratio.replace(':', 'x') + '.mp4',
    async renderMovie(signal, progress) {
      const { exportMovie } = await import('./export.mjs?v=20261206-04');
      return exportMovie(project, signal, progress);
    },
  });
};
const montage = createMontage({ notice, showExport, chooseFiles });
function switchTool(hasMontage) {
  if (hasMontage === $('zoomStudio').hidden) return;
  if (hasMontage) stop();
  $('chooseZoom').setAttribute('aria-pressed', !hasMontage);
  $('chooseMontage').setAttribute('aria-pressed', hasMontage);
  $('zoomStudio').hidden = $('export').hidden = $('ratio').parentElement.hidden = hasMontage;
  $('montageStudio').hidden = $('montageExport').hidden = !hasMontage;
  montage.setActive(hasMontage);
  if (!hasMontage) fitFrame();
}
$('chooseZoom').onclick = () => switchTool(false);
$('chooseMontage').onclick = () => switchTool(true);
if (new URLSearchParams(location.search).get('tool') === 'montage') switchTool(true);
$('cancelExport').onclick = () => exportController ? exportController.abort() : dialog.close();
dialog.addEventListener('cancel', event => {
  if (!exportController) return;
  event.preventDefault();
  exportController.abort();
});
$('startExport').onclick = async () => {
  if (exportController) return;
  exportController = new AbortController();
  const { signal } = exportController;
  $('startExport').disabled = true;
  $('cancelExport').textContent = 'Cancel export';
  $('exportStatus').hidden = true;
  $('renderProgress').hidden = false;
  $('progress').removeAttribute('value');
  $('progressLabel').textContent = 'Preparing video…';
  try {
    const { filename, renderMovie, saveWithTap } = exportJob;
    const movie = await renderMovie(signal, fraction => {
      $('progress').value = fraction;
      $('progressLabel').textContent = fraction === 1 ? 'Finishing video…' : 'Rendering… ' + Math.floor(fraction * 100) + '%';
    });
    if (saveWithTap) {
      saveExport.href = URL.createObjectURL(movie);
      saveExport.download = filename;
      saveExport.hidden = false;
      $('startExport').hidden = true;
      $('exportStatus').textContent = 'Your video is ready.';
      $('exportStatus').hidden = false;
      saveExport.focus();
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(movie);
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    dialog.close();
    notice('MP4 ready. Check your browser downloads.');
  } catch (error) {
    $('exportStatus').hidden = false;
    $('exportStatus').textContent = signal.aborted ? 'Export canceled.' : 'Export failed. ' + error.message;
  } finally {
    exportController = null;
    $('renderProgress').hidden = true;
    $('startExport').disabled = false;
    $('cancelExport').textContent = 'Close';
  }
};

new ResizeObserver(fitFrame).observe(stage);

async function initialize() {
  assetTask = true;
  refresh({ strip: true });
  try {
    const saved = await loadProject();
    if (saved?.schemaVersion === 1 || saved?.schemaVersion === 2) {
      const results = await Promise.allSettled(saved.photos.map(decodePhoto));
      project = { schemaVersion: 2, ratio: saved.ratio, direction: saved.direction, speed: saved.speed, nests: saved.nests,
        easing: 'continuous', motion: saved.motion ?? 'smooth', loop: saved.loop === true,
        photos: results.filter(result => result.status === 'fulfilled').map(result => result.value) };
      if (results.some(result => result.status === 'rejected')) notice('Some saved photos could not be opened. Add them again to restore the sequence.');
      refresh({ strip: true, resize: true });
      return;
    }
  } catch {
    // The studio remains usable if browser storage is blocked.
  } finally {
    assetTask = false;
    updateSettings();
  }
}
void initialize();
