import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { after, before, beforeEach, afterEach, test } from 'node:test';
import { chromium } from 'playwright-core';

let browser, page, input, now;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
});
after(() => browser?.close());
beforeEach(async () => {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, hasTouch: true });
  page = await context.newPage();
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('ai_enabled')) {
      const configured = sessionStorage.getItem('openai_key') || sessionStorage.getItem('test.envKey') === 'yes';
      sessionStorage.setItem('ai_enabled', configured ? '1' : '0');
    }
    const albums = Array.from({ length: 80 }, (_, i) => ({
      id: i.toString(16).padStart(6, '0'), artist: 'Test', title: 'Record ' + i,
    }));
    localStorage.setItem('muso.libraryPosition', JSON.stringify({ index: 20, id: albums[20].id }));
    const events = new Map();
    window.testHeos = async () => ({players:[],groups:[],output:null});
    window.emitPlayback = (name, payload) => events.get(name)({ payload });
    window.emitBackgroundAi = active => events.get('ai-activity')?.({payload:active});
    window.dateAlbum = (index, timestamp) => { albums[index].first_seen = timestamp; };
    window.refreshLibrary = () => {
      albums[19].title = 'Updated record';
      return events.get('scan-done')({ payload: {} });
    };
    const crates = { active: null, lists: [] };
    window.fillCrate = count => {
      crates.lists = [{ id: 1, name: 'Records', albums: albums.slice(0, count).map(({ id }) => ({ id })) }];
    };
    window.__TAURI__ = {
      core: { invoke: async (command, args) => {
        if (command.startsWith('heos_')) return window.testHeos(command,args);
        if (command === 'atmosphere_storage') {
          const status = {folder:null, changed:[], conflicts:{}, pending:0, unmatched:0};
          return window.testStorage ? window.testStorage(args) : status;
        }
        if (command === 'set_vinyl_volume') { window.vinylPercent = args.percent; return; }
        if (command === 'set_spectrum_enabled') { window.meterEnabled = args.enabled; return; }
        if (command === 'local_volume') {
          if (args?.value != null) {
            window.localVolume = args.value;
            if (args.save) window.savedVolume = args.value;
          }
          return window.localVolume ?? 100;
        }
        if (command === 'remove_folder') { window.removedMusicFolder = args.path; return []; }
        if (command === 'track_waveform') return [32, 255, 64];
        if (['seek_track', 'set_timeline'].includes(command)) {
          (window.timelineCommands ??= []).push({command, ...args});
          if (command === 'seek_track') return args.seconds;
          return;
        }
        if (command === 'play_track' || command === 'set_runout') {
          (window.audioCommands ??= []).push({command, ...args});
          if (command === 'play_track' && window.testPlayError) throw new Error(window.testPlayError);
          return;
        }
        if (command === 'get_folders') { await window.folderGate; return ['test']; }
        if (command === 'set_presenter') { window.requestedDisplay = args.display; return; }
        if (command === 'get_albums') return structuredClone(window.testAlbums ?? albums);
        if (command === 'upgrade_cover') {
          window.coverRequest = args;
          (window.coverSteps ??= []).push(args.step);
          return window.coverReplies?.[args.step.type] ?? window.coverResult;
        }
        if (command === 'genre_state') return window.testGenreState ?? {genres:[{name:'Electronic', parent:null}], albums:{}, suggestions:0};
        if (command === 'genre_suggestions') return window.genreSuggestions ?? [];
        if (command === 'genre_review') {
          window.reviewRequest = args;
          return {state:{genres:[{name:'Electronic',parent:null}],albums:{},suggestions:0},
            tags:args.writeMp3Tags ? {written:2,unchanged:0,failed:0} : null};
        }
        if (command === 'set_album_genre') {
          (window.genreAssignments ??= []).push(args);
          const s = window.testGenreState;
          if (args.genre && !s.genres.some(g => g.name === args.genre)) s.genres.push({name: args.genre, parent: null});
          s.albums[args.albumId] = {genre: args.genre, origin: args.genre ? 'user' : 'none'};
          return structuredClone(s);
        }
        if (command === 'genre_inventory') return window.testGenreInventory ?? {tags:[], broad:[], records:albums.length, untagged:albums.length};
        if (command === 'genre_cancel') { window.cancelledSort = true; return; }
        if (command === 'genre_classify') {
          window.sortRequest = args;
          return window.sortResult ?? {suggestions:0, uncertain:0, attempted:0};
        }
        if (command === 'get_setting') return sessionStorage.getItem(args.key);
        if (command === 'set_setting') return sessionStorage.setItem(args.key, args.value.trim());
        if (command === 'has_environment_key') return sessionStorage.getItem('test.envKey') === 'yes';
        if (command === 'has_openai_key') return sessionStorage.getItem('ai_enabled') === '1' &&
          (Boolean(sessionStorage.getItem('openai_key')) || sessionStorage.getItem('test.envKey') === 'yes');
        if (command === 'get_album_note') return sessionStorage.getItem('note.' + args.albumId);
        if (command === 'generate_album_note') {
          sessionStorage.setItem('note.' + args.albumId, 'Saved album article');
          return 'Saved album article';
        }
        if (command === 'delete_album_note') return sessionStorage.removeItem('note.' + args.albumId);
        if (command === 'library_crates') {
          if (window.testCrates && !args.change) return structuredClone(window.testCrates);
          if (args.change?.type === 'reorder') {
            const {id, album, index} = args.change;
            const entries = crates.lists.find(c => c.id === id).albums;
            const [entry] = entries.splice(entries.findIndex(a => a.id === album), 1);
            entries.splice(index, 0, entry);
          }
          if (args.change?.type === 'rename') crates.lists.find(c => c.id === args.change.id).name = args.change.name;
          if (args.change?.type === 'add') {
            const list = crates.lists.find(c => c.id === args.change.id);
            if (list) list.albums.push({id: args.change.album});
            else crates.lists.push({ id: crates.lists.length + 1, name: 'Filed records', albums: [{ id: args.change.album }] });
          }
          return structuredClone(crates);
        }
        if (command === 'get_tracks') return window.testAlbumTracks?.[args.albumId] ?? window.testTracks ?? [{ path: 'test', title: 'Track' }];
        if (command === 'album_images') {
          (window.personalRequests ??= []).push(args);
          return {files:window.personalFiles ?? [],warning:null};
        }
        if (command === 'image_inventory') return {folders:[],total:0,pending:0,unreadable:0};
        if (command === 'get_atmospheres') return window.testSeries?.[args.style] ?? window.testPaintings ?? [];
        if (command === 'generated_images') return structuredClone(window.generatedItems || []);
        if (command === 'allow_atmosphere') {
          window.generatedItems.find(item => item.file === args.file).review.allowed = true;
          (window.testSeries[args.style] ??= []).push(args.file);
          return;
        }
        if (command === 'delete_atmosphere') {
          (window.deletedImages ??= []).push(args);
          if (window.testSeries?.[args.style]) window.testSeries[args.style] = window.testSeries[args.style].filter(file => file !== args.file);
          if (window.generatedItems) window.generatedItems = window.generatedItems.filter(item => item.file !== args.file);
          return;
        }
        if (command === 'painting_credit') return window.testCredits?.[args.file] ?? null;
        if (command === 'generate_atmospheres') {
          (window.generationRequests ??= []).push(args);
          if (window.generateTestImages) return window.generateTestImages(args);
          return [];
        }
      } },
      event: { listen: async (name, fn) => events.set(name, fn) },
      app: { getVersion: async () => 'test' },
      window: { getCurrentWindow: () => ({ isFullscreen: async () => false }) },
    };
  });
  await page.goto(new URL('../ui/index.html', import.meta.url).href);
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  input = await page.context().newCDPSession(page);
  now = Date.now() / 1000;
});
afterEach(() => page?.context().close());

// Exercise the real pointer, mouse, auxclick and browser history sequence.
async function mouseBack() {
  for (const [type, buttons] of [['mousePressed', 8], ['mouseReleased', 0]]) {
    await input.send('Input.dispatchMouseEvent', {type, button:'back', buttons, x:30, y:390, clickCount:1});
  }
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

test('mouse back dismisses one player layer at a time and keeps playback running', async () => {
  await down(); await up();
  await page.locator('#alTrack button').waitFor();
  const playback = await page.evaluate(() => state.playing.playbackId);
  await page.locator('#volumeToggle').click();
  await page.locator('#playerVolume.open').waitFor();
  await mouseBack();
  assert.equal(await page.locator('#volumeToggle').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => state.view), 'album');
  await page.locator('#albumMenuBtn').click();
  await page.locator('#albumGenre').click();
  await page.locator('#newAlbumGenre').click();
  await page.locator('#albumGenreInput').fill('Unsaved');
  await mouseBack();
  await page.locator('#newGenreDialog').waitFor({state:'hidden'});
  assert.equal(await page.locator('#genrePicker').isVisible(), true);
  assert.equal(await page.evaluate(() => window.genreAssignments), undefined);
  await mouseBack();
  await page.locator('#genrePicker').waitFor({state:'hidden'});
  assert.equal(await page.locator('#albumMenu').isVisible(), true);
  await mouseBack();
  assert.equal(await page.locator('#albumMenu').isVisible(), false);
  assert.equal(await page.evaluate(() => state.view), 'album');
  await mouseBack();
  await page.locator('#album').waitFor({state:'hidden'});
  await mouseBack();
  assert.deepEqual(await page.evaluate(() => [state.view, focused().title, state.playing.playbackId, !!state.playing.paused]),
    ['library', 'Record 20', playback, false]);
});

test('browser back commands dismiss search and preferences even when an input has focus', async () => {
  await page.keyboard.type('Record');
  await page.locator('#searchInput').press('Backspace');
  assert.equal(await page.locator('#searchInput').inputValue(), 'Recor');
  await page.keyboard.press('Alt+ArrowLeft');
  assert.equal(await page.locator('#search').isVisible(), false);
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=ai]').click();
  await page.locator('#keyInput2').focus();
  await page.locator('#keyInput2').dispatchEvent('keydown', {key:'BrowserBack', bubbles:true, cancelable:true});
  await page.locator('#ai').waitFor({state:'hidden'});
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=eq]').click();
  await page.locator('#eq').waitFor();
  const length = await page.evaluate(() => history.length);
  await page.goBack();
  await page.locator('#eq').waitFor({state:'hidden'});
  assert.equal(await page.locator('#menu').isVisible(), true);
  await page.goBack();
  await page.locator('#menu').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(() => history.length), length);
});

test('mouse back restores the previous crate and library selection after NEU', async () => {
  await page.evaluate(async () => {
    fillCrate(3);
    dateAlbum(2, Date.now()/1000);
    await loadAlbums();
    await albumCrates.load();
  });
  await page.locator('#cratePeek').click();
  await page.getByRole('button', {name:'Records, 3 records'}).click();
  await page.locator('#newAlbums').click();
  assert.equal(await page.evaluate(() => focused().title), 'Record 2');
  await mouseBack();
  assert.deepEqual(await page.evaluate(() => [state.albums.length, focused().title]), [3, 'Record 0']);
  await mouseBack();
  assert.deepEqual(await page.evaluate(() => [state.albums.length, focused().title]), [80, 'Record 20']);
});

// Send touch through the browser's input pipeline with a repeatable finger speed.
async function touch(type, x, elapsed = 16, y = 350) {
  now += elapsed / 1000;
  await input.send('Input.dispatchTouchEvent', {
    type, timestamp: now, touchPoints: x == null ? [] : [{ x, y, id: 1 }],
  });
}
const down = () => touch('touchStart', 600);
const move = (x, ms, y) => touch('touchMove', x, ms, y);
const up = ms => touch('touchEnd', null, ms);
async function position() {
  return page.evaluate(() => state.pos);
}
async function settled() {
  await page.waitForFunction(() => state.pos === state.target && Number.isInteger(state.pos));
  return position();
}

test('desktop remote and local player share transport, selected track and volume', async () => {
  const result = await page.evaluate(async () => {
    window.testTracks = [{path:'one', title:'First', artist:'First artist'}, {path:'two', title:'Second'}];
    const started = await desktopControl('play');
    const paused = await desktopControl('pause');
    const pausedAgain = await desktopControl('pause');
    await next();
    const second = await desktopControl('status');
    const volume = await desktopControl('setVolume', 43);
    await desktopControl('open');
    return {started, paused, pausedAgain, second, volume, saved:window.savedVolume, view:state.view};
  });
  assert.equal(result.started.title, 'First');
  assert.equal(result.started.artist, 'First artist');
  assert.equal(result.paused.playback, 'paused');
  assert.equal(result.pausedAgain.playback, 'paused');
  assert.equal(result.second.title, 'Second');
  assert.equal(result.second.playback, 'playing');
  assert.equal(result.volume, 43);
  assert.equal(result.saved, 43);
  assert.equal(result.view, 'library');
});

test('voice playback requires both a matching album and an unambiguous active HEOS room', async () => {
  const result = await page.evaluate(async () => {
    let players = [{pid:41, name:'Küche'}];
    window.testHeos = async () => ({players, groups:[], output:null});
    const play = (artist, room, album) => desktopControl('playArtist', null, {artist, room, album});
    const failures = [];
    for (const [artist, room, album] of [['Absent', 'Küche', null], ['Test', 'Küche', 'Absent'], ['Test', 'Absent', null]]) {
      try { await play(artist, room, album); } catch (e) { failures.push(String(e)); }
    }
    players.push({pid:42, name:'Kueche'});
    try { await play('Test', 'Küche', null); } catch (e) { failures.push(String(e)); }
    const before = (window.audioCommands || []).length;
    players = players.slice(0, 1);
    const chosen = await play('TEST', 'Kueche', 'record 6');
    return {before, failures, chosen, args:window.audioCommands.at(-1), status:desktopPlayback()};
  });
  assert.equal(result.before, 0);
  assert.equal(result.failures.length, 4);
  assert.match(result.failures[0], /Interpret/);
  assert.match(result.failures[1], /Album/);
  assert.match(result.failures[2], /Raum/);
  assert.match(result.failures[3], /Mehrere HEOS/);
  assert.deepEqual(result.chosen, {albumId:'000006',artist:'Test', album:'Record 6', room:'Küche', year:null});
  assert.deepEqual(result.args.requestedOutput, {pid:41, name:'Küche', select:true});
  assert.equal(result.status.playback, 'playing');
  assert.equal(result.status.album, 'Record 6');
  assert.equal(result.status.output, 41);
});

test('library music suggestions use playable collection records, genre aliases, explicit assignments and parent genres', async () => {
  const result = await page.evaluate(async () => {
    window.testAlbums = [
      {id:'broken', artist:'Offline', title:'A', genre:'Drum & Bass'},
      {id:'jungle', artist:'Bukem', title:'Journey', genre:'Misc'},
      {id:'twin', artist:'Bukem', title:'Journey', genre:'DnB'},
      {id:'release', artist:'Bukem', title:'Journey', members:['twin']},
      {id:'artist', artist:'Photek', title:'Modus', genre:'Drum & Bass'},
      {id:'other', artist:'Jazz band', title:'Mist', genre:'DnB'},
      {id:'raw', artist:'Grid', title:'Pulse', genre:'Drum-Bass'},
      {id:'fourth', artist:'Grid', title:'Zephyr', genre:'DnB'}
    ];
    window.testAlbumTracks = {broken:[]};
    window.testGenreState = {genres:[{name:'Jungle',parent:'Drum & Bass'}],albums:{
      jungle:{genre:'Jungle',origin:'user'}, release:{genre:'Jungle',origin:'user'},
      other:{genre:'Jazz',origin:'user',tag:'DnB'}
    }};
    window.genreSuggestions = [{artist:'Invented', album:'Fake', genre:'DnB'}];
    const search = query => desktopControl('findMusic', null, query);
    const variants = [];
    for (const genre of ['Drum-Bass','DnB','Drum & Bass','drum and bass']) variants.push(await search({genre}));
    const narrow = await search({genre:'DnB',artist:'photek',album:'MODUS'});
    const wrong = await search({genre:'DnB',artist:'Jazz band'});
    const none = await search({genre:'Never catalogued'});
    const any = await search({});
    const prior = (window.audioCommands || []).length;
    window.testHeos = async () => ({players:[{pid:42,name:'Küche'}],groups:[],output:null});
    const errors = [];
    for (const query of [{genre:'DnB',room:'Other'}, {genre:'Never catalogued',room:'Küche'}, {}]) {
      try { await desktopControl('playMusic',null,query); } catch (e) { errors.push(String(e)); }
    }
    const before = (window.audioCommands || []).length;
    const played = await desktopControl('playMusic',null,{genre:'dnb',artist:'Photek',room:'Kueche'});
    return {variants,narrow,wrong,none,any,prior,before,errors,played,request:window.audioCommands.at(-1)};
  });
  const expected = [
    {albumId:'jungle',artist:'Bukem',album:'Journey',genre:'Jungle',year:null},
    {albumId:'artist',artist:'Photek',album:'Modus',genre:'Drum & Bass',year:null},
    {albumId:'raw',artist:'Grid',album:'Pulse',genre:'Drum-Bass',year:null}
  ];
  for (const variant of result.variants) assert.deepEqual(variant,expected);
  assert.deepEqual(result.narrow,[expected[1]]);
  assert.deepEqual(result.wrong,[]);
  assert.deepEqual(result.none,[]);
  assert.equal(result.any.length,3);
  assert.equal(result.prior,0);
  assert.equal(result.before,0);
  assert.equal(result.errors.length,3);
  assert.match(result.errors[0],/Raum/);
  assert.match(result.errors[1],/Genre/);
  assert.deepEqual(result.played,{albumId:'artist',artist:'Photek',album:'Modus',room:'Küche',year:null});
  assert.deepEqual(result.request.requestedOutput,{pid:42,name:'Küche',select:true});
});

test('library music filters real album years before grouping, suggestions and confirmed playback', async () => {
  const result = await page.evaluate(async () => {
    const album = {artist:'Ambient Artist',title:'Same Title',genre:'Ambient'};
    window.testAlbums = [{...album,id:'new',year:2025},{...album,id:'old',year:2010},
      {...album,id:'missing',title:'Recorded 2010',year:null},{...album,id:'bad',title:'Unknown',year:0},
      {...album,id:'wrapped',year:2010,members:['old']},
      {...album,id:'other',year:2010,genre:'Jazz'}];
    window.testAlbumTracks = Object.fromEntries(window.testAlbums.map(({id}) => [id,[{path:id,title:'Track'}]]));
    const query = (year,genre='Ambient') => desktopControl('findMusic',null,{year,genre});
    const old = await query(2010), newer = await query(2025), absent = await query(2011);
    const onlyYear = await desktopControl('findMusic',null,{year:2025});
    const unknown = await desktopControl('findMusic',null,{album:'Recorded 2010'});
    const wrong = await desktopControl('findMusic',null,{year:2010,album:'Recorded 2010'});
    const errors = [];
    for (const year of [2011, '2010', 2010.1, 0, 10000]) {
      try { await desktopControl('playMusic',null,{genre:'Ambient',year}); } catch (e) { errors.push(String(e)); }
    }
    const before = (window.audioCommands || []).length;
    const played = await desktopControl('playMusic',null,{genre:'Ambient',year:2010});
    return {old,newer,absent,onlyYear,unknown,wrong,errors,before,played,request:window.audioCommands.at(-1)};
  });
  const expected = {albumId:'wrapped',artist:'Ambient Artist',album:'Same Title',genre:'Ambient',year:2010};
  assert.deepEqual(result.old,[expected]);
  assert.deepEqual(result.newer,[{...expected,albumId:'new',year:2025}]);
  assert.deepEqual(result.onlyYear,result.newer);
  assert.deepEqual(result.absent,[]);
  assert.deepEqual(result.wrong,[]);
  assert.equal(result.unknown[0].year,null);
  assert.equal(result.errors.length,5);
  assert.match(result.errors[0],/2011/);
  assert.equal(result.before,0);
  assert.deepEqual(result.played,{albumId:'wrapped',artist:expected.artist,album:expected.album,year:2010,room:'Dieser Computer'});
  assert.equal(result.request.path,'wrapped');
});

test('desktop NEU shares arrival cutoff and order with the library, including the instant a release expires', async () => {
  const values = await page.evaluate(async () => {
    const clock = 1800000000000, now = clock / 1000, cutoff = now - 28 * 86400;
    let current = clock;
    Date.now = () => current;
    const common = {artist:'Arrival artist', genre:'Ambient', year:2010};
    window.testAlbums = [
      {...common,id:'edge',title:'At boundary',first_seen:cutoff},
      {...common,id:'year',title:'Different year',first_seen:now,year:2025},
      {...common,id:'member',title:'Guest sleeve',first_seen:now+5},
      {...common,id:'group',title:'Complete release',members:['member'],first_seen:now-5},
      {...common,id:'fresh',title:'Younger',first_seen:now-2},
      {...common,id:'tie',title:'Another',first_seen:now-2},
      {...common,id:'last',title:'Last day',first_seen:cutoff+1},
      {...common,id:'prior',title:'Old',first_seen:cutoff-1},
      {...common,id:'none',title:'Unknown arrival'}
    ];
    window.testAlbumTracks = Object.fromEntries(window.testAlbums.map(({id}) => [id,[{path:id,title:id}]]));
    const find = extra => desktopControl('findCollectionMusic',null,{category:'new',...extra});
    const first = await find({genre:'Ambient',year:2010});
    const playback = await desktopControl('playCollectionMusic',null,{category:'new',genre:'Ambient',year:2010,artist:'Arrival artist'});
    const early = await find({album:'Last day'}); current += 1000;
    const expired = await find({album:'Last day'});
    const edge = await find({album:'At boundary'}), member = await find({album:'Guest sleeve'});
    let missed; try { await desktopControl('playCollectionMusic',null,{category:'new',album:'Old'}); } catch(e) { missed = String(e); }
    return {first:first.map(x=>x.album),playback,early:early.length,expired,edge,member,missed,started:window.audioCommands.map(x=>x.path)};
  });
  assert.deepEqual(values.first,['Another','Younger','Complete release']);
  assert(['Another','Younger','Complete release','Last day'].includes(values.playback.album));
  assert.equal(values.early,1);
  assert.deepEqual([values.expired,values.edge,values.member],[[],[],[]]);
  assert.match(values.missed,/NEU/);
  assert.deepEqual(values.started,[values.playback.albumId]);
});

test('desktop Crates preserves exact membership IDs, crate order and distinct artists with identical album titles', async () => {
  const values = await page.evaluate(async () => {
    const common = {genre:'Ambient',year:2025,title:'Night'};
    window.testAlbums = [
      {...common,id:'outside',artist:'Outside'}, {...common,id:'dupOutside',artist:'Inside'},
      {...common,id:'inside',artist:'Inside'}, {...common,id:'second',artist:'Same title'},
      {...common,id:'solo',title:'Earlier',artist:'Inside',year:2010}
    ];
    window.testAlbumTracks = Object.fromEntries(window.testAlbums.map(({id}) => [id,[{path:id,title:id}]]));
    const list = (name,ids) => ({name,albums:ids.map(id=>({id,artist:'stale display text',title:'stale title'}))});
    window.testCrates = {active:2,lists:[
      list('Im Café',['deleted','inside','solo']),list('Zweite',['second','inside']),
      list('Archiv',[]),list('ARCHIV',['outside']),list('Leer',[])]};
    const names = await desktopControl('listCrates');
    const find = extra => desktopControl('findCollectionMusic',null,{category:'crates',...extra});
    const named = await find({crateName:' IM CAFE\u0301 ',genre:'Ambient',year:2025});
    const combined = await find({year:2025});
    const empty = await find({crateName:'Leer'});
    const outside = await find({crateName:'Im Café',artist:'Outside'});
    const errors = [];
    for (const [action,q] of [
      ['findCollectionMusic',{category:'crates',crateName:'Im Caf'}],
      ['playCollectionMusic',{category:'crates',crateName:'Archiv'}],
      ['playCollectionMusic',{category:'crates',crateName:'Leer'}],
      ['playCollectionMusic',{category:'new',crateName:'Leer'}],
      ['playCollectionMusic',{genre:'Ambient'}],
      ['playMusic',{category:'crates',genre:'Ambient'}],
      ['playCollectionMusic',{category:'crates',crateName:'Im Café',album:'Night',room:'Unreachable'}]
    ]) { try { await desktopControl(action,null,q); } catch(e) { errors.push(String(e)); } }
    const before = (window.audioCommands || []).length;
    const played = await desktopControl('playCollectionMusic',null,{category:'crates',crateName:'Im Café',album:'Night',artist:'Inside',genre:'Ambient',year:2025});
    window.testCrates.lists = [];
    const noCrates = await find({});
    return {names,named,combined,empty,outside,errors,before,played,track:window.audioCommands.at(-1).path,noCrates};
  });
  assert.deepEqual(values.names,['Im Café','Zweite','Archiv','ARCHIV','Leer']);
  assert.deepEqual(values.named,[{albumId:'inside',artist:'Inside',album:'Night',genre:'Ambient',year:2025}]);
  assert.deepEqual(values.combined.map(item=>item.artist),['Inside','Same title','Outside']);
  assert.deepEqual([values.empty,values.outside,values.noCrates],[[],[],[]]);
  assert.equal(values.errors.length,7);
  assert.match(values.errors[0],/nicht gefunden/);
  assert.match(values.errors[1],/Mehrere/);
  assert.match(values.errors[6],/HEOS-Raum/);
  assert.equal(values.before,0);
  assert.equal(values.played.artist,'Inside');
  assert.equal(values.track,'inside');
});

test('other album excludes the paused release, its members and duplicate editions, rotates through playable crate entries and keeps exact-ID selection', async () => {
  const values = await page.evaluate(async () => {
    const album = {artist:'Töne',genre:'Ambient',year:2025,first_seen:Date.now()/1000};
    window.testAlbums = [
      {...album,id:'a',title:'Nacht!',members:['guest']}, {...album,id:'b',title:'Noon'},
      {...album,id:'copy',artist:'Toene',title:'nacht',year:2010}, {...album,id:'bad',title:'Offline'},
      {...album,id:'guest',artist:'Guest',title:'Other sleeve'}, {...album,id:'c',title:'Morning'},
      {...album,id:'sameTitle',artist:'Other Artist',title:'Nacht!'}
    ];
    const order=['a','bad','b','copy','guest','c','sameTitle'];
    window.testCrates={lists:[{name:'Zeit',albums:order.map(id=>({id}))}]};
    window.testAlbumTracks=Object.fromEntries(window.testAlbums.map(({id})=>[id,id==='bad' ? [] : [{path:id,title:id}]]));
    const query={category:'crates',crateName:'Zeit',genre:'Ambient'};
    const play=(action,body)=>desktopControl(action,null,body);
    const chosen=await play('playMusicById',{...query,albumId:'a'});
    const paused=await desktopControl('pause');
    const before=(window.audioCommands||[]).length;
    const rejected=await play('findOtherMusic',{...query,excludeAlbumIds:['b','c','sameTitle']});
    const exactCopyForOther=await play('findOtherMusic',{albumId:'copy'});
    let empty;try{await play('playOtherMusic',{...query,excludeAlbumIds:['b','c','sameTitle']});}catch(e){empty=String(e);}
    const unchanged=desktopPlayback();
    const wrong=await play('findOtherMusic',{category:'new',year:2010});
    const first=await play('findOtherMusic',query), second=await play('findOtherMusic',query);
    const after=window.audioCommands.length;
    const rotations=[];
    for(let i=0;i<5;i++)rotations.push((await play('playOtherMusic',query)).albumId);
    await play('playMusicById',{...query,albumId:'b'});
    const excluded=await play('findOtherMusic',{...query,excludeAlbumIds:['a']});
    const exact=await play('playMusicById',{albumId:'copy'});
    const prior=window.audioCommands.length;const errors=[];
    for(const [action,body] of [
      ['playMusicById',{}], ['playMusicById',{albumId:'missing'}], ['playMusicById',{albumId:'copy',year:2025}],
      ['playOtherMusic',{category:'new',crateName:'Zeit'}], ['playOtherMusic',{albumId:'a'}],
      ['playOtherMusic',{excludeAlbumIds:'b'}], ['playOtherMusic',{excludeAlbumIds:Array(129).fill('id')}],
      ['playOtherMusic',{...query,room:'Unreachable'}]
    ]){try{await play(action,body);}catch(e){errors.push(String(e));}}
    return {chosen,paused,rejected,empty,unchanged,exactCopyForOther,wrong,first:first.map(x=>x.albumId),second:second.map(x=>x.albumId),
      before,after,rotations,excluded:excluded.map(x=>x.albumId),exact,prior,actual:window.audioCommands.length,errors};
  });
  assert.equal(values.chosen.albumId,'a');
  assert.equal(values.paused.playback,'paused');
  assert.deepEqual(values.rejected,[]);
  assert.deepEqual(values.exactCopyForOther,[]);
  assert.deepEqual(values.wrong,[]);
  assert.match(values.empty,/kein anderes abspielbares Album/);
  assert.equal(values.unchanged.playback,'paused');
  assert.equal(values.before,values.after);
  assert.deepEqual(values.first,['b','c','sameTitle']);
  assert.deepEqual(values.second,['c','sameTitle','b']);
  assert.deepEqual(values.rotations,['b','c','sameTitle','a','b']);
  assert.deepEqual(values.excluded,['c','sameTitle']);
  assert.equal(values.exact.albumId,'copy');
  assert.equal(values.actual,values.prior);
  assert.equal(values.errors.length,8);
});
test('open music shuffles logical albums without repeats, preserves filter-specific cycles and records only confirmed starts', async () => {
  const values = await page.evaluate(async () => {
    const album={artist:'Studio',genre:'Ambient',year:2010,first_seen:Date.now()/1000};
    window.testAlbums=[
      {...album,id:'a',title:'Alpha',members:['guest']},{...album,id:'bad',title:'Broken'},
      {...album,id:'b',title:'Beta'},{...album,id:'guest',artist:'Guest',title:'Guest appearance'},
      {...album,id:'c',title:'Gamma'},{...album,id:'copy',artist:'STUDIO',title:'ALPHA'},
      {...album,id:'out',title:'Out',genre:'Jazz',year:2025}
    ];
    const order=['a','bad','b','guest','c','copy'];
    window.testCrates={lists:['One','Two'].map(name=>({name,albums:order.map(id=>({id}))}))};
    window.testAlbumTracks=Object.fromEntries(window.testAlbums.map(({id})=>[id,id==='bad' ? [] : [{path:id,title:id}]]));
    const query={genre:'Ambient',year:2010,category:'crates'};
    const play=(action,input)=>desktopControl(action,null,input);
    async function seeded(seed,run) {
      const original=Math.random;
      Math.random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
      try{return await run();}finally{Math.random=original;}
    }
    const seq={One:[],Two:[]}, seeds={One:1,Two:12345};
    for(let i=0;i<6;i++)for(const crateName of ['One','Two']){
      // Leave both scoped histories intact while resetting the active record to the same neutral album.
      await play('playMusicById',{albumId:'out'});
      const chosen=await seeded(seeds[crateName]+i,()=>play('playCollectionMusic',{...query,crateName}));
      seq[crateName].push(chosen.album.toLowerCase());
    }
    await play('playMusicById',{albumId:'copy'});
    await desktopControl('pause');
    const paused=desktopPlayback();
    const onGlobal=(action,seed)=>seeded(seed,()=>play(action,{artist:'Studio',genre:'Ambient',year:2010}));
    // Failed output/decoder confirmation must not consume this choice.
    window.testPlayError='Output rejected';let failure;
    try{await onGlobal('playMusic',99);}catch(e){failure=String(e);}
    const failed=window.audioCommands.at(-1).path;
    window.testPlayError=null;
    const confirmed=await onGlobal('playArtist',99);
    const global=[confirmed.album.toLowerCase()];
    for(let i=0;i<5;i++)global.push((await onGlobal(i%2?'playArtist':'playMusic',200+i)).album.toLowerCase());
    const exact=await play('playMusicById',{albumId:'copy'});
    const named=await play('playMusic',{artist:'Studio',album:'Beta'});
    return {seq,paused,failure,failed,confirmed,global,exact,named};
  });
  const expected=['alpha','beta','gamma'];
  for(const seq of [values.seq.One,values.seq.Two,values.global]){
    assert.deepEqual(seq.slice(0,3).sort(),expected);
    assert.deepEqual(seq.slice(3).sort(),expected);
    assert.notEqual(seq[2],seq[3]);
  }
  assert.notDeepEqual(values.seq.One,values.seq.Two);
  assert(values.seq.One.join('/')!=='alpha/beta/gamma/alpha/beta/gamma');
  assert.equal(values.paused.playback,'paused');
  assert.equal(values.paused.albumId,'copy');
  assert.match(values.failure,/Output rejected/);
  assert.equal(values.failed,values.confirmed.albumId);
  assert.notEqual(values.confirmed.album.toLowerCase(),'alpha');
  assert.equal(values.exact.albumId,'copy');
  assert.equal(values.named.albumId,'b');
});

test('open music safely replays a sole playable album and never broadens an empty or expired category', async () => {
  const values=await page.evaluate(async()=>{
    const now=Date.now()/1000;
    window.testAlbums=[
      {id:'yes',artist:'Sole',title:'Solo',genre:'Solo',first_seen:now},
      {id:'offline',artist:'Sole',title:'Offline',genre:'Solo',first_seen:now},
      {id:'old',artist:'Else',title:'Outside',genre:'Else',first_seen:now-29*86400}
    ];
    window.testAlbumTracks={offline:[],yes:[{path:'yes',title:'Solo'}],old:[{path:'old',title:'Outside'}]};
    const years=[];
    for(let i=0;i<3;i++)years.push((await desktopControl('playCollectionMusic',null,{category:'new'})).albumId);
    window.testAlbumTracks.yes=[];
    let missing;try{await desktopControl('playCollectionMusic',null,{category:'new'});}catch(e){missing=String(e);}
    return {years,missing,tracks:window.audioCommands.filter(item=>item.command==='play_track').map(item=>item.path)};
  });
  assert.deepEqual(values.years,['yes','yes','yes']);
  assert.deepEqual(values.tracks,['yes','yes','yes']);
  assert.match(values.missing,/abspielbaren Titel/);
});

test('cover lookup distinguishes missing artwork and reserves AI offers for an individual search', async () => {
  await page.evaluate(async () => {
    window.coverResult = {status: 'no_front_cover'};
    await findCovers([focused()], true);
  });
  assert.equal(await page.locator('#toast').textContent(), 'Release found, but no front cover was available');
  assert.equal(await page.evaluate(() => window.coverRequest.step.offer_ai), true);
  await page.evaluate(async () => {
    window.coverResult = {status: 'no_match'};
    await findCovers([focused()]);
  });
  assert.equal(await page.evaluate(() => window.coverRequest.step.offer_ai), false);
});

test('MP3 cover writing is opt-in, persists, and reports tag errors after a cover upgrade', async () => {
  const run = async single => page.evaluate(async single => {
    window.coverResult = {status:'updated', file:'new.jpg', source:{provider:'Test'},
      tags: single ? {written:2, queued:1, failed:1, first_error:'missing.mp3'} : {}};
    await findCovers([focused()], single);
    return window.coverRequest.writeMp3Covers;
  }, single);
  assert.equal(await run(false), false);
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=settings]').click();
  await page.locator('#writeMp3Covers').check();
  await page.reload();
  await page.locator('#crate .sleeve').first().waitFor();
  assert.equal(await run(true), true);
  assert.match(await page.locator('#coverProgress').textContent(), /2 MP3 tag\(s\) updated.*1 MP3 file\(s\) busy.*retry automatically.*1 MP3 tag\(s\) failed.*missing.mp3/);
  assert.equal(await run(false), true);
});

test('the bottom fan browses a crate across navigation, playback and refresh, then restores the library', async () => {
  await page.evaluate(async () => {
    fillCrate(3);
    dateAlbum(2, Date.now()/1000);
    dateAlbum(19, Date.now()/1000);
    await loadAlbums();
    await albumCrates.load();
  });
  await page.locator('#cratePeek').tap();
  await page.getByRole('button', {name:'Records, 3 records'}).tap();
  assert.equal(await page.locator('#libraryCrateName').textContent(), 'Records');
  assert.equal(await page.locator('#counter').textContent(), '0001 / 0003');
  await page.locator('#newAlbums').click();
  assert.deepEqual(await page.evaluate(() => state.albums.map(a => a.title)), ['Record 2']);
  await page.locator('#newAlbums').click();
  await page.locator('#indexMode').click();
  await page.keyboard.press('ArrowRight');
  await settled();
  await down(); await up();
  await page.locator('#alTrack button').waitFor();
  assert.equal(await page.locator('#alTitle').textContent(), 'Record 1');
  await page.locator('#backBtn').click();
  await page.evaluate(() => refreshLibrary());
  assert.equal(await page.locator('#counter').textContent(), '0002 / 0003');
  await page.locator('#closeLibraryCrate').click();
  assert.equal(await page.evaluate(() => focused().title), 'Record 20');
  assert.equal(await page.evaluate(() => state.albums.length), 80);
});

async function finishTrack() {
  await page.evaluate(() => emitPlayback('track-ended', state.playing.playbackId));
}

test('starting mid-crate follows saved order beyond five albums after leaving the crate', async () => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(async () => {
    fillCrate(9);
    await invoke('library_crates', {change:{type:'reorder', id:1, album:'000007', index:2}});
    await albumCrates.load();
    window.testTracks = ['One', 'Two'].map(title => ({title, path:title}));
  });
  await page.locator('#cratePeek').tap();
  await page.locator('#browseCrates button').first().tap();
  await page.locator('#indexMode').click(); // Browse by artist, play in crate order.
  await page.keyboard.press('ArrowRight');
  await settled();
  await down(); await up();
  await page.locator('#alTrack button').first().waitFor();
  assert.equal(await page.locator('#alTitle').textContent(), 'Record 1');
  await page.locator('#backBtn').click();
  await page.locator('#closeLibraryCrate').click();
  await page.locator('#nowPlaying').click();
  for (const title of ['Record 7', 'Record 2', 'Record 3', 'Record 4', 'Record 5', 'Record 6', 'Record 8']) {
    await finishTrack();
    await page.waitForFunction(() => state.playing.index === 1);
    await finishTrack();
    await page.waitForFunction(t => state.playing.album.title === t && state.playing.index === 0, title);
  }
  await finishTrack();
  await finishTrack();
  await page.waitForFunction(() => state.playing.ended);
  assert.equal(await page.locator('#alTitle').textContent(), 'Record 8');
});

test('a queued crate selection carries its sequence and switching to a library album ends it', async () => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(async () => { fillCrate(8); await albumCrates.load(); });
  await page.keyboard.press('Enter');
  await page.locator('#backBtn').click();
  await page.locator('#cratePeek').click();
  await page.locator('#browseCrates button').first().click();
  await page.locator('#crate').press('Enter');
  const waiting = page.locator('.queued-cover');
  await waiting.waitFor();
  assert.equal(await waiting.count(), 1);
  await finishTrack();
  await page.waitForFunction(() => state.playing.album.title === 'Record 0');
  assert.equal(await page.evaluate(() => state.playing.remaining.length), 7);
  await finishTrack();
  await page.waitForFunction(() => state.playing.album.title === 'Record 1');
  await page.locator('#backBtn').click();
  await page.locator('#closeLibraryCrate').click();
  await page.locator('#crate').press('Enter');
  await waiting.press('ArrowUp');
  await page.waitForFunction(() => state.playing.album.title === 'Record 20');
  await finishTrack();
  await page.waitForFunction(() => state.playing.ended);
  assert.equal(await page.locator('#alTitle').textContent(), 'Record 20');
});

test('Order follows the crate editor and is the default each time a crate opens', async () => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(async () => { fillCrate(3); await albumCrates.load(); });
  const mode = page.locator('#indexMode'), label = page.locator('#indexModeLabel');
  const titles = () => page.evaluate(() => state.albums.map(album => album.title));
  await mode.click();
  await mode.click();
  assert.equal(await label.textContent(), 'Genre');

  await page.locator('#cratePeek').click();
  await page.locator('#browseCrates button').first().click();
  assert.equal(await label.textContent(), 'Order');
  assert.ok(await page.locator('#indexLetters').isHidden());
  assert.ok(await page.locator('#indexGenres').isHidden());
  await page.locator('#editLibraryCrate').click();
  const covers = page.locator('#fanCovers .fan-cover');
  const first = await covers.first().boundingBox(), last = await covers.last().boundingBox();
  await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2, {steps: 10});
  await page.mouse.up();
  await page.locator('#fanClose').click();
  const arranged = ['Record 2', 'Record 0', 'Record 1'];
  assert.deepEqual(await titles(), arranged);
  await page.evaluate(() => refreshLibrary());
  assert.deepEqual(await titles(), arranged);

  for (const name of ['Artist', 'Album', 'Genre', 'Order']) {
    await mode.click();
    assert.equal(await label.textContent(), name);
    if (name === 'Album') assert.deepEqual(await titles(), ['Record 0', 'Record 1', 'Record 2']);
  }
  assert.deepEqual(await titles(), arranged);
  await mode.click();
  await page.locator('#closeLibraryCrate').click();
  assert.equal(await label.textContent(), 'Genre');
  await page.locator('#cratePeek').click();
  await page.locator('#browseCrates button').first().click();
  assert.equal(await label.textContent(), 'Order');
  assert.equal(await page.locator('#capTitle').textContent(), 'Record 2');
});

test('crate settings open the current crate for editing and return to its records', async () => {
  const settings = page.getByRole('button', {name: 'Crate settings'});
  assert.ok(await settings.isHidden());
  await page.evaluate(async () => { fillCrate(3); await albumCrates.load(); });
  await page.locator('#cratePeek').click();
  await page.locator('#browseCrates button').first().click();
  await settings.focus();
  await page.keyboard.press('Space');
  await page.getByRole('heading', {name: 'Crate settings'}).waitFor();
  assert.equal(await page.locator('#fanName').textContent(), 'Records');
  assert.ok(await page.locator('#crateShelf').isHidden());
  await page.locator('#fanRename').click();
  await page.locator('#fanNameInput').fill('Ambient');
  await page.locator('#fanNameInput').press('Enter');
  await page.locator('#fanClose').click();
  assert.equal(await page.locator('#libraryCrateName').textContent(), 'Ambient');
  assert.equal(await page.locator('#counter').textContent(), '0001 / 0003');
  assert.ok(await settings.evaluate(el => el === document.activeElement));
});

test('crate sleeves fly from the chosen stack to their slots and return to its bottom preview', async () => {
  await page.evaluate(async () => { fillCrate(4); await albumCrates.load(); });
  await page.locator('#cratePeek').tap();
  const choice = page.locator('#browseCrates button').first();
  const passage = await choice.evaluate(async b => {
    await Promise.allSettled(b.parentNode.getAnimations({subtree:true}).map(a => a.finished));
    const centre = el => {
      const r = el.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    };
    const source = centre(b.querySelector('.cc[data-album-id="000000"]'));
    b.click();
    const record = document.querySelector('#crate .sleeve[data-index="0"]');
    const animation = record.getAnimations()[0];
    animation.pause();
    animation.currentTime = 0;
    const start = centre(record);
    animation.currentTime = 300;
    const lifted = centre(record);
    await Promise.all(crateMotion.flights.map(f => { f.finish(); return f.finished; }));
    const slot = centre(record);
    $('closeLibraryCrate').click();
    const back = record.getAnimations()[0];
    back.pause();
    back.currentTime = 0;
    const returning = centre(record);
    back.currentTime = back.effect.getComputedTiming().endTime;
    const landed = centre(record);
    const preview = centre(document.querySelector('#cratePeek .cc[data-album-id="000000"]'));
    for (const f of crateMotion.flights) f.finish();
    return {source, start, lifted, slot, returning, landed, preview};
  });
  const near = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1]) < 2;
  assert.ok(near(passage.start, passage.source));
  assert.ok(passage.lifted[1] < passage.start[1] && passage.lifted[1] > passage.slot[1]);
  assert.ok(near(passage.returning, passage.slot));
  assert.ok(near(passage.landed, passage.preview));
  await page.locator('.returning-sleeves').waitFor({state:'detached'});
  assert.equal(await page.evaluate(() => focused().title), 'Record 20');
});

test('reduced motion opens and closes a filled crate immediately', async () => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(async () => { fillCrate(3); await albumCrates.load(); });
  await page.locator('#cratePeek').tap();
  await page.locator('#browseCrates button').first().tap();
  assert.equal(await page.locator('#crate').evaluate(el => el.getAnimations({subtree:true}).length), 0);
  await page.locator('#closeLibraryCrate').tap();
  assert.equal(await page.locator('.returning-sleeves').count(), 0);
  assert.equal(await page.evaluate(() => focused().title), 'Record 20');
});

test('empty crates survive a library refresh and can be closed with the keyboard', async () => {
  await page.evaluate(async () => { fillCrate(0); await albumCrates.load(); });
  await page.locator('#cratePeek').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await page.evaluate(() => refreshLibrary());
  assert.equal(await page.locator('#capTitle').textContent(), 'This crate is empty');
  assert.equal(await page.locator('#crate .sleeve').count(), 0);
  assert.ok(await page.locator('#onboard').isHidden());
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => focused().title), 'Record 20');
});

test('cover research and using its match each require confirmation in the player', async () => {
  await page.route('https://coverartarchive.org/**', route => route.request().url().endsWith('/front')
    ? route.fulfill({ contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="900"/>' })
    : route.fulfill({ status: 404 }));
  await page.evaluate(() => {
    window.coverReplies = {
      lookup: {status: 'offer_research'},
      research: {status: 'review_covers', choices: [{label: 'Test Artist — Test Album', location: {provider: 'music_brainz', id: 'confirmed-group'}}]},
      use_release: {status: 'already_large_enough'},
    };
  });
  await down(); await up();
  const start = async () => {
    await page.locator('#albumMenuBtn').click();
    await page.locator('#findAlbumCover').click();
  };
  const ask = page.getByRole('dialog', {name: 'Identify album with AI?'});
  const review = page.getByRole('dialog', {name: 'Use this release?'});
  await start();
  assert.match(await ask.innerText(), /one paid web search/);
  await mouseBack();
  await ask.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(() => state.view), 'album');
  assert.deepEqual(await page.evaluate(() => window.coverSteps.map(s => s.type)), ['lookup']);
  await start();
  await ask.getByRole('button', {name: 'Search with AI'}).click();
  assert.match(await review.innerText(), /Test Artist — Test Album/);
  await page.waitForFunction(() => document.querySelector('#coverPreview img')?.naturalWidth === 1000);
  const artwork = review.locator('#coverPreview img');
  assert.equal(await review.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
  assert.equal(await review.locator('#coverBackdrop').getAttribute('src'), await artwork.getAttribute('src'));
  assert.ok((await artwork.boundingBox()).width >= 400);
  assert.equal(await artwork.evaluate(el => getComputedStyle(el).objectFit), 'contain');
  await page.setViewportSize({width: 390, height: 660});
  assert.ok((await artwork.boundingBox()).width >= 280);
  assert.ok(await review.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press('Escape');
  await review.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(() => window.coverSteps.map(s => s.type)), ['lookup', 'lookup', 'research']);
  await start();
  await ask.getByRole('button', {name: 'Search with AI'}).click();
  await review.getByRole('button', {name: 'Use cover'}).click();
  await page.waitForFunction(() => window.coverRequest.step.type === 'use_release');
  assert.equal(await page.evaluate(() => window.coverRequest.step.location.id), 'confirmed-group');
});

test('the player keeps cover research progress visible until it finishes and retains the checked sources', async () => {
  await down(); await up();
  await page.evaluate(() => {
    window.coverResult = new Promise(resolve => { window.finishCoverLookup = resolve; });
  });
  await page.locator('#albumMenuBtn').click();
  await page.locator('#findAlbumCover').click();
  const progress = page.locator('#coverSearchStatus');
  for (const source of ['MusicBrainz', 'TheAudioDB']) {
    await page.evaluate(source => window.emitPlayback('cover-search-progress', {
      albumId: state.viewAlbum.id, source, message: 'Checking ' + source,
    }), source);
    assert.equal(await progress.innerText(), 'Checking ' + source);
  }
  await page.clock.install();
  await page.clock.fastForward(10000);
  assert.ok(await progress.isVisible());
  await page.evaluate(() => window.finishCoverLookup({status:'no_front_cover'}));
  await progress.waitFor({state:'hidden'});
  await page.clock.fastForward(10000);
  await page.locator('#albumMenuBtn').click();
  assert.match(await page.locator('#coverSearchResult').innerText(), /no front cover.*MusicBrainz, TheAudioDB/i);
});

test('choosing among cover editions uses the selected provider without a paid search', async () => {
  await page.route('https://r2.theaudiodb.com/**', route => route.request().url().endsWith('/2.jpg')
    ? route.fulfill({ contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"/>' })
    : route.fulfill({ status: 404 }));
  await page.evaluate(() => {
    const choices = ['2001', '2020'].map((year, i) => ({
      label: 'Album · ' + year,
      location: {provider:'the_audio_db', id:String(i+1), image:`https://r2.theaudiodb.com/images/media/album/thumb/${i+1}.jpg`},
    }));
    window.coverReplies = { lookup:{status:'review_covers', choices}, use_release:{status:'already_large_enough'} };
  });
  await down(); await up();
  await page.locator('#albumMenuBtn').click();
  await page.locator('#findAlbumCover').click();
  const dialog = page.getByRole('dialog', {name:'Choose a front cover'});
  const use = dialog.getByRole('button', {name:'Use cover'});
  assert.ok(await use.isDisabled());
  await dialog.getByText('Cover preview unavailable').waitFor();
  await dialog.getByRole('radio', {name:/2020/}).check();
  await page.waitForFunction(() => document.querySelector('#coverPreview img')?.naturalWidth === 800);
  assert.equal(await dialog.locator('#coverPreview img').getAttribute('alt'), 'Album · 2020');
  await use.click();
  await page.waitForFunction(() => window.coverRequest.step.type === 'use_release');
  assert.deepEqual(await page.evaluate(() => window.coverSteps.map(step => step.type)), ['lookup','use_release']);
  assert.equal(await page.evaluate(() => window.coverRequest.step.location.id), '2');
});

test('long genre lists leave room between the remove buttons and the scrollbar', async () => {
  await page.setViewportSize({width:960, height:560});
  await page.evaluate(() => {
    const tags = Array.from({length:24}, (_, i) => ({
      key:'dj' + i, variants:['DJ ' + i], genre:'Electronic', albums:1, artists:[],
    }));
    window.testGenreInventory = {tags, broad:[], records:24, untagged:0};
    return openGenres({tab:'tags'});
  });
  await page.locator('#genreBoard .tchip.genre').click();
  const list = page.locator('#popTags');
  const remove = list.getByRole('button', {name:'Take DJ 15 out', exact:true});
  await remove.scrollIntoViewIfNeeded();
  const offset = await list.evaluate(ul => ul.scrollTop);
  assert.ok(offset > 0);
  const row = await remove.boundingBox(), area = await list.boundingBox();
  const pop = await page.locator('#genrePop').boundingBox();
  assert.ok(pop.y >= 0 && pop.y + pop.height <= 560);
  assert.ok(Math.abs(pop.x + pop.width - area.x - area.width) <= 2);
  assert.ok(area.x + area.width - row.x - row.width >= 12);
  assert.ok(row.width >= 28 && row.height >= 28);
  await remove.click({position:{x:row.width - 3, y:row.height / 2}});
  await page.locator('#genreBoard [data-key=dj15]').waitFor();
  assert.equal(await list.locator('li').count(), 23);
  assert.equal(await list.evaluate(ul => ul.scrollTop), offset);
});

test('genre sorting remembers custom instructions, including an empty preference', async () => {
  await setApiKey('ai', 'fixture-key');
  const field = page.getByLabel('Genre sorting instructions', {exact:false});
  await page.evaluate(() => openGenres({tab:'sort'}));
  assert.match(await field.inputValue(), /Ambient/);
  const rule = 'Ambient als eigenes Genre vorschlagen.';
  await field.fill(rule);
  await page.reload();
  await page.evaluate(() => openGenres({tab:'sort'}));
  assert.equal(await field.inputValue(), rule);
  await page.locator('#sortResearch').check();
  assert.match(await page.locator('#sortEstimate').textContent(), /4 GPT-6 Luna requests.*up to 4 at a time.*GPT-6.1 Terra/);
  await page.locator('#startSort').click();
  const request = await page.evaluate(() => window.sortRequest);
  assert.equal(request.instructions, rule);
  assert.equal(request.research, true);
  await field.fill('');
  await page.reload();
  assert.equal(await field.inputValue(), '');
});

test('MP3 genre tags are opt-in and apply only when a suggestion is accepted', async () => {
  const openReview = () => page.evaluate(async () => {
    window.genreSuggestions = [{album_id:'000014',genre:'Electronic',artist:'Test',title:'Record',confidence:.9}];
    await openGenres({tab:'review'});
  });
  const toggle = page.getByRole('switch', {name:'Replace MP3 genre tags when I accept suggestions'});
  await openReview();
  assert.equal(await toggle.isChecked(), false);
  await page.locator('#acceptAll').click();
  await page.waitForFunction(() => window.reviewRequest?.writeMp3Tags === false);
  await page.locator('#reviewList .rrow').waitFor({state:'detached'});
  await page.locator('[data-tab=sort]').click();
  await toggle.check();
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  await openReview();
  assert.equal(await toggle.isChecked(), true);
  await page.locator('#rejectAll').click();
  await page.waitForFunction(() => window.reviewRequest?.reject.length === 1 && !window.reviewRequest.writeMp3Tags);
  await page.locator('#reviewList .rrow').waitFor({state:'detached'});
  await page.locator('[data-tab=sort]').click();
  await page.locator('[data-tab=review]').click();
  await page.locator('#acceptSure').click();
  await page.waitForFunction(() => window.reviewRequest?.writeMp3Tags === true);
  assert.match(await page.locator('#genreStatus').textContent(), /2 MP3 files/);
});

test('genre research shows the uncertain count and uses the lookup total for progress', async () => {
  await setApiKey('ai', 'fixture-key');
  await page.evaluate(() => {
    window.sortResult = new Promise(resolve => { window.finishSort = resolve; });
    return openGenres({tab:'sort'});
  });
  await page.locator('#sortResearch').check();
  await page.locator('#startSort').click();
  await page.evaluate(() => window.emitPlayback('genre-progress', {stage:'Sorting', done:75, total:80, uncertain:51}));
  assert.match(await page.locator('#sortProgressText').textContent(), /51 uncertain so far/);
  await page.evaluate(() => window.emitPlayback('genre-progress', {stage:'Researching', done:1, total:52, uncertain:52}));
  assert.equal(await page.locator('#sortProgressText').textContent(), 'Web lookups finished · 1 of 52');
  await page.locator('#cancelSort').click();
  await page.waitForFunction(() => window.cancelledSort);
  await page.evaluate(() => window.emitPlayback('genre-progress', {stage:'Researching', done:2, total:52, uncertain:52}));
  assert.match(await page.locator('#sortProgressText').textContent(), /Stopping/);
  await page.evaluate(() => window.finishSort({suggestions:0, uncertain:52, attempted:2, failed:1}));
  await page.waitForFunction(() => document.getElementById('genreStatus').textContent.includes('2 of 52'));
  assert.match(await page.locator('#genreStatus').textContent(), /1 failed/);
});

test('NEU shows recent releases newest first, restores the bookmark and expires automatically', async () => {
  const button = page.locator('#newAlbums');
  assert.ok(await button.isDisabled());
  await page.clock.install();
  await page.evaluate(async () => {
    const cutoff = Math.floor(Date.now() / 1000) - 28 * 86400;
    dateAlbum(3, cutoff + 60);
    dateAlbum(5, cutoff + 90);
    dateAlbum(7, cutoff);
    await loadAlbums();
  });
  await button.click();
  assert.deepEqual(await page.evaluate(() => state.albums.map(a => a.title)), ['Record 5', 'Record 3']);
  await button.click();
  assert.equal(await page.evaluate(() => focused().title), 'Record 20');
  await button.click();
  await page.locator('#indexLetters button:enabled').first().click();
  assert.equal(await button.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => state.albums.length), 80);
  await button.click();
  await page.clock.fastForward(100000);
  assert.ok(await button.isDisabled());
  assert.equal(await page.evaluate(() => state.albums.length), 80);
});

test('a left swipe moves the sleeve right and a library refresh preserves its position', async () => {
  await down();
  await move(540);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const offset = await page.locator('.sleeve[data-index="20"]').evaluate(el =>
    new DOMMatrix(getComputedStyle(el).transform).m41);
  assert.ok(Math.abs(offset - 60) < 2, 'a 60 px left swipe moved the sleeve by ' + offset);
  const held = await position();
  await page.evaluate(() => { window.refreshDone = window.refreshLibrary(); });
  assert.equal(await position(), held);
  await up(220);
  assert.equal(await settled(), 19);
  await page.evaluate(() => window.refreshDone);
  assert.equal(await page.locator('#capTitle').textContent(), 'Updated record');
});

for (const sign of [-1, 1]) {
  test('small lift jitter keeps the committed swipe direction ' + sign, async () => {
    await down();
    await move(600 + sign * 30);
    await move(600 + sign * 74);
    // A pause followed by 5 px of fingertip roll in the opposite direction.
    await move(600 + sign * 73, 200);
    await move(600 + sign * 69, 16);
    await up(1);
    assert.equal(await settled(), 20 + sign);
  });
}

test('a cancelled flick settles on the sleeve under the finger', async () => {
  await down();
  await move(555);
  await move(510);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const nearest = await page.evaluate(() => Math.round(state.target));
  await touch('touchCancel', null);
  assert.equal(await settled(), nearest);
  assert.equal(await page.locator('#album').isVisible(), false);
});

test('a fast flick glides, and another touch catches it without opening an album', async () => {
  await down();
  await move(530);
  await move(460);
  await up();
  const end = await page.evaluate(() => state.target);
  assert.ok(end >= 15 && end <= 18, 'unexpected flick destination ' + end);
  await down();
  const caught = await position();
  await page.waitForTimeout(120);
  assert.equal(await position(), caught);
  await up();
  assert.equal(await settled(), Math.round(caught));
  assert.equal(await page.locator('#album').isVisible(), false);
});

test('a deliberate reversal before lifting changes the landing sleeve', async () => {
  await down();
  await move(365);
  await move(390);
  await move(520);
  await up(220);
  assert.equal(await settled(), 20);
});

test('changing direction at the collection edge moves immediately', async () => {
  await page.keyboard.press('Home');
  assert.equal(await settled(), 0);
  await down();
  await move(470);
  await move(550);
  await up(220);
  assert.equal(await settled(), 1);
  await page.keyboard.press('End');
  assert.equal(await settled(), 79);
  await down();
  await move(800);
  await up();
  assert.equal(await settled(), 79);
});

test('a downward pull opens the crate tray and a tap opens the centred record', async () => {
  await down();
  await move(604, 32, 420);
  await page.locator('#crateTray.open').waitFor();
  await up();
  await page.locator('#crateTray.open').waitFor({ state: 'detached' });
  assert.equal(await position(), 20);
  await down();
  await up();
  await page.locator('#album').waitFor();
  assert.equal(await page.locator('#alTitle').textContent(), 'Record 20');
});

test('a short quick swipe to the left centres the previous sleeve', async () => {
  await down();
  await move(581, 16);
  await up(8);
  assert.equal(await settled(), 19);
});

test('losing pointer capture cancels the glide and permits the next gesture', async () => {
  await page.evaluate(() => {
    crate.addEventListener('gotpointercapture', e => { window.captured = e.pointerId; }, { once: true });
  });
  await down();
  await move(530);
  await page.waitForFunction(() => window.captured !== undefined);
  await page.evaluate(() => crate.releasePointerCapture(window.captured));
  await move(480);
  await up();
  assert.equal(await settled(), 20);
  await down();
  await move(530);
  await up(220);
  assert.equal(await settled(), 19);
});

test('dragging left with a mouse moves the sleeve left', async () => {
  await page.mouse.move(600, 350);
  await page.mouse.down();
  await page.mouse.move(540, 350);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const offset = await page.locator('.sleeve[data-index="20"]').evaluate(el =>
    new DOMMatrix(getComputedStyle(el).transform).m41);
  assert.ok(Math.abs(offset + 60) < 2, 'a 60 px mouse drag to the left moved the sleeve by ' + offset);
  await page.mouse.up();
});

test('a touch tap clears mouse hover while keyboard focus and the next mouse move still highlight the index', async () => {
  const mode = page.locator('#indexMode');
  const color = () => mode.evaluate(el => getComputedStyle(el).color);
  const rest = await color();
  await mode.hover();
  assert.equal(await mode.getAttribute('title'), await mode.getAttribute('aria-description'));
  const highlighted = await color();
  assert.notEqual(highlighted, rest);
  await mode.tap();
  assert.equal(await page.locator('#indexModeLabel').textContent(), 'Album');
  assert.equal(await color(), rest);
  assert.equal(await page.locator('[title]').count(), 0);
  assert.match(await mode.getAttribute('aria-description'), /Switch to/);
  const current = page.locator('#indexLetters [aria-current=true]');
  const scale = () => current.evaluate(el => Number(getComputedStyle(el).getPropertyValue('--letter-scale')));
  assert.equal(await scale(), 1);
  await page.keyboard.press('Tab');
  assert.ok(await current.evaluate(el => el.matches(':focus-visible')));
  assert.equal(await scale(), 1.8);
  await mode.hover({ position: { x: 5, y: 5 } });
  assert.equal(await color(), highlighted);
  assert.equal(await mode.getAttribute('title'), await mode.getAttribute('aria-description'));
});

async function setApiKey(dialog, value) {
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=' + dialog + ']').click();
  if (value.trim()) await page.locator('#' + dialog).getByRole('switch', { name: 'Enable AI', exact:true }).check();
  await page.locator('#' + dialog + ' input[type=password]').fill(value);
  await page.locator('#' + dialog).getByRole('button', {name:'Done', exact:true}).click();
}

test('Enable AI and the masked key come first and switching off preserves local features', async () => {
  await page.setViewportSize({width:390, height:640});
  const open = async () => {
    await page.locator('#menuBtn').click();
    await page.locator('[data-action=ai]').click();
  };
  await open();
  const dialog = page.locator('#ai');
  const toggle = dialog.getByRole('switch', { name:'Enable AI', exact:true });
  const key = dialog.getByLabel('OpenAI API key', {exact:true});
  assert.deepEqual(await dialog.locator('.modal-scroll input').evaluateAll(inputs => inputs.slice(0, 2).map(i => i.id)),
    ['aiEnabled', 'keyInput2']);
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await key.getAttribute('type'), 'password');
  await toggle.press('Tab');
  assert.ok(await key.evaluate(input => input === document.activeElement));
  assert.ok(await key.evaluate(input => input.getBoundingClientRect().bottom < input.closest('.modal-scroll').getBoundingClientRect().bottom));
  assert.ok(await page.locator('#aiGenerateBtn').isDisabled());
  await key.fill('fixture-key');
  await key.press('Tab');
  assert.equal(await toggle.isChecked(), false);
  assert.ok(await page.locator('#aiGenerateBtn').isDisabled());
  await toggle.check();
  await page.waitForFunction(() => !document.getElementById('aiGenerateBtn').disabled);
  await page.locator('#generateOnPlay').check();
  await toggle.uncheck();
  assert.ok(await page.locator('#generateOnPlay').isDisabled());
  assert.ok(await page.locator('#atmosToggle').isEnabled());
  assert.ok(await page.locator('#aiGenerateBtn').isDisabled());
  await page.evaluate(() => {
    sessionStorage.setItem('test.envKey', 'yes');
    sessionStorage.setItem('note.' + focused().id, 'Saved locally');
  });
  await page.reload();
  await page.getByRole('button', {name:'Read album article'}).waitFor();
  assert.equal(await page.evaluate(() => hasOpenAIKey), false);
  await open();
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await key.inputValue(), 'fixture-key');
  await page.locator('#openGenres').click();
  await page.locator('#startSort').waitFor();
  assert.ok(await page.locator('#startSort').isDisabled());
  await page.locator('[data-tab=tags]').click();
  assert.ok(await page.locator('#proposeGenres').isDisabled());
  assert.ok(await page.locator('#addGenre').isEnabled());
  await page.locator('#genresBack').click();
  await open();
  await toggle.check();
  assert.ok(await page.locator('#generateOnPlay').isEnabled());
  assert.ok(await page.locator('#generateOnPlay').isChecked());
  assert.ok(await page.locator('#aiGenerateBtn').isEnabled());
});

test('AI grain appears only during rendering and failed generations keep a readable album-specific explanation', async () => {
  await page.evaluate(() => {
    sessionStorage.setItem('ai_enabled', '1');
    sessionStorage.setItem('test.envKey', 'yes');
    window.generateTestImages = () => new Promise((resolve, reject) => { window.rejectGeneration = reject; });
  });
  await page.locator('#crate .sleeve[data-index="20"]').click();
  await page.locator('#alTrack button').waitFor();
  await page.locator('#album').evaluate(el => Promise.all(el.getAnimations().map(anim => anim.finished)));
  const positions = () => page.evaluate(() => ['.cover-stack','#alTitle','#playBtn'].map(selector => {
    const {x,y,width,height} = document.querySelector(selector).getBoundingClientRect();
    return [x,y,width,height];
  }));
  const before = await positions();
  await page.evaluate(() => { generate(state.viewAlbum); });
  const grain = page.locator('#aiGrain'), status = page.locator('#atmosStatus');
  await status.waitFor();
  assert.equal(await grain.isVisible(), false);
  const stage = (message, rendering) => page.evaluate(({message, rendering}) => {
    window.emitPlayback('atmos-progress', {albumId:state.viewAlbum.id, message, rendering, step:2, total:4});
  }, {message, rendering});
  await stage('Generating image', true);
  await grain.waitFor();
  await page.evaluate(() => {
    window.emitBackgroundAi(true);
    window.emitBackgroundAi(false);
  });
  assert.equal(await status.textContent(), 'Generating image · 2/3');
  assert.deepEqual(await positions(), before);
  const frame = () => grain.evaluate(el => el.toDataURL());
  const first = await frame();
  await page.waitForTimeout(170);
  assert.notEqual(await frame(), first);
  for (const [width, height] of [[1200,800],[820,560]]) {
    await page.setViewportSize({width,height});
    const box = await grain.boundingBox();
    assert.ok(Math.abs(box.x + box.width / 2 - width / 2) < 1);
    assert.ok(box.y + box.height <= height);
    const play = await page.locator('#playBtn').boundingBox();
    const label = await status.boundingBox();
    assert.ok(Math.abs(label.y + label.height / 2 - box.y - box.height / 2) < 1);
    assert.ok(play.y + play.height <= label.y, JSON.stringify({play,label}));
  }
  const renderedY = (await status.boundingBox()).y;
  await stage('Reviewing image', false);
  assert.equal(await grain.isVisible(), false);
  assert.equal((await status.boundingBox()).y, renderedY);
  await stage('Refining image', true);
  assert.ok(await grain.isVisible());
  await stage('Saving image', false);
  assert.equal(await grain.isVisible(), false);
  await stage('Generating image', true);
  await page.evaluate(() => window.rejectGeneration('Network timeout sk-abcdefg12345'));
  await page.locator('#atmosFailure').waitFor();
  assert.equal(await grain.isVisible(), false);
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').click();
  await page.locator('#atmosFailure').click();
  assert.equal(await page.locator('#generationErrorStage').textContent(), 'Generating image · 2/3');
  assert.equal(await page.locator('#generationErrorReason').textContent(), 'Network timeout [redacted]');
  await page.locator('#closeGenerationError').click();
  await page.locator('#atmosFailure').click();
  await page.locator('#dismissGenerationError').click();
  assert.equal(await page.locator('#aiFooter').isVisible(), false);
});

test('AI grain respects reduced motion and overlapping work across albums', async () => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(() => {
    window.generateTestImages = args => new Promise(resolve => {
      (window.completeImages ??= {})[args.albumId] = () => resolve([]);
    });
    generate(state.albums[0], true);
    generate(state.albums[1], true);
    generate(state.albums[1], true);
  });
  assert.equal(await page.locator('#aiFooter').isVisible(), false);
  await page.evaluate(() => {
    for (const album of state.albums.slice(0, 2)) {
      window.emitPlayback('atmos-progress', {albumId:album.id, message:'Planning scenes', rendering:false, step:0, total:4});
    }
  });
  assert.equal(await page.locator('#aiGrain').isVisible(), false);
  await page.evaluate(() => {
    for (const album of state.albums.slice(0, 2)) {
      window.emitPlayback('atmos-progress', {albumId:album.id, message:'Generating image', rendering:true, step:1, total:4});
    }
  });
  await page.locator('#aiGrain').waitFor();
  const frame = () => page.locator('#aiGrain').evaluate(el => el.toDataURL());
  const first = await frame();
  await page.waitForTimeout(160);
  assert.equal(await frame(), first);
  assert.equal(await page.evaluate(() => window.generationRequests.length), 2);
  await page.evaluate(() => window.completeImages[state.albums[0].id]());
  assert.ok(await page.locator('#aiGrain').isVisible());
  await page.evaluate(() => {
    window.emitBackgroundAi(true);
    window.completeImages[state.albums[1].id]();
  });
  assert.equal(await page.locator('#aiGrain').isVisible(), false);
  await page.evaluate(() => window.emitBackgroundAi(false));
  assert.equal(await page.locator('#aiFooter').isVisible(), false);
});

test('AI grain never appears when playback only checks for saved atmospheres', async () => {
  await page.evaluate(() => {
    sessionStorage.setItem('ai_enabled', '1');
    sessionStorage.setItem('test.envKey', 'yes');
    localStorage.setItem('muso.generateOnPlay', '1');
  });
  await page.reload();
  await page.evaluate(() => {
    window.flashes = 0;
    new MutationObserver(() => window.flashes++).observe(document.querySelector('#aiGrain'), {attributeFilter:['hidden']});
    window.emitBackgroundAi(true);
  });
  await page.locator('#crate .sleeve[data-index="20"]').click();
  await page.locator('#alTrack button').waitFor();
  await page.evaluate(() => {
    window.emitBackgroundAi(false);
    window.generateTestImages = () => new Promise(resolve => { window.skipGeneration = () => resolve([]); });
    window.emitPlayback('track-started', state.playing.playbackId);
  });
  await page.waitForFunction(() => !!window.skipGeneration);
  assert.equal(await page.locator('#aiFooter').isVisible(), false);
  await page.evaluate(() => window.skipGeneration());
  await page.evaluate(() => window.emitPlayback('atmos-progress', {
    albumId:state.viewAlbum.id, message:'Generating image', rendering:true, step:1, total:4
  }));
  assert.equal(await page.evaluate(() => window.flashes), 0);
  assert.equal(await page.locator('#aiFooter').isVisible(), false);
});

test('disabled AI blocks playback generation and redirects manual generation to the switch', async () => {
  await page.evaluate(() => {
    sessionStorage.setItem('ai_enabled', '0');
    sessionStorage.setItem('test.envKey', 'yes');
    localStorage.setItem('muso.generateOnPlay', '1');
  });
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').click();
  await page.locator('#alTrack button').waitFor();
  await page.evaluate(() => window.emitPlayback('track-started', state.playing.playbackId));
  await page.locator('#albumMenuBtn').click();
  await page.locator('#genBtn').click();
  await page.locator('#aiEnabled').waitFor();
  assert.ok(await page.locator('#aiEnabled').evaluate(el => el === document.activeElement));
  assert.equal(await page.evaluate(() => window.generationRequests), undefined);
});

test('the write action follows the saved key and existing articles remain readable and deletable without it', async () => {
  const write = page.getByRole('button', { name: 'Write album article with AI' });
  await page.waitForFunction(() => visibleNote?.album);
  assert.equal(await page.locator('#notePreview').isVisible(), false);
  await setApiKey('settings', 'fixture-key');
  await write.waitFor();
  await page.reload();
  await write.click();
  const read = page.getByRole('button', { name: 'Read album article' });
  await read.waitFor();
  await setApiKey('ai', '   ');
  await read.click();
  assert.equal(await page.locator('#articleBody').textContent(), 'Saved album article');
  await page.locator('#articleMore').click();
  assert.equal(await page.locator('#rewriteArticle').isVisible(), false);
  const remove = page.locator('#deleteArticle');
  assert.ok(await remove.evaluate(el => el === document.activeElement));
  await remove.click();
  await remove.click();
  await page.locator('#notePreview').waitFor({ state: 'hidden' });
  assert.equal(await write.count(), 0);
});

test('an environment key enables the write action at startup and after the saved key is removed', async () => {
  await page.evaluate(() => {
    sessionStorage.setItem('test.envKey', 'yes');
    sessionStorage.removeItem('ai_enabled');
  });
  await page.reload();
  const write = page.getByRole('button', { name: 'Write album article with AI' });
  await write.waitFor();
  await setApiKey('ai', 'fixture-key');
  await setApiKey('settings', '');
  assert.equal(await write.isVisible(), true);
});

test('an article saved during painting becomes readable on the focused sleeve', async () => {
  await page.waitForFunction(() => visibleNote?.album);
  await page.evaluate(() => {
    const id = focused().id;
    sessionStorage.setItem('note.' + id, 'From the shared research');
    window.emitPlayback('article-saved', id);
  });
  await page.getByRole('button', { name: 'Read album article' }).click();
  assert.equal(await page.locator('#articleBody').textContent(), 'From the shared research');
});

// Drive the real library tick with deterministic frame timestamps. No CPU
// throttling or assumptions about the refresh rate of the test machine.
async function scrollWithFrameTimes(intervals) {
  return page.evaluate(times => {
    const original = window.requestAnimationFrame;
    const pending = [];
    window.requestAnimationFrame = callback => pending.push(callback);
    try {
      go(state.target + 1, 2000);
      let stamp = performance.now();
      const step = ms => {
        stamp += ms;
        for (const callback of pending.splice(0)) callback(stamp);
      };
      step(0);
      for (const ms of times) step(ms);
      const offeredWhileMoving = !$('gpuSuggestion').classList.contains('hidden');
      state.pos = state.target;
      step(16);
      return offeredWhileMoving;
    } finally {
      window.requestAnimationFrame = original;
    }
  }, intervals);
}

test('only sustained slow browsing suggests Low GPU mode, after settling and without switching automatically', async () => {
  const prompt = page.locator('#gpuSuggestion');
  const slow = Array(20).fill(34);
  const fast = Array(20).fill(16);
  await scrollWithFrameTimes([...slow, ...fast, 800, ...slow]);
  assert.ok(await prompt.isHidden());
  assert.equal(await scrollWithFrameTimes([...slow, ...slow]), false);
  await prompt.waitFor();
  assert.equal(await page.locator('#lowGpu').isChecked(), false);
  assert.equal(await page.locator('#crate .sleeve').count(), 19);
  const selected = await position();
  await page.getByRole('button', {name:'Use Low GPU mode'}).press('Enter');
  assert.ok(await prompt.isHidden());
  assert.equal(await page.locator('#crate .sleeve').count(), 9);
  assert.equal(await position(), selected);
  assert.equal(await page.evaluate(() => localStorage.getItem('muso.lowGpu')), '1');
});

test('slow background frames are ignored and declining the graphics suggestion survives a reload', async () => {
  const slow = Array(45).fill(40);
  const prompt = page.locator('#gpuSuggestion');
  await page.evaluate(() => { document.hasFocus = () => false; });
  await scrollWithFrameTimes(slow);
  await page.evaluate(() => { delete document.hasFocus; });
  await scrollWithFrameTimes([16, 16]);
  assert.ok(await prompt.isHidden());
  await scrollWithFrameTimes(slow);
  await page.getByRole('button', {name:'No thanks'}).click();
  assert.ok(await prompt.isHidden());
  assert.equal(await page.locator('#crate .sleeve').count(), 19);
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  await scrollWithFrameTimes(slow);
  assert.ok(await prompt.isHidden());
  assert.equal(await page.locator('#lowGpu').isChecked(), false);
});

test('Low GPU mode reduces the library immediately and preserves the centred sleeve and swipe controls', async () => {
  const sleeves = page.locator('#crate .sleeve');
  const centre = page.locator('#crate .sleeve[data-index="20"]');
  const original = await centre.boundingBox();
  assert.equal(await sleeves.count(), 19);
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=settings]').click();
  const toggle = page.getByRole('switch', { name: 'Low GPU mode' });
  await toggle.check();
  assert.equal(await sleeves.count(), 9);
  assert.deepEqual(await centre.boundingBox(), original);
  await page.reload();
  await centre.waitFor();
  assert.equal(await sleeves.count(), 9);
  assert.equal(await page.locator('#crate').evaluate(el => getComputedStyle(el).perspective), 'none');
  await down(); await move(670); await up(220);
  assert.equal(await settled(), 21);
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=settings]').click();
  await toggle.uncheck();
  assert.equal(await sleeves.count(), 19);
  assert.equal(await position(), 21);
  assert.equal(await page.locator('#crate').evaluate(el => getComputedStyle(el).perspective), '1500px');
});

test('Low GPU mode keeps artwork visible and restores saved effects and live metering', async () => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {value:'Windows'}));
  await page.route('http://muso.localhost/atmos/test.svg', route => route.fulfill({
    contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"/>',
  }));
  await page.evaluate(() => {
    localStorage.setItem('muso.imageFilter', 'film');
    localStorage.setItem('muso.spectrum', '1');
    localStorage.setItem('muso.lowGpu', '1');
  });
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  await page.evaluate(() => { window.testPaintings = ['atmos/test.svg']; });
  await down(); await up();
  await page.locator('#alTrack button').waitFor();
  await page.evaluate(() => emitPlayback('cover-intro-ended', state.playing.playbackId));
  await page.locator('#album.showing-atmos #atmosPictures img.on').waitFor();
  const effects = () => page.evaluate(() => [
    $('album').dataset.filter, getComputedStyle($('atmosGrain')).display,
    getComputedStyle(document.querySelector('#atmosPictures img.on')).animationName,
    !!window.meterEnabled, $('spectrumToggle').checked, $('pointerRipples').checked,
  ]);
  assert.deepEqual(await effects(), ['off', 'none', 'none', false, true, true]);
  await page.evaluate(() => $('lowGpu').click());
  assert.deepEqual(await effects(), ['film', 'block', 'kenburns', true, true, true]);
  await page.evaluate(() => $('lowGpu').click());
  assert.deepEqual(await effects(), ['off', 'none', 'none', false, true, true]);
  for (const style of ['division', 'walldots', 'runner', 'sumi', 'ripple']) {
    await page.evaluate(style => {
      $('eqStyle').value = style;
      $('eqStyle').dispatchEvent(new Event('change'));
    }, style);
    assert.deepEqual(await effects(), ['off', 'none', 'none', style !== 'ripple', true, true]);
  }
});

test('the touch preference works immediately and survives a reload', async () => {
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=settings]').click();
  const select = page.getByLabel('Library swipe direction');
  assert.equal(await select.inputValue(), 'opposite');
  await select.selectOption('follow');
  await page.getByRole('button', { name: 'Close settings' }).click();
  await down();
  await move(540);
  await up(220);
  assert.equal(await settled(), 21);

  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  await down();
  await move(660);
  await up(220);
  assert.equal(await settled(), 19);
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=settings]').click();
  assert.equal(await select.inputValue(), 'follow');
  await select.selectOption('opposite');
  await page.getByRole('button', { name: 'Close settings' }).click();
  await down();
  await move(540);
  await up(220);
  assert.equal(await settled(), 18);
});

async function assertCenteredCross(selector) {
  const {root} = await input.send('DOM.getDocument');
  const {nodeId} = await input.send('DOM.querySelector', {nodeId:root.nodeId, selector});
  const {node} = await input.send('DOM.describeNode', {nodeId});
  const button = await page.locator(selector).boundingBox();
  const strokes = node.pseudoElements.filter(el => ['before', 'after'].includes(el.pseudoType));
  assert.equal(strokes.length, 2);
  for (const {backendNodeId} of strokes) {
    const {model} = await input.send('DOM.getBoxModel', {backendNodeId});
    // Opposite corners of the rotated stroke have their midpoint at the centre.
    const [x1, y1, , , x2, y2] = model.border;
    assert.ok(Math.abs((x1 + x2) / 2 - button.x - button.width / 2) < 1);
    assert.ok(Math.abs((y1 + y2) / 2 - button.y - button.height / 2) < 1);
  }
}

for (const [id, title] of [['settings', 'Settings'], ['ai', 'AI Features']]) {
  test(title + ' keeps its header visible and its controls usable with touch and keyboard', async () => {
    await page.setViewportSize({width:820, height:560});
    await page.locator('#menuBtn').tap();
    await page.locator('[data-action=' + id + ']').tap();
    const dialog = page.getByRole('dialog', {name:title, exact:true});
    const close = dialog.getByRole('button', {name:'Close ' + title.toLowerCase()});
    await close.waitFor();
    assert.ok(await close.evaluate(el => el === document.activeElement));
    await assertCenteredCross('#' + id + ' .settings-dismiss');
    const bounds = await close.boundingBox();
    const sizes = await dialog.evaluate(el => [...el.querySelectorAll('button, input, select, summary')].map(control => {
      const r = control.getBoundingClientRect();
      return [control.id || control.textContent.trim(), r.width, r.height];
    }));
    for (const [name, width, height] of sizes) {
      assert.ok(width >= 44 && height >= 44, name + ' has a touch target of ' + width + ' × ' + height);
    }
    assert.ok(await dialog.locator('.modal-scroll').evaluate(el => el.scrollWidth === el.clientWidth));
    const switches = dialog.getByRole('switch');
    assert.ok(await switches.count() >= 3);
    for (const toggle of await switches.all()) {
      assert.ok(await toggle.evaluate(el => Math.abs(el.getBoundingClientRect().right - el.labels[0].getBoundingClientRect().right) < 1));
    }
    const toggle = switches.first();
    const before = await toggle.isChecked();
    await toggle.locator('..').locator('span').tap();
    assert.equal(await toggle.isChecked(), !before);
    await toggle.focus();
    await page.keyboard.press('Space');
    assert.equal(await toggle.isChecked(), before);
    await close.focus();
    await page.keyboard.press('Shift+Tab');
    assert.ok(await dialog.getByRole('button', {name:'Done'}).evaluate(el => el === document.activeElement));
    assert.deepEqual(await close.boundingBox(), bounds);
    await page.keyboard.press('Tab');
    assert.ok(await close.evaluate(el => el === document.activeElement));
    await dialog.locator('input[type=password]').focus();
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.ok(await page.locator('#menuBtn').evaluate(el => el === document.activeElement));
  });
}

test('the menu keeps its backdrop while Settings loads and the scrollbar clears both corners', async () => {
  await page.evaluate(() => { window.folderGate = new Promise(resolve => { window.readyFolders = resolve; }); });
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=settings]').click();
  assert.equal(await page.locator('#menu').evaluate(el => el.inert), false);
  await page.evaluate(() => window.readyFolders());
  const scroll = page.locator('#settings .modal-scroll');
  await scroll.waitFor();
  const insideCorners = await scroll.evaluate(el => {
    const card = el.parentElement, shell = card.getBoundingClientRect(), viewport = el.getBoundingClientRect();
    const radius = parseFloat(getComputedStyle(card).borderRadius);
    return viewport.top - shell.top >= radius && shell.bottom - viewport.bottom >= radius;
  });
  assert.ok(insideCorners);
  const dismiss = page.getByRole('button', {name:'Close settings'});
  const before = await dismiss.boundingBox();
  assert.equal(await page.getByRole('button', {name:'Remove music folder test'}).textContent(), 'Remove');
  await page.locator('#settings .modal-actions .close').scrollIntoViewIfNeeded();
  assert.ok(await scroll.evaluate(el => el.scrollTop > 0));
  assert.deepEqual(await dismiss.boundingBox(), before);
  await dismiss.tap();
  await page.locator('#settings').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.removedMusicFolder), undefined);
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=eq]').click();
  await page.locator('#eq').waitFor();
  assert.equal(await page.locator('#spectrumToggle').evaluate(el => el === document.activeElement), true);
});

for (const device of ['touch', 'mouse']) {
  test(device + ' can file the playing record in the left tray without changing playback', async () => {
    if (device === 'mouse') await page.evaluate(async () => { window.fillCrate(1); await albumCrates.load(); });
    await down(); await up();
    await page.locator('#album:not(.hidden) #cover').waitFor();
    await page.locator('#coverImg').evaluate(async img => {
      img.src = 'style-previews/ambient.webp';
      img.classList.remove('hidden');
      await img.decode();
    });
    const playing = () => page.evaluate(() => [state.view, state.playing.album.id, state.playing.playbackId, state.playing.paused]);
    const before = await playing();
    if (device === 'touch') { await down(); await move(520, 32); }
    else { await page.mouse.move(600, 350); await page.mouse.down(); await page.mouse.move(520, 350); }
    const targetY = device === 'touch' ? 400 : 330;
    await page.waitForFunction(({ y, id }) => document.elementFromPoint(80, y)?.closest('.tray-crate')?.dataset.id === id,
      { y: targetY, id: device === 'touch' ? '' : '1' });
    const point = x => device === 'touch' ? move(x, 32, targetY) : page.mouse.move(x, targetY);
    await point(265);
    await page.waitForFunction(() => {
      const opacity = +getComputedStyle(document.querySelector('.crate-ghost')).opacity;
      return opacity > .4 && opacity < .99;
    });
    await point(80);
    await page.waitForFunction(() => {
      const ghost = document.querySelector('.crate-ghost');
      const soft = ghost.querySelector('.soft-cover');
      const blurred = getComputedStyle(soft || ghost).filter;
      return +getComputedStyle(ghost).opacity < .4 && parseFloat(blurred.slice(5)) > 5 &&
        (!soft || +getComputedStyle(soft).opacity > .95);
    });
    await point(520);
    await page.waitForFunction(() => +getComputedStyle(document.querySelector('.crate-ghost')).opacity > .99);
    await point(80);
    if (device === 'touch') await up(); else await page.mouse.up();
    await page.locator('#crateTray.side .tray-crate.landed').waitFor();
    const crates = await page.evaluate(() => invoke('library_crates', {}));
    assert.equal(crates.lists.length, 1);
    assert.equal(crates.lists[0].albums.at(-1).id, before[1]);
    assert.deepEqual(await playing(), before);
  });
}

test('an interrupted return cannot brighten the source of the next pull', async () => {
  await down();
  await move(600, 32, 450);
  await up();
  await down();
  await move(600, 32, 465);
  await page.locator('#crateTray.open').waitFor();
  // Hold longer than the interrupted return flight.
  await page.waitForTimeout(650);
  assert.equal(await page.locator('.crate-ghost').count(), 1);
  assert.equal(await page.locator('.sleeve.filing').getAttribute('data-index'), '20');
  await touch('touchCancel', null);
  await page.locator('.crate-ghost').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.sleeve.filing').count(), 0);
});

test('filing keeps the source dim until the copy lands, including through a scan', async () => {
  await down();
  await move(600, 32, 460);
  // Wait until the tray has reached the drop point before releasing.
  await page.waitForFunction(() => document.elementFromPoint(600, 730)?.closest('.tray-crate.new'));
  await move(600, 32, 730);
  await up();
  const copy = page.locator('.crate-ghost');
  await copy.evaluate(el => el.getAnimations().find(a => !(a instanceof CSSTransition)).pause());
  await page.evaluate(() => window.refreshLibrary());
  assert.equal(await page.locator('.sleeve.filing').getAttribute('data-index'), '20');
  await copy.evaluate(el => el.getAnimations().find(a => !(a instanceof CSSTransition)).finish());
  await page.locator('.tray-crate.landed').waitFor();
  assert.equal(await page.locator('.sleeve.filing').count(), 0);
  assert.equal(await copy.count(), 0);
});

for (const preference of ['follow', 'opposite']) {
  for (const fingerDirection of [-1, 1]) {
    test(`fast ${preference} swipe (${fingerDirection}) keeps moving through lift recoil`, async () => {
      await page.locator('#librarySwipeDirection').evaluate((select, value) => {
        select.value = value;
        select.dispatchEvent(new Event('change'));
      }, preference);
      const albumDirection = preference === 'follow' ? -fingerDirection : fingerDirection;
      await down();
      await move(600 + fingerDirection * 45);
      await move(600 + fingerDirection * 110);
      await move(600 + fingerDirection * 175);
      await move(600 + fingerDirection * 161, 8);
      await up(4);
      const path = await page.evaluate(async () => {
        const positions = [state.pos];
        while (state.pos !== state.target) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          positions.push(state.pos);
        }
        return positions;
      });
      assert.ok((path.at(-1) - 20) * albumDirection >= 1, 'destination ' + path.at(-1));
      assert.ok(path.every((pos, i) => i === 0 || (pos - path[i - 1]) * albumDirection >= 0));
    });
  }
}

test('a touch lift with a stale coordinate keeps the last sleeve position', async () => {
  await page.evaluate(() => {
    crate.addEventListener('pointerup', e => Object.defineProperty(e, 'clientX', { value: 600 }),
      { capture: true, once: true });
  });
  await down();
  await move(520);
  await move(440);
  await up(200);
  assert.equal(await settled(), 19);
});

test('a fast deliberate turn flings in the new direction', async () => {
  await down();
  await move(535);
  await move(435);
  await move(395);
  await move(445);
  await move(470);
  await up(4);
  assert.ok(await settled() > 20);
});

test('the crate claims native touch scrolling and accepts a real wheel immediately after lift', async () => {
  await page.evaluate(() => {
    document.addEventListener('touchstart', e => { window.touchClaimed = e.defaultPrevented; }, { once: true });
  });
  await page.mouse.move(600, 350);
  await down();
  await move(520);
  await up(200);
  assert.equal(await page.evaluate(() => window.touchClaimed), true);
  assert.equal(await page.evaluate(() => state.target), 19);
  await page.mouse.wheel(0, 70);
  await page.waitForFunction(() => state.target === 20);
  assert.equal(await settled(), 20);
});

test('the sidebar fits a short window and restores its headings when enlarged', async () => {
  await page.locator('#menuBtn').click();
  const panel = page.locator('.menu-panel');
  for (const height of [560, 700, 800]) {
    await page.setViewportSize({ width: 820, height });
    assert.equal(await panel.locator('h2:visible').count(), height === 800 ? 3 : 0);
    assert.ok(await panel.evaluate(el => el.scrollHeight <= el.clientHeight));
    assert.equal(await panel.getByRole('group', {name:'Library'}).count(), 1);
  }
});

test('Visualizer closes back to the sidebar and an interrupted dismissal can reopen it', async () => {
  const menu = page.locator('#menu'), eq = page.locator('#eq');
  assert.equal(await page.locator('#albumEQ').textContent(), 'Visualizer');
  await page.locator('#menuBtn').click();
  await menu.getByRole('button', {name:'Visualizer', exact:true}).click();
  await page.getByRole('dialog', {name:'Visualizer', exact:true}).waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await eq.evaluate(el => el.inert));
  assert.ok(await page.locator('[data-action=eq]').evaluate(el => el === document.activeElement));
  await page.keyboard.press('Escape');
  await page.locator('#menuBtn').dispatchEvent('click');
  await page.waitForFunction(() => document.querySelector('.menu-panel').getBoundingClientRect().right === innerWidth);
  assert.equal(await menu.evaluate(el => el.inert), false);
  assert.equal(await page.evaluate(() => scrollX), 0);
  await page.mouse.click(60, 60);
  await menu.waitFor({ state: 'hidden' });
  await eq.waitFor({ state: 'hidden' });
});

for (const direction of ['follow', 'opposite']) {
  test(`a 160 px touch flick glides three records with ${direction} selected`, async () => {
    await page.locator('#librarySwipeDirection').evaluate((select, value) => { select.value = value; }, direction);
    await down();
    await move(550);
    await move(495);
    await move(440);
    await up(16);
    assert.equal(await page.evaluate(() => state.target), direction === 'follow' ? 23 : 17);
  });
}

test('swiping the track list scrolls without a track-name tooltip or a playback change', async () => {
  await page.evaluate(() => {
    window.testTracks = ['Scratch N Sniff', "OWOL's Theme", 'Neko Soup'].map(title => ({ title, path: title }));
  });
  await down();
  await up();
  const rail = page.getByRole('navigation', { name: 'Album tracks' });
  const track = rail.getByRole('button', { name: /OWOL's Theme/ });
  await track.waitFor();
  const { x, y, width, height } = await track.boundingBox();
  const start = x + width / 2, middle = y + height / 2;
  await touch('touchStart', start, 16, middle);
  await move(start - 60, 32, middle);
  await move(start - 150, 32, middle);
  await up();
  await page.waitForFunction(() => document.getElementById('alTrack').scrollLeft > 0);
  assert.equal(await rail.getByRole('button', { name: /Scratch N Sniff/ }).getAttribute('aria-current'), 'true');
  assert.ok(await track.evaluate(el => !el.closest('[title]') && !el.querySelector('[title]')));
});

test('a direct track selection ignores end and error events from the previous track', async () => {
  await page.evaluate(() => {
    window.testTracks = ['One', 'Two', 'Three', 'Four'].map(title => ({ title, path: title }));
  });
  await down();
  await up();
  const tracks = page.locator('#alTrack button');
  await tracks.nth(3).waitFor();
  const first = await page.evaluate(() => state.playing.playbackId);
  await tracks.nth(3).click();
  await page.evaluate(id => {
    window.emitPlayback('track-ended', id);
    window.emitPlayback('playback-error', [id, 'previous track']);
  }, first);
  assert.equal(await tracks.nth(3).getAttribute('aria-current'), 'true');
  assert.equal(await page.locator('#toast.show').count(), 0);
  await tracks.nth(0).click();
  await page.evaluate(() => window.emitPlayback('track-ended', state.playing.playbackId));
  await page.waitForFunction(() => state.playing.index === 1);
  assert.equal(await tracks.nth(1).getAttribute('aria-current'), 'true');
});

test('five queued sleeves survive browsing, promote individually and advance in order', async () => {
  await page.evaluate(async () => {
    await openAlbum(state.albums[20]);
    for (const i of [21, 22, 23, 24, 25, 26, 22]) openAlbum(state.albums[i]);
  });
  const covers = page.locator('.queued-cover');
  assert.equal(await covers.count(), 5);
  assert.equal(await page.locator('.cover-stack.fanned').count(), 1);
  await page.locator('#backBtn').click();
  await page.locator('#album').waitFor({state:'hidden'});
  await page.locator('#nowPlaying').click();
  const third = covers.nth(2);
  const box = await third.boundingBox();
  const x = box.x + box.width - 12, y = box.y + box.height / 2;
  assert.equal(await page.evaluate(([x,y]) => document.elementFromPoint(x,y).closest('button')?.getAttribute('aria-label'), [x,y]), await third.getAttribute('aria-label'));
  await touch('touchStart', x, 16, y);
  await move(x, 90, y - 115);
  await up();
  for (const title of ['Record 23', 'Record 21', 'Record 22', 'Record 24', 'Record 25']) {
    await page.waitForFunction(t => state.playing.album.title === t, title);
    await page.evaluate(() => window.emitPlayback('track-ended', state.playing.playbackId));
  }
  await page.waitForFunction(() => state.playing.ended);
  assert.equal(await covers.count(), 0);
});

for (const [count, slot] of [[1,0], [5,0], [2,1], [5,2], [5,3], [5,4]]) {
  test(`lifting waiting sleeve ${slot + 1} of ${count} brings it in from above as the playing sleeve fades down`, async () => {
    await page.evaluate(async ({count, slot}) => {
      await openAlbum(state.albums[20]);
      for (const album of state.albums.slice(21, 21 + count)) openAlbum(album);
      window.previousImage = document.getElementById('coverImg');
      window.nextImage = albumQueue[slot].button.querySelector('img');
    }, {count, slot});
    const waiting = page.locator('.queued-cover');
    const titles = await waiting.locator('.queue-title').allTextContents();
    const box = await waiting.nth(slot).boundingBox();
    const x = box.x + box.width - 10, y = box.y + box.height / 2;
    await touch('touchStart', x, 16, y);
    await move(x, 90, y - 115);
    await up();
    const old = page.locator('.promoting-record .outgoing-sleeve');
    await old.waitFor();
    const frames = await old.evaluate(outgoing => {
      const incoming = document.getElementById('cover');
      if (outgoing.firstElementChild !== window.previousImage || incoming.firstElementChild !== window.nextImage) throw Error('Lost the sleeve artwork');
      const sample = (element, name) => {
        const animation = element.getAnimations().find(a => a.animationName === name);
        animation.pause();
        return [0, .5, 1].map(fraction => {
          animation.currentTime = fraction * animation.effect.getTiming().duration;
          const style = getComputedStyle(element);
          return {y:new DOMMatrix(style.transform).m42, opacity:Number(style.opacity)};
        });
      };
      return [sample(outgoing, 'queue-cover-out'), sample(incoming, 'queue-cover-in')];
    });
    const [exit, enter] = frames;
    assert.ok(exit[0].y < exit[1].y && exit[1].y < exit[2].y && exit[0].opacity > exit[1].opacity && exit[2].opacity === 0);
    assert.ok(enter[0].y < enter[1].y && enter[1].y < 0 && enter[2].y === 0 && enter[1].opacity > 0 && enter[2].opacity === 1);
    await old.waitFor({state:'detached'});
    assert.equal(await page.locator('#alTitle').textContent(), titles[slot]);
    assert.deepEqual(await waiting.locator('.queue-title').allTextContents(), titles.filter((_, index) => index !== slot));
    if (count === 1) return;
    await page.emulateMedia({reducedMotion:'reduce'});
    await waiting.first().press('ArrowUp');
    await page.waitForFunction(title => document.querySelector('#alTitle').textContent === title, titles[slot === 0 ? 1 : 0]);
    assert.equal(await page.locator('.outgoing-sleeve').count(), 0);
  });
}

test('swiping a waiting record down removes only that record and re-arms the final groove', async () => {
  const playing = await page.evaluate(async () => {
    document.querySelector('#vinylSounds').click();
    await openAlbum(state.albums[20]);
    for (const i of [21, 22, 23]) openAlbum(state.albums[i]);
    return state.playing.playbackId;
  });
  const sleeves = page.locator('.queued-cover');
  await page.locator('.cover-stack').evaluate(async stack => {
    await new Promise(requestAnimationFrame);
    await Promise.all(stack.getAnimations({ subtree:true }).filter(a => a instanceof CSSTransition).map(a => a.finished));
  });
  const middle = await sleeves.nth(1).boundingBox();
  const x = middle.x + middle.width - 10, y = middle.y + middle.height / 2;
  await touch('touchStart', x, 16, y);
  await move(x, 40, y + 30);
  const opacity = () => sleeves.nth(1).evaluate(el => Number(getComputedStyle(el).opacity));
  const partial = await opacity();
  assert.ok(partial > 0 && partial < 1);
  await move(x, 40, y + 12);
  await page.waitForFunction(initial => Number(getComputedStyle(document.querySelectorAll('.queued-cover')[1]).opacity) > initial, partial);
  await up();
  await page.waitForFunction(() => getComputedStyle(document.querySelectorAll('.queued-cover')[1]).opacity === '1');
  assert.equal(await sleeves.count(), 3);
  await touch('touchStart', x, 16, y);
  await move(x, 90, y + 115);
  await up();
  assert.deepEqual(await sleeves.locator('.queue-title').allTextContents(), ['Record 21', 'Record 23']);
  assert.equal(await page.evaluate(() => state.playing.playbackId), playing);
  await sleeves.first().press('ArrowDown');
  await sleeves.first().press('ArrowDown');
  assert.equal(await sleeves.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.audioCommands.at(-1)), {
    command:'set_runout', playbackId:playing, seconds:120, changeAtEnd:false
  });
});

test('vinyl settings persist and select a single drop, change or finite runout at album boundaries', async () => {
  assert.equal(await page.locator('#vinylSounds').isChecked(), false);
  const minutes = page.locator('#runoutMinutes');
  assert.equal(await minutes.inputValue(), '2');
  await page.locator('#menuBtn').tap();
  await page.locator('[data-action=settings]').tap();
  assert.ok(await page.locator('#runoutLess').isDisabled());
  const volume = page.getByRole('slider', {name:'Vinyl sound volume'});
  assert.ok(await volume.isDisabled());
  assert.equal(await volume.inputValue(), '100');
  await page.getByRole('switch', { name: 'Needle and groove sounds' }).tap();
  await volume.press('Home');
  assert.equal(await page.evaluate(() => window.vinylPercent), 0);
  await volume.press('ArrowRight');
  assert.equal(await page.locator('#vinylVolumeValue').textContent(), '1%');
  await page.locator('#runoutMore').tap();
  assert.equal(await page.evaluate(() => localStorage.getItem('muso.runoutSeconds')), '150');
  await page.locator('#runoutLess').tap();
  assert.equal(await minutes.inputValue(), '2');
  await minutes.fill('1,5');
  await minutes.press('Enter');
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  assert.equal(await page.locator('#vinylSounds').isChecked(), true);
  assert.equal(await page.evaluate(() => window.vinylPercent), 1);
  await page.evaluate(async () => {
    window.testTracks = ['a','b'].map(path => ({path, title:path}));
    await openAlbum(state.albums[20]);
    await next();
    openAlbum(state.albums[21]);
    window.emitPlayback('record-changing', state.playing.playbackId);
  });
  await page.waitForFunction(() => state.playing.album.title === 'Record 21');
  const calls = await page.evaluate(() => window.audioCommands);
  assert.deepEqual(calls.map(x => x.command), ['play_track','play_track','set_runout','play_track']);
  assert.equal(calls[0].vinylLead, 'drop');
  assert.equal(calls[1].vinylLead, null);
  assert.equal(calls[1].runoutSeconds, 90);
  assert.equal(calls[2].changeAtEnd, true);
  assert.equal(calls[2].seconds, 0);
  assert.equal(calls[3].afterPlaybackId, calls[1].playbackId);
  assert.equal(calls[3].vinylLead, 'change');
  await page.evaluate(async () => {
    await next();
    window.emitPlayback('runout-started', state.playing.playbackId);
  });
  await page.locator('#runoutLabel').waitFor();
  await page.evaluate(() => window.emitPlayback('track-ended', state.playing.playbackId));
  await page.waitForFunction(() => state.playing.ended);
  await page.locator('#runoutLabel').waitFor({state:'hidden'});
});

test('track timeline previews the drag, seeks once on release and keeps paused playback and stale tracks separate', async () => {
  await page.evaluate(async () => {
    window.testTracks = ['first','second'].map(path => ({path, title:path, duration:200}));
    await openAlbum(state.albums[20]);
  });
  const slider = page.locator('#seekTrack');
  assert.equal(await slider.isVisible(), false);
  await page.evaluate(() => $('timelineEnabled').click());
  await slider.waitFor();
  await page.evaluate(async () => {
    emitPlayback('track-position', [state.playing.playbackId, 42000, 200000]);
    await togglePlay();
  });
  assert.equal(await slider.inputValue(), '42');
  await page.waitForSelector('#trackTimeline.wave-ready');
  await slider.hover();
  await page.waitForFunction(() => getComputedStyle(seekWave).opacity === '1');
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => getComputedStyle(seekWave).opacity === '0');
  const box = await slider.boundingBox();
  const x = ratio => box.x + box.width * ratio;
  const y = box.y + box.height / 2;
  await page.mouse.move(x(.25), y);
  await page.mouse.down();
  await page.waitForTimeout(85);
  await page.mouse.move(x(.75), y);
  assert.equal(await page.evaluate(() => window.timelineCommands.some(c => c.command === 'seek_track')), false);
  await page.mouse.up();
  const commands = await page.evaluate(() => window.timelineCommands);
  const seeks = commands.filter(c => c.command === 'seek_track');
  assert.equal(seeks.length, 1);
  assert.ok(Math.abs(seeks[0].seconds - 150) <= 1);
  assert.ok(await page.evaluate(() => state.playing.paused));
  await slider.press('ArrowLeft');
  assert.equal(await slider.evaluate(el => el.matches(':focus-visible')), true);
  assert.equal(await page.locator('#trackTimeline .seek-rail').evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  assert.ok(Math.abs(Number(await slider.inputValue()) - (seeks[0].seconds - 5)) < 0.02);
  const marker = page.locator('.seek-rail i');
  await touch('touchStart', x(.5), 16, y);
  await page.waitForFunction(() => document.querySelector('.seek-rail i').getBoundingClientRect().width >= 19.9);
  await move(x(.4), 30, y);
  assert.equal(await page.evaluate(() => window.timelineCommands.filter(c => c.command === 'seek_track').length), 2);
  await up();
  await page.waitForFunction(() => document.querySelector('.seek-rail i').getBoundingClientRect().width <= 2.1);
  assert.ok(Math.abs(Number(await slider.inputValue()) - 80) <= 1);
  await touch('touchStart', x(.2), 16, y);
  await touch('touchCancel', null);
  assert.equal(await marker.evaluate(el => el.closest('.touch-held') !== null), false);
  assert.equal(await page.evaluate(() => window.timelineCommands.filter(c => c.command === 'seek_track').length), 3);
  assert.ok(await page.evaluate(() => state.playing.paused));
  await page.evaluate(async () => {
    await togglePlay();
    emitPlayback('track-position', [state.playing.playbackId, 146000, 200000, true]);
  });
  await page.waitForFunction(() => Number(seekTrack.value) > 146.04);
  await page.evaluate(async () => {
    await togglePlay();
    emitPlayback('track-position', [state.playing.playbackId, 146100, 200000, false]);
  });
  await page.waitForTimeout(100);
  assert.equal(await slider.inputValue(), '146.1');
  await page.evaluate(async () => {
    const old = state.playing.playbackId;
    await next();
    emitPlayback('track-position', [old, 80000, 200000]);
  });
  assert.equal(await slider.inputValue(), '0');
  await page.evaluate(() => emitPlayback('runout-started', state.playing.playbackId));
  await slider.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(() => window.timelineCommands.filter(c => c.command === 'set_timeline').map(c => c.enabled)), [true,false]);
});

test('accepting the sleeve behind the playing album keeps its image at the handoff', async () => {
  await down();
  await up();
  await page.locator('#alTrack button').waitFor();
  await page.locator('#backBtn').click();
  await page.locator('#album').waitFor({ state: 'hidden' });
  await page.keyboard.press('ArrowRight');
  await settled();
  await down();
  await up();
  const offer = page.locator('.queued-cover');
  await offer.waitFor();
  await page.evaluate(() => { window.offeredImage = document.querySelector('.queued-cover img'); });
  await offer.press('Enter');
  await offer.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#alTitle').textContent(), 'Record 21');
  assert.equal(await page.evaluate(() => window.offeredImage === document.querySelector('#coverImg')), true);
});

test('automatic painting is opt-in, persists its count and checks only once per playing album', async () => {
  assert.ok(await page.locator('#playImageCount').isDisabled());
  assert.equal(await page.locator('#repaintToggle').isChecked(), false);
  assert.equal(await page.locator('#artistPersonas').inputValue(), 'music');
  await setApiKey('ai', 'fixture-key');
  await page.evaluate(() => {
    document.querySelector('#generateOnPlay').click();
    document.querySelector('#repaintToggle').click();
    const select = document.querySelector('#playImageCount');
    select.value = '5';
    select.dispatchEvent(new Event('change'));
  });
  await page.locator('#menuBtn').tap();
  await page.locator('[data-action="ai"]').tap();
  await page.locator('#imageModel').selectOption('sunburst');
  await page.locator('#imageResolution').selectOption('4k');
  await page.locator('#coverInfluence').press('ArrowRight');
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  assert.equal(await page.locator('#playImageCount').inputValue(), '5');
  await down(); await up();
  await page.locator('#alTrack button').waitFor();
  const calls = await page.evaluate(() => {
    const id = state.playing.playbackId;
    window.emitPlayback('track-started', id - 1);
    window.emitPlayback('track-started', id);
    window.emitPlayback('track-started', id);
    return window.generationRequests;
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].onlyIfEmpty, true);
  assert.equal(calls[0].count, 5);
  assert.equal(calls[0].allowRepaint, true);
  assert.equal(calls[0].artistPersona, 'music');
  assert.deepEqual(calls[0].imageSettings, {model:'sunburst', resolution:'4k', influence:'accent'});
});

test('image settings have touch-sized selectors and apply to manual generation', async () => {
  await page.setViewportSize({ width: 390, height: 700 });
  await setApiKey('ai', 'fixture-key');
  await page.locator('#menuBtn').tap();
  await page.locator('[data-action="ai"]').tap();
  const model = page.getByRole('combobox', {name:'Image model', exact:true});
  const resolution = page.getByRole('combobox', {name:'Resolution', exact:true});
  assert.equal(await model.inputValue(), 'flare');
  assert.equal(await resolution.inputValue(), '1080p');
  for (const control of [model, resolution]) {
    const box = await control.boundingBox();
    assert.ok(box.height >= 44 && box.width >= 44 && box.x >= 0 && box.x + box.width <= 390);
  }
  await resolution.selectOption('4k');
  await page.locator('#aiGenerateBtn').tap();
  await page.waitForFunction(() => window.generationRequests?.length === 1);
  assert.deepEqual(await page.evaluate(() => window.generationRequests[0].imageSettings),
    {model:'flare', resolution:'4k', influence:'research'});
});

test('visual direction follows the cover, preserves explicit styles and never turns on web research', async () => {
  await page.setViewportSize({width:390,height:700});
  await setApiKey('ai', 'fixture-key');
  const open = async () => {
    await page.locator('#menuBtn').click();
    await page.locator('[data-action=ai]').click();
  };
  await open();
  const slider = page.getByRole('slider', {name:'Visual direction', exact:true});
  assert.equal(await slider.inputValue(), '0');
  const bounds = await slider.boundingBox();
  assert.ok(bounds.height >= 44 && bounds.x + bounds.width <= 390);
  for (const label of ['Cover accents', 'Balanced', 'Cover-inspired', 'Cover style']) {
    await slider.press('ArrowRight');
    assert.equal(await slider.getAttribute('aria-valuetext'), label);
  }
  assert.match(await page.locator('#directionHelp').textContent(), /no cover/);
  assert.equal(await page.locator('#aiPersona').isEnabled(), true);
  assert.equal(await page.locator('#aiStyle').textContent(), 'Default · Cinematic');
  await page.evaluate(() => {
    localStorage.setItem('muso.persona.' + focused().id, 'Scenographer');
    focused().art = true;
    showStyle(focused().id);
  });
  assert.equal(await page.locator('#aiPersona').isDisabled(), true);
  assert.equal(await page.locator('#albumPersona').textContent(), 'Paused · Cover style');
  assert.match(await page.locator('#directionHelp').textContent(), /album artbook.*new composition.*details or surroundings/);
  await slider.press('ArrowLeft');
  assert.match(await page.locator('#directionHelp').textContent(), /people and motifs can recur.*new composition/);
  assert.equal(await page.locator('#aiPersona').isEnabled(), true);
  assert.equal(await page.locator('#aiPersona').textContent(), 'Scenographer');
  await slider.press('ArrowRight');
  assert.equal(await page.locator('#aiStyle').textContent(), 'Default · Cover style');
  assert.equal(await page.locator('#researchToggle').isChecked(), false);
  assert.equal(await page.evaluate(() => window.generationRequests), undefined);
  await page.locator('#aiGenerateBtn').click();
  await page.waitForFunction(() => window.generationRequests?.length === 1);
  const request = await page.evaluate(() => window.generationRequests[0]);
  assert.equal(request.style, 'auto');
  assert.equal(request.imageSettings.influence, 'cover');
  assert.equal(request.research, false);
  await page.evaluate(() => localStorage.setItem('muso.style.' + focused().id, 'pixelart'));
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  await page.evaluate(() => { focused().art = true; });
  await open();
  assert.equal(await slider.inputValue(), '4');
  assert.equal(await page.locator('#aiStyle').textContent(), 'Pixel Art');
  assert.match(await page.locator('#directionHelp').textContent(), /Pixel Art/);
  await page.locator('#aiGenerateBtn').click();
  await page.waitForFunction(() => window.generationRequests?.length === 1);
  assert.equal(await page.evaluate(() => window.generationRequests[0].style), 'pixelart');
});

test('AI style is a default that an album can override, remember and restore', async () => {
  await page.evaluate(() => {
    localStorage.setItem('muso.autoStyle', '1');
    sessionStorage.setItem('test.envKey', 'yes');
    sessionStorage.setItem('ai_enabled', '1');
  });
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  await down(); await up();
  await page.locator('#albumMenuBtn').click();
  const style = page.locator('#albumStyle');
  assert.equal(await style.textContent(), 'Default · AI choice');
  assert.equal(await page.locator('#genLabel').textContent(), 'Generate with AI style');
  await style.click();
  const gallery = page.getByRole('dialog', {name: 'Atmosphere style'});
  await gallery.waitFor();
  assert.equal(await gallery.locator('#styleCanvas img').count(), 22);
  await gallery.locator('#styleCanvas img').evaluateAll(images => Promise.all(images.map(img => img.decode())));
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#styleCaption').textContent(), 'Pixel Art');
  await gallery.getByRole('button', {name: 'Use this style'}).click();
  await page.getByRole('button', {name: 'Generate Pixel Art images'}).click();
  await page.waitForFunction(() => window.generationRequests?.[0]?.style === 'pixelart');

  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  await down(); await up();
  await page.locator('#albumMenuBtn').click();
  assert.equal(await style.textContent(), 'Pixel Art');
  assert.equal(await page.locator('#aiStyle').textContent(), 'Pixel Art');
  assert.equal(await page.evaluate(() => albumStyle(state.albums[21].id)), 'auto');
  await style.click();
  assert.equal(await gallery.locator('[data-style=pixelart]').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  await page.locator('#stylePicker').waitFor({state:'hidden'});
  assert.ok(await style.evaluate(el => document.activeElement === el));
  assert.equal(await style.textContent(), 'Pixel Art');
  await style.click();
  await gallery.locator('#defaultStyleChoice').click();
  await page.getByRole('button', {name: 'Generate with AI style'}).click();
  await page.waitForFunction(() => window.generationRequests?.[0]?.style === 'auto');
  assert.equal(await page.evaluate(() => localStorage.getItem('muso.style.' + state.viewAlbum.id)), null);
});

test('album choices align on the right and their galleries fade over the blurred player', async () => {
  await page.locator('#crate .sleeve[data-index="20"]').click();
  await page.locator('#albumMenuBtn').click();
  const rightEdges = await page.locator('#albumMenu .style-field > :is(button, select)').evaluateAll(
    fields => fields.map(field => field.getBoundingClientRect().right));
  assert.equal(rightEdges.length, 3);
  assert.ok(Math.max(...rightEdges) - Math.min(...rightEdges) < 1);

  for (const id of ['albumStyle', 'albumPersona', 'albumGenre']) {
    const result = await page.locator('#' + id).evaluate(async trigger => {
      trigger.click();
      const dialog = document.getElementById(trigger.getAttribute('aria-controls'));
      function sampleFade() {
        const fade = dialog.getAnimations().find(a => a.transitionProperty === 'opacity');
        fade.pause();
        fade.currentTime = fade.effect.getTiming().duration / 2;
        const opacity = Number(getComputedStyle(dialog).opacity);
        fade.finish();
        return opacity;
      }
      const opening = sampleFade();
      const background = getComputedStyle(dialog).backgroundColor;
      const blur = getComputedStyle(dialog, '::backdrop').backdropFilter;
      const closed = new Promise(resolve => dialog.addEventListener('close', resolve, {once:true}));
      dialog.querySelector('header button').click();
      const closing = sampleFade();
      await closed;
      return {opening, closing, background, blur, focused: document.activeElement === trigger};
    });
    assert.ok(result.opening > 0 && result.opening < 1);
    assert.ok(result.closing > 0 && result.closing < 1);
    assert.equal(result.background, 'rgba(0, 0, 0, 0)');
    assert.equal(result.blur, 'blur(20px)');
    assert.ok(result.focused);
  }
});

async function genreFixture() {
  await page.evaluate(() => {
    const subs = ['Drum & Bass', 'House', 'IDM', 'Chip Music', 'Electro', 'Experimental', 'Trip Hop', 'Trance', 'Garage'];
    const genres = [{name:'Jazz', parent:null}, {name:'Electronic', parent:null}, ...subs.map(name => ({ name, parent:'Electronic' }))];
    const albums = Object.fromEntries(titleAlbums.map((a, i) => [a.id, {genre: i % 11 < 2 ? genres[i % 11].name : subs[i % 11 - 2], origin:'map'}]));
    window.testGenreState = {genres, albums, suggestions:0, artwork:{}};
    applyGenreState(structuredClone(window.testGenreState));
  });
}

test('genre covers assign only on confirmation, add custom genres and restore automatic assignment', async () => {
  await genreFixture();
  await page.locator('#crate .sleeve[data-index="20"]').click();
  await page.locator('#albumMenuBtn').click();
  await page.locator('#albumGenre').click();
  const dialog = page.locator('#genrePicker');
  await page.locator('#genreCanvas').press('Home');
  await page.locator('#genreCanvas').press('ArrowRight');
  await page.locator('#genreCanvas').press('ArrowRight');
  assert.equal(await page.locator('#genreCaption').textContent(), 'Electronic · Drum & Bass');
  assert.equal(await page.locator('#genreCanvas [value="Drum & Bass"] strong').evaluate(t => getComputedStyle(t).borderTopWidth), '0px');
  assert.equal(await page.evaluate(() => window.genreAssignments), undefined);
  await dialog.locator('.use-card').click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(await page.locator('#albumGenre').textContent(), 'Drum & Bass');
  await page.locator('#albumGenre').click();
  const canvasBefore = await page.locator('#genreCanvas').boundingBox();
  await page.locator('#newAlbumGenre').click();
  assert.deepEqual(await page.locator('#genreCanvas').boundingBox(), canvasBefore);
  const modal = await page.locator('#newGenreDialog').boundingBox();
  const viewport = page.viewportSize();
  assert.ok(Math.abs(modal.x * 2 + modal.width - viewport.width) < 2 && Math.abs(modal.y * 2 + modal.height - viewport.height) < 2);
  assert.equal(await page.locator('#newGenreDialog').evaluate(el => getComputedStyle(el, '::backdrop').backdropFilter), 'blur(16px)');
  const panel = page.locator('#newGenreDialog');
  assert.deepEqual(await panel.evaluate(el => {
    const css = getComputedStyle(el);
    return [css.backgroundColor, css.borderTopWidth, css.boxShadow, css.transitionProperty];
  }), ['rgba(0, 0, 0, 0)', '0px', 'none', 'opacity']);
  await panel.evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
  await page.locator('#albumGenreInput').press('Escape');
  await panel.waitFor({state:'hidden'});
  assert.equal(await dialog.isVisible(), true);
  await page.locator('#newAlbumGenre').click();
  await page.locator('#albumGenreInput').fill('Cloud Jazz');
  await page.locator('#albumGenreInput').press('Enter');
  await dialog.waitFor({state:'hidden'});
  assert.equal(await page.locator('#albumGenre').textContent(), 'Cloud Jazz');
  await page.locator('#albumGenre').click();
  assert.equal(await page.locator('#genreCaption').textContent(), 'Cloud Jazz');
  await page.locator('#automaticGenre').click();
  await dialog.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(() => window.genreAssignments.map(a => a.genre)), ['Drum & Bass', 'Cloud Jazz', null]);
});

test('mouse drags reach both ends of genre covers and the genre strip without selecting text or assigning a genre', async () => {
  await genreFixture();
  await page.evaluate(() => {
    const genres = Array.from({length: 24}, (_, i) => ({name: 'Genre ' + i, parent: null}));
    const albums = Object.fromEntries(titleAlbums.map((a,i) => [a.id, {genre:genres[i % genres.length].name, origin:'map'}]));
    applyGenreState({genres,albums,artwork:{},suggestions:0});
  });
  await page.locator('#indexMode').click();
  await page.locator('#indexMode').click();
  async function drag(x, to, y) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(to, y, {steps:8});
    await page.mouse.up();
  }
  const bar = await page.locator('#indexGenres').boundingBox();
  const left = bar.x + 8, right = bar.x + bar.width - 8, y = bar.y + bar.height / 2;
  for (let i=0; i<5; i++) await drag(left, right, y);
  await page.waitForFunction(() => indexGenres.scrollLeft < 1);
  for (let i=0; i<5; i++) await drag(right, left, y);
  await page.waitForFunction(() => indexGenres.scrollWidth - indexGenres.clientWidth - indexGenres.scrollLeft < 2);
  await page.locator('#browseGenreCovers').click();
  await page.locator('#genreCanvas').press('Home');
  await page.locator('#genreCanvas [value="Genre 0"] strong').waitFor({state:'visible'});
  const title = await page.locator('#genreCanvas [value="Genre 0"] strong').boundingBox();
  const row = title.y + title.height / 2;
  for (let i=0; i<12; i++) await drag(820, 160, row);
  await page.waitForFunction(() => document.querySelector('#genrePicker .next-card').disabled);
  for (let i=0; i<12; i++) await drag(250, 950, row);
  await page.waitForFunction(() => document.querySelector('#genrePicker .prev-card').disabled);
  assert.equal(await page.evaluate(() => window.getSelection().toString()), '');
  assert.equal(await page.evaluate(() => window.genreAssignments), undefined);
});

test('an open genre sleeve picks up its finished illustration without changing the selection', async () => {
  await genreFixture();
  await page.evaluate(() => {
    window.testGenreState.artwork.Jazz = {id:17, status:'pending'};
    applyGenreState(structuredClone(window.testGenreState));
  });
  await page.route('**/genre-art/17', route => route.fulfill({
    path: fileURLToPath(new URL('../ui/genre-prints.webp', import.meta.url)),
    contentType: 'image/webp',
  }));
  await page.locator('#crate .sleeve[data-index="20"]').click();
  await page.locator('#albumMenuBtn').click();
  await page.locator('#albumGenre').click();
  await page.locator('#genreCanvas').press('Home');
  const card = page.locator('#genreCanvas button[value="Jazz"]');
  assert.equal(await card.locator('.genre-art-status').textContent(), 'Illustration queued');
  await page.evaluate(() => window.emitPlayback('genre-illustration', {id:17,status:'ready'}));
  await page.waitForFunction(() => document.querySelector('#genreCanvas [value="Jazz"] img')?.naturalWidth > 0);
  assert.equal(await card.locator('.genre-art-status').isHidden(), true);
  assert.equal(await page.locator('#genreCaption').textContent(), 'Jazz');
  assert.equal(await page.evaluate(() => window.genreAssignments), undefined);
});

test('subgenres have their own readable row above the sleeves and library genre covers navigate without reassigning', async () => {
  await page.setViewportSize({width:820,height:560});
  await genreFixture();
  await page.locator('#indexMode').click();
  await page.locator('#indexMode').click();
  const electronic = page.locator('#indexGenres button[data-name="Electronic"]');
  if (!await electronic.evaluate(b => b.hasAttribute('aria-current'))) { await electronic.click(); await settled(); }
  await electronic.click();
  await page.waitForFunction(() => !indexSubs.classList.contains('hidden') &&
    $('indexMode').getBoundingClientRect().top > $('counter').getBoundingClientRect().bottom);
  const bounds = await page.locator('#indexSubs').evaluate(subs => ({
    top: subs.getBoundingClientRect().top, bottom: subs.getBoundingClientRect().bottom,
    genreBar: document.querySelector('#indexMode').getBoundingClientRect().top,
    counter: document.querySelector('#counter').getBoundingClientRect().bottom,
    cover: document.querySelector('#crate .sleeve[data-index="' + Math.round(state.pos) + '"]').getBoundingClientRect().top,
    border: getComputedStyle(subs).borderTopWidth, blur: getComputedStyle(subs.parentElement, '::before').backdropFilter,
    fg: getComputedStyle(subs.querySelector('button:not([aria-current])')).color,
  }));
  assert.ok(bounds.top >= 0 && bounds.bottom <= bounds.cover);
  assert.ok(bounds.genreBar > bounds.counter);
  assert.equal(bounds.border, '0px');
  assert.equal(bounds.blur, 'blur(16px)');
  assert.equal(bounds.fg, 'rgb(229, 227, 221)');
  const animation = () => page.evaluate(() => [
    getComputedStyle(indexGenres).animationName, getComputedStyle(indexSubs).animationName,
  ]);
  assert.deepEqual(await animation(), ['genre-row-lift', 'subgenres-appear']);
  for (const name of ['Electronic', 'Jazz']) {
    const fading = await page.locator('#indexGenres button[data-name="' + name + '"]').evaluate(button => {
      button.click();
      return indexSubs.inert && indexSubs.offsetHeight > 0 &&
        indexSubs.getAnimations().some(animation => animation.effect.getKeyframes().at(-1).opacity === '0');
    });
    assert.ok(fading);
    await page.waitForFunction(() => indexSubs.classList.contains('hidden') && libraryIndex.getAnimations().length > 0);
    await settled();
    if (name === 'Jazz') { await electronic.click(); await settled(); }
    await electronic.click();
    assert.equal(await electronic.getAttribute('aria-expanded'), 'true');
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.deepEqual(await animation(), ['none', 'none']);
  await page.locator('#browseGenreCovers').click();
  await page.locator('#genreCanvas').press('End');
  assert.equal(await page.locator('#genreCaption').textContent(), 'Electronic · Garage');
  await page.locator('#genrePicker .use-card').click();
  await page.locator('#genrePicker').waitFor({state:'hidden'});
  await settled();
  assert.equal(await page.evaluate(() => focused().genreSub), 'Garage');
  assert.equal(await page.evaluate(() => window.genreAssignments), undefined);
});

test('artist portraits commission the selected persona per album and preserve the style', async () => {
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=ai]').click();
  await page.locator('#artistPersonas').selectOption('random');
  await page.locator('#aiPersona').click();
  const gallery = page.getByRole('dialog', {name: 'Artist persona'});
  const portraits = gallery.locator('img');
  assert.equal(await portraits.count(), 7);
  await portraits.evaluateAll(images => Promise.all(images.map(img => img.decode())));
  await page.emulateMedia({reducedMotion:'reduce'});
  const canvas = gallery.locator('#personaCanvas');
  await canvas.hover();
  await page.mouse.wheel(0, 70);
  await page.waitForFunction(() => document.querySelector('#personaCaption').textContent === 'Experimental material artist');
  await canvas.press('ArrowRight');
  assert.equal(await gallery.locator('#personaCaption').textContent(), 'Editorial illustrator');
  await canvas.press('ArrowRight');
  assert.equal(await gallery.locator('#personaCaption').textContent(), 'Mangaka');
  assert.equal(await page.locator('#aiPersona').textContent(), 'Default · Random artist');
  await gallery.getByRole('button', {name: 'Use this artist'}).click();
  await page.evaluate(() => {
    sessionStorage.setItem('test.envKey', 'yes');
    sessionStorage.setItem('ai_enabled', '1');
    localStorage.setItem('muso.style.' + focused().id, 'pixelart');
  });
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').click();
  await page.locator('#albumMenuBtn').click();
  const trigger = page.locator('#albumPersona');
  assert.equal(await trigger.textContent(), 'Mangaka');
  assert.equal(await page.evaluate(() => albumPersona(state.albums[21].id)), 'random');
  await trigger.click();
  assert.equal(await gallery.getByRole('button', {pressed: true}).getAttribute('value'), 'Mangaka');
  await page.keyboard.press('Escape');
  assert.ok(await trigger.evaluate(el => el === document.activeElement));
  await page.getByRole('button', {name: 'Generate Pixel Art images'}).click();
  await page.waitForFunction(() => window.generationRequests?.length);
  const [request] = await page.evaluate(() => window.generationRequests);
  assert.equal(request.artistPersona, 'Mangaka');
  assert.equal(request.style, 'pixelart');
  await page.locator('#albumMenuBtn').click();
  await trigger.click();
  await gallery.getByRole('button', {name: 'No persona', exact: true}).click();
  assert.equal(await page.evaluate(() => albumPersona(state.viewAlbum.id)), 'none');
  await trigger.click();
  await gallery.getByRole('button', {name: 'Match the music', exact: true}).click();
  assert.equal(await trigger.textContent(), 'Match the music');
  assert.equal(await page.evaluate(() => albumPersona(state.viewAlbum.id)), 'music');
  await trigger.click();
  await gallery.locator('#personaDefault').click();
  assert.equal(await page.evaluate(() => albumPersona(state.viewAlbum.id)), 'random');
});

test('reopening a saved style keeps the covers fanned out after the first cover is hidden', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#crate .sleeve[data-index="20"]').click();
  await page.locator('#albumMenuBtn').click();
  const trigger = page.locator('#albumStyle');
  await trigger.click();
  await page.keyboard.press('End');
  const covers = page.locator('#styleCanvas .sleeve');
  assert.ok(await covers.first().isHidden());
  await page.locator('#useStyle').click();

  for (const width of [1200, 640]) {
    await page.setViewportSize({ width, height: 800 });
    await trigger.click();
    assert.equal(await covers.last().getAttribute('aria-pressed'), 'true');
    const [far, near, selected] = await covers.evaluateAll(sleeves => sleeves.slice(-3).map(el => {
      const { left, width } = el.getBoundingClientRect();
      return { center: left + width / 2, width };
    }));
    assert.ok(near.center - far.center > selected.width * 0.05, 'side covers are spaced apart');
    assert.ok(selected.center - near.center > selected.width * 0.3, 'selected cover is distinct from its neighbour');
    await page.keyboard.press('Escape');
  }
});

test('the atmosphere toggle reflects saved images even with display turned off', async () => {
  await page.evaluate(() => localStorage.setItem('muso.atmos', '0'));
  await down(); await up();
  await page.locator('#albumMenuBtn').click();
  const toggle = page.locator('#showAtmosBtn');
  assert.ok(await toggle.isDisabled());
  await page.evaluate(() => window.emitPlayback('atmos-image-ready', {
    albumId: state.viewAlbum.id, style: 'ambient', files: ['atmos/first.jpg'],
  }));
  assert.ok(await toggle.isEnabled());
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await page.evaluate(async () => {
    window.testPaintings = ['atmos/saved.jpg'];
    await startAtmospheres(state.viewAlbum.id);
  });
  assert.ok(await toggle.isEnabled());
  await page.evaluate(async () => { window.testPaintings = []; await startAtmospheres(state.viewAlbum.id); });
  assert.ok(await toggle.isDisabled());
});

test('the style gallery returns to AI settings and applies only a confirmed choice', async () => {
  await page.locator('#menuBtn').click();
  await page.getByRole('button', {name:'AI Features', exact:true}).click();
  const trigger = page.locator('#aiStyle');
  await trigger.focus();
  await page.keyboard.press('Space');
  const gallery = page.getByRole('dialog', {name:'Atmosphere style'});
  await gallery.waitFor();
  await gallery.getByRole('button', {name:'Close style selection'}).click();
  await page.locator('#stylePicker').waitFor({state:'hidden'});
  assert.equal(await trigger.textContent(), 'Default · Cinematic');
  assert.ok(await trigger.evaluate(el => document.activeElement === el));
  await trigger.click();
  await gallery.getByRole('button', {name:'Next style'}).click();
  await gallery.getByRole('button', {name:'Dreamscape', exact:true}).click();
  assert.equal(await trigger.textContent(), 'Dreamscape');
  assert.ok(await page.locator('#ai').isVisible());
  assert.equal(await page.evaluate(() => window.generationRequests?.length ?? 0), 0);
});

test('the style covers follow touch swipes and wheel browsing without changing the album', async () => {
  await down(); await up();
  await page.locator('#albumMenuBtn').click();
  await page.locator('#albumStyle').click();
  const stage = page.locator('#styleCanvas');
  const bounds = await stage.boundingBox();
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  await touch('touchStart', x, 16, y);
  await touch('touchMove', x + 48, 16, y);
  await touch('touchMove', x + 120, 32, y);
  await touch('touchEnd', null, 100);
  await page.waitForFunction(() => document.querySelector('#styleCaption').textContent !== 'Cinematic');
  const afterSwipe = await page.locator('#styleCaption').textContent();
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, 80);
  await page.waitForFunction(old => document.querySelector('#styleCaption').textContent !== old, afterSwipe);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#albumStyle').textContent(), 'Default · Cinematic');
  assert.equal(await position(), 20);
  assert.equal(await page.evaluate(() => window.generationRequests?.length ?? 0), 0);
});

for (const preference of ['opposite', 'follow']) {
  test(`style covers can be caught and tapped with the ${preference} swipe preference`, async () => {
    await down(); await up();
    await page.evaluate(pref => {
      document.querySelector('#librarySwipeDirection').value = pref;
      localStorage.setItem('muso.style.' + state.viewAlbum.id, 'pixelart');
    }, preference);
    await page.locator('#albumMenuBtn').click();
    await page.locator('#albumStyle').click();
    const stage = page.locator('#styleCanvas');
    const bounds = await stage.boundingBox();
    const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
    const sign = preference === 'follow' ? -1 : 1;
    const offset = () => stage.locator('[data-style=pixelart]').evaluate(el => el.style.transform);
    await page.evaluate(() => document.addEventListener('touchstart', e => {
      window.styleTouchClaimed = e.defaultPrevented;
    }, {once:true}));
    await touch('touchStart', x, 16, y);
    await touch('touchMove', x + sign * 55, 16, y);
    await touch('touchMove', x + sign * 125, 16, y);
    await touch('touchEnd', null, 4);
    assert.equal(await page.evaluate(() => window.styleTouchClaimed), true);
    assert.ok(await page.evaluate(() => {
      const index = Object.values(styleNames).indexOf(document.querySelector('#styleCaption').textContent);
      return index > Object.keys(styleNames).indexOf('pixelart');
    }));
    await touch('touchStart', x, 16, y);
    const caught = await offset();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await offset(), caught);
    await touch('touchEnd', null, 120);
    assert.ok(await page.locator('#stylePicker').isVisible());
    assert.equal(await page.locator('#albumStyle').textContent(), 'Pixel Art');
    await page.waitForFunction(() => [...document.querySelectorAll('#styleCanvas .sleeve:not([hidden])')].some(el =>
      el.style.transform === 'translate3d(0px, 0px, 0px) rotateY(0deg)'));
    const name = await page.locator('#styleCaption').textContent();
    await touch('touchStart', x, 16, y);
    await touch('touchEnd', null, 16);
    await page.locator('#stylePicker').waitFor({state:'hidden'});
    assert.equal(await page.locator('#albumStyle').textContent(), name);
  });
}

test('generated gallery keeps pending images separate and allows or deletes the selected version', async () => {
  await page.route('**/atmos/**', route => route.fulfill({contentType:'image/svg+xml',
    body:'<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90"/></svg>'}));
  await page.evaluate(() => {
    window.testSeries = {auto:['atmos/ok.jpg']};
    window.generatedItems = [
      {file:'atmos/ok.jpg', style:'auto', label:'Ink'},
      {file:'atmos/original.jpg', style:'auto', label:'Ink', review:{scene:1, allowed:false, reason:'Too similar.'}},
      {file:'atmos/other.jpg', style:'tape', label:'Tape', review:{scene:2, repaint:true, allowed:false, reason:'Wrong medium.'}},
    ];
  });
  await down(); await up();
  await page.evaluate(() => emitPlayback('atmos-generation-finished',{title:'Narkopop', generated:3, allowed:1}));
  assert.equal(await page.locator('#toast').textContent(), 'Narkopop · 3 generated · 1 approved · 2 to review');
  await page.locator('#albumMenuBtn').click();
  await page.locator('#galleryBadge').waitFor();
  assert.equal(await page.locator('#galleryBadge').textContent(), '2 to review');
  await page.locator('#openGallery').click();
  const gallery = page.locator('#generatedGallery'), confirm = page.locator('#deleteAtmosDialog');
  await gallery.locator('#galleryPhoto img').waitFor();
  assert.equal(await gallery.locator('#galleryStrip .pending').count(), 2);
  assert.equal(await gallery.locator('#galleryReason').textContent(), 'Too similar.');
  await gallery.locator('#galleryPhoto').click();
  assert.ok(await gallery.locator('#galleryInfo').isHidden());
  await mouseBack();
  await gallery.locator('#galleryAllow').click();
  await page.waitForFunction(() => playlist?.files.includes('atmos/original.jpg'));
  assert.equal(await gallery.locator('#galleryState').textContent(), 'Allowed by you');
  assert.ok(await gallery.locator('#galleryAllow').isHidden());
  await page.keyboard.press('ArrowRight');
  assert.equal(await gallery.locator('#galleryScene').textContent(), 'Scene 2 · Repaint');
  await page.setViewportSize({width:390,height:700});
  assert.ok(await gallery.evaluate(el => el.scrollWidth <= el.clientWidth));
  const box = await gallery.locator('#galleryPhoto').boundingBox();
  const y = Math.round(box.y + box.height / 2);
  await touch('touchStart', 260, 16, y);
  await move(200, 30, y); await move(130, 30, y); await up();
  assert.equal(await gallery.locator('#galleryPhoto').getAttribute('data-file'), 'atmos/ok.jpg');
  await gallery.locator('#galleryStrip button').last().click();
  assert.equal(await gallery.locator('#galleryReason').textContent(), 'Wrong medium.');
  await gallery.locator('#galleryDelete').click();
  await mouseBack();
  await confirm.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(() => window.deletedImages?.length ?? 0), 0);
  for (const file of ['other','original','ok']) {
    await gallery.locator('#galleryDelete').click();
    assert.ok((await confirm.locator('img').getAttribute('src')).endsWith(file + '.jpg'));
    await confirm.getByRole('button', {name:'Delete image'}).click();
    await page.waitForFunction(file => window.deletedImages?.at(-1)?.file === 'atmos/' + file + '.jpg', file);
  }
  assert.equal(await gallery.locator('#galleryMessage').textContent(), 'No generated images for this album yet.');
  assert.deepEqual(await page.evaluate(() => window.deletedImages.map(i => i.style)), ['tape','auto','auto']);
  await mouseBack();
  await gallery.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(() => state.view), 'album');
});

test('delete in the player targets the confirmed painting across slides and protects personal images', async () => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {value:'Windows'}));
  await page.route('http://muso.localhost/**', route => route.fulfill({contentType:'image/svg+xml',
    body:'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>'}));
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  await page.evaluate(() => {
    window.testSeries = {tape:['atmos/first.jpg','atmos/second.jpg']};
    window.personalFiles = ['personal/1-1'];
  });
  await down(); await up();
  await page.waitForFunction(() => playlist?.shown === 'atmos/first.jpg');
  await page.locator('#albumMenuBtn').click();
  const remove = page.getByRole('button', {name:'Delete this atmosphere…'});
  assert.ok(await remove.isHidden()); // The track is still showing its cover.
  await page.evaluate(() => emitPlayback('cover-intro-ended', state.playing.playbackId));
  await remove.click();
  const dialog = page.getByRole('dialog', {name:'Delete this atmosphere?'});
  await dialog.getByRole('button', {name:'Cancel'}).click();
  assert.equal(await page.evaluate(() => window.deletedImages?.length ?? 0), 0);
  await page.evaluate(() => enqueue(state.albums[21]));
  await page.locator('#albumMenuBtn').click();
  await remove.click();
  await page.evaluate(() => loadPainting(playlist, 'atmos/second.jpg'));
  assert.match(await dialog.locator('img').getAttribute('src'), /first\.jpg$/);
  await dialog.getByRole('button', {name:'Delete image'}).click();
  await page.waitForFunction(() => playlist?.files.length === 1 && playlist?.shown === 'atmos/second.jpg');
  assert.deepEqual(await page.evaluate(() => window.deletedImages), [{albumId:'000014',style:'tape',file:'atmos/first.jpg'}]);
  await page.evaluate(() => { removeQueued(albumQueue[0]); updateAtmosView(); });
  await page.locator('#albumMenuBtn').click();
  await remove.click();
  await dialog.getByRole('button', {name:'Delete image'}).click();
  await page.waitForFunction(() => playlist?.shown === 'personal/1-1');
  await page.locator('#albumMenuBtn').click();
  assert.ok(await remove.isHidden());
  assert.ok(await page.locator('#openImageFolder').isVisible());
});

test('storage settings connect a shared folder, resolve an edition and return to local paintings', async () => {
  await page.evaluate(() => {
    let folder = null, matched = false;
    window.testStorage = ({action, source, album}) => {
      if (action === 'use') folder = 'OneDrive/Muso';
      if (action === 'local') folder = null;
      if (action === 'match') { matched = true; window.editionChoice = [source, album]; }
      const conflicts = folder && !matched ? {remote:{title:'Test · Record', choices:[['a','Edition A'],['b','Edition B']]}} : {};
      return {folder, conflicts, changed:[], pending:0, unmatched:0};
    };
  });
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=settings]').click();
  await page.getByRole('button', {name:'Use existing folder…'}).click();
  const editions = page.getByLabel('Test · Record');
  await editions.selectOption('b');
  assert.deepEqual(await page.evaluate(() => window.editionChoice), ['remote','b']);
  assert.equal(await page.locator('#atmosFolderPath').textContent(),'Storage: OneDrive/Muso');
  await page.getByRole('button', {name:'Use local collection'}).click();
  assert.equal(await page.locator('#atmosFolderPath').textContent(),'Storage: local Muso folder');
});

test('opening a painting credit keeps its prompt available to copy across slide changes', async () => {
  const first = 'Soft light\nacross the sill.';
  await page.evaluate(first => {
    HTMLImageElement.prototype.decode = async () => {};
    window.testPaintings = ['atmos/one.jpg', 'atmos/two.jpg', 'atmos/legacy.jpg'];
    window.testCredits = {
      'atmos/one.jpg': {title:'Record 20 · 01', prompt:first},
      'atmos/two.jpg': {title:'Record 20 · 02', prompt:'Evening sky.'},
      'atmos/legacy.jpg': {title:'Record 20 · 03', prompt:null},
    };
  }, first);
  await down(); await up();
  await page.evaluate(() => emitPlayback('cover-intro-ended', state.playing.playbackId));
  const credit = page.locator('#paintingCredit'), dialog = page.locator('#promptDialog');
  await credit.click();
  await assertCenteredCross('#promptClose');
  assert.equal(await dialog.evaluate(el => getComputedStyle(el, '::backdrop').backdropFilter), 'blur(20px)');
  for (const surface of [dialog, dialog.locator('header')]) {
    assert.deepEqual(await surface.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.backgroundColor, style.borderBottomWidth, style.boxShadow];
    }), ['rgba(0, 0, 0, 0)', '0px', 'none']);
  }
  await page.evaluate(() => loadPainting(playlist, 'atmos/two.jpg'));
  assert.equal(await dialog.locator('#promptPainting').textContent(), 'Record 20 · 01');
  assert.equal(await dialog.locator('#promptText').textContent(), first);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await dialog.getByRole('button', {name:'Copy prompt'}).click();
  await page.waitForFunction(() => document.getElementById('promptCopyStatus').textContent === 'Copied');
  assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n'), first);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await credit.press('Space');
  await dialog.waitFor();
  assert.equal(await dialog.locator('#promptText').textContent(), 'Evening sky.');
  await dialog.getByRole('button', {name:'Close atmosphere prompt'}).click();
  await page.evaluate(() => loadPainting(playlist, 'atmos/legacy.jpg'));
  assert.ok(await credit.isDisabled());
});

test('the cover waits for a decoded atmosphere and fades back with every queued sleeve on the next track', async () => {
  // Use the HTTP form of Muso's image protocol so Playwright can serve a real image.
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Windows' }));
  await page.route('http://muso.localhost/atmos/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="32" height="16" fill="red"/></svg>',
  }));
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  await page.evaluate(() => {
    window.testPaintings = ['atmos/first.svg'];
    window.testCredits = {'atmos/replacement.svg':{title:'Record 20 · 01', style:'Tape Decay', persona:'Graphic designer'}};
    window.testTracks = [{path:'first', title:'First'}, {path:'second', title:'Second'}];
    window.decodes = [];
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = async function () {
      await decode.call(this);
      if (this.closest('#atmosPictures')) await new Promise(resolve => window.decodes.push(resolve));
    };
  });
  await down();
  await up();
  await page.waitForFunction(() => window.decodes.length === 1);
  await page.evaluate(() => {
    window.emitPlayback('cover-intro-ended', state.playing.playbackId);
    window.testPaintings = ['atmos/replacement.svg'];
  });
  await page.locator('#albumMenuBtn').click();
  await page.locator('#albumStyle').click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.decodes.length === 2);
  await page.evaluate(() => window.decodes[0]());
  assert.equal(await page.locator('#album.showing-atmos').count(), 0);
  await page.evaluate(() => {
    for (const album of state.albums.slice(21, 24)) enqueue(album);
    layoutQueue();
    window.decodes[1]();
  });
  const painting = page.locator('#album.showing-atmos #atmosPictures img.on');
  await painting.waitFor();
  assert.ok(await page.locator('#showAtmosBtn').isEnabled());
  assert.match(await painting.getAttribute('src'), /replacement\.svg$/);
  const credit = page.locator('#paintingCredit');
  await credit.waitFor();
  assert.equal(await page.locator('#paintingTitle').textContent(),'Record 20 · 01');
  assert.equal(await page.locator('#paintingByline').textContent(),'Tape Decay · Graphic designer');
  const stack = page.locator('.cover-stack');
  const stackX = await stack.evaluate(el => el.getBoundingClientRect().x);
  await page.mouse.move(100,100);
  await page.mouse.move(350,180, {steps:8});
  assert.ok(await stack.evaluate(el => el.inert), 'hover leaves the atmosphere on screen');
  await page.mouse.click(100,100);
  assert.ok(await stack.evaluate(el => !el.inert));
  assert.equal(await stack.evaluate(el => el.getBoundingClientRect().x), stackX);
  await painting.waitFor();
  await page.touchscreen.tap(100,100);
  assert.ok(await stack.evaluate(el => !el.inert));
  await painting.waitFor();
  await page.locator('#album').evaluate(el => el.classList.add('idle'));
  await credit.waitFor({state:'hidden'});
  await page.locator('#album').evaluate(el => el.classList.remove('idle'));
  await credit.waitFor();
  const midFade = await page.evaluate(async () => {
    const stack = document.querySelector('.cover-stack');
    const layers = [document.querySelector('.atmos'), stack];
    await Promise.all(layers.flatMap(el => el.getAnimations()
      .filter(a => a instanceof CSSTransition).map(a => a.finished)));
    if (!stack.inert || Number(getComputedStyle(stack).opacity) !== 0) throw Error('Queue should be hidden in Atmosphere');
    window.emitPlayback('track-ending', state.playing.playbackId - 1);
    if (!stack.inert) throw Error('An old playback cue changed the cover');
    window.emitPlayback('track-ending', state.playing.playbackId);
    for (const layer of layers) {
      const fade = layer.getAnimations().find(a => a.transitionProperty === '--motion-opacity');
      fade.pause();
      fade.currentTime = 900;
    }
    if (stack.inert) throw Error('Queue should be interactive in the cover view');
    const stackOpacity = Number(getComputedStyle(stack).opacity);
    return [Number(getComputedStyle(layers[0]).opacity), ...Array.from(stack.querySelectorAll('#cover, .queued-cover'), el => {
      const style = getComputedStyle(el);
      return style.visibility === 'visible' ? stackOpacity * Number(style.opacity) : 0;
    })];
  });
  assert.equal(await page.locator('#alTrack [aria-current]').textContent(), '01First');
  assert.equal(await stack.evaluate(el => el.getBoundingClientRect().x), stackX);
  await page.evaluate(() => window.emitPlayback('track-ended', state.playing.playbackId));
  assert.equal(await page.locator('#alTrack [aria-current]').textContent(), '02Second');
  assert.equal(midFade.length, 5);
  assert.ok(midFade.every(opacity => opacity > .4 && opacity < .6), 'the painting, main sleeve and three queued sleeves are visible halfway through the return fade');
});

test('landscape visualizers place all 16 bands from left to right', async () => {
  for (const style of ['division', 'walldots', 'runner', 'sumi']) {
    const centres = await page.evaluate(style => {
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'width:640px;height:240px;position:fixed';
      document.body.append(canvas);
      const ctx = canvas.getContext('2d', {willReadFrequently:true});
      const view = createSpectrumLandscape(canvas);
      const frame = band => {
        const levels = new Float32Array(16);
        if (band >= 0) levels[band] = 1;
        view.draw(style, levels, 0, .8, '#ee905f', 1);
        return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      // Subtract the resting grid so Runner's perspective lines don't
      // contribute to the location of an isolated frequency.
      const rest = frame(-1);
      return Array.from({length:16}, (_, band) => {
        const pixels = frame(band);
        let weight = 0, sum = 0;
        for (let i = 3; i < pixels.length; i += 4) {
          const delta = Math.abs(pixels[i] - rest[i]);
          weight += delta;
          sum += delta * ((i >> 2) % canvas.width);
        }
        return sum / weight / canvas.width;
      });
    }, style);
    assert.ok(centres[0] < .25 && centres[15] > .75, style + ' ' + centres);
    for (let i = 1; i < centres.length; i++) assert.ok(centres[i] > centres[i-1], style + ' ' + centres);
  }
});

test('landscape visualizers leave the artwork transparent between strokes and reset on pause', async () => {
  await page.evaluate(() => {
    $('album').classList.remove('hidden');
    const view = createSpectrumView(async () => {}, (_, receive) => { window.drawBands = receive; }, null);
    window.setVisualizer = view.setPlayback;
    view.setPlayback(true, 42);
    $('spectrumToggle').click();
  });
  const styles = ['division', 'walldots', 'runner', 'sumi'];
  const renders = new Set();
  for (const style of styles) {
    const result = await page.evaluate(async style => {
      $('eqStyle').value = style;
      $('eqStyle').dispatchEvent(new Event('change'));
      const layer = $('spectrumLandscape');
      const send = async id => {
        drawBands({payload:[id, Array.from({length:16}, (_, i) => .8 - i * .04)]});
        await new Promise(requestAnimationFrame);
      };
      await send(41);
      const stale = layer.style.opacity;
      await send(42);
      const {width, height} = layer;
      const {data} = layer.getContext('2d').getImageData(0, 0, width, height);
      let drawn = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i]) drawn++;
      return {stale, opacity: Number(layer.style.opacity), fraction: drawn / (width * height),
        colour: !$('eqColourRow').classList.contains('hidden'), saved: localStorage.getItem('muso.eqStyle'),
        refracted: $('spectrumSurface').classList.contains('active')};
    }, style);
    assert.equal(result.stale, '0');
    assert.ok(result.opacity > 0 && result.fraction > 0 && result.fraction < .5, style);
    assert.equal(result.saved, style);
    assert.ok(result.colour && !result.refracted);
    renders.add(result.fraction);
  }
  assert.equal(renders.size, styles.length);
  await page.evaluate(() => setVisualizer(false, 42));
  assert.equal(await page.locator('#spectrumLandscape').evaluate(el => el.style.opacity), '0');
});

test('rising pigment follows its vector rim at full HD and at high pixel density', async () => {
  await page.setViewportSize({width:1920,height:1080});
  await page.evaluate(() => {
    localStorage.setItem('muso.spectrum','1');
    localStorage.setItem('muso.eqStyle','pigment');
    localStorage.setItem('muso.eqColour','#ffffff');
    localStorage.setItem('muso.eqIntensity','100');
    localStorage.setItem('muso.eqHeight','100');
    const view = createSpectrumView(async () => {}, (_, receive) => { window.drawBands = receive; }, null);
    view.setPlayback(true, 1);
    const pigment = document.getElementById('spectrumPigment');
    document.body.append(pigment);
    Object.assign(pigment.style, {position:'fixed', zIndex:9999});
    document.body.style.background = '#000';
    document.body.querySelectorAll(':scope > :not(#spectrumPigment):not(#album)').forEach(el => { el.style.visibility = 'hidden'; });
    // Keep the SVG clipping definitions in the render tree.
    document.getElementById('album').classList.remove('hidden');
    document.getElementById('album').style.opacity = '0';
  });
  for (const density of [1, 2]) {
    await input.send('Emulation.setDeviceMetricsOverride', {width:1920,height:1080,deviceScaleFactor:density,mobile:false});
    const ys = await page.evaluate(async () => {
      window.drawBands({payload:[1,[1,.9,.3,.1,.8,.1,.4,.6,.7,.1,1,.6,.5,.2,.1,.9]]});
      await new Promise(requestAnimationFrame);
      const path = document.getElementById('eqTrace');
      return Array.from({length:30}, (_, i) => {
        const x = (40 + i + .5) / innerWidth * 1000;
        let lo = 0, hi = path.getTotalLength();
        for (let j=0; j<20; j++) {
          const mid = (lo + hi) / 2;
          if (path.getPointAtLength(mid).x < x) lo = mid; else hi = mid;
        }
        return path.getPointAtLength(hi).y / 100 * innerHeight;
      });
    });
    const {data} = await input.send('Page.captureScreenshot', {format:'png', clip:{x:40,y:0,width:30,height:1080,scale:1}});
    const errors = await page.evaluate(async ({data,ys,density}) => {
      const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const canvas = document.createElement('canvas');
      canvas.width = img.width; canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img,0,0);
      const pixels = ctx.getImageData(0,0,img.width,img.height).data;
      return ys.map((y, i) => {
        const x = i*density + Math.floor(density/2);
        let last = -1;
        for (let row = 0; row < img.height; row++) {
          if (pixels[4*(row*img.width+x)] > 100) last = row;
        }
        return Math.abs(last + .5 - y*density);
      });
    }, {data,ys,density});
    assert.ok(Math.max(...errors) < 3, `Painted edge deviates by ${Math.max(...errors).toFixed(2)} device pixels at ${density}x (y=${ys[0]}, first error=${errors[0]}).`);
  }
});

test('atmosphere grain keeps its pixel size across display scales and window sizes', async () => {
  await down();
  await up();
  await page.locator('#alTrack button').waitFor();
  await page.evaluate(() => {
    const album = document.querySelector('#album');
    album.dataset.filter = 'film';
    album.classList.add('showing-atmos');
  });
  assert.equal(await page.locator('#atmosGrain').evaluate(el => getComputedStyle(el).animationName), 'film-grain');
  for (const [width, height, density] of [[1200, 800, 1], [1280, 800, 2], [930, 620, 1.5]]) {
    await input.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: density, mobile: false });
    await page.waitForFunction(dpr => {
      const canvas = document.getElementById('atmosGrain');
      return devicePixelRatio === dpr && canvas.clientWidth >= innerWidth && canvas.clientHeight >= innerHeight &&
        canvas.width === Math.round(canvas.clientWidth * dpr) && canvas.height === Math.round(canvas.clientHeight * dpr);
    }, density);
  }
});

test('light, haze and grain move on visible atmospheres and respect reduced motion', async () => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Windows' }));
  await page.route('http://muso.localhost/atmos/filter.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#888"/></svg>',
  }));
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  await page.evaluate(() => { window.testPaintings = ['atmos/filter.svg']; });
  await down(); await up();
  await page.locator('#alTrack button').waitFor();
  await page.evaluate(() => emitPlayback('cover-intro-ended', state.playing.playbackId));
  await page.locator('#album.showing-atmos #atmosPictures img.on').waitFor();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.atmos')).opacity === '1');
  const region = {x: 212, y: 412, width: 96, height: 64};
  for (const [filter, layer] of [['light','lightFilter'], ['haze','lightFilter'], ['film','atmosGrain']]) {
    await page.evaluate(async ([filter, layer]) => {
      filterSelect.value = filter;
      filterSelect.dispatchEvent(new Event('change'));
      const animation = $(layer).getAnimations()[0];
      await animation.ready;
      if (animation.playState !== 'running') throw Error('Filter is paused');
      animation.pause();
      animation.currentTime = 0;
    }, [filter, layer]);
    const first = await page.screenshot({clip:region});
    await page.evaluate(([filter, layer]) => {
      $(layer).getAnimations()[0].currentTime = filter === 'film' ? 270 : 12000;
      $(layer).getAnimations()[0].play();
    }, [filter, layer]);
    assert.ok(!first.equals(await page.screenshot({clip:region})), filter + ' changes the rendered image');
  }
  await page.mouse.move(215, 415);
  await page.waitForFunction(() => $('atmosPictures').classList.contains('refracting') && Number($('waveDepth').getAttribute('scale')) > 0);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.locator('#atmosGrain').evaluate(el => el.getAnimations().length), 0);
  await page.evaluate(() => { filterSelect.value = 'light'; applyEffects(); });
  assert.ok(await page.locator('#lightFilter').isHidden());
});

test('a queued record keeps the outgoing artwork until the incoming cover is ready', async () => {
  await page.evaluate(async () => {
    const nextAlbum = { ...state.albums[21], art: true };
    await startAlbum(state.albums[20], [nextAlbum]);
    window.previousImage = document.querySelector('#coverImg');
    window.previousImage.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="blue"/></svg>';
    window.previousImage.classList.remove('hidden');
    await window.previousImage.decode();
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
      if (this.id === 'coverImg') return new Promise(resolve => { window.coverReady = resolve; });
      return decode.call(this);
    };
  });
  await page.locator('#nextBtn').click();
  const outgoing = page.locator('.outgoing-sleeve img');
  await outgoing.waitFor();
  assert.ok(await outgoing.evaluate(el => el === window.previousImage));
  const paused = await page.locator('.outgoing-backdrop').evaluate(el => getComputedStyle(el).animationPlayState);
  assert.equal(paused, 'paused');
  await page.evaluate(() => window.coverReady());
  await outgoing.waitFor({ state: 'detached' });
  assert.equal(await page.locator('#alTitle').textContent(), 'Record 21');
});

test('a large crate finishes folding before its stack reappears', async () => {
  await page.evaluate(() => window.fillCrate(40));
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=crates]').click();
  const stack = page.locator('.shelf-crate[data-id="1"] .stack');
  await stack.click();
  await page.locator('#fanClose').click();
  const fan = page.locator('#crateFan');
  const lastDelay = await page.locator('.fan-cover').first().evaluate(el =>
    parseFloat(getComputedStyle(el).transitionDelay) * 1000);
  assert.ok(lastDelay <= 216);
  assert.ok(await stack.evaluate(el => el.classList.contains('lifted-away')));
  await fan.waitFor({ state: 'hidden' });
  assert.ok(await stack.isVisible());
});

test('audio output lists rooms and groups, applies grouping explicitly and routes to the leader', async () => {
  await page.evaluate(() => {
    const snapshot = {host:'192.0.2.4',output:null,groups:[],players:[
      {pid:-12,name:'Kitchen',model:'Denon Home 150'}, {pid:34,name:'Library',model:'Denon CEOL'},
      {pid:56,name:'Bedroom',model:'Denon Home 150'}
    ]};
    window.heosWrites = [];
    window.testHeos = async (cmd,args) => {
      if (cmd === 'heos_group') {
        window.heosWrites.push(args.members);
        snapshot.groups = args.members.length === 1 ? [] : [{gid:args.members[0],name:'Library group',
          players:args.members.map((pid,i)=>({pid,role:i?'member':'leader'}))}];
      }
      if (cmd === 'heos_output') snapshot.output = args.pid;
      return structuredClone(snapshot);
    };
  });
  await page.locator('#menuBtn').tap();
  await page.getByRole('button',{name:'Audio output',exact:true}).tap();
  const ui = page.getByRole('dialog',{name:'Audio output'});
  assert.equal(await ui.getByRole('button',{name:/This computer/}).getAttribute('aria-pressed'),'true');
  await ui.getByRole('button',{name:'Create group'}).tap();
  await mouseBack();
  assert.equal(await ui.isVisible(), true);
  assert.equal(await page.locator('#groupEditor').isHidden(), true);
  await ui.getByRole('button',{name:'Create group'}).tap();
  await page.getByLabel('Main room').selectOption('34');
  await page.getByRole('checkbox',{name:'Kitchen'}).check();
  assert.deepEqual(await page.evaluate(()=>window.heosWrites),[]);
  await page.getByRole('button',{name:'Save group'}).tap();
  const target = ui.locator('.heos-target').filter({hasText:'Library group'});
  await target.tap();
  assert.equal(await target.getAttribute('aria-pressed'),'true');
  await ui.getByRole('button',{name:'Edit group Library group'}).tap();
  assert.equal(await page.getByLabel('Main room').isDisabled(),true);
  await page.getByRole('checkbox',{name:'Bedroom'}).check();
  await page.getByRole('button',{name:'Save group'}).tap();
  await ui.getByRole('button',{name:'Edit group Library group'}).tap();
  await page.getByRole('button',{name:'Ungroup all'}).tap();
  assert.equal(await ui.locator('.heos-target').filter({hasText:'Library'}).getAttribute('aria-pressed'),'true');
  await ui.getByRole('button',{name:/This computer/}).tap();
  assert.deepEqual(await page.evaluate(()=>window.heosWrites),[[34,-12],[34,-12,56],[34]]);
  await ui.getByRole('button',{name:'Close audio output'}).tap();
  await ui.waitFor({state:'hidden'});
});

test('HEOS shows an accessible green spinner during discovery and connection, then shows the result', async () => {
  await page.evaluate(() => {
    window.testHeos = () => new Promise((resolve, reject) => {
      window.finishHeos = resolve;
      window.failHeos = reject;
    });
  });
  await page.locator('#menuBtn').tap();
  await page.getByRole('button',{name:'Audio output',exact:true}).tap();
  const status = page.locator('#heosStatus');
  const searching = page.locator('#heosRefresh .heos-spinner');
  await searching.waitFor();
  assert.equal(await searching.evaluate(el => getComputedStyle(el).borderTopColor), 'rgb(95, 203, 134)');
  assert.equal(await status.textContent(), 'Looking for HEOS speakers…');
  await page.evaluate(() => finishHeos({players:[{pid:1,name:'Desk'},{pid:2,name:'Kitchen'}],groups:[],output:null}));
  await page.getByRole('button',{name:'Desk',exact:true}).tap();
  const row = page.locator('.heos-row').filter({hasText:'Desk'});
  const connecting = row.locator('.heos-spinner');
  await connecting.waitFor();
  assert.equal(await status.textContent(), 'Switching audio output…');
  assert.equal(await status.locator('.heos-spinner').count(), 0);
  const rowBox = await row.boundingBox(), indicatorBox = await connecting.boundingBox();
  // Its rotating square bounding box expands diagonally while the visible circular edge stays fixed.
  const diameter = await connecting.evaluate(el => el.offsetWidth);
  const indicatorRight = indicatorBox.x + (indicatorBox.width + diameter) / 2;
  assert.ok(Math.abs(rowBox.x + rowBox.width - indicatorRight) < 1);
  assert.equal(await page.locator('#audioDialog .heos-spinner').count(), 1);
  await page.evaluate(() => failHeos('The speaker did not fetch the audio stream.'));
  await page.waitForFunction(() => document.getElementById('heosStatus').textContent.includes('did not fetch'));
  assert.equal(await status.getByRole('img').count(), 0);
  assert.equal(await connecting.count(), 0);
  assert.equal(await page.getByRole('button',{name:/This computer/}).getAttribute('aria-pressed'), 'true');
});

test('the player speaker shortcut stays reachable across the hover gap and on touch', async () => {
  await page.evaluate(() => {
    window.testHeos = async () => ({players:[{pid:8,name:'Studio'}],groups:[],output:null});
  });
  await down(); await up();
  const volume = page.locator('#volumeToggle'), speakers = page.locator('#speakerSelect');
  await volume.hover();
  await speakers.waitFor();
  await speakers.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  const left = await speakers.boundingBox(), right = await volume.boundingBox();
  const gap = (left.x + left.width + right.x) / 2, y = right.y + right.height / 2;
  await page.mouse.move(gap, y, {steps:8});
  assert.ok(await speakers.isVisible());
  await page.locator('#album').evaluate(el => el.classList.add('idle'));
  assert.equal(await page.locator('#playerAudio').evaluate(async el => {
    await Promise.all(el.getAnimations().map(animation => animation.finished));
    return getComputedStyle(el).opacity;
  }), '1');
  await page.mouse.move(100,100);
  await speakers.waitFor({state:'hidden'});
  assert.equal(await speakers.evaluate(el => {
    const matrix = new DOMMatrix(getComputedStyle(el).transform);
    return matrix.m41;
  }), right.x + right.width / 2 - left.x - left.width / 2);
  await volume.hover();
  await page.locator('#audioDialog').evaluate(el => {
    window.panelFades = [];
    el.addEventListener('transitionrun', e => {
      if (e.target === el && e.propertyName === 'opacity') {
        window.panelFades.push([el.classList.contains('closing'), e.pseudoElement]);
      }
    });
  });
  await speakers.click();
  const room = page.getByRole('button',{name:'Studio',exact:true});
  await room.waitFor();
  const panel = page.locator('#audioDialog');
  const bounds = await panel.boundingBox();
  assert.ok(Math.abs(bounds.x + bounds.width - left.x - left.width) < 1);
  assert.ok(Math.abs(bounds.y + bounds.height + 12 - left.y) < 1);
  assert.equal(await panel.evaluate(el => getComputedStyle(el, '::backdrop').backdropFilter), 'blur(20px)');
  assert.equal(await panel.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
  await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  await page.mouse.click(100,100);
  await panel.waitFor({state:'hidden'});
  for (const closing of [false, true]) {
    const targets = await page.evaluate(closing => window.panelFades.filter(([out]) => out === closing).map(([,target]) => target), closing);
    assert.deepEqual(targets.sort(), ['', '::backdrop'], closing ? 'Both fade out' : 'Both fade in');
  }

  await page.touchscreen.tap(100,100);
  await speakers.waitFor({state:'hidden'});
  await volume.tap();
  await speakers.waitFor();
  assert.ok(await page.getByRole('slider',{name:'Muso volume'}).isEnabled());
  await speakers.tap();
  await room.waitFor();
  assert.equal(await volume.getAttribute('aria-expanded'), 'false');
  await page.locator('#audioClose').tap();
  await page.waitForFunction(() => document.activeElement.id === 'volumeToggle');
  await volume.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'speakerSelect');
  await page.emulateMedia({reducedMotion:'reduce'});
  await speakers.press('Space');
  await room.waitFor();
  assert.equal(await panel.evaluate(el => getComputedStyle(el).transitionDuration), '0s');
  await page.setViewportSize({width:820,height:560});
  const compact = await panel.boundingBox();
  assert.ok(compact.y >= 15 && compact.y + compact.height <= 560 - 80);
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await page.locator('#backBtn').click();
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=audio-output]').click();
  await room.waitFor();
  const libraryPanel = await panel.boundingBox();
  assert.ok(Math.abs(libraryPanel.x + libraryPanel.width / 2 - 410) <= 1);
});

test('the speaker shortcut stays hidden when discovery finds no rooms', async () => {
  await page.evaluate(() => {
    window.testHeos = async () => ({players:[],groups:[],output:null});
  });
  await down(); await up();
  await page.locator('#volumeToggle').tap();
  await page.waitForFunction(() => document.getElementById('heosManual').open);
  assert.ok(await page.locator('#speakerSelect').isHidden());
  assert.ok(await page.getByRole('slider',{name:'Muso volume'}).isEnabled());
});

test('corner volume expands upwards and controls local output with touch and keyboard', async () => {
  await down(); await up();
  const button = page.locator('#volumeToggle'), capsule = page.locator('#playerVolume');
  await button.waitFor();
  const waves = button.locator('.volume-waves path:visible');
  assert.equal(await waves.count(), 3);
  await page.locator('#album').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const bottom = () => capsule.evaluate(el => el.offsetTop + el.offsetHeight);
  const before = await bottom();
  await button.tap();
  const slider = page.getByRole('slider',{name:'Muso volume'});
  await page.waitForFunction(() => document.querySelector('#playerVolume').offsetHeight === 200);
  const after = await capsule.boundingBox();
  assert.ok(Math.abs(before - await bottom()) <= 1);
  assert.ok(Math.abs(after.width - 48) < 1);
  assert.equal(await slider.inputValue(), '100');
  const fillColour = () => capsule.evaluate(el => {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.fillStyle = getComputedStyle(el, '::before').backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
  });
  const [red, green, blue] = await fillColour();
  assert.ok(red > 100 && red < 170 && red > blue && blue > green && green < 15);
  await slider.press('Home');
  assert.equal(await waves.count(), 0);
  assert.ok(await button.locator('.volume-mute').isVisible());
  await slider.press('PageUp');
  assert.equal(await waves.count(), 1);
  await slider.press('End');
  for (let i = 0; i < 4; i++) await slider.press('PageDown');
  assert.equal(await waves.count(), 2);
  await slider.press('Home');
  await slider.press('PageUp');
  assert.equal(await slider.inputValue(), '10');
  const quiet = await fillColour();
  assert.ok(quiet[0] > quiet[1] && Math.max(...quiet) - Math.min(...quiet) < 30);
  const x = after.x + after.width / 2;
  await page.touchscreen.tap(x, after.y + after.height * .75);
  const low = Number(await slider.inputValue());
  assert.ok(low > 15 && low < 35);
  await slider.press('ArrowUp');
  await page.waitForFunction(v => window.savedVolume === v, low + 1);
  await slider.press('Escape');
  assert.equal(await button.getAttribute('aria-expanded'), 'false');
  assert.equal(await waves.count(), 1);
  assert.equal(await button.getAttribute('aria-description'), (low + 1) + '%');
  await button.press('Enter');
  assert.equal(await slider.inputValue(), String(low + 1));
  await page.touchscreen.tap(100,100);
  assert.equal(await button.getAttribute('aria-expanded'), 'false');
});

test('player menu exposes HEOS volume only on HEOS and controls a group or an individual room', async () => {
  await page.evaluate(() => {
    const rooms = {players:[{pid:-2,name:'Desk'},{pid:4,name:'Kitchen'}],groups:[
      {gid:9,name:'Both rooms',players:[{pid:-2,role:'leader'},{pid:4,role:'member'}]}],output:null};
    const levels = {session:'123',controls:[
      {id:9,group:true,name:'Both rooms',value:23},{id:-2,group:false,name:'Desk',value:19},{id:4,group:false,name:'Kitchen',value:27}]};
    window.volumeWrites = [];
    window.testHeos = async (command,args) => {
      if (command === 'heos_output') rooms.output = args.pid;
      if (command === 'heos_levels') return structuredClone(levels);
      if (command === 'heos_set_level') {
        window.volumeWrites.push(args);
        levels.controls.find(c => c.id === args.id && c.group === args.group).value = args.value;
        return structuredClone(levels);
      }
      return structuredClone(rooms);
    };
  });
  assert.ok(await page.locator('#albumHeos').evaluate(el => el.classList.contains('hidden')));
  await page.locator('#menuBtn').tap();
  await page.locator('[data-action=audio-output]').tap();
  await page.locator('.heos-target').filter({hasText:'Both rooms'}).tap();
  await page.locator('#audioClose').tap();
  await down(); await up();
  await page.locator('#volumeToggle[data-waves="1"]').waitFor();
  assert.equal(await page.locator('#volumeToggle').getAttribute('aria-description'), '23%');
  await page.locator('#volumeToggle').tap();
  const quick = page.getByRole('slider',{name:'Volume · Both rooms'});
  assert.equal(await quick.inputValue(),'23');
  await quick.press('ArrowUp');
  await quick.press('Escape');
  await page.evaluate(async () => { await playerVolume.settled(); });
  assert.ok(await page.evaluate(() => window.volumeWrites.every(w => w.id === 9 && w.group && w.value === 24) && window.volumeWrites.length > 0));
  await page.evaluate(() => { window.volumeWrites = []; });
  await page.locator('#albumMenuBtn').tap();
  await page.getByRole('button',{name:'HEOS volume', exact:true}).tap();
  const dialog = page.getByRole('dialog',{name:'HEOS volume'});
  const kitchen = dialog.getByRole('slider',{name:'Kitchen'});
  assert.equal(await kitchen.inputValue(),'27');
  assert.deepEqual(await page.evaluate(() => window.volumeWrites),[]);
  await kitchen.press('ArrowLeft');
  await dialog.getByRole('slider',{name:'Group · Both rooms'}).press('ArrowRight');
  await page.waitForFunction(() => window.volumeWrites.length === 2);
  assert.deepEqual(await page.evaluate(() => window.volumeWrites),[
    {session:'123',id:4,group:false,value:26},{session:'123',id:9,group:true,value:25}]);
  await page.keyboard.press('Escape');
  assert.ok(await dialog.isHidden());
  await page.locator('#albumMenuBtn').tap();
  await page.getByRole('button',{name:'HEOS volume', exact:true}).tap();
  await page.evaluate(() => window.emitPlayback('heos-disconnected'));
  assert.ok(await dialog.isHidden());
  await page.locator('#albumMenuBtn').tap();
  assert.ok(await page.locator('#albumHeos').isHidden());
});

test('TV follows the playing track while the controller stays in the library', async () => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {value:'Windows'}));
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  await page.evaluate(() => {
    const primary = { name:'Laptop', position:{x:0,y:0}, size:{width:1920,height:1080} };
    const tv = { name:'TV', position:{x:-1920,y:0}, size:{width:1920,height:1080} };
    Object.assign(window.__TAURI__.window, { availableMonitors:async () => [primary,tv], currentMonitor:async () => primary });
    window.testTracks = [{title:'First', artist:'Guest', path:'a'}, {title:'Second',path:'b'}];
    window.testPaintings = ['atmos/tv.svg'];
  });
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=presenter]').click();
  assert.equal(await page.locator('#tvDisplay').inputValue(), '[-1920,0]');
  await page.clock.install();
  await page.locator('#tvStart').click();
  const tv = await page.context().newPage();
  await tv.addInitScript(() => {
    window.__TAURI__ = {
      core:{invoke:async (cmd,args) => { if (cmd === 'set_spectrum_enabled') window.meterEnabled = args.enabled; }},
      event:{listen:async (event,receive) => { if (event === 'audio-spectrum') window.sendBands = id => receive({payload:[id,Array(16).fill(.7)]}); }},
    };
  });
  await page.context().route('http://muso.localhost/atmos/tv.svg', route => route.fulfill({
    contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="navy"/></svg>',
  }));
  await tv.goto(new URL('../ui/presenter.html', import.meta.url).href);
  await page.waitForFunction(() => tvReady);
  await page.evaluate(() => openAlbum(focused()));
  await tv.waitForFunction(() => document.querySelector('#title').textContent === 'First');
  assert.equal(await page.evaluate(() => state.view), 'library');
  assert.equal(await tv.locator('#artist').textContent(), 'Guest');
  await page.evaluate(() => document.getElementById('spectrumToggle').click());
  await tv.waitForFunction(() => window.meterEnabled && !!document.querySelector('#tvPictures img.on'));
  const firstId = await page.evaluate(() => state.playing.playbackId);
  const saver = page.locator('#librarySaver');
  const savedPosition = await position();
  await page.mouse.move(30, 50);
  await page.clock.fastForward(59000);
  assert.equal(await saver.isVisible(), false);
  await page.mouse.move(32, 50);
  await page.clock.fastForward(59000);
  assert.equal(await saver.isVisible(), false);
  await page.clock.fastForward(1000);
  await saver.locator('img.on').waitFor();
  assert.equal(await saver.locator('img.on').getAttribute('src'), await tv.locator('#tvPictures img.on').getAttribute('src'));
  await page.touchscreen.tap(600, 350);
  await saver.waitFor({state:'hidden'});
  assert.equal(await position(), savedPosition);
  assert.equal(await page.evaluate(() => state.view), 'library');
  await page.locator('#menuBtn').click();
  await page.clock.fastForward(61000);
  assert.equal(await saver.isVisible(), false);
  await page.keyboard.press('Escape');
  await page.clock.fastForward(60000);
  await saver.waitFor();
  await page.mouse.move(50, 60);
  await saver.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(() => state.playing.playbackId), firstId);
  await tv.evaluate(id => window.sendBands(id), firstId);
  await tv.waitForFunction(() => Number(getComputedStyle(document.getElementById('spectrumLine')).opacity) > 0);
  await page.evaluate(() => {
    const style = document.getElementById('eqStyle');
    style.value = 'pigment';
    style.dispatchEvent(new Event('change'));
  });
  await tv.waitForFunction(() => current.spectrum.style === 'pigment');
  await tv.evaluate(id => window.sendBands(id), firstId);
  await tv.waitForFunction(() => Number(getComputedStyle(document.getElementById('spectrumPigment')).opacity) > 0);
  await page.evaluate(() => $('lowGpu').click());
  await tv.waitForFunction(() => !window.meterEnabled);
  await page.evaluate(() => {
    $('eqStyle').value = 'runner';
    $('eqStyle').dispatchEvent(new Event('change'));
  });
  await tv.waitForFunction(() => current.spectrum.style === 'runner' && window.meterEnabled);
  await tv.evaluate(id => window.sendBands(id), firstId);
  await tv.waitForFunction(() => Number(document.getElementById('spectrumLandscape').style.opacity) > 0);
  assert.equal(await tv.locator('#spectrumPigment').evaluate(el => el.style.opacity), '0');
  await page.evaluate(() => togglePlay());
  await tv.waitForFunction(() => !window.meterEnabled && getComputedStyle(document.getElementById('spectrumLine')).opacity === '0');
  assert.equal(await tv.locator('#spectrumLandscape').evaluate(el => el.style.opacity), '0');
  await page.evaluate(() => $('lowGpu').click());
  await page.evaluate(() => togglePlay());
  await tv.waitForFunction(() => window.meterEnabled);
  await page.evaluate(() => window.emitPlayback('cover-intro-ended', state.playing.playbackId));
  await tv.waitForFunction(() => !document.querySelector('aside').classList.contains('visible'));
  await page.evaluate(() => next());
  await tv.waitForFunction(() => document.querySelector('#title').textContent === 'Second');
  assert.equal(await tv.locator('#artist').textContent(), 'Test');
  await tv.evaluate(async id => { window.sendBands(id); await new Promise(requestAnimationFrame); }, firstId);
  assert.equal(await tv.locator('#spectrumLine').evaluate(el => getComputedStyle(el).opacity),'0');
  assert.equal(await tv.locator('#spectrumLandscape').evaluate(el => el.style.opacity), '0');
  await page.evaluate(() => {
    const style = document.getElementById('eqStyle');
    style.value = 'echo';
    style.dispatchEvent(new Event('change'));
  });
  await tv.waitForFunction(() => current.spectrum.style === 'echo' && getComputedStyle(document.getElementById('eqEchoes')).display !== 'none');
  await page.evaluate(() => document.getElementById('spectrumToggle').click());
  await tv.waitForFunction(() => !window.meterEnabled);
  assert.ok(await tv.locator('aside').evaluate(el => el.classList.contains('visible')));
  const playingId = await page.evaluate(() => state.playing.playbackId);
  const offer = page.locator('.queued-cover');
  await page.evaluate(() => openAlbum(state.albums[21]));
  await offer.waitFor();
  await offer.locator('.swipe-hint').tap();
  assert.equal(await page.evaluate(() => state.playing.playbackId), playingId);
  assert.equal(await tv.locator('#title').textContent(), 'Second');
  await page.locator('#backBtn').tap();
  await page.locator('#album').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(() => state.playing.playbackId), playingId);
  await page.evaluate(() => openAlbum(state.albums[21]));
  await offer.waitFor();
  await offer.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const box = await offer.boundingBox();
  const x = box.x + box.width - 22, y = box.y + box.height / 2;
  await touch('touchStart', x, 16, y);
  await move(x, 120, y - 100);
  await up();
  await tv.waitForFunction(() => document.querySelector('#title').textContent === 'First');
  await page.locator('#album').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(() => state.playing.album.title), 'Record 21');
  assert.equal(await page.evaluate(() => state.view), 'library');
  await page.clock.fastForward(60000);
  await saver.waitFor();
  await tv.keyboard.press('Alt+ArrowLeft');
  await page.waitForFunction(() => window.requestedDisplay === null);
  await page.evaluate(() => window.emitPlayback('presenter-closed'));
  await saver.waitFor({state:'hidden'});
  await page.clock.fastForward(61000);
  assert.equal(await saver.isVisible(), false);
  await tv.close();
});

test('TV and Images dialogs stay hidden after closing by touch, Escape or backdrop', async () => {
  await page.evaluate(() => {
    const monitor = {name:'Screen',position:{x:0,y:0},size:{width:1280,height:720}};
    Object.assign(window.__TAURI__.window, {availableMonitors:async()=>[monitor],currentMonitor:async()=>monitor});
  });
  for (const [action, id, done] of [['presenter','tvDialog','tvCancel'],['images','imagesDialog','imageDone']]) {
    const dialog = page.locator('#' + id);
    assert.equal(await dialog.isVisible(), false);
    for (const method of ['button','escape','backdrop']) {
      await page.locator('#menuBtn').tap();
      await page.locator('[data-action=' + action + ']').tap();
      await dialog.waitFor();
      if (method === 'button') await page.locator('#' + done).tap();
      if (method === 'escape') await page.keyboard.press('Escape');
      if (method === 'backdrop') await page.touchscreen.tap(5,5);
      await dialog.waitFor({state:'hidden'});
      assert.equal(await dialog.evaluate(el=>el.open),false);
    }
  }
});

test('personal images are shared by both views and generated album sets take priority', async () => {
  const result = await page.evaluate(async()=>{
    window.personalFiles=['personal/1-1','personal/3-1'];
    const id=focused().id;
    const [player,tv]=await Promise.all([savedPaintingSet(id,'cinematic'),savedPaintingSet(id,'auto')]);
    window.testPaintings=['atmos/album.jpg'];
    const generated=await savedPaintingSet(id,'cinematic');
    return {player,tv,generated,requests:window.personalRequests};
  });
  assert.equal(result.player.style,'personal');
  assert.deepEqual(result.player.files,result.tv.files);
  assert.deepEqual(result.generated.files,['atmos/album.jpg']);
  assert.equal(result.requests.length,1);
  assert.equal(result.requests[0].matching,false);
});

test('Images can mix the shared folder selection through the saved series and remember the choice', async () => {
  await page.locator('#menuBtn').click();
  await page.locator('[data-action=images]').click();
  const mix = page.locator('#imageMix');
  assert.equal(await mix.isChecked(), false);
  await mix.check();
  await page.reload();
  await page.locator('#crate .sleeve[data-index="20"]').waitFor();
  assert.ok(await mix.isChecked());
  const result = await page.evaluate(async () => {
    window.testPaintings = ['atmos/1', 'atmos/2', 'atmos/3'];
    window.personalFiles = Array.from({length: 5}, (_, i) => 'personal/' + i);
    const id = focused().id;
    const [player, tv] = await Promise.all([savedPaintingSet(id, 'auto'), savedPaintingSet(id, 'auto')]);
    document.getElementById('imageMix').click();
    const plain = await savedPaintingSet(id, 'auto');
    window.testPaintings = [];
    const fallback = await savedPaintingSet(id, 'auto');
    return {player, tv, plain, fallback, requests: window.personalRequests.length};
  });
  assert.deepEqual(result.player.files, ['atmos/1','personal/0','personal/1','atmos/2','personal/2','atmos/3','personal/3','personal/4']);
  assert.deepEqual(result.tv, result.player);
  assert.deepEqual(result.plain.files, ['atmos/1','atmos/2','atmos/3']);
  assert.equal(result.player.style, 'auto');
  assert.equal(result.fallback.files.length, 5);
  assert.equal(result.requests, 2);
});

test('clearing search removes the results and keeps typing in the field', async () => {
  await page.keyboard.type('R');
  const field = page.getByRole('textbox', {name:'Search the crate'});
  const clear = page.getByRole('button', {name:'Clear search'});
  await clear.tap();
  assert.equal(await field.inputValue(), '');
  assert.equal(await clear.isVisible(), false);
  assert.equal(await page.locator('#searchResults button').count(), 0);
  const list = page.locator('#searchResults');
  assert.equal(await list.isVisible(), false);
  assert.equal(await field.evaluate(el => el === document.activeElement), true);
  await page.keyboard.type('Record 21');
  assert.equal(await page.locator('#searchResults button').count(), 1);
  assert.deepEqual(await list.evaluate(el => [getComputedStyle(el).animationName, getComputedStyle(el).backdropFilter]),
    ['search-results-in', 'blur(10px)']);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await list.evaluate(el => getComputedStyle(el).animationName), 'none');
  await clear.press('Enter');
  assert.equal(await field.inputValue(), '');
  assert.equal(await page.evaluate(() => state.view), 'library');
});

test('the fullscreen exit is revealed at the top edge for the mouse', async () => {
  await page.evaluate(() => {
    window.testFullscreen = false;
    playerWindow.isFullscreen = async () => window.testFullscreen;
    playerWindow.setFullscreen = async value => { window.testFullscreen = value; };
  });
  const exit = page.locator('#exitFullscreen');
  await page.mouse.move(100, 2);
  assert.equal(await exit.isVisible(), false);
  await page.locator('#menuBtn').click();
  await page.getByRole('group', {name:'Playback & display'}).getByText('Enter fullscreen').click();
  await page.mouse.move(100, 2);
  await exit.waitFor();
  await page.mouse.move(100, 150);
  await exit.waitFor({state:'hidden'});
  await page.touchscreen.tap(100, 3);
  assert.equal(await exit.isVisible(), false);
  await page.mouse.move(100, 2);
  await exit.click();
  await exit.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(() => window.testFullscreen), false);
});
