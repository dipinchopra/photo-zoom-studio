import { loadAudioLibrary, saveAudioLibrary } from './storage.mjs?v=20261206-02';
import { clamp, defaultCrop } from './renderer.mjs?v=20261206-02';
import { MONTAGE_RATIOS, gestureCrop, montageDuration, montageFrame, paintMontage, photoCrop, segmentDuration, videoSampleTime } from './montage-renderer.mjs?v=20261206-02';
import { applyMontageFilters } from './montage-filters.mjs?v=20261206-02';
import { loadMontageMedia, releaseMontageMedia, seekMontageVideo } from './montage-media.mjs?v=20261206-02';

const LIMIT = 20;
const PREVIEW_TRACKS = ['001.mp3', '002.mp3', '004.mp3', '005.mp3', '007.mp3', 'Original audio-5M0DW2.mp3'];
const $ = id => document.getElementById(id);
const formatTime = time => '0:' + time.toFixed(2).padStart(5, '0');
const isVideo = item => item.asset.duration !== undefined;
const button = (label, action, className = 'secondary') => {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  element.onclick = action;
  return element;
};

function newItem(file, asset) {
  return { name: file.name, asset, crop: defaultCrop(), duration: null, trimStart: 0, trimEnd: asset.duration };
}

async function drawFrame(ctx, project, frame, signal, previewOptions) {
  const { item, sampled } = frame;
  const [width, height] = MONTAGE_RATIOS[project.ratio];
  if (isVideo(item)) {
    await seekMontageVideo(item.asset.source, previewOptions?.sourceTime ?? videoSampleTime(item, sampled, project.speed), signal);
  }
  signal?.throwIfAborted();
  if (previewOptions && !previewOptions.isCurrent()) return;
  const crop = isVideo(item) ? item.crop : photoCrop(item.crop, project.photoFX, frame);
  paintMontage(ctx, item.asset.source, item.asset, crop, width / height);
  applyMontageFilters(ctx, project.color, project.grain, frame.step, width);
}

export function createMontage({ notice, showExport, chooseFiles }) {
  const project = { items: [], fps: 8, duration: 1, speed: 1, ratio: '4:3', photoFX: 'Still', color: 'Original', grain: 0 };
  const canvas = $('montageCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const strip = $('montageItems');
  const audio = document.createElement('audio');
  let track = null;
  let audioLibrary = [];
  let libraryChanged = false;
  const settings = $('montageSettings');
  let active = false;
  let position = 0;
  let playback = null;
  let pending = null;
  let lastFrame;
  let revision = 0;
  let sheet = null;
  let selected = null;
  let loading = false;
  let preparingPreview = false;
  let exporting = false;
  let activeTile;
  let inspectingTrimEnd = false;
  let cropInputs;
  const cropPointers = new Map();
  let cropGesture;

  function updateTransport() {
    const total = montageDuration(project);
    $('montageSeek').disabled = $('montagePlay').disabled = loading || !total;
    $('montageSeek').max = total;
    $('montageSeek').value = position;
    $('montageClock').value = formatTime(position);
    $('montageTotal').value = formatTime(total);
    $('montagePlay').textContent = playback ? '⏸' : '▶';
    $('montagePlay').setAttribute('aria-label', playback ? 'Pause montage' : 'Play montage');
  }

  function fit() {
    if (!active || !project.items.length) return;
    const stage = $('montageStage');
    const [width, height] = MONTAGE_RATIOS[project.ratio];
    const scale = Math.max(.001, Math.min((stage.clientWidth - 24) / width, (stage.clientHeight - 24) / height));
    const frame = $('montageFrame');
    frame.style.width = width * scale + 'px';
    frame.style.height = height * scale + 'px';
    const density = Math.min(devicePixelRatio || 1, 2, 960 / (Math.max(width, height) * scale));
    const pixelWidth = Math.max(1, Math.round(width * scale * density));
    const pixelHeight = Math.max(1, Math.round(height * scale * density));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      revision++;
    }
    preview();
  }

  function currentFrame() {
    return montageFrame(project, Math.min(position, montageDuration(project) - .000001));
  }

  function preview() {
    if (!active || exporting || pending || (loading && !preparingPreview)) return;
    const frame = currentFrame();
    if (!frame) return;
    const tile = strip.children[project.items.indexOf(frame.item)];
    if (activeTile !== tile) {
      activeTile?.classList.remove('current');
      tile?.classList.add('current');
      activeTile = tile;
    }
    const step = !isVideo(frame.item) && project.photoFX === 'Still' && !project.grain ? 0 : frame.step;
    if (lastFrame?.item === frame.item && lastFrame.step === step && lastFrame.revision === revision) return;
    const state = { item: frame.item, step, revision };
    const sourceTime = frame.item === selected && inspectingTrimEnd
      ? videoSampleTime(frame.item, Infinity, project.speed) : undefined;
    const isCurrent = () => active && !exporting && revision === state.revision &&
      currentFrame()?.item === frame.item;
    pending = drawFrame(ctx, project, frame, undefined, { sourceTime, isCurrent }).then(() => {
      lastFrame = state;
    }).catch(error => {
      lastFrame = state;
      pause();
      notice(error.message);
    }).finally(() => {
      pending = null;
      preview();
    });
  }

  function pause() {
    if (playback) cancelAnimationFrame(playback.id);
    playback = null;
    audio.pause();
    updateTransport();
  }

  function play() {
    const total = montageDuration(project);
    if (!total) return;
    if (position >= total) position = 0;
    const origin = performance.now() - position * 1000;
    function tick(now) {
      const next = ((now - origin) / 1000) % montageDuration(project);
      const looped = next < position;
      position = next;
      syncAudio(looped);
      updateTransport();
      preview();
      playback.id = requestAnimationFrame(tick);
    }
    playback = { id: requestAnimationFrame(tick) };
    syncAudio(true);
    updateTransport();
  }

  function syncAudio(restart) {
    if (!track || !Number.isFinite(audio.duration)) return;
    if (position >= audio.duration) {
      audio.pause();
      return;
    }
    if (restart || Math.abs(audio.currentTime - position) > .2) audio.currentTime = position;
    if (restart) void audio.play().catch(error => {
      if (error.name !== 'AbortError') notice('The audio preview could not play.');
    });
  }

  audio.onloadedmetadata = () => {
    if (playback) syncAudio(true);
  };
  audio.onerror = () => {
    clearTrack();
    notice('This audio file could not be opened.');
  };

  function clearTrack() {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (track?.file) URL.revokeObjectURL(track.url);
    track = null;
    toolbar();
    if (sheet === 'Audio') renderSettings();
  }

  function setTrack(next) {
    clearTrack();
    track = next;
    audio.src = track.url;
    toolbar();
    if (sheet === 'Audio') renderSettings();
  }

  function selectTrack([file]) {
    if (file) setTrack({ file, name: file.name, url: URL.createObjectURL(file) });
  }

  function updateAudioLibrary(files) {
    libraryChanged = true;
    audioLibrary = files;
    void saveAudioLibrary(files).catch(() => notice('The browser could not remember the Audio folder. You can still use it in this session.'));
  }

  function openAudioFolder(files) {
    const audioFiles = files.filter(file => file.type.startsWith('audio/') || /\.mp3$/i.test(file.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!audioFiles.length) {
      notice('No audio files were found in that folder.');
      return;
    }
    updateAudioLibrary(audioFiles);
    selectTrack([audioFiles[0]]);
  }

  void loadAudioLibrary().then(files => {
    if (libraryChanged || !files?.length) return;
    audioLibrary = files;
    if (sheet === 'Audio') renderSettings();
  }).catch(() => {});

  function invalidate() {
    revision++;
    position = Math.min(position, montageDuration(project));
    updateTransport();
    preview();
  }

  function focusItem(item, fraction = 0) {
    const index = project.items.indexOf(item);
    const prefix = { ...project, items: project.items.slice(0, index) };
    position = montageDuration(prefix) + segmentDuration(project, item) * fraction;
    invalidate();
  }

  function pickMedia(item = null) {
    if (loading || (!item && project.items.length >= LIMIT)) return;
    chooseFiles({ accept: 'image/*,video/*', multiple: !item }, files => addMedia(files, item));
  }

  function refresh() {
    const count = project.items.length;
    $('montageEmpty').hidden = loading || Boolean(count);
    $('montageFrame').hidden = !count;
    $('montageAdd').disabled = loading || count >= LIMIT;
    $('montageStart').disabled = loading;
    $('montageShuffle').disabled = loading || count < 2;
    $('montageExport').disabled = loading || !count;
    $('montageCount').value = count + ' / ' + LIMIT;
    if (sheet === 'Photo FX' && !project.items.some(item => !isVideo(item))) openSheet(null);
    toolbar();
    renderStrip();
    invalidate();
    fit();
  }

  async function addMedia(files, target) {
    if (!files.length || loading) return;
    const capacity = target ? 1 : LIMIT - project.items.length;
    const batch = files.slice(0, capacity);
    if (!batch.length) return;
    const loader = $('montageLoader');
    const loadText = $('montageLoadingText');
    const progress = $('montageLoadProgress');
    let failed = 0;
    let firstAdded;
    loading = true;
    loader.hidden = false;
    loadText.textContent = 'Opening 0 of ' + batch.length + ' files…';
    progress.max = batch.length;
    progress.value = 0;
    $('montageFrame').setAttribute('aria-busy', 'true');
    $('montageTools').inert = $('montageSettings').inert = true;
    pause();
    renderSettings();
    refresh();
    try {
      // Let the browser paint the loader before the first image decode.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await pending;
      for (const [index, file] of batch.entries()) {
        try {
          const asset = await loadMontageMedia(file);
          const item = newItem(file, asset);
          if (target) {
            const position = project.items.indexOf(target);
            if (position === -1) {
              releaseMontageMedia(asset);
              break;
            }
            item.duration = target.duration;
            project.items[position] = item;
            openSheet(null);
            retire(target.asset);
          } else {
            project.items.push(item);
          }
          firstAdded ??= item;
        } catch {
          failed++;
        }
        progress.value = index + 1;
        loadText.textContent = 'Opening ' + (index + 1) + ' of ' + batch.length + ' files…';
      }
      if (firstAdded) {
        loadText.textContent = 'Creating montage preview…';
        progress.removeAttribute('value');
        await new Promise(resolve => requestAnimationFrame(resolve));
        preparingPreview = true;
        focusItem(firstAdded);
        refresh();
        while (pending) await pending;
      }
    } finally {
      preparingPreview = false;
      loading = false;
      loader.hidden = true;
      $('montageFrame').removeAttribute('aria-busy');
      $('montageTools').inert = $('montageSettings').inert = false;
      renderSettings();
      refresh();
    }
    strip.children[project.items.indexOf(firstAdded)]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (failed) notice(failed + (failed === 1 ? ' file could not be opened.' : ' files could not be opened.'));
    else if (files.length > capacity) notice('A montage can contain up to 20 items.');
    if (firstAdded && !target && !sheet && active) play();
  }

  function retire(asset) {
    if (project.items.some(item => item.asset === asset)) return;
    if (pending) void pending.finally(() => releaseMontageMedia(asset));
    else releaseMontageMedia(asset);
  }

  function move(item, index, focus = false) {
    const from = project.items.indexOf(item);
    if (from === index || from === -1 || index < 0 || index >= project.items.length) return;
    pause();
    project.items.splice(from, 1);
    project.items.splice(index, 0, item);
    if (selected) focusItem(selected);
    refresh();
    const tile = strip.children[index];
    tile.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (focus) tile.querySelector('.montage-grip').focus({ preventScroll: true });
  }

  function enableDrag(grip, tile, item) {
    grip.onpointerdown = event => {
      if (event.button !== 0 || loading) return;
      const scroller = strip.parentElement;
      const start = event.clientX;
      let pointerX = start;
      let over;
      let dragging = false;
      let animation;
      grip.setPointerCapture(event.pointerId);
      const locate = () => {
        const bounds = scroller.getBoundingClientRect();
        if (pointerX < bounds.left + 35) scroller.scrollLeft -= 8;
        if (pointerX > bounds.right - 35) scroller.scrollLeft += 8;
        const visibleX = clamp(pointerX, bounds.left + 2, bounds.right - 2);
        const tiles = [...strip.children];
        const nextTile = tiles.find(child => child.getBoundingClientRect().right + 4 >= visibleX) ?? tiles.at(-1);
        over?.classList.remove('drop-target');
        over = nextTile;
        if (over !== tile) over.classList.add('drop-target');
        animation = requestAnimationFrame(locate);
      };
      grip.onpointermove = moveEvent => {
        pointerX = moveEvent.clientX;
        if (dragging || Math.abs(pointerX - start) < 6) return;
        dragging = true;
        tile.classList.add('moving');
        locate();
      };
      grip.onlostpointercapture = () => finish(false);
      grip.onpointercancel = () => finish(false);
      grip.onpointerup = () => finish(dragging);
      function finish(commit) {
        cancelAnimationFrame(animation);
        grip.onpointermove = grip.onpointerup = grip.onpointercancel = grip.onlostpointercapture = null;
        tile.classList.remove('moving');
        over?.classList.remove('drop-target');
        if (commit && over) move(item, [...strip.children].indexOf(over));
      }
    };
    grip.onkeydown = event => {
      if (loading || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      move(item, project.items.indexOf(item) + (event.key === 'ArrowLeft' ? -1 : 1), true);
    };
  }

  function pointerGeometry() {
    const [first, second = first] = cropPointers.values();
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((first.x + second.x) / 2 - rect.left) / rect.width,
      y: ((first.y + second.y) / 2 - rect.top) / rect.height,
      distance: Math.hypot(first.x - second.x, first.y - second.y),
    };
  }

  function rebaseGesture() {
    cropGesture.from = pointerGeometry();
    cropGesture.crop = { ...cropGesture.frame.item.crop };
  }

  canvas.onpointerdown = event => {
    if (event.button !== 0 || cropPointers.size >= 2 || loading) return;
    const frame = currentFrame();
    if (!frame) return;
    if (!cropGesture) {
      pause();
      cropGesture = { frame };
    }
    cropPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    canvas.setPointerCapture(event.pointerId);
    rebaseGesture();
    event.preventDefault();
  };

  canvas.onpointermove = event => {
    if (!cropPointers.has(event.pointerId)) return;
    cropPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const { frame, from, crop } = cropGesture;
    const to = pointerGeometry();
    const rect = canvas.getBoundingClientRect();
    if (Math.hypot((to.x - from.x) * rect.width, (to.y - from.y) * rect.height) < 2 &&
        Math.abs(to.distance - from.distance) < 2 && !cropGesture.moved) return;
    cropGesture.moved = true;
    const [width, height] = MONTAGE_RATIOS[project.ratio];
    const scale = from.distance ? to.distance / from.distance : 1;
    const item = frame.item;
    item.crop = gestureCrop(frame, isVideo(item) ? 'Still' : project.photoFX, width / height, crop, from, to, scale);
    if (selected === item) {
      for (const [key, control] of Object.entries(cropInputs)) control.setValue(item.crop[key]);
    }
    invalidate();
  };

  function finishCrop(event) {
    if (!cropPointers.delete(event.pointerId)) return;
    if (cropPointers.size) {
      rebaseGesture();
      return;
    }
    const { item } = cropGesture.frame;
    cropGesture = null;
    if (event.type === 'pointerup' && selected !== item && project.items.includes(item)) openSheet('Item', item);
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = finishCrop;

  function updateThumbnailDurations() {
    for (const [index, item] of project.items.entries()) {
      const edit = strip.children[index].querySelector('.photo');
      const duration = segmentDuration(project, item).toFixed(1) + 's';
      edit.querySelector('.montage-duration-mark').textContent = duration;
      edit.setAttribute('aria-label', 'Edit ' + item.name + ', ' + duration);
    }
  }

  function renderStrip() {
    strip.replaceChildren(...project.items.map(item => {
      const tile = document.createElement('div');
      tile.className = 'photo-tile montage-tile';
      const edit = button('', () => {
        pause();
        focusItem(item);
        openSheet('Item', item);
      }, 'photo');
      edit.setAttribute('aria-pressed', selected === item);
      if (selected === item) edit.classList.add('selected');
      const image = document.createElement('img');
      image.src = item.asset.poster ?? item.asset.url;
      image.alt = '';
      edit.append(image);
      if (isVideo(item)) {
        const tag = document.createElement('span');
        tag.className = 'montage-video-mark';
        tag.textContent = '▶';
        edit.append(tag);
      }
      const duration = document.createElement('span');
      duration.className = 'montage-duration-mark';
      edit.append(duration);
      const grip = button('⠿', () => {}, 'montage-grip');
      grip.setAttribute('aria-label', 'Reorder ' + item.name + ' with Left and Right arrow keys');
      grip.disabled = loading;
      tile.append(edit, grip);
      enableDrag(grip, tile, item);
      return tile;
    }));
    updateThumbnailDurations();
  }

  const globalControls = {
    Motion: ['fps', value => value + ' FPS'],
    Duration: ['duration', value => value.toFixed(1) + ' s'],
    Speed: ['speed', value => value + '×'],
    Ratio: ['ratio', String],
    'Photo FX': ['photoFX', String],
    Filters: ['color', value => project.grain ? value + ' + grain' : value],
    Audio: ['audio', () => track ? 'Preview on' : 'Add track'],
  };
  const toolIcons = {
    Motion: 'M3 12h3l2-5 4 10 4-10 2 5h3',
    Duration: 'M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
    Speed: 'M4.4 18a9 9 0 1 1 15.2 0H4.4Zm7.6-3 4-5',
    Ratio: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 5V8h3m4 8h3v-2',
    'Photo FX': 'M12 3 14.4 9.6 21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3Z',
    Filters: 'M4 6h4m4 0h8M8 4v4m-4 4h10m4 0h2m-6-2v4M4 18h4m4 0h8m-12-2v4',
    Audio: 'M10 18V5l10-2v13M10 18c0 1.1-1.4 2-3 2s-3-.9-3-2 1.4-2 3-2 3 .9 3 2Zm10-2c0 1.1-1.4 2-3 2s-3-.9-3-2 1.4-2 3-2 3 .9 3 2Z',
  };
  for (const [label, path] of Object.entries(toolIcons)) {
    const control = button('', () => openSheet(sheet === label ? null : label), '');
    control.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
    control.setAttribute('aria-label', label);
    control.dataset.control = label;
    control.setAttribute('aria-controls', 'montageSheet');
    $('montageTools').append(control);
  }

  function toolbar() {
    for (const control of $('montageTools').children) {
      const label = control.dataset.control;
      const [key, format] = globalControls[label];
      const value = format(project[key]);
      control.title = label + ' · ' + value;
      control.setAttribute('aria-description', value);
      control.setAttribute('aria-expanded', String(label === sheet));
      control.hidden = label === 'Photo FX' && !project.items.some(item => !isVideo(item));
    }
  }

  function range(label, min, max, step, value, format, onInput) {
    const row = document.createElement('label');
    const heading = document.createElement('span');
    heading.className = 'range-label';
    const output = document.createElement('output');
    output.value = format(value);
    heading.append(label, output);
    const input = document.createElement('input');
    input.type = 'range';
    Object.assign(input, { min, max, step, value });
    input.setAttribute('aria-label', label);
    input.oninput = () => {
      output.value = format(input.valueAsNumber);
      onInput(input.valueAsNumber);
    };
    row.append(heading, input);
    settings.append(row);
    return { input, setValue(next) {
      input.value = next;
      output.value = format(next);
    } };
  }

  function choices(label, options, current, onChange, format = String) {
    const group = document.createElement('div');
    group.className = 'segmented montage-options';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    for (const option of options) {
      const choice = button(format(option), () => {
        onChange(option);
        for (const other of group.children) other.setAttribute('aria-pressed', other === choice);
      });
      choice.setAttribute('aria-pressed', option === current);
      group.append(choice);
    }
    settings.append(group);
  }

  const seconds = value => value.toFixed(1) + ' s';
  function renderSettings() {
    settings.replaceChildren();
    if (sheet === 'Item') {
      itemSettings(selected);
      return;
    }
    if (!sheet) return;
    const [key, format] = globalControls[sheet];
    const set = value => {
      project[key] = value;
      if (key === 'duration') updateThumbnailDurations();
      if (sheet === 'Duration' && playback) {
        pause();
        play();
      }
      invalidate();
      fit();
      toolbar();
    };
    switch (sheet) {
      case 'Motion': range('Sample rate', 4, 30, 1, project.fps, format, set); break;
      case 'Duration': range('Time per item', .3, 3, .1, project.duration, format, set); break;
      case 'Speed': choices('Video playback speed', [.5, 1, 1.5, 2], project.speed, set, format); break;
      case 'Ratio': choices('Aspect ratio', ['9:16', '16:9', '4:3', '3:4', '4:5', '1:1'], project.ratio, set); break;
      case 'Photo FX': choices('Photo animation', ['Still', 'Zoom In', 'Zoom Out', 'Pan', 'Film Jitter'], project.photoFX, set); break;
      case 'Filters':
        choices('Color filter', ['Original', 'Warm', 'Cool', 'Mono', 'Fade'], project.color, set);
        range('Film grain', 0, 100, 5, project.grain, value => value + '%', value => {
          project.grain = value;
          invalidate();
          toolbar();
        });
        break;
      case 'Audio': {
        const hint = document.createElement('p');
        hint.className = 'hint';
        hint.textContent = 'Play the montage to hear your track. Downloads are saved without audio for copyright reasons.';
        settings.append(hint);
        const label = document.createElement('label');
        label.className = 'range-label';
        label.htmlFor = 'montageTrack';
        label.textContent = 'Preview track';
        const list = document.createElement('select');
        list.id = 'montageTrack';
        list.append(new Option('Choose a track', ''));
        const featured = document.createElement('optgroup');
        featured.label = 'Included tracks';
        featured.append(...PREVIEW_TRACKS.map(name => new Option(name, 'included:' + name)));
        list.append(featured);
        if (audioLibrary.length) {
          const local = document.createElement('optgroup');
          local.label = 'Your Audio folder';
          local.append(...audioLibrary.map((file, index) => new Option(file.name, 'local:' + index)));
          list.append(local);
        }
        if (track?.included) {
          list.value = 'included:' + track.name;
        } else if (track?.file) {
          const index = audioLibrary.indexOf(track.file);
          if (index < 0) {
            list.add(new Option(track.name, 'custom'));
            list.value = 'custom';
          } else {
            list.value = 'local:' + index;
          }
        }
        list.onchange = () => {
          const [source, selection] = list.value.split(':');
          if (source === 'included') {
            setTrack({ included: true, name: selection, url: new URL('./audio/' + encodeURIComponent(selection), import.meta.url).href });
          } else if (source === 'local') {
            selectTrack([audioLibrary[Number(selection)]]);
          } else if (!source) {
            clearTrack();
          }
          settings.querySelector('select')?.focus();
        };
        settings.append(label, list);
        const folder = button(audioLibrary.length ? 'Change Audio folder' : 'Open Audio folder', () => {
          chooseFiles({ accept: '', multiple: true, directory: true }, openAudioFolder);
        });
        const pick = button('Choose audio', () => {
          chooseFiles({ accept: 'audio/*', multiple: false }, selectTrack);
        });
        actions(folder, pick);
        if (track || audioLibrary.length) {
          const remove = button('Remove audio', clearTrack);
          remove.disabled = !track;
          const forget = button('Forget Audio folder', () => {
            const activeFolderTrack = audioLibrary.includes(track?.file);
            updateAudioLibrary([]);
            if (activeFolderTrack) clearTrack();
            else renderSettings();
          });
          if (audioLibrary.length) actions(remove, forget);
          else actions(remove);
        }
        break;
      }
    }
  }

  function actions(...buttons) {
    const row = document.createElement('div');
    row.className = 'edit-actions';
    row.append(...buttons);
    settings.append(row);
  }

  function itemSettings(item) {
    const setCrop = key => value => {
      inspectingTrimEnd = false;
      item.crop[key] = value;
      focusItem(item);
    };
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = 'Drag the preview to reposition. Pinch to zoom.';
    settings.append(hint);
    const percent = value => Math.round(value * 100) + '%';
    cropInputs = {
      zoom: range('Crop zoom', 1, 4, .01, item.crop.zoom, value => value.toFixed(2) + '×', setCrop('zoom')),
      x: range('Horizontal position', 0, 1, .01, item.crop.x, percent, setCrop('x')),
      y: range('Vertical position', 0, 1, .01, item.crop.y, percent, setCrop('y')),
    };
    actions(button('Reset crop', () => {
      item.crop = defaultCrop();
      focusItem(item);
      renderSettings();
    }));
    range('Clip duration', .3, 3, .1, segmentDuration(project, item), seconds, value => {
      item.duration = value;
      updateThumbnailDurations();
      focusItem(item);
      resetDuration.disabled = false;
    });
    const resetDuration = button('Use montage duration', () => {
      item.duration = null;
      updateThumbnailDurations();
      focusItem(item);
      renderSettings();
    });
    resetDuration.disabled = item.duration === null;
    actions(resetDuration);
    if (isVideo(item)) {
      const gap = Math.min(.05, item.asset.duration);
      const precision = value => value.toFixed(2) + ' s';
      const start = range('Trim start', 0, item.trimEnd - gap, 'any', item.trimStart, precision, value => {
        item.trimStart = value;
        end.input.min = value + gap;
        inspectingTrimEnd = false;
        focusItem(item);
      });
      const end = range('Trim end', item.trimStart + gap, item.asset.duration, 'any', item.trimEnd, precision, value => {
        item.trimEnd = value;
        start.input.max = value - gap;
        inspectingTrimEnd = true;
        focusItem(item);
      });
    }
    const replace = button('Replace', () => pickMedia(item));
    const duplicate = button('Duplicate', () => {
      const copy = { ...item, crop: { ...item.crop } };
      project.items.splice(project.items.indexOf(item) + 1, 0, copy);
      focusItem(copy);
      openSheet('Item', copy);
      refresh();
      strip.children[project.items.indexOf(copy)].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    const remove = button('Delete', () => {
      project.items.splice(project.items.indexOf(item), 1);
      openSheet(null);
      retire(item.asset);
      refresh();
    });
    replace.disabled = remove.disabled = loading;
    duplicate.disabled = loading || project.items.length >= LIMIT;
    actions(replace, duplicate, remove);
  }

  function openSheet(name, item = null) {
    sheet = name;
    selected = item;
    inspectingTrimEnd = false;
    $('montageSheet').hidden = !name;
    $('montageSheetTitle').textContent = item ? 'Clip settings' : name ? 'Montage settings · ' + name : '';
    $('montageClipName').textContent = item?.name ?? '';
    $('montageClipName').hidden = !item;
    renderSettings();
    toolbar();
    renderStrip();
    invalidate();
  }

  $('montageDone').onclick = () => openSheet(null);
  $('montageStart').onclick = $('montageAdd').onclick = () => pickMedia();
  $('montagePlay').onclick = () => {
    if (selected) openSheet(null);
    if (playback) pause();
    else play();
  };
  $('montageSeek').oninput = event => {
    const time = event.target.valueAsNumber;
    if (selected) openSheet(null);
    pause();
    position = time;
    invalidate();
  };
  $('montageShuffle').onclick = () => {
    pause();
    openSheet(null);
    for (let i = project.items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [project.items[i], project.items[j]] = [project.items[j], project.items[i]];
    }
    position = 0;
    refresh();
  };
  $('montageExport').onclick = () => {
    pause();
    showExport({
      size: MONTAGE_RATIOS[project.ratio],
      duration: montageDuration(project),
      filename: 'film-montage-' + project.ratio.replace(':', 'x') + '.mp4',
      note: 'For copyright reasons, this video will be saved without audio.',
      saveWithTap: matchMedia('(pointer: coarse)').matches,
      async renderMovie(signal, progress) {
        exporting = true;
        try {
          await pending;
          const { encodeMovie } = await import('./export.mjs?v=20261206-02');
          return await encodeMovie(MONTAGE_RATIOS[project.ratio], montageDuration(project),
            (context, time) => drawFrame(context, project, montageFrame(project, time), signal),
            signal, progress);
        } finally {
          exporting = false;
          invalidate();
        }
      },
    });
  };
  new ResizeObserver(fit).observe($('montageStage'));
  refresh();
  return {
    setActive(value) {
      active = value;
      if (!value) pause();
      else fit();
    },
  };
}
