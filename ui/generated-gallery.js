'use strict';

function createGeneratedGallery({confirmDelete, changed}) {
  const dialog = $('generatedGallery'), photo = $('galleryPhoto'), strip = $('galleryStrip');
  const allow = $('galleryAllow'), remove = $('galleryDelete'), message = $('galleryMessage');
  const pending = item => item.review?.allowed === false;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let album, items = [], index = 0, request = 0, busy = false, badgeRequest = 0;

  function badge(list) {
    const count = list.filter(pending).length;
    $('galleryBadge').hidden = !count;
    $('galleryBadge').textContent = count + ' to review';
  }
  async function updateBadge(id) {
    const token = ++badgeRequest;
    $('galleryBadge').hidden = true;
    try {
      const list = await invoke('generated_images', {albumId:id});
      if (token === badgeRequest && state.viewAlbum?.id === id) badge(list || []);
    } catch { /* The gallery reports errors when opened. */ }
  }
  function enlarge(on) {
    if (dialog.open && !reduced.matches && on !== dialog.classList.contains('enlarged')) {
      photo.animate([{opacity:.55, transform:'scale(.98)'}, {opacity:1, transform:'scale(1)'}],
        {duration:260, easing:'ease-out'});
    }
    dialog.classList.toggle('enlarged', on);
    photo.setAttribute('aria-pressed', String(on));
    photo.setAttribute('aria-label', on ? 'Return to gallery' : 'Enlarge image');
  }
  function select(next, scroll = true) {
    if (!items.length) return;
    index = (next + items.length) % items.length;
    const item = items[index], review = item.review;
    const waiting = pending(item), number = index + 1;
    const awaiting = items.filter(pending).length;
    $('galleryCount').textContent = (awaiting ? awaiting + ' to review  ·  ' : '') + number + ' / ' + items.length;
    $('galleryStyle').textContent = item.label;
    $('galleryScene').textContent = review ? 'Scene ' + review.scene + (review.repaint ? ' · Repaint' : '') : '';
    $('galleryState').textContent = waiting ? 'Needs review' : review?.reason ? 'Allowed by you' : 'Approved';
    dialog.classList.toggle('pending', waiting);
    $('galleryReason').textContent = waiting ? review.reason : '';
    $('galleryReason').scrollTop = 0;
    if (!waiting && document.activeElement === allow) photo.focus({preventScroll:true});
    allow.hidden = !waiting;
    $('galleryPrev').hidden = $('galleryNext').hidden = items.length < 2;
    [...strip.children].forEach((el, i) => el.setAttribute('aria-pressed', String(i === index)));
    const thumb = strip.children[index];
    if (thumb) thumb.scrollIntoView({block:'nearest', inline:'center', behavior:scroll && !reduced.matches ? 'smooth' : 'instant'});
    if (photo.dataset.file === item.file) return;
    photo.dataset.file = item.file;
    const image = new Image();
    image.alt = item.label + ' · ' + number;
    image.draggable = false;
    image.onload = () => {
      if (photo.dataset.file !== item.file || !dialog.open) return;
      const old = photo.lastElementChild;
      photo.replaceChildren(image);
      if (old && old.tagName === 'IMG' && !reduced.matches) {
        photo.prepend(old);
        old.alt = '';
        const fade = image.animate([{opacity:0}, {opacity:1}], {duration:280, easing:'ease-out'});
        fade.finished.then(() => old.remove(), () => old.remove());
      }
    };
    image.onerror = () => {
      if (photo.dataset.file === item.file) photo.textContent = 'Image unavailable';
    };
    image.src = asset(item.file);
  }
  function render(list, preferred) {
    items = list;
    $('galleryBody').hidden = !list.length;
    message.textContent = list.length ? '' : 'No generated images for this album yet.';
    badge(list);
    if (!list.length) {
      enlarge(false);
      photo.replaceChildren();
      delete photo.dataset.file;
      $('galleryCount').textContent = '';
      $('galleryClose').focus();
    }
    const focusedThumb = strip.contains(document.activeElement);
    strip.replaceChildren(...list.map((item, i) => {
      const b = document.createElement('button');
      b.classList.toggle('pending', pending(item));
      b.setAttribute('aria-label', [i + 1, item.label, pending(item) ? 'Needs review' : 'Allowed'].join(' · '));
      const img = new Image();
      img.alt = '';
      img.loading = 'lazy';
      img.draggable = false;
      img.src = asset(item.file);
      b.append(img);
      b.onclick = () => select(i);
      return b;
    }));
    const found = list.findIndex(item => item.file === preferred);
    select(found >= 0 ? found : Math.min(index, list.length - 1), false);
    if (focusedThumb) strip.children[index]?.focus({preventScroll:true});
  }
  async function refresh(id, opening = false) {
    if (!dialog.open || album?.id !== id) return;
    const token = ++request;
    try {
      const list = await invoke('generated_images', {albumId:id});
      if (token !== request || !dialog.open) return;
      const first = list.find(pending)?.file || visiblePainting?.file;
      render(list, opening ? first : items[index]?.file);
    } catch (error) {
      if (request === token) message.textContent = String(error);
    }
  }
  $('openGallery').onclick = () => {
    if (!state.viewAlbum || dialog.open) return;
    album = state.viewAlbum;
    show($('albumMenu'), false);
    $('galleryAlbum').textContent = [album.artist, album.title].filter(Boolean).join(' · ');
    message.textContent = 'Loading images…';
    $('galleryCount').textContent = '';
    $('galleryBody').hidden = true;
    dialog.showModal();
    refresh(album.id, true);
  };
  async function act(deleting) {
    const current = album, selected = items[index];
    if (!selected || busy || (!deleting && !pending(selected))) return;
    busy = true;
    remove.disabled = allow.disabled = true;
    try {
      if (deleting && !await confirmDelete(current, selected.file)) return;
      await invoke(deleting ? 'delete_atmosphere' : 'allow_atmosphere',
        {albumId:current.id, style:selected.style, file:selected.file});
      if (!deleting || !pending(selected)) changed(current.id, deleting ? selected.file : null);
      await refresh(current.id);
    } catch (error) {
      if (dialog.open && album === current) message.textContent = String(error);
      else toast(String(error), 5000);
    } finally {
      busy = false;
      remove.disabled = allow.disabled = false;
    }
  }
  remove.onclick = () => act(true);
  allow.onclick = () => act(false);
  $('galleryPrev').onclick = () => select(index - 1);
  $('galleryNext').onclick = () => select(index + 1);
  $('galleryClose').onclick = () => closeDialog(dialog);
  dialog.addEventListener('keydown', e => {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    select(e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : index + (e.key === 'ArrowLeft' ? -1 : 1));
    if (strip.contains(e.target)) strip.children[index]?.focus({preventScroll:true});
  });
  let swipe, swiped = false;
  photo.onpointerdown = e => {
    if (e.isPrimary && e.button === 0) {
      swiped = false;
      swipe = {x:e.clientX, y:e.clientY};
      photo.setPointerCapture(e.pointerId);
    }
  };
  photo.onpointercancel = () => { swipe = null; };
  photo.onpointerup = e => {
    if (!e.isPrimary) return;
    const start = swipe;
    swipe = null;
    if (start && Math.abs(e.clientX - start.x) > 40 &&
        Math.abs(e.clientX - start.x) > Math.abs(e.clientY - start.y)) {
      swiped = true;
      select(index + (e.clientX < start.x ? 1 : -1));
    }
  };
  photo.onclick = e => {
    if (!swiped || !e.detail) enlarge(!dialog.classList.contains('enlarged'));
  };
  dialog.addEventListener('cancel', e => {
    e.preventDefault();
    if (dialog.classList.contains('enlarged')) enlarge(false);
    else closeDialog(dialog);
  });
  dialog.addEventListener('close', () => {
    ++request;
    items = [];
    index = 0;
    album = null;
    enlarge(false);
    strip.replaceChildren();
    photo.replaceChildren();
    delete photo.dataset.file;
    if (state.view === 'album') { poke(); $('albumMenuBtn').focus({preventScroll:true}); }
  });
  return { refresh, updateBadge };
}
