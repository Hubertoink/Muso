function createTrackTimeline(invoke, listen, playback, onSeek, report) {
  const timeline = document.getElementById('trackTimeline');
  const range = document.getElementById('seekTrack');
  const label = document.getElementById('seekTime');
  const wave = document.getElementById('seekWave');
  const envelopes = new Map();
  let wavePath, loading = false;
  const enabled = document.getElementById('timelineEnabled');
  enabled.checked = localStorage.getItem('muso.timeline') === 'on';
  let id, duration = 0, position = 0, pointer = null, pending = 0, observing = false;
  let stamp = 0, correction = 0, running = false, frame = 0;
  let displayedValue = range.value;

  async function loadWave() {
    if (!wavePath || loading || timeline.classList.contains('wave-ready')) return;
    const path = wavePath;
    loading = true;
    try {
      if (!envelopes.has(path)) {
        const bars = await invoke('track_waveform', {path});
        if (envelopes.size >= 24) envelopes.delete(envelopes.keys().next().value);
        envelopes.set(path, bars);
      }
      const bars = envelopes.get(path);
      if (wavePath !== path || !bars.length) return;
      wave.width = bars.length * 6;
      const ctx = wave.getContext('2d');
      ctx.fillStyle = '#ede9e2';
      bars.forEach((v, i) => {
        const height = Math.round(v / 255 * 64);
        ctx.fillRect(i * 6, 64 - height, 4, height + Math.round(height * .32));
      });
      timeline.classList.add('wave-ready');
    } catch (error) {
      console.warn('Track waveform unavailable', error);
    } finally {
      loading = false;
      if (wavePath !== path) loadWave();
    }
  }

  function time(seconds) {
    const whole = Math.floor(seconds);
    return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
  }
  function draw(seconds) {
    const value = Math.max(0, Math.min(seconds, duration));
    range.max = duration || 1;
    range.value = value;
    displayedValue = range.value;
    const text = time(value) + ' / ' + time(duration);
    if (label.textContent !== text) {
      range.setAttribute('aria-valuetext', time(value) + ' of ' + time(duration));
      label.textContent = text;
    }
    timeline.style.setProperty('--played', (duration ? value / duration * 100 : 0) + '%');
  }
  function estimate(now) {
    const age = Math.max(0, (now - stamp) / 1000);
    return position + (running ? Math.min(age, 0.45) : 0) + correction * Math.max(0, 1 - age / .18);
  }
  function paint(now) {
    frame = 0;
    if (!id || pointer !== null || pending || timeline.hidden) return;
    draw(estimate(now));
    if (running && now - stamp < 450) frame = requestAnimationFrame(paint);
  }
  function clock(value, advancing, smooth = false) {
    const now = performance.now();
    const difference = estimate(now) - value;
    correction = smooth && advancing && running && Math.abs(difference) < .5 ? difference : 0;
    stamp = now;
    position = value;
    running = advancing;
    cancelAnimationFrame(frame);
    paint(now);
  }
  function release() {
    const active = pointer;
    pointer = null;
    timeline.classList.remove('dragging', 'touch-held');
    if (active !== null && range.hasPointerCapture(active)) range.releasePointerCapture(active);
  }
  function sync() {
    const track = enabled.checked ? playback() : null;
    const nextId = track?.inGroove ? undefined : track?.playbackId;
    const fading = !!(track?.inGroove && !timeline.hidden);
    timeline.classList.toggle('end-groove', fading);
    range.disabled = fading;
    if (nextId !== id) {
      release();
      id = nextId;
      wavePath = id ? track.tracks[track.index]?.path : null;
      timeline.classList.remove('wave-ready');
      loadWave();
      pending = 0;
      position = 0;
      correction = 0;
      running = false;
      cancelAnimationFrame(frame);
      duration = Number(track?.tracks[track.index]?.duration) || 0;
      if (!fading) draw(position);
    }
    timeline.hidden = !fading && (!id || !duration);
    if (track?.paused && running) clock(estimate(performance.now()), false);
    if (observing !== !!id) {
      observing = !!id;
      invoke('set_timeline', {enabled: observing}).catch(report);
    }
  }
  enabled.onchange = () => {
    localStorage.setItem('muso.timeline', enabled.checked ? 'on' : 'off');
    sync();
  };
  listen('track-position', ({payload: [trackId, ms, length, advancing]}) => {
    if (trackId !== id || !length || pending) return;
    duration = length / 1000;
    timeline.hidden = false;
    clock(ms / 1000, advancing === true && !playback()?.paused, true);
  });
  let sequence = 0;
  async function commit(value) {
    if (!id || playback()?.playbackId !== id) return;
    const trackId = id;
    const request = pending = ++sequence;
    draw(value);
    try {
      const actual = await invoke('seek_track', {playbackId: trackId, seconds: value});
      if (id === trackId && request === pending) {
        pending = 0;
        const seconds = actual ?? value;
        clock(seconds, !playback()?.paused);
        onSeek(seconds, duration);
      }
    } catch (error) {
      if (id === trackId && request === pending) { draw(position); report(error); }
    } finally {
      if (request === pending) pending = 0;
    }
  }
  function targetAt(x) {
    const bounds = range.getBoundingClientRect();
    return Math.min(1, Math.max(0, (x - bounds.left) / bounds.width)) * duration;
  }
  range.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0 || !id || pending) return;
    e.preventDefault();
    range.focus({preventScroll: true});
    pointer = e.pointerId;
    range.setPointerCapture(pointer);
    timeline.classList.add('dragging');
    timeline.classList.toggle('touch-held', e.pointerType === 'touch');
    draw(targetAt(e.clientX));
  };
  range.onpointermove = e => {
    if (pointer !== e.pointerId) return;
    draw(targetAt(e.clientX));
  };
  range.onpointerup = e => {
    if (pointer !== e.pointerId) return;
    const value = targetAt(e.clientX);
    release();
    commit(value);
  };
  range.onpointercancel = range.onlostpointercapture = e => {
    if (pointer === e.pointerId) cancelDrag();
  };
  function cancelDrag() {
    release();
    draw(position);
  }
  window.addEventListener('blur', () => { if (pointer !== null) cancelDrag(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && pointer !== null) cancelDrag(); });
  range.onkeydown = e => {
    if (pointer !== null) {
      if (e.key === 'Escape') { e.preventDefault(); cancelDrag(); }
      return;
    }
    const value = Number(range.value);
    const keys = {ArrowLeft: value - 5, ArrowDown: value - 5, ArrowRight: value + 5, ArrowUp: value + 5,
      Home: 0, End: duration, PageDown: value - 30, PageUp: value + 30};
    if (!(e.key in keys)) return;
    e.preventDefault();
    commit(Math.max(0, Math.min(duration, keys[e.key])));
  };
  // Touch can emit a native change after pointerup has already committed the same value.
  range.onchange = () => { if (pointer === null && range.value !== displayedValue) commit(Number(range.value)); };
  return {sync};
}
