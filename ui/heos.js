'use strict';

function createHeosOutput(invoke, listen, toast, outputChanged) {
  const el = id => document.getElementById(id);
  const dialog = el('audioDialog'), status = el('heosStatus');
  let rooms = {players: [], groups: [], output: null};
  let editor = null, busy = false, lastDiscovery = -Infinity;
  const room = id => rooms.players.find(r => r.pid === id);
  const groupOf = id => rooms.groups.find(g => g.players.some(p => p.pid === id));
  const leaderOf = g => g.players.find(p => p.role.toLowerCase() === 'leader')?.pid ?? g.gid;
  const freeRooms = () => rooms.players.filter(r => !groupOf(r.pid));
  const names = g => g.players.map(p => room(p.pid)?.name ?? String(p.pid)).join(' · ');
  el('heosIp').value = localStorage.getItem('muso.heosAddress') || '';

  function showLoading(container, message) {
    const spinner = document.createElement('span');
    spinner.className = 'heos-spinner';
    spinner.setAttribute('role', 'img');
    spinner.setAttribute('aria-label', message);
    container.append(spinner);
    return spinner;
  }
  async function run(message, work, indicator) {
    if (busy) return;
    busy = true;
    el('outputChoices').inert = el('groupEditor').inert = true;
    // The row is inert during the request. Announce progress outside it.
    const announcement = document.createElement('span');
    announcement.className = 'visually-hidden';
    announcement.textContent = message;
    status.replaceChildren(announcement);
    const spinner = showLoading(indicator, message);
    try { await work(); }
    catch (e) { status.textContent = String(e); }
    finally {
      busy = false;
      spinner.remove();
      announcement.remove();
      el('outputChoices').inert = el('groupEditor').inert = false;
    }
  }
  async function readRooms(address = null) {
    lastDiscovery = performance.now();
    rooms = await invoke('heos_rooms', { address, hint: localStorage.getItem('muso.heosAddress') });
    render();
  }
  async function switchOutput(pid) {
    await invoke('heos_output', {pid});
    rooms.output = pid;
    render();
  }
  async function refresh(address = null) {
    await run('Looking for HEOS speakers…', async () => {
      await readRooms(address);
      status.textContent = rooms.players.length ? '' : 'No HEOS rooms found. Enter the speaker’s IPv4 address and check that both devices are on the same network.';
      if (!rooms.players.length) el('heosManual').open = true;
      if (rooms.host && rooms.players.length) {
        localStorage.setItem('muso.heosAddress', rooms.host);
        el('heosIp').value = rooms.host;
        el('heosManual').open = false;
      }
    }, address ? el('heosConnect').querySelector('button') : el('heosRefresh'));
  }
  function select(pid, row) {
    return run('Switching audio output…', () => switchOutput(pid), row);
  }
  function outputRow(pid, name, detail, active, group) {
    const row = document.createElement('div');
    row.className = 'heos-row';
    const button = document.createElement('button');
    button.className = 'heos-target';
    button.setAttribute('aria-pressed', String(active));
    button.onclick = () => select(pid, row);
    const text = document.createElement('span'), title = document.createElement('strong');
    title.textContent = name;
    text.append(title);
    if (detail) {
      const sub = document.createElement('small');
      sub.textContent = detail;
      text.append(sub);
    }
    button.append(text);
    row.append(button);
    if (group) {
      const edit = document.createElement('button');
      edit.className = 'link heos-edit';
      edit.textContent = 'Edit group';
      edit.setAttribute('aria-label', 'Edit group ' + name);
      edit.onclick = () => beginGroup(group);
      row.append(edit);
    }
    return row;
  }
  let lastOutput = null;
  function render() {
    if (rooms.output !== lastOutput) { lastOutput = rooms.output; outputChanged(); }
    el('speakerSelect').hidden = !rooms.players.length;
    el('albumHeos').classList.toggle('hidden', rooms.output == null);
    el('localOutput').replaceChildren(outputRow(null, 'This computer', 'System audio output', rooms.output === null));
    el('heosRooms').replaceChildren(
      ...rooms.groups.map(g => outputRow(leaderOf(g), g.name, names(g), groupOf(rooms.output) === g, g)),
      ...freeRooms().map(r => outputRow(r.pid, r.name, r.model, rooms.output === r.pid))
    );
    el('heosCreate').hidden = freeRooms().length < 2;
  }
  function beginGroup(group) {
    const available = rooms.players.filter(r => !groupOf(r.pid) || groupOf(r.pid) === group);
    const leader = group ? leaderOf(group) : (available.find(r => r.pid === rooms.output) ?? available[0]).pid;
    const previous = group?.players.map(p => p.pid) ?? [];
    editor = {leader, available, previous, selected:new Set(previous)};
    el('audioTitle').textContent = group ? 'Edit group' : 'Create group';
    el('heosDissolve').hidden = !group;
    const select = el('heosLeader');
    select.replaceChildren(...available.map(r => new Option(r.name, String(r.pid))));
    select.value = String(leader);
    select.disabled = !!group;
    el('outputChoices').hidden = true;
    el('groupEditor').hidden = false;
    status.textContent = '';
    renderMembers();
    (group ? el('heosCancel') : select).focus();
  }
  function renderMembers() {
    el('heosMembers').replaceChildren(...editor.available.filter(r => r.pid !== editor.leader).map(r => {
      const label = document.createElement('label');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = editor.selected.has(r.pid);
      check.onchange = () => {
        if (check.checked) editor.selected.add(r.pid); else editor.selected.delete(r.pid);
        updateSave();
      };
      label.append(check, document.createTextNode(r.name));
      return label;
    }));
    updateSave();
  }
  function members() { return [editor.leader, ...[...editor.selected].filter(p => p !== editor.leader)]; }
  function updateSave() {
    const list = members();
    el('heosSave').disabled = list.length < 2 || (list.length === editor.previous.length && list.every(p => editor.previous.includes(p)));
  }
  el('heosLeader').onchange = () => {
    editor.leader = Number(el('heosLeader').value);
    renderMembers();
  };
  function endGroup() {
    editor = null;
    el('audioTitle').textContent = 'Audio output';
    el('groupEditor').hidden = true;
    el('outputChoices').hidden = false;
    render();
  }
  function save(dissolve) {
    const list = dissolve ? [editor.leader] : members();
    return run('Updating HEOS group…', async () => {
      rooms = await invoke('heos_group', {members:list, previous:editor.previous});
      endGroup();
      status.textContent = dissolve ? 'Rooms are separate again.' : 'Group saved.';
    }, el(dissolve ? 'heosDissolve' : 'heosSave'));
  }
  el('heosSave').onclick = () => save(false);
  el('heosDissolve').onclick = () => save(true);
  el('heosCancel').onclick = () => { endGroup(); status.textContent = ''; };
  el('heosCreate').onclick = () => beginGroup(null);
  el('audioClose').onclick = () => closeDialog(dialog);
  dialog.addEventListener('cancel', e => { e.preventDefault(); closeDialog(dialog); });
  el('heosRefresh').onclick = () => refresh();
  el('heosConnect').onsubmit = e => { e.preventDefault(); refresh(el('heosIp').value.trim()); };
  const volume = el('heosVolumeDialog'), levels = el('heosLevels'), volumeStatus = el('heosVolumeStatus');
  let visit = 0, writes = Promise.resolve();
  function writeLevel(args) {
    const result = writes.then(() => invoke('heos_set_level', args));
    writes = result.catch(() => {});
    return result;
  }
  async function readLevels() {
    await writes;
    return invoke('heos_levels');
  }
  async function openVolume() {
    const current = ++visit;
    levels.replaceChildren();
    volumeStatus.replaceChildren();
    showLoading(volumeStatus, 'Reading speaker volume…');
    volume.showModal();
    try {
      const snapshot = await readLevels();
      if (current !== visit || !volume.open) return;
      volumeStatus.textContent = '';
      let revision = 0;
      const sliders = new Map();
      const key = c => (c.group ? 'group-' : 'room-') + c.id;
      function reflect(snapshot) {
        for (const c of snapshot.controls) {
          const slider = sliders.get(key(c));
          if (slider) {
            slider.input.value = c.value;
            slider.output.value = c.value;
            slider.capsule.style.setProperty('--volume-factor', c.value / 100);
          }
        }
      }
      for (const c of snapshot.controls) {
        const label = document.createElement('label'), title = document.createElement('span');
        const input = document.createElement('input'), output = document.createElement('output');
        label.className = 'heos-level';
        title.textContent = c.group ? 'Group · ' + c.name : c.name;
        input.type = 'range';
        input.max = '100';
        input.min = '0';
        input.setAttribute('aria-orientation', 'vertical');
        input.setAttribute('aria-label', title.textContent);
        input.id = 'volume-' + key(c);
        output.htmlFor.add(input.id);
        label.htmlFor = input.id;
        const capsule = document.createElement('span');
        capsule.className = 'volume-capsule';
        capsule.append(input);
        bindVolumePointer(capsule, input);
        sliders.set(key(c), {input, output, capsule});
        input.oninput = () => {
          ++revision;
          output.value = input.value;
          capsule.style.setProperty('--volume-factor', input.valueAsNumber / 100);
        };
        input.onchange = async () => {
          const value = Number(input.value), edit = ++revision;
          try {
            const updated = await writeLevel({session:snapshot.session, group:c.group, id:c.id, value});
            if (visit === current && edit === revision) { reflect(updated); volumeStatus.textContent = ''; }
          } catch (e) {
            if (visit !== current || edit !== revision) return;
            volumeStatus.textContent = String(e);
            try {
              const actual = await readLevels();
              if (visit === current && edit === revision) reflect(actual);
            } catch { if (visit === current && edit === revision) levels.replaceChildren(); }
          }
        };
        label.append(title, output, capsule);
        levels.append(label);
      }
      reflect(snapshot);
    } catch (e) { if (visit === current) volumeStatus.textContent = String(e); }
  }
  el('heosVolumeClose').onclick = () => volume.close();
  volume.addEventListener('close', () => { ++visit; });
  listen('heos-control-error', ({payload}) => toast(String(payload), 4500));
  listen('heos-disconnected', ({payload}) => {
    rooms.output = null;
    if (volume.open) volume.close();
    render();
    const message = payload || 'HEOS disconnected · Audio returned to this computer';
    status.textContent = message;
    toast(message, 6500);
  });
  function checkForSpeakers() {
    if (!busy && performance.now() - lastDiscovery >= 60000) refresh();
  }
  function outputChoices() {
    return [
      ...rooms.groups.map(g => ({id:leaderOf(g), name:g.name})),
      ...freeRooms().map(r => ({id:r.pid, name:r.name}))
    ];
  }
  async function remoteOutput(action, pid) {
    if (busy) throw new Error('Muso is already changing audio output.');
    busy = true;
    try {
      if (action === 'outputs') await readRooms();
      else {
        if (pid != null && !outputChoices().some(room => room.id === pid)) throw new Error('Refresh the list of outputs first.');
        await switchOutput(pid);
      }
      return outputChoices();
    } finally { busy = false; }
  }
  async function audioRooms(request) {
    if (busy) throw new Error('Die Audioausgabe wird gerade geändert.');
    busy = true;
    try {
      switch (request?.kind) {
        case 'refresh':
          await readRooms(request.address || null);
          if (request.address && rooms.players.length) localStorage.setItem('muso.heosAddress', rooms.host);
          break;
        case 'group':
          rooms = await invoke('heos_group', {members:request.members, previous:request.previous});
          render();
          break;
        case 'preset':
          rooms = await invoke('heos_apply_preset', {preset:request.id});
          render();
          break;
        default: throw new Error('Unbekannte Raumaktion.');
      }
      let presets = [], presetError = null;
      if (rooms.players.length) {
        try { presets = await invoke('heos_group_presets'); }
        catch (error) { presetError = String(error); }
      }
      return {players:rooms.players, groups:rooms.groups, output:rooms.output, presets, presetError};
    } finally { busy = false; }
  }
  return {openVolume, readLevels, writeLevel, checkForSpeakers, remoteOutput, audioRooms,
    confirmOutput(pid) { rooms.output = pid; render(); },
    get outputName() { return outputChoices().find(choice => choice.id === rooms.output)?.name || null; },
    get output() { return rooms.output; }, open({fromPlayer = false} = {}) {
    if (!busy) endGroup();
    dialog.classList.toggle('from-player', fromPlayer);
    dialog.showModal();
    if (!busy) refresh();
  }};
}
