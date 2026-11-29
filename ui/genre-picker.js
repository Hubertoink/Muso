'use strict';

// Positions in the six-column print sheet, in reading order.
const genrePrints = new Map([
  ['jazz'], ['klassik', 'classical', 'classical music'], ['hip hop', 'hiphop', 'rap'], ['soul and r and b', 'soul', 'r and b', 'rnb'],
  ['indie'], ['electronic', 'electronica', 'elektronisch'], ['rock'], ['pop'], ['world', 'world music'], ['ambient'],
  ['blues'], ['podcast'], ['soundtrack', 'score'], ['folk'], ['dubstep'], ['comedy'], ['audiobook', 'hörbuch'],
  ['drum and bass', 'drum n bass', 'dnb'], ['house'], ['idm'], ['chip music', 'chiptune'], ['electro'],
  ['experimental'], ['trip hop'], ['trance'], ['garage', 'uk garage'], ['unsorted'], ['techno'], ['dub'], ['reggae'],
].flatMap((aliases, tile) => aliases.map(name => [name, tile])));

function genreTile(name, parent) {
  const key = genreKey(name);
  const exact = genrePrints.get(key) ?? genrePrints.get(genreKey(parent || ''));
  if (exact != null) return exact;
  for (const [alias, tile] of genrePrints) {
    if ((' ' + key + ' ').includes(' ' + alias + ' ')) return tile;
  }
  return 26;
}

function createGenrePicker({ getInfo, assign, browse }) {
  const dialog = $('genrePicker'), canvas = $('genreCanvas'), form = $('newAlbumGenreForm');
  const automatic = $('automaticGenre'), retry = $('retryGenreArt');
  const newGenreDialog = $('newGenreDialog');
  let albumId, focusedName, entries, saving = false;

  function artwork(name) {
    const prints = getInfo().artwork;
    return prints && Object.hasOwn(prints, name) ? prints[name] : null;
  }
  function showPrint(card) {
    const print = artwork(card.value), illustration = card.querySelector('.genre-print');
    const status = card.querySelector('.genre-art-status');
    status.textContent = print?.status === 'pending' ? 'Illustration queued' : print?.status === 'failed' ? 'Illustration unavailable' : '';
    status.hidden = !status.textContent;
    const image = illustration.firstElementChild;
    if (print?.status !== 'ready') { image?.remove(); return; }
    const url = asset('genre-art/' + print.id);
    if (image?.src === url) return;
    const img = new Image();
    img.alt = ''; img.draggable = false; img.loading = 'lazy';
    img.onerror = () => img.remove();
    img.src = url;
    illustration.replaceChildren(img);
  }
  function focus(name) {
    focusedName = name;
    retry.hidden = artwork(name)?.status !== 'failed';
  }
  const crate = createCardCrate(dialog, async name => {
    if (albumId != null) return choose(name);
    const entry = entries.find(g => g.name === name);
    crate.close();
    if (entry) browse(entry.index);
  }, null, focus);

  function renderCard(entry) {
    const card = document.createElement('button');
    card.type = 'button'; card.className = 'sleeve'; card.value = entry.name;
    const title = document.createElement('strong');
    title.textContent = entry.name || 'Automatic';
    card.setAttribute('aria-label', entry.parent ? entry.parent + ' · ' + title.textContent : title.textContent);
    const print = document.createElement('div');
    print.className = 'genre-print';
    print.setAttribute('aria-hidden', 'true');
    const tile = genreTile(entry.name, entry.parent);
    print.style.backgroundPosition = (tile % 6) * 20 + '% ' + Math.floor(tile / 6) * 25 + '%';
    const detail = document.createElement('span');
    const count = entry.count == null ? '' : entry.count + (entry.count === 1 ? ' album' : ' albums');
    detail.textContent = [entry.parent, count].filter(Boolean).join(' · ') || (entry.name ? '' : 'Follow tags and AI');
    const status = document.createElement('span');
    status.className = 'genre-art-status';
    card.append(print, title, detail, status);
    showPrint(card);
    return card;
  }
  function open(options, selected, initial) {
    entries = options;
    if (!entries.length) entries = [{name: ''}];
    canvas.replaceChildren(...entries.map(renderCard));
    $('albumGenreInput').value = '';
    $('newAlbumGenre').hidden = albumId == null;
    automatic.hidden = albumId == null || !entries[0].name;
    automatic.setAttribute('aria-pressed', String(!selected));
    dialog.querySelector('.use-card').textContent = albumId == null ? 'Browse albums' : 'Use this genre';
    crate.open(selected, initial);
  }
  async function choose(name) {
    if (saving || albumId == null) return;
    const target = albumId;
    saving = true;
    try {
      await assign(target, name);
      if (albumId === target) {
        closeDialog(newGenreDialog);
        crate.close();
      }
    } catch (error) { toast(String(error), 5000); }
    finally { saving = false; }
  }
  automatic.onclick = () => choose('');
  $('newAlbumGenre').onclick = () => {
    form.reset();
    newGenreDialog.showModal();
    $('albumGenreInput').focus();
  };
  $('cancelNewGenre').onclick = () => closeDialog(newGenreDialog);
  newGenreDialog.addEventListener('cancel', e => {
    e.preventDefault();
    closeDialog(newGenreDialog);
  });
  form.onsubmit = e => {
    e.preventDefault();
    const name = $('albumGenreInput').value.trim();
    if (name) choose(name);
  };
  retry.onclick = async () => {
    const print = artwork(focusedName);
    if (print?.status !== 'failed') return;
    try {
      await invoke('retry_genre_illustration', { id: print.id });
      if (print.status === 'failed') print.status = 'pending';
      const card = [...canvas.children].find(c => artwork(c.value)?.id === print.id);
      if (card) showPrint(card);
      focus(focusedName);
    } catch (error) { toast(String(error), 5000); }
  };
  listen('genre-illustration', ({payload}) => {
    const match = Object.entries(getInfo().artwork || {}).find(([, entry]) => entry.id === payload.id);
    if (!match) return;
    const [name, print] = match;
    print.status = payload.status;
    if (dialog.open) {
      const card = [...canvas.children].find(c => c.value === name);
      if (card) showPrint(card);
      focus(focusedName);
    }
    if (payload.status === 'failed') toast('Could not illustrate ' + name + '. You can retry from its genre card.', 5000);
  });
  return {
    album(id) {
      if (dialog.open) return;
      albumId = id;
      const {genres, albums} = getInfo(), assigned = albums[id], own = assigned?.origin === 'user' ? assigned.genre : '';
      const options = genres.filter(g => !g.parent).flatMap(top => [top, ...genres.filter(g => g.parent === top.name)]);
      if (!genres.length) {
        const tags = [...new Set(Object.values(albums).map(a => a.genre).filter(Boolean))].sort(titleOrder.compare);
        options.push(...tags.map(name => ({name})));
      }
      if (assigned?.genre && !options.some(g => g.name === assigned.genre)) options.push({name: assigned.genre});
      automatic.textContent = own ? 'Automatic (tags & AI)' : 'Automatic · ' + (assigned?.genre || 'unsorted');
      const counts = new Map();
      for (const a of titleAlbums) {
        for (const name of new Set([a.genreName, a.genreGroup])) {
          if (name) counts.set(name, (counts.get(name) || 0) + 1);
        }
      }
      open(options.map(g => ({...g, count: counts.get(g.name) || 0})), own, assigned?.genre);
    },
    library(marks, current) {
      if (dialog.open || !marks.length) return;
      albumId = null;
      open(marks.flatMap(top => [top, ...top.subs.map(sub => ({...sub, parent: top.name}))]), current, current);
    },
    albumChanged(id) {
      if (dialog.open && albumId != null && albumId !== id) {
        closeDialog(newGenreDialog);
        crate.close();
      }
    },
  };
}
