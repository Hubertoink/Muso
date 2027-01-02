'use strict';

// Two drifting layers of fine grains. A fixed small surface bounds the work
// even on a 4K screen. Nothing is scheduled when the player is idle or hidden.
function createActivityGrain(canvas) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const ctx = canvas.getContext('2d');
  let particles, timer, active = false;
  function draw() {
    if (!ctx || !active || document.hidden) return;
    particles ??= Array.from({ length: 2400 }, (_, i) => {
      const x = Math.random() * 2 - 1;
      return {
        x, taper: 1 - x * x, layer: i % 2 ? 1 : -1,
        phase: Math.random() * Math.PI * 2, speed: 0.6 + Math.random(),
        spread: Math.random() + Math.random() + Math.random() - 1.5,
        size: 0.8 + Math.random() * 1.65,
        colour: ['#ff692f', '#ff9358', '#ffdbb0', '#fff1db'][Math.floor(i / 600)],
      };
    });
    const t = performance.now() / 1000;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of particles) {
      const phase = p.phase + t * p.speed;
      const x = p.x * 247 + 260 + 9 * Math.sin(phase);
      const wave = Math.sin(p.x * 6 + t * 1.8 * p.layer) * 6 + Math.cos(p.x * 10 - t) * 3;
      const y = 25 + p.taper * (wave + p.spread * (10 + 3 * Math.cos(t + p.x * 5)) + 3 * Math.sin(phase * 2));
      ctx.globalAlpha = p.taper * (0.53 + 0.29 * Math.sin(phase * 3));
      ctx.fillStyle = p.colour;
      ctx.fillRect(x, y, p.size, p.size);
    }
    if (!reduced.matches) timer = setTimeout(draw, document.documentElement.classList.contains('low-gpu') ? 83 : 42);
  }
  function update() {
    clearTimeout(timer);
    draw();
  }
  reduced.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  return on => {
    if (active === on) return;
    active = on;
    canvas.hidden = !on;
    update();
  };
}

function createAiActivity({ listen, currentAlbum }) {
  const byId = id => document.getElementById(id);
  const footer = byId('aiFooter'), status = byId('atmosStatus'), failure = byId('atmosFailure');
  const dialog = byId('generationError');
  const grain = createActivityGrain(byId('aiGrain'));
  const jobs = new Map(), errors = new Map();
  let showingError;
  const key = id => 'muso.atmosFailure.' + id;
  function getError(id) {
    if (!id) return null;
    if (!errors.has(id)) {
      let saved;
      try { saved = JSON.parse(localStorage.getItem(key(id))); } catch {}
      errors.set(id, saved?.reason ? saved : null);
    }
    return errors.get(id);
  }
  function saveError(id, error) {
    errors.set(id, error);
    try {
      if (error) localStorage.setItem(key(id), JSON.stringify(error));
      else localStorage.removeItem(key(id));
    } catch { /* Still available for this session. */ }
  }
  function refresh() {
    const album = currentAlbum();
    // Automatic playback first checks storage and existing images. Reserve
    // the album to prevent duplicates, but wait for real work before showing it.
    const current = jobs.get(album?.id);
    const ongoing = Array.from(jobs.values()).filter(item => item.phase);
    const rendering = current?.rendering ? current : ongoing.find(item => item.rendering);
    const job = rendering || (current?.phase ? current : ongoing[0]);
    const failed = !job && getError(album?.id);
    footer.hidden = !job && !failed;
    failure.hidden = !failed;
    const label = job ? job.phase + (job.id === album?.id ? '' : ' · ' + job.title) : '';
    if (status.textContent !== label) status.textContent = label;
    grain(!!rendering);
  }
  listen('atmos-progress', ({payload}) => {
    const job = jobs.get(payload.albumId);
    if (!job) return;
    job.rendering = payload.rendering === true;
    job.phase = payload.message + (payload.step ? ' · ' + payload.step + '/' + (payload.total - 1) : '');
    refresh();
  });
  failure.onclick = () => {
    const album = currentAlbum();
    const error = getError(album?.id);
    if (!error) return;
    showingError = {id:album.id, error};
    byId('generationErrorAlbum').textContent = [album.artist, album.title].filter(Boolean).join(' · ');
    byId('generationErrorStage').textContent = error.phase;
    byId('generationErrorReason').textContent = error.reason;
    dialog.showModal();
  };
  byId('closeGenerationError').onclick = dialog.querySelector('.settings-dismiss').onclick = () => dialog.close();
  byId('dismissGenerationError').onclick = () => {
    if (getError(showingError.id) === showingError.error) saveError(showingError.id, null);
    dialog.close();
    refresh();
  };
  return {
    refresh,
    start(album, automatic) {
      if (jobs.has(album.id)) return false;
      jobs.set(album.id, {id:album.id, title:album.title, rendering:false, phase:automatic ? '' : 'Preparing images'});
      if (!automatic) refresh();
      return true;
    },
    success(id) { saveError(id, null); },
    fail(id, error) {
      const phase = jobs.get(id).phase || 'Checking saved images';
      const reason = String(error?.message || error || 'No further information was returned.')
        .replace(/sk-[\w*-]{6,}/gi, '[redacted]').replace(/data:image\/[^\s]+/gi, '[image]').slice(0, 1600);
      saveError(id, {phase, reason});
      return phase + ' · ' + reason;
    },
    finish(id) { jobs.delete(id); refresh(); },
  };
}
