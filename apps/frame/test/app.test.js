import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { buildApp } from '../scripts/build.js';
import shared from '../../../packages/musiccast/dist/index.js';
import { randomBytes, webcrypto } from 'node:crypto';

// Run the real TV bundle with a small DOM fixture. No device or browser is contacted.
async function launch(tizen, { storage = new Map(), storageUnavailable = false, remote: remoteState = {}, defaultHost = '', companionFetch, webapis, discoveryFetch, beforeStart, onInvitation, language = "en" } = {}) {
  let document;
  const intervals = new Map();
  class Clock extends Date { static now() { return Date.now() + clock; } }
  let clock = 0, timerId = 0;
  const timers = new Map();
  const advance = time => {
    while (true) {
      const next = [...timers].filter(([, timer]) => timer.at <= time).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      clock = next[1].at; timers.delete(next[0]); next[1].callback();
    }
    clock = Math.max(clock, time);
  };
  class Element {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase(); this.children = []; this.dataset = {}; this.attributes = {};
      this.classList = { toggle() {} }; this.hidden = false; this.disabled = false;
    }
    set textContent(value) { this.text = value; for (const child of this.children) child.parent = undefined; this.children = []; }
    get textContent() { return this.text || this.children.map(child => child.textContent).join(''); }
    get isConnected() { return this === document.documentElement || Boolean(this.parent?.isConnected); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
    contains(element) { return this === element || this.children.some(child => child.contains(element)); }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    focus() { document.activeElement = this; document.onfocusin?.({ target: this }); }
    scrollIntoView(options) { this.lastScroll = options; }
    getBoundingClientRect() {
      const box = this.bounds || { x: 400, y: 400, width: 150, height: 60 };
      return { ...box, top: box.y, bottom: box.y + box.height, left: box.x, right: box.x + box.width };
    }
    addEventListener(type, callback) { this[`on${type}`] = callback; }
    click() { if (!this.disabled) return this.onclick?.(); }
    getClientRects() { return this.hidden || (this.parent && !this.parent.getClientRects().length) ? [] : [{}]; }
    querySelectorAll(selector) {
      const all = this.children.flatMap(child => [child, ...child.querySelectorAll('*')]);
      if (selector === '*') return all;
      if (selector.startsWith('[data-index=')) return all.filter(child => String(child.dataset.index) === selector.match(/"([^"]+)"/)[1]);
      return all.filter(child => (child.tagName === 'BUTTON' && !child.disabled) || (selector.includes('input') && child.tagName === 'INPUT'));
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  }
  const nodes = new Map();
  document = {
    documentElement: new Element('html'), visibilityState: 'visible',
    getElementById: id => nodes.get(id), createElement: tag => new Element(tag),
    addEventListener(type, callback) { this[`on${type}`] = callback; },
    querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  };
  const html = await readFile(new URL('../app/index.html', import.meta.url), 'utf8');
  // Preserve actual nesting so hidden panels and navigation regions behave like the browser.
  const stack = [document.documentElement];
  for (const match of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/g)) {
    const [, closing, tag, attrs] = match;
    if (tag === 'html') continue;
    if (closing) { stack.pop(); continue; }
    const element = new Element(tag);
    element.hidden = /\bhidden\b/.test(attrs); element.disabled = /\bdisabled\b/.test(attrs);
    element.id = attrs.match(/\bid="([^"]+)"/)?.[1];
    if (element.id) nodes.set(element.id, element);
    stack.at(-1).append(element);
    if (!['meta', 'link', 'img', 'input'].includes(tag)) stack.push(element);
  }
  document.activeElement = document.documentElement;
  const remote = { layer: 0, menu: 'Deezer', items: [{ text: 'Charts', attribute: 2 }], input: 'deezer', inputs: [{id: 'deezer', play_info_type: 'netusb'}, {id: 'usb', play_info_type: 'netusb'}, {id: 'cd', play_info_type: 'cd'}, {id: 'tuner', play_info_type: 'tuner'}, {id: 'digital', play_info_type: 'none'}], menuCode: 0 }, calls = [];
  Object.assign(remote, remoteState);
  const rootMenu = { layer: remote.layer, menu: remote.menu, items: remote.items };
  const context = createContext({
    document, tizen, webapis, onInvitation, navigator: {language}, Date: Clock, URL, URLSearchParams, TextEncoder, TextDecoder, crypto: webcrypto, AbortController,
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, {callback, at: clock + delay}); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(callback) { const id = {}; intervals.set(id, callback); return id; }, clearInterval(id) { intervals.delete(id); },
    localStorage: {
      getItem(key) { if (storageUnavailable) throw new Error('Storage unavailable'); return storage.get(key) ?? null; },
      setItem(key, value) { if (storageUnavailable) throw new Error('Storage unavailable'); storage.set(key, value); },
      removeItem(key) { storage.delete(key); }
    },
    fetch: async (_url, options) => {
      if (String(_url).includes(':8095/')) return (companionFetch || discoveryFetch)(_url, options);
      if (String(_url).startsWith('https://music.home.example.net:8093/')) return companionFetch(_url, options);
      if (String(_url).startsWith('https://lrclib.net/')) {
        calls.push({ route: 'lyrics', url: _url });
        return remote.lyrics ? remote.lyrics(_url, options) : { status: 404, ok: false };
      }
      const { route, params } = JSON.parse(options.body); calls.push({ route, params });
      if (remote.offline) throw new TypeError('Offline');
      let data = {};
      if (route === 'system/getFeatures') data = { system: { func_list: ['wired_lan', 'wireless_lan', 'bluetooth_tx_setting'], input_list: remote.inputs }, zone: [{ id: 'main', input_list: remote.inputs.map(v => v.id), func_list: remote.funcs || [] }], tuner: {func_list: ['fm', 'dab']}, distribution: {client_max: 9} };
      if (route === 'main/getStatus') data = { power: remote.power || 'on', input: remote.input, volume: remote.volume ?? 12, max_volume: remote.maxVolume, mute: remote.mute ?? false };
      if (route === 'main/setVolume') remote.volume = (remote.volume ?? 12) + (params.volume === 'up' ? 1 : -1);
      if (route === 'main/setMute') remote.mute = params.enable;
      if (route === 'main/setPower') remote.power = params.power;
      if (route === 'main/setInput') remote.input = params.input;
      if (route === 'netusb/getPlayInfo') data = { response_code: remote.playInfoCode || 0, input: 'deezer', playback: 'pause', ...remote.info };
      if (route === 'netusb/getPlayQueue') data = remote.queue ? remote.queue(params.index) : { response_code: 4 };
      if (route === 'netusb/setSearchString') remote.search?.(params, remote);
      if (route === 'netusb/setListControl') {
        if (remote.control) remote.control(params, remote);
        else if (params.type === 'select') Object.assign(remote, { layer: remote.layer + 1, menu: remote.items[params.index].text, items: [{ text: 'Track', attribute: 4 }] });
        else if (params.type === 'return') Object.assign(remote, rootMenu);
      }
      if (route === 'netusb/getListInfo') data = { response_code: remote.menuCode, input: params.input, menu_layer: remote.layer, menu_name: remote.menu, index: params.index, max_line: remote.items.length, list_info: remote.items.slice(params.index, params.index + 8) };
      return { ok: true, json: async () => ({ response_code: 0, ...data }) };
    }
  });
  // Match the missing APIs on the declared minimum runtime, without patching Node globals.
  runInContext('Object.hasOwn = undefined', context);
  beforeStart?.(document);
  // Observe only in memory; never log or capture the invitation credential.
  const bundle = (await buildApp(defaultHost)).replace('qrInvitation = code.invitation;', '$& onInvitation?.(code);');
  await runInContext(bundle, context);
  if (nodes.get('device-name').textContent === 'Preview mode') assert.equal(nodes.get('menu').children.length, 7, nodes.get('message').textContent);
  const key = (key, keyCode, shiftKey = false, repeat = false, timeStamp) => {
    if (timeStamp !== undefined) advance(timeStamp);
    const event = { key, keyCode, shiftKey, repeat, timeStamp, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    document.onkeydown(event);
    // Calls without a timestamp are taps; timestamped events model a held key.
    if (!repeat && timeStamp === undefined) document.onkeyup?.({keyCode});
    return event;
  };
  const settle = async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); };
  const connect = async () => {
    nodes.get('settings').click(); nodes.get('dialog-input').value = '192.168.1.20';
    nodes.get('dialog-form').onsubmit({ preventDefault() {} }); await settle();
    assert.equal(nodes.get('connection-badge').textContent, 'YAMAHA CONNECTED', nodes.get('message').textContent);
    assert.equal(nodes.get('connection-badge').hidden, false);
  };
  const poll = async () => { for (const callback of [...intervals.values()]) callback(); await settle(); };
  return { nodes, document, remote, calls, storage, key, settle, connect, poll, advance };
}

test('launch reconnects to the last successful device after restart without power, input or playback writes', async () => {
  const first = await launch(); await first.connect();
  assert.equal(first.storage.get('yamaha-host'), '192.168.1.20');
  const restarted = await launch(undefined, {storage: first.storage, defaultHost: '10.0.0.9', remote: {power: 'standby'}});
  assert.equal(restarted.nodes.get('connection-badge').textContent, 'YAMAHA CONNECTED');
  assert.match(restarted.nodes.get('device-description').textContent, /^192\.168\.1\.20 · Standby$/);
  assert.equal(restarted.nodes.get('overlay').hidden, true);
  assert.ok(restarted.calls.some(call => call.route === 'system/getDeviceInfo'));
  assert.equal(restarted.calls.some(call => /\/set|prepareInputChange/.test(call.route)), false);
});

test('an offline saved device opens connection with its address intact and can reconnect', async () => {
  const storage = new Map([['yamaha-host', '192.168.1.20']]);
  const app = await launch(undefined, {storage, remote: {offline: true}});
  assert.equal(app.nodes.get('connection-badge').hidden, true);
  assert.equal(app.nodes.get('device-name').textContent, 'Preview mode');
  assert.equal(app.nodes.get('overlay').hidden, false);
  assert.equal(app.nodes.get('dialog-input').value, '192.168.1.20');
  assert.match(app.nodes.get('dialog-error').textContent, /Could not reconnect/);
  assert.equal(storage.get('yamaha-host'), '192.168.1.20');
  app.remote.offline = false;
  app.nodes.get('dialog-form').onsubmit({preventDefault() {}}); await app.settle();
  assert.equal(app.nodes.get('connection-badge').textContent, 'YAMAHA CONNECTED');
  assert.equal(app.nodes.get('overlay').hidden, true);
});

test('a personalised install reconnects with empty or unavailable storage and saves its preset when possible', async () => {
  for (const storageUnavailable of [false, true]) {
    const app = await launch(undefined, {defaultHost: '10.0.0.9', storageUnavailable});
    assert.equal(app.nodes.get('connection-badge').textContent, 'YAMAHA CONNECTED');
    assert.match(app.nodes.get('device-description').textContent, /^10\.0\.0\.9 · Connected$/);
    if (!storageUnavailable) assert.equal(app.storage.get('yamaha-host'), '10.0.0.9');
    assert.equal(app.calls.some(call => /\/set/.test(call.route)), false);
  }
});

test('fresh generic installs and invalid saved addresses stay clearly labelled as previews without network requests', async () => {
  for (const options of [{}, {storageUnavailable: true}, {storage: new Map([['yamaha-host', 'https://outside.example']])}]) {
    const app = await launch(undefined, options);
    assert.equal(app.nodes.get('connection-badge').hidden, true);
    assert.equal(app.nodes.get('device-name').textContent, 'Preview mode');
    assert.equal(app.nodes.get('play-source').textContent, 'EXAMPLE MUSIC');
    assert.equal(app.calls.length, 0);
  }
});

test('TV registers volume keys independently and keeps controls usable if one key is unsupported', async () => {
  const registered = [], batches = [];
  const app = await launch({tvinputdevice: {
    registerKeyBatch(keys) { batches.push([...keys]); },
    registerKey(key) { registered.push(key); if (key === 'VolumeDown') throw new Error('Unsupported'); }
  }});
  assert.deepEqual(registered, ['ChannelUp', 'ChannelDown', 'VolumeUp', 'VolumeDown', 'VolumeMute']);
  assert.ok(batches[0].includes('MediaPlayPause'));
  assert.equal(app.nodes.get('remote-volume-hint').textContent, 'Yamaha volume · use onscreen controls');
  assert.equal(app.nodes.get('volume-up').disabled, false);
});

test('channel registration failures preserve other remote keys and show an onscreen fallback', async () => {
  const registered = [];
  const app = await launch({ tvinputdevice: {
    registerKeyBatch() {},
    registerKey(key) { registered.push(key); if (key === 'ChannelUp') throw new Error('Unsupported'); }
  }});
  assert.deepEqual(registered, ['ChannelUp', 'ChannelDown', 'VolumeUp', 'VolumeDown', 'VolumeMute']);
  assert.equal(app.nodes.get('remote-track-hint').textContent, 'Tracks · use onscreen previous / next');
  assert.equal(app.nodes.get('next').disabled, false);
});

test('channel rocker skips next and previous across dialogs without changing focus or queuing held keys', async () => {
  const app = await launch(); await app.connect(); app.calls.length = 0;
  const focused = app.document.activeElement;
  assert.equal(app.key('ChannelUp', 427).defaultPrevented, true);
  // Busy presses are consumed rather than queued after the first request.
  assert.equal(app.key('ChannelUp', 427).defaultPrevented, true);
  await app.settle();
  assert.equal(app.document.activeElement, focused);
  assert.deepEqual(app.calls.filter(c => c.route === 'netusb/setPlayback').map(c => c.params.playback), ['next']);
  app.key('ChannelUp', 427, false, true); await app.settle();
  assert.equal(app.calls.filter(c => c.route === 'netusb/setPlayback').length, 1);
  app.nodes.get('settings').click(); const input = app.document.activeElement;
  assert.equal(app.key('ChannelDown', 428).defaultPrevented, true); await app.settle();
  assert.equal(app.document.activeElement, input);
  assert.equal(app.nodes.get('overlay').hidden, false);
  assert.deepEqual(app.calls.filter(c => c.route === 'netusb/setPlayback').map(c => c.params.playback), ['next', 'previous']);
  assert.equal(app.calls.some(c => c.route === 'main/setPower' || c.route === 'main/setInput'), false);
  app.calls.length = 0; app.document.visibilityState = 'hidden';
  assert.equal(app.key('ChannelUp', 427).defaultPrevented, false); await app.settle();
  assert.equal(app.calls.length, 0);
});

test('channel rocker checks fresh source and power state and never sends unsupported skips', async () => {
  const app = await launch(); await app.connect();
  for (const state of [{ input: 'cd', power: 'on' }, { input: 'deezer', power: 'standby' }]) {
    Object.assign(app.remote, state); app.calls.length = 0;
    assert.equal(app.key('ChannelDown', 428).defaultPrevented, true); await app.settle();
    assert.deepEqual(app.calls.map(c => c.route), ['main/getStatus']);
  }
  Object.assign(app.remote, { input: 'usb', power: 'on' }); app.calls.length = 0;
  app.key('ChannelUp', 427); await app.settle();
  assert.equal(app.calls.find(c => c.route === 'netusb/setPlayback').params.playback, 'next');
});

test('channel skips stay simulated in preview and surface connection failures without writes', async () => {
  const app = await launch();
  assert.equal(app.nodes.get('play-state').textContent, 'Paused');
  app.key('ChannelUp', 427); await app.settle();
  assert.equal(app.nodes.get('play-state').textContent, 'Playing');
  app.key('ChannelDown', 428); await app.settle();
  assert.equal(app.nodes.get('play-state').textContent, 'Playing');
  assert.equal(app.calls.length, 0);
  await app.connect(); app.remote.offline = true; app.calls.length = 0;
  app.key('ChannelUp', 427); await app.settle();
  assert.deepEqual(app.calls.map(c => c.route), ['main/getStatus']);
  assert.match(app.nodes.get('message').textContent, /Offline/);
});

test('remote volume and mute control Yamaha across dialogs, respect limits and use fresh mute state', async () => {
  const app = await launch(); app.remote.funcs = ['volume', 'mute'];
  await app.connect(); app.calls.length = 0;
  assert.equal(app.key('VolumeUp', 447).defaultPrevented, true); await app.settle();
  assert.equal(app.remote.volume, 13);
  assert.equal(app.nodes.get('volume-level').textContent, 'Volume 13');
  app.key('VolumeDown', 448); await app.settle();
  assert.equal(app.remote.volume, 12);
  app.nodes.get('settings').click(); const focused = app.document.activeElement;
  app.key('VolumeMute', 449); await app.settle(); assert.equal(app.remote.mute, true);
  assert.equal(app.document.activeElement, focused, 'volume must not move dialog focus');
  app.remote.mute = false; // Another controller unmutes Yamaha before the next key press.
  app.key('VolumeMute', 449); await app.settle(); assert.equal(app.remote.mute, true);
  assert.equal(app.calls.filter(call => call.route === 'main/setMute').length, 2);
  app.remote.maxVolume = 12; app.calls.length = 0;
  app.key('VolumeUp', 447); await app.settle();
  assert.equal(app.calls.some(call => call.route === 'main/setVolume'), false);
  assert.equal(app.remote.volume, 12);
  assert.equal(app.calls.some(call => /setPower|setInput|setPlayback/.test(call.route)), false);
});

test('remote repeats do not queue volume changes, repeat mute or control a hidden app', async () => {
  const app = await launch(); app.remote.funcs = ['volume', 'mute'];
  await app.connect(); app.calls.length = 0;
  app.key('VolumeUp', 447);
  app.key('VolumeUp', 447, false, true); await app.settle();
  assert.equal(app.remote.volume, 13);
  assert.equal(app.calls.filter(call => call.route === 'main/setVolume').length, 1);
  app.key('VolumeMute', 449); await app.settle();
  app.key('VolumeMute', 449, false, true); await app.settle();
  assert.equal(app.remote.mute, true);
  assert.equal(app.calls.filter(call => call.route === 'main/setMute').length, 1);
  app.calls.length = 0; app.document.visibilityState = 'hidden';
  assert.equal(app.key('VolumeDown', 448).defaultPrevented, false); await app.settle();
  assert.equal(app.calls.length, 0);
});

test('remote sound keys stay local in demo and send no writes for unsupported Yamaha sound', async () => {
  const app = await launch();
  app.key('VolumeUp', 447); await app.settle();
  assert.equal(app.nodes.get('volume-level').textContent, 'Volume 13 / 63');
  assert.equal(app.calls.length, 0);
  await app.connect(); app.calls.length = 0;
  app.key('VolumeUp', 447); await app.settle();
  app.key('VolumeMute', 449); await app.settle();
  assert.equal(app.calls.some(call => call.route.startsWith('main/set')), false);
});

test('song details and covers preload before opening Now Playing; repeated refreshes reuse lyrics', async () => {
  const app = await launch();
  assert.equal(app.calls.some(call => call.route === 'lyrics'), false, 'demo never contacts a provider');
  app.remote.info = {artist: 'Fixture artist', track: 'Fixture song', album: 'Fixture album', total_time: 180, play_time: 12, albumart_url: '/YamahaRemoteControl/AlbumART/AlbumART1.jpg', albumart_id: 1};
  app.remote.lyrics = async () => ({ok: true, status: 200, json: async () => ({artistName: 'Fixture artist', trackName: 'Fixture song', albumName: 'Fixture album', duration: 180, plainLyrics: '<script>fixture text</script>\nOriginal fixture line'})});
  await app.connect();
  assert.equal(app.nodes.get('track-panel').hidden, true);
  assert.equal(app.nodes.get('detail-title').textContent, 'Fixture song');
  assert.equal(app.nodes.get('detail-artist').textContent, 'Fixture artist');
  assert.equal(app.nodes.get('detail-album').textContent, 'Fixture album');
  assert.equal(app.nodes.get('detail-time').textContent, 'Paused · 0:12 / 3:00');
  assert.match(app.nodes.get('player-cover').attributes.src, /^\/api\/artwork\?/);
  assert.equal(app.nodes.get('lyrics').textContent, '<script>fixture text</script>\nOriginal fixture line');
  assert.equal(app.nodes.get('lyrics').children.length, 0, 'lyrics are text, never HTML');
  const art = app.nodes.get('player-cover').attributes.src;
  app.nodes.get('open-track').click(); await app.settle();
  assert.equal(app.nodes.get('track-panel').hidden, false); assert.equal(app.nodes.get('menu').hidden, true);
  app.nodes.get('refresh').click(); await app.settle();
  assert.equal(app.nodes.get('player-cover').attributes.src, art);
  assert.equal(app.calls.filter(call => call.route === 'lyrics').length, 1);
  app.calls.length = 0; await app.nodes.get('back').click();
  assert.equal(app.nodes.get('track-panel').hidden, true); assert.equal(app.nodes.get('menu').hidden, false);
  assert.equal(app.calls.length, 0, 'Back from song details sends no device command');
});

test('a delayed lyric result cannot replace a new song or survive standby', async () => {
  const app = await launch(); const releases = [];
  app.remote.info = {artist: 'Fixture artist', track: 'First fixture'};
  app.remote.lyrics = async url => {
    const song = new URL(url).searchParams.get('track_name');
    await new Promise(resolve => releases.push(resolve));
    return {ok: true, status: 200, json: async () => ({artistName: 'Fixture artist', trackName: song, plainLyrics: `Original ${song} words`})};
  };
  await app.connect(); assert.equal(app.nodes.get('lyrics-status').textContent, 'Finding lyrics…');
  app.remote.info.track = 'Second fixture'; app.nodes.get('now-playing').click(); await app.settle();
  releases[1](); await app.settle(); assert.equal(app.nodes.get('lyrics').textContent, 'Original Second fixture words');
  releases[0](); await app.settle(); assert.equal(app.nodes.get('lyrics').textContent, 'Original Second fixture words');
  app.remote.info.track = 'Third fixture'; app.nodes.get('refresh').click(); await app.settle();
  assert.equal(app.nodes.get('lyrics').textContent, '');
  app.remote.power = 'standby'; app.nodes.get('refresh').click(); await app.settle();
  releases[2](); await app.settle();
  assert.equal(app.nodes.get('lyrics').hidden, true); assert.equal(app.nodes.get('lyrics').textContent, '');
  assert.equal(app.nodes.get('lyrics-status').textContent, 'Choose a song to see lyrics.');
  assert.equal(app.nodes.get('player-cover').attributes.src, undefined);
});

test('missing or failed covers and lyrics keep device controls usable and cover revisions reload images', async () => {
  const app = await launch();
  app.remote.info = {artist: 'Fixture artist', track: 'Fixture song', albumart_url: '/YamahaRemoteControl/AlbumART/AlbumART.jpg', albumart_id: 1};
  app.remote.lyrics = async () => {throw new TypeError('Offline');};
  await app.connect();
  assert.match(app.nodes.get('lyrics-status').textContent, /unavailable/);
  assert.equal(app.nodes.get('toggle-play').disabled, false);
  app.nodes.get('detail-cover').onerror(); assert.equal(app.nodes.get('detail-cover').hidden, true);
  assert.equal(app.nodes.get('cover-status').textContent, 'Album cover unavailable.');
  const oldSrc = app.nodes.get('detail-cover').attributes.src;
  app.remote.info.albumart_id = 2; app.nodes.get('now-playing').click(); await app.settle();
  assert.notEqual(app.nodes.get('detail-cover').attributes.src, oldSrc);
  app.nodes.get('detail-cover').onload(); assert.equal(app.nodes.get('detail-cover').hidden, false);
  app.remote.input = 'cd'; app.nodes.get('refresh').click(); await app.settle();
  assert.equal(app.nodes.get('detail-artist').textContent, '—');
  assert.equal(app.nodes.get('detail-cover').hidden, true);
  assert.equal(app.nodes.get('lyrics').textContent, '');
});

test('TV bundle launches and connects without Object.hasOwn or Element.replaceChildren', async () => {
  const app = await launch();
  assert.equal(app.nodes.get('volume-level').textContent, 'Volume 12 / 63');
  await app.connect();
  assert.equal(app.nodes.get('menu').children.length, 1);
  assert.equal(app.nodes.get('menu').children[0].textContent.includes('Charts'), true);
});

test('Back refreshes a changed shared menu without sending a return command', async () => {
  const app = await launch(); await app.connect();
  app.nodes.get('menu').children[0].click(); await app.settle();
  assert.equal(app.nodes.get('menu-title').textContent, 'Charts');
  for (const change of [
    { menu: 'My library' },
    { items: [{ text: 'Other album', attribute: 2 }] },
    { layer: 0 }
  ]) {
    Object.assign(app.remote, change); app.calls.length = 0;
    await app.nodes.get('back').click(); await app.settle();
    assert.equal(app.calls.some(call => call.route === 'netusb/setListControl'), false);
    assert.match(app.nodes.get('message').textContent, /menu changed/);
    assert.equal(app.nodes.get('menu-title').textContent, app.remote.menu);
  }
});

test('Back returns normally when the current shared menu still matches', async () => {
  const app = await launch(); await app.connect();
  app.nodes.get('menu').children[0].click(); await app.settle(); app.calls.length = 0;
  await app.nodes.get('back').click(); await app.settle();
  assert.deepEqual(app.calls.map(call => call.route), ['netusb/getListInfo', 'netusb/setListControl', 'netusb/getListInfo']);
  assert.equal(app.nodes.get('menu-title').textContent, 'Deezer');
});

function layoutMenu(app) {
  const cards = app.nodes.get('menu').children;
  cards.forEach((card, i) => { card.bounds = { x: 500 + (i % 2) * 400, y: 350 + Math.floor(i / 2) * 120, width: 360, height: 100 }; });
  return cards;
}

test('remote arrows stay in grid rows, remember the sidebar return and reach the player', async () => {
  const app = await launch(), { nodes, document, key } = app;
  const cards = layoutMenu(app);
  cards[0].focus(); key('ArrowRight', 39); assert.equal(document.activeElement, cards[1]);
  key('ArrowRight', 39); assert.equal(document.activeElement, cards[1], 'right edge must not jump rows');
  key('ArrowDown', 40); assert.equal(document.activeElement, cards[3]);
  key('ArrowLeft', 37); assert.equal(document.activeElement, cards[2]);
  key('ArrowLeft', 37); assert.equal(document.activeElement, nodes.get('home'));
  key('ArrowDown', 40); assert.equal(document.activeElement, nodes.get('now-playing'));
  key('ArrowRight', 39); assert.equal(document.activeElement, cards[2]);
  nodes.get('main-content').scrollTop = 210;
  cards[6].focus(); key('ArrowDown', 40); assert.equal(document.activeElement, nodes.get('toggle-play'));
  key('ArrowRight', 39); assert.equal(document.activeElement, nodes.get('next'));
  key('ArrowUp', 38); assert.equal(document.activeElement, cards[6]);
  assert.equal(nodes.get('main-content').scrollTop, 210);
  cards[0].focus(); key('ArrowUp', 38); assert.equal(document.activeElement, nodes.get('refresh'));
  key('ArrowDown', 40); assert.equal(document.activeElement, cards[0]);
});

test('Now Playing and Sources restore the menu item and scroll; Now Playing returns to Sources too', async () => {
  const app = await launch(), { nodes, document, key } = app;
  nodes.get('menu').children[5].focus(); nodes.get('main-content').scrollTop = 180;
  nodes.get('now-playing').click(); await app.settle();
  assert.equal(document.activeElement, nodes.get('toggle-play'));
  key('Escape', 27);
  assert.equal(document.activeElement, nodes.get('menu').children[5]);
  assert.equal(nodes.get('main-content').scrollTop, 180);
  nodes.get('sources').click(); await app.settle();
  const source = sourceButton(app, 'Browse USB'); source.focus();
  nodes.get('main-content').scrollTop = 500;
  nodes.get('now-playing').click(); await app.settle(); key('Escape', 27);
  assert.equal(document.activeElement.dataset.focusKey, source.dataset.focusKey);
  assert.equal(nodes.get('main-content').scrollTop, 500);
  key('Escape', 27);
  assert.equal(document.activeElement, nodes.get('menu').children[5]);
  assert.equal(nodes.get('main-content').scrollTop, 180);
});

test('Back restores a parent page and item after nested browsing, with no playback writes', async () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ text: `Collection ${i}`, attribute: 2 }));
  const app = await launch(undefined, { remote: { items } }); await app.connect();
  app.nodes.get('page-next').click(); await app.settle();
  const selected = app.nodes.get('menu').children[2]; selected.focus();
  app.nodes.get('main-content').scrollTop = 125;
  selected.click(); await app.settle();
  assert.equal(app.nodes.get('menu-title').textContent, 'Collection 10');
  app.calls.length = 0; app.key('Escape', 27); await app.settle();
  assert.equal(app.document.activeElement.dataset.index, 10);
  assert.equal(app.nodes.get('main-content').scrollTop, 125);
  assert.equal(app.nodes.get('menu-count').textContent, '9–12 of 12');
  assert.equal(app.calls.at(-1).params.index, 8);
  assert.equal(app.calls.some(call => /setPlayback|setPower|setInput/.test(call.route)), false);
});

test('held arrows are paced while separate presses move immediately; held OK does not activate', async () => {
  const app = await launch(), cards = layoutMenu(app);
  cards[0].focus();
  app.key('ArrowDown', 40, false, false, 1000); assert.equal(app.document.activeElement, cards[2]);
  app.key('ArrowDown', 40, false, true, 1040); assert.equal(app.document.activeElement, cards[2]);
  app.key('ArrowDown', 40, false, true, 1110); assert.equal(app.document.activeElement, cards[4]);
  app.document.onkeyup({keyCode: 40});
  app.key('ArrowDown', 40, false, false, 1120); assert.equal(app.document.activeElement, cards[6]);
  app.key('Enter', 13, false, true); await app.settle();
  assert.equal(app.nodes.get('overlay').hidden, true);
  app.key('Enter', 13); assert.equal(app.nodes.get('overlay').hidden, false);
  assert.equal(app.document.activeElement, app.nodes.get('dialog-input'));
  assert.equal(app.key('ArrowLeft', 37).defaultPrevented, false, 'input cursor keys remain native');
});

test('root Back asks before TV exit, defaults to keeping playback and ignores held Back or OK', async () => {
  let exits = 0;
  const app = await launch({ application: { getCurrentApplication: () => ({ exit() { exits++; } }) } });
  const { nodes, document, key } = app;
  const origin = nodes.get('menu').children[3]; origin.focus();
  key('Back', 10009); assert.equal(document.activeElement, nodes.get('cancel-exit'));
  assert.equal(nodes.get('dialog-form').hidden, true);
  assert.equal(nodes.get('use-demo').hidden, true);
  key('Back', 10009, false, true); assert.equal(nodes.get('overlay').hidden, false);
  key('Enter', 13, false, true); assert.equal(nodes.get('overlay').hidden, false);
  key('Enter', 13); assert.equal(nodes.get('overlay').hidden, true);
  assert.equal(document.activeElement, origin); assert.equal(exits, 0);
  key('Back', 10009);
  nodes.get('cancel-exit').bounds = { x: 400, y: 400, width: 200, height: 60 };
  nodes.get('confirm-exit').bounds = { x: 400, y: 500, width: 200, height: 60 };
  key('ArrowDown', 40); assert.equal(document.activeElement, nodes.get('confirm-exit'));
  key('Enter', 13); assert.equal(exits, 1);
  assert.equal(app.calls.length, 0, 'exit never changes Yamaha playback');
});

test('dialog Tab and Shift+Tab stay inside and closing restores focus', async () => {
  const app = await launch(); const { nodes, document, key } = app;
  nodes.get('settings').focus(); nodes.get('settings').click();
  const overlay = nodes.get('overlay'), first = nodes.get('close-dialog'), last = nodes.get('use-demo');
  last.focus(); assert.equal(key('Tab', 9).defaultPrevented, true); assert.equal(document.activeElement, first);
  assert.equal(key('Tab', 9, true).defaultPrevented, true); assert.equal(document.activeElement, last);
  for (let i = 0; i < 12; i++) { key('Tab', 9); assert.equal(overlay.contains(document.activeElement), true); }
  nodes.get('theme-dark').focus(); key('Enter', 13);
  assert.equal(document.activeElement, nodes.get('dialog-input'));
  assert.equal(document.documentElement.dataset.theme, 'gallery-night');
  key('Escape', 27); assert.equal(overlay.hidden, true); assert.equal(document.activeElement, nodes.get('settings'));
  document.documentElement.focus(); nodes.get('settings').click(); key('Escape', 27);
  assert.equal(document.activeElement, nodes.get('menu').children[0]);
  nodes.get('menu').children[6].click();
  nodes.get('submit-dialog').focus(); key('Tab', 9); assert.equal(document.activeElement, first);
});

test('closing Connection from Now Playing restores visible focus when the prior control is disabled', async () => {
  const app = await launch();
  app.nodes.get('now-playing').click(); await app.settle();
  app.nodes.get('toggle-play').disabled = true;
  app.nodes.get('settings').click(); app.key('Escape', 27);
  assert.equal(app.document.activeElement, app.nodes.get('sources'));
  assert.equal(app.document.activeElement.getClientRects().length, 1);
});

test('Space preserves native button activation while the media play/pause key still works', async () => {
  const app = await launch(); await app.connect(); app.calls.length = 0;
  for (const id of ['theme-dark', 'home', 'volume-up', 'mute', 'toggle-play']) {
    app.nodes.get(id).focus(); assert.equal(app.key(' ', 32).defaultPrevented, false);
  }
  await app.settle(); assert.equal(app.calls.length, 0);
  app.key('MediaPlayPause', 10252); await app.settle();
  assert.equal(app.calls[0].route, 'main/getStatus');
  assert.equal(app.calls[1].route, 'netusb/setPlayback');
  assert.equal(app.calls[1].params.playback, 'play_pause');
});

test('a stale search refreshes the background menu without moving focus out of the dialog', async () => {
  const app = await launch();
  app.remote.items = [{ text: 'Search', attribute: 10 }]; await app.connect();
  const input = app.nodes.get('dialog-input');
  app.nodes.get('menu').children[0].focus(); app.nodes.get('menu').children[0].click(); input.value = 'Artist';
  app.remote.items = [{ text: 'Different collection', attribute: 2 }]; app.calls.length = 0;
  app.nodes.get('dialog-form').onsubmit({ preventDefault() {} }); await app.settle();
  assert.equal(app.nodes.get('overlay').hidden, false);
  assert.equal(app.document.activeElement, input);
  assert.match(app.nodes.get('dialog-error').textContent, /menu changed/);
  assert.equal(app.calls.some(call => call.route === 'netusb/setSearchString'), false);
});

const sourceButton = (app, label) => app.nodes.get('source-list').querySelectorAll('button:not(:disabled)').find(button => button.attributes['aria-label'] === label);

test('rebuilding Sources restores its focused action and falls back when that action is now disabled', async () => {
  const app = await launch();
  app.nodes.get('sources').click(); await app.settle();
  const usb = sourceButton(app, 'Browse USB'); usb.focus();
  app.nodes.get('refresh').click(); await app.settle();
  assert.equal(app.document.activeElement, sourceButton(app, 'Browse USB'));
  assert.notEqual(app.document.activeElement, usb, 'focus must move to the rebuilt control');
  sourceButton(app, 'Switch Yamaha input to CD').focus(); app.key('Enter', 13); await app.settle();
  assert.equal(app.document.activeElement.isConnected, true);
  assert.equal(app.document.activeElement.disabled, false);
  assert.equal(app.nodes.get('source-list').contains(app.document.activeElement), true);
});

test('Up from Now Playing reaches the playlist action and then the toolbar', async () => {
  const app = await launch(); await app.connect();
  app.nodes.get('now-playing').click(); await app.settle();
  assert.equal(app.nodes.get('lyrics-controls').hidden, true);
  app.key('ArrowUp', 38); assert.equal(app.document.activeElement.id, 'open-playlist');
  app.key('ArrowUp', 38); assert.equal(app.document.activeElement.id, 'refresh');
  app.key('ArrowLeft', 37); assert.equal(app.document.activeElement.id, 'sources');
  app.key('ArrowDown', 40); assert.equal(app.document.activeElement.id, 'open-playlist');
  app.key('ArrowDown', 40); assert.equal(app.document.activeElement.id, 'toggle-play');
  app.key('ArrowUp', 38); assert.equal(app.document.activeElement.id, 'open-playlist');
});

test('lyrics revealed after opening remain reachable from the new playlist action', async () => {
  const app = await launch(); await app.connect();
  app.nodes.get('now-playing').click(); await app.settle();
  assert.equal(app.nodes.get('lyrics-controls').hidden, true);
  // The asynchronous lyric lookup can reveal controls after the player receives focus.
  app.nodes.get('lyrics-controls').hidden = false;
  app.nodes.get('lyrics-up').bounds = {x: 400, y: 550, width: 150, height: 60};
  app.key('ArrowUp', 38);
  assert.equal(app.document.activeElement.id, 'open-playlist');
  app.key('ArrowDown', 40);
  assert.equal(app.document.activeElement.id, 'lyrics-up');
});

test('artist rooms change immediately on entry, survive Back and clear on Sources or root', async () => {
  const app = await launch(undefined, { remote: {layer: 1, menu: 'Artists', items: [{text: 'Muse', attribute: 2}]} });
  await app.connect(); app.calls.length = 0;
  app.nodes.get('menu').children[0].click();
  assert.equal(app.nodes.get('main-content').dataset.artistTone, 'cosmic', 'changes before any device response');
  await app.settle();
  assert.equal(app.nodes.get('main-content').dataset.artist, 'Muse');
  assert.equal(app.nodes.get('artist-atmosphere').hidden, false);
  app.nodes.get('open-track').click(); await app.settle();
  assert.equal(app.nodes.get('main-content').dataset.artist, '', 'empty playback has no artist room');
  app.key('Escape', 27); await app.settle();
  assert.equal(app.nodes.get('main-content').dataset.artist, 'Muse');
  app.nodes.get('sources').click(); await app.settle();
  assert.equal(app.nodes.get('artist-atmosphere').hidden, true);
  app.key('Escape', 27); await app.settle();
  assert.equal(app.nodes.get('main-content').dataset.artist, 'Muse');
  app.key('Escape', 27); await app.settle();
  assert.equal(app.nodes.get('main-content').dataset.artist, '');
  assert.equal(app.calls.some(call => /setPlayback|setInput|setPower/.test(call.route)), false);
});

test('artist backgrounds recover when playback metadata arrives after the menu', async () => {
  const artist = 'Один в каное';
  const app = await launch(undefined, {remote: {layer: 3, menu: artist}});
  await app.connect();
  assert.equal(app.nodes.get('artist-atmosphere').hidden, true);
  app.remote.info = {track: 'Небо', artist, album: artist, albumart_url: '/YamahaRemoteControl/AlbumART/AlbumART9285.jpg'};
  await app.poll();
  assert.equal(app.nodes.get('main-content').dataset.artist, artist);
  assert.equal(app.nodes.get('artist-atmosphere').hidden, false);
  assert.match(app.nodes.get('artist-cover').getAttribute('src'), /AlbumART9285.jpg/);
  app.remote.info = {track: 'Roads', artist: 'Portishead', album: 'Dummy'};
  await app.poll();
  assert.equal(app.nodes.get('main-content').dataset.artist, artist);
  assert.equal(app.nodes.get('artist-cover').getAttribute('src'), null);
});

test('commands stay quiet while pending and still show failures', async () => {
  const app = await launch(undefined, {remote: {funcs: ['volume', 'mute']}});
  await app.connect();
  app.nodes.get('volume-up').click();
  assert.equal(app.nodes.get('menu').getAttribute('aria-busy'), 'true');
  assert.equal(app.nodes.get('message').textContent, '');
  await app.settle();
  app.remote.offline = true;
  app.nodes.get('volume-up').click();
  await app.settle();
  assert.ok(app.nodes.get('message').textContent);
  assert.equal(app.nodes.get('menu').getAttribute('aria-busy'), 'false');
});

test('failed artist entry restores the prior background', async () => {
  const app = await launch(undefined, { remote: {layer: 1, menu: 'Artists', items: [{text: 'Muse', attribute: 2}]} });
  await app.connect(); app.remote.offline = true;
  app.nodes.get('menu').children[0].click();
  assert.equal(app.nodes.get('main-content').dataset.artist, 'Muse');
  await app.settle();
  assert.equal(app.nodes.get('main-content').dataset.artist, '');
  assert.equal(app.nodes.get('artist-atmosphere').hidden, true);
});

test('matching album backgrounds ignore late covers and unrelated playback while browsing', async () => {
  const info = {track: 'Take a Bow', artist: 'Muse', album: 'Black Holes and Revelations', albumart_url: '/YamahaRemoteControl/AlbumART/Muse.jpg'};
  const app = await launch(undefined, {remote: {layer: 3, menu: info.album, info}}); await app.connect();
  const cover = app.nodes.get('artist-cover');
  assert.equal(app.nodes.get('main-content').dataset.artist, 'Muse');
  assert.match(cover.getAttribute('src'), /Muse.jpg/);
  const oldLoad = cover.onload; oldLoad(); assert.equal(cover.hidden, false);
  app.remote.info = {track: 'Roads', artist: 'Portishead', album: 'Dummy', albumart_url: '/YamahaRemoteControl/AlbumART/Dummy.jpg'};
  await app.poll();
  assert.equal(app.nodes.get('main-content').dataset.artist, 'Muse');
  assert.equal(cover.getAttribute('src'), null);
  oldLoad(); assert.equal(cover.hidden, true, 'a late Muse image cannot repaint the cleared cover');
  app.nodes.get('open-track').click(); await app.settle();
  assert.equal(app.nodes.get('main-content').dataset.artist, 'Portishead');
  assert.match(cover.getAttribute('src'), /Dummy.jpg/);
  app.key('Escape', 27); await app.settle();
  assert.equal(app.nodes.get('main-content').dataset.artist, 'Muse');
  assert.equal(cover.hidden, true);
});

test('all themes preserve menu, scroll, player state and focus without device requests', async () => {
  const app = await launch(); await app.connect();
  const { nodes, document, key } = app;
  const item = nodes.get('menu').children[0]; item.focus();
  nodes.get('main-content').scrollTop = 140;
  const title = nodes.get('track-title').textContent, volume = nodes.get('volume-level').textContent;
  app.calls.length = 0;
  for (const theme of ['gallery-night', 'record-store-after-hours', 'midnight-precision', 'listening-room-noir', 'record-store', 'quiet-precision', 'warm-gallery', 'light', 'dark']) {
    nodes.get('open-themes').click();
    assert.equal(nodes.get('dialog-form').hidden, true);
    assert.equal(nodes.get('theme-options').hidden, false);
    const option = nodes.get(`theme-${theme}`); option.focus(); key('Enter', 13);
    assert.equal(document.documentElement.dataset.theme, theme);
    assert.equal(app.storage.get('frame-music-theme'), theme);
    assert.equal(option.attributes['aria-pressed'], 'true');
    assert.equal(document.activeElement, option);
    assert.equal(nodes.get('main-content').scrollTop, 140);
    assert.equal(nodes.get('menu').children[0], item);
    assert.equal(nodes.get('track-title').textContent, title);
    assert.equal(nodes.get('volume-level').textContent, volume);
    key('Escape', 27);
    assert.equal(document.activeElement, item);
    assert.equal(nodes.get('overlay').hidden, true);
  }
  assert.equal(app.calls.length, 0);
});

test('theme persistence accepts known styles, retains classic choices and rejects unknown saved IDs', async () => {
  for (const theme of ['gallery-night', 'record-store-after-hours', 'midnight-precision', 'warm-gallery', 'listening-room-noir', 'record-store', 'quiet-precision', 'light', 'dark']) {
    const app = await launch(undefined, { storage: new Map([['frame-music-theme', theme]]) });
    assert.equal(app.document.documentElement.dataset.theme, theme);
    app.nodes.get('open-themes').click();
    assert.equal(app.document.activeElement, app.nodes.get(`theme-${theme}`));
  }
  const invalid = await launch(undefined, { storage: new Map([['frame-music-theme', '__proto__']]) });
  assert.equal(invalid.document.documentElement.dataset.theme, 'gallery-night');
  assert.equal((await launch()).document.documentElement.dataset.theme, 'gallery-night');
  const blocked = await launch(undefined, { storageUnavailable: true });
  blocked.nodes.get('open-themes').click(); blocked.nodes.get('theme-record-store').click();
  assert.equal(blocked.document.documentElement.dataset.theme, 'record-store');
});

test('top navigation follows horizontal remote order and returns to content for Noir and Record Store', async () => {
  for (const theme of ['listening-room-noir', 'record-store', 'record-store-after-hours']) {
    const app = await launch(undefined, { storage: new Map([['frame-music-theme', theme]]) });
    const { nodes, document, key } = app;
    nodes.get('home').focus(); key('ArrowRight', 39);
    assert.equal(document.activeElement, nodes.get('now-playing'));
    key('ArrowRight', 39); assert.equal(document.activeElement, nodes.get('browse-sources'));
    key('ArrowLeft', 37); assert.equal(document.activeElement, nodes.get('now-playing'));
    key('ArrowDown', 40); assert.equal(document.activeElement, nodes.get('menu').children[0]);
    key('ArrowLeft', 37); assert.equal(document.activeElement, nodes.get('menu').children[0]);
    nodes.get('open-themes').focus(); key('ArrowUp', 38);
    assert.equal(document.activeElement, nodes.get('now-playing'));
  }
});

test('theme comparison keeps D-pad focus inside the dialog while the layout changes', async () => {
  const app = await launch(); const { nodes, document, key } = app;
  nodes.get('open-themes').focus(); nodes.get('open-themes').click();
  nodes.get('close-dialog').bounds = { x: 800, y: 100, width: 60, height: 60 };
  nodes.get('surface-clear').bounds = { x: 300, y: 180, width: 140, height: 60 };
  nodes.get('surface-glass').bounds = { x: 470, y: 180, width: 140, height: 60 };
  nodes.get('surface-solid').bounds = { x: 640, y: 180, width: 140, height: 60 };
  ['gallery-night', 'record-store-after-hours', 'midnight-precision', 'warm-gallery', 'listening-room-noir', 'record-store', 'quiet-precision', 'light', 'dark'].forEach((theme, i) => {
    nodes.get(`theme-${theme}`).bounds = { x: 300 + (i % 2) * 350, y: 300 + Math.floor(i / 2) * 200, width: 300, height: 150 };
  });
  key('ArrowRight', 39); assert.equal(document.activeElement, nodes.get('theme-record-store-after-hours'));
  key('Enter', 13); assert.equal(document.documentElement.dataset.theme, 'record-store-after-hours');
  assert.equal(document.activeElement, nodes.get('theme-record-store-after-hours'));
  for (let i = 0; i < 9; i++) { key('Tab', 9); assert.equal(nodes.get('overlay').contains(document.activeElement), true); }
  key('Escape', 27); assert.equal(document.activeElement, nodes.get('open-themes'));
});

test('focused menu previews expose full titles and source navigation opens Sources', async () => {
  const app = await launch();
  const card = app.nodes.get('menu').children[3]; card.focus();
  assert.equal(app.nodes.get('preview-title').textContent, card.dataset.title);
  assert.equal(card.getAttribute('aria-label'), `${card.dataset.title} · ${card.dataset.action}`);
  app.nodes.get('browse-sources').click(); await app.settle();
  assert.equal(app.nodes.get('browse-panel').hidden, true);
  assert.equal(app.nodes.get('sources-panel').hidden, false);
  app.key('Escape', 27); await app.settle();
  assert.equal(app.document.activeElement.dataset.focusKey, card.dataset.focusKey);
});

test('source picker shows device inputs and capabilities; browsing USB never switches input', async () => {
  const app = await launch(); await app.connect(); app.calls.length = 0;
  app.nodes.get('sources').click(); await app.settle();
  assert.equal(app.nodes.get('menu').hidden, true);
  assert.equal(app.nodes.get('sources-panel').hidden, false);
  assert.equal(app.nodes.get('source-list').children.length, 5);
  assert.match(app.nodes.get('capability-list').textContent, /Ethernet.*Wi-Fi.*Bluetooth output.*FM radio.*DAB radio.*9 clients/);
  app.calls.length = 0;
  sourceButton(app, 'Browse USB').click(); await app.settle();
  assert.deepEqual(app.calls.map(call => [call.route, call.params.input]), [['netusb/getListInfo', 'usb']]);
  assert.equal(app.remote.input, 'deezer');
  assert.equal(app.nodes.get('browse-label').textContent, 'USB');
  app.calls.length = 0; app.nodes.get('menu').children[0].click(); await app.settle();
  assert.equal(app.calls[0].params.input, 'usb');
  assert.equal(app.calls.at(-1).params.input, 'usb');
});

test('switching to CD updates the current input and blocks network playback commands', async () => {
  const app = await launch(); await app.connect();
  app.nodes.get('sources').click(); await app.settle(); app.calls.length = 0;
  sourceButton(app, 'Switch Yamaha input to CD').click(); await app.settle();
  assert.deepEqual(app.calls.map(call => call.route), ['system/getFeatures', 'main/setInput', 'main/getStatus']);
  assert.equal(app.remote.input, 'cd');
  assert.equal(app.nodes.get('toggle-play').disabled, true);
  assert.equal(app.nodes.get('previous').disabled, true);
  assert.match(app.nodes.get('play-source').textContent, /CD/);
  app.calls.length = 0; app.key('MediaPlayPause', 10252); await app.settle();
  assert.equal(app.calls.some(call => call.route === 'netusb/setPlayback'), false);
  assert.match(app.nodes.get('message').textContent, /Yamaha remote/);
});

test('a source removed by another client is rejected before any input write', async () => {
  const app = await launch(); await app.connect();
  app.nodes.get('sources').click(); await app.settle();
  const select = sourceButton(app, 'Switch Yamaha input to USB');
  app.remote.inputs = app.remote.inputs.filter(source => source.id !== 'usb'); app.calls.length = 0;
  select.click(); await app.settle();
  assert.deepEqual(app.calls.map(call => call.route), ['system/getFeatures']);
  assert.match(app.nodes.get('message').textContent, /no longer advertises/);
});

test('connection still shows sources when Deezer is missing or its menu is unavailable', async () => {
  for (const missing of [true, false]) {
    const app = await launch();
    if (missing) { app.remote.inputs = [{id: 'cd', play_info_type: 'cd'}]; app.remote.input = 'cd'; }
    else app.remote.menuCode = 5;
    await app.connect();
    assert.equal(app.nodes.get('sources-panel').hidden, false);
    assert.equal(app.nodes.get('source-list').children.length, missing ? 1 : 5);
    assert.equal(app.nodes.get('toggle-play').disabled, missing);
    assert.equal(app.document.activeElement.getClientRects().length > 0, true);
    if (!missing) assert.match(app.nodes.get('source-error').textContent, /Deezer menu unavailable/);
  }
});

test('opening sources and connecting only read device state; Back restores the prior menu', async () => {
  const app = await launch(); app.calls.length = 0; await app.connect();
  assert.equal(app.calls.some(call => /\/set|\/prepare/.test(call.route)), false);
  app.calls.length = 0; app.nodes.get('sources').click(); await app.settle();
  assert.equal(app.calls.some(call => /\/set|\/prepare/.test(call.route)), false);
  app.key('Escape', 27); await app.settle();
  assert.equal(app.nodes.get('menu').hidden, false);
  assert.equal(app.nodes.get('sources-panel').hidden, true);
  assert.equal(app.nodes.get('menu-title').textContent, app.remote.menu);
});

test('an empty standby menu opens Sources and explains how to resume browsing', async () => {
  const app = await launch(); app.remote.power = 'standby'; app.remote.funcs = ['power']; app.remote.items = [];
  app.calls.length = 0; await app.connect();
  assert.equal(app.nodes.get('sources-panel').hidden, false);
  assert.equal(app.nodes.get('source-list').children.length, 5);
  assert.equal(app.nodes.get('power-on').disabled, false);
  assert.equal(app.calls.some(call => /\/set|\/prepare/.test(call.route)), false);
  app.nodes.get('home').click(); await app.settle();
  assert.match(app.nodes.get('menu-count').textContent, /Power on Yamaha, then Refresh/);
});

test('an external switch to CD blocks playback even before the next player refresh', async () => {
  const app = await launch(); await app.connect();
  assert.equal(app.nodes.get('toggle-play').disabled, false);
  app.remote.input = 'cd'; app.calls.length = 0;
  app.nodes.get('toggle-play').click(); await app.settle();
  assert.deepEqual(app.calls.map(call => call.route), ['main/getStatus']);
  assert.equal(app.nodes.get('toggle-play').disabled, true);
  assert.match(app.nodes.get('play-source').textContent, /CD/);
});

test('returning to a prepared music menu after switching inputs prepares that source again', async () => {
  const app = await launch(); app.remote.funcs = ['prepare_input_change']; await app.connect();
  app.nodes.get('menu').children[0].click(); await app.settle();
  app.nodes.get('sources').click(); await app.settle();
  sourceButton(app, 'Switch Yamaha input to CD').click(); await app.settle();
  app.key('Escape', 27); await app.settle(); app.calls.length = 0;
  app.nodes.get('menu').children[0].click(); await app.settle();
  assert.equal(app.calls[0].route, 'main/prepareInputChange');
  assert.equal(app.calls[0].params.input, 'deezer');
});

test('unavailable player metadata does not prevent sources or hide confirmed input changes', async () => {
  const app = await launch(); app.remote.playInfoCode = 5; await app.connect();
  assert.match(app.nodes.get('track-title').textContent, /information unavailable/);
  assert.match(app.nodes.get('track-artist').textContent, /not ready/);
  app.nodes.get('sources').click(); await app.settle();
  sourceButton(app, 'Switch Yamaha input to USB').click(); await app.settle();
  assert.match(app.nodes.get('menu-count').textContent, /Current input: USB/);
  assert.match(app.nodes.get('play-source').textContent, /USB/);
  app.remote.power = 'standby'; app.calls.length = 0; await app.connect();
  assert.equal(app.calls.some(call => call.route === 'netusb/getPlayInfo'), false);
  assert.equal(app.nodes.get('play-state').textContent, 'Standby');
  assert.equal(app.nodes.get('toggle-play').disabled, true);
});

test('power controls update confirmed state and focus without selecting an input or playing music', async () => {
  const app = await launch(); app.remote.funcs = ['power']; await app.connect();
  assert.equal(app.nodes.get('power-state').dataset.power, 'on');
  assert.equal(app.nodes.get('power-description').textContent, 'Yamaha is on');
  assert.equal(app.nodes.get('power-on').disabled, true);
  assert.equal(app.nodes.get('power-off').disabled, false);
  app.nodes.get('sources').click(); await app.settle(); app.calls.length = 0;
  app.nodes.get('power-off').click(); await app.settle();
  assert.equal(app.remote.power, 'standby');
  assert.match(app.nodes.get('power-state').textContent, /standby/);
  assert.equal(app.nodes.get('power-state').dataset.power, 'standby');
  assert.match(app.nodes.get('device-description').textContent, /Standby/);
  assert.match(app.nodes.get('menu-count').textContent, /Standby/);
  assert.equal(app.nodes.get('toggle-play').disabled, true);
  assert.equal(app.document.activeElement, app.nodes.get('power-on'));
  assert.equal(app.calls.some(call => call.route === 'netusb/getPlayInfo'), false);
  app.nodes.get('power-on').click(); await app.settle();
  assert.equal(app.remote.power, 'on');
  assert.equal(app.nodes.get('power-state').dataset.power, 'on');
  assert.equal(app.nodes.get('power-state').children.length, 3, 'status updates preserve the receiver illustration and light');
  assert.match(app.nodes.get('device-description').textContent, /Connected/);
  assert.equal(app.nodes.get('toggle-play').disabled, false);
  assert.equal(app.document.activeElement, app.nodes.get('power-off'));
  assert.deepEqual(app.calls.filter(call => call.route.includes('/set')).map(call => [call.route, call.params.power]), [['main/setPower', 'standby'], ['main/setPower', 'on']]);
  assert.equal(app.remote.input, 'deezer');
});

test('receiver indicator follows external power changes and distinguishes unavailable status from standby', async () => {
  const app = await launch(); await app.connect();
  app.remote.power = 'standby';
  app.nodes.get('open-track').click(); await app.settle();
  assert.equal(app.nodes.get('power-state').dataset.power, 'standby');
  app.remote.offline = true;
  app.nodes.get('refresh').click(); await app.settle();
  assert.equal(app.nodes.get('power-state').dataset.power, 'unknown');
  assert.equal(app.nodes.get('power-description').textContent, 'Yamaha power status unavailable');
  app.remote.offline = false; app.remote.power = 'on';
  app.nodes.get('refresh').click(); await app.settle();
  assert.equal(app.nodes.get('power-state').dataset.power, 'on');
  app.remote.power = 'unexpected';
  app.nodes.get('refresh').click(); await app.settle();
  assert.equal(app.nodes.get('power-state').dataset.power, 'unknown');
  assert.equal(app.calls.some(call => /\/set/.test(call.route)), false);
});

test('power controls are disabled when unsupported and reject capability removal before a write', async () => {
  const app = await launch(); await app.connect();
  assert.equal(app.nodes.get('power-on').disabled, true);
  assert.equal(app.nodes.get('power-off').disabled, true);
  app.remote.funcs = ['power']; await app.connect();
  app.remote.funcs = []; app.calls.length = 0;
  app.nodes.get('power-off').click(); await app.settle();
  assert.deepEqual(app.calls.map(call => call.route), ['system/getFeatures']);
  assert.match(app.nodes.get('message').textContent, /does not advertise/);
  assert.equal(app.remote.power, undefined);
});

test('clear, glass and solid surfaces persist independently of themes and do not contact Yamaha', async () => {
  const app = await launch();
  assert.equal(app.document.documentElement.dataset.surface, 'glass');
  await app.connect(); app.calls.length = 0;
  const title = app.nodes.get('track-title').textContent;
  app.nodes.get('open-themes').focus(); app.nodes.get('open-themes').click();
  assert.equal(app.nodes.get('surface-options').hidden, false);
  app.nodes.get('surface-solid').focus(); app.key('Enter', 13);
  assert.equal(app.storage.get('frame-music-surface'), 'solid');
  app.nodes.get('theme-midnight-precision').click();
  assert.equal(app.document.documentElement.dataset.surface, 'solid');
  app.nodes.get('surface-clear').focus(); app.key('Enter', 13);
  assert.equal(app.storage.get('frame-music-surface'), 'clear');
  assert.equal(app.document.documentElement.dataset.surface, 'clear');
  assert.equal(app.nodes.get('surface-clear').getAttribute('aria-pressed'), 'true');
  app.nodes.get('theme-gallery-night').click();
  assert.equal(app.document.documentElement.dataset.surface, 'clear');
  app.nodes.get('surface-glass').click();
  assert.equal(app.nodes.get('surface-clear').getAttribute('aria-pressed'), 'false');
  assert.equal(app.nodes.get('surface-glass').getAttribute('aria-pressed'), 'true');
  assert.equal(app.nodes.get('surface-solid').getAttribute('aria-pressed'), 'false');
  app.key('Escape', 27);
  assert.equal(app.document.activeElement.id, 'open-themes');
  assert.equal(app.nodes.get('track-title').textContent, title);
  assert.equal(app.calls.length, 0);
  for (const surface of ['clear', 'solid', 'glass', '__proto__']) {
    const restarted = await launch(undefined, {storage: new Map([['frame-music-surface', surface]])});
    assert.equal(restarted.document.documentElement.dataset.surface, surface === '__proto__' ? 'glass' : surface);
  }
  const blocked = await launch(undefined, {storageUnavailable: true});
  blocked.nodes.get('surface-solid').click();
  assert.equal(blocked.document.documentElement.dataset.surface, 'solid');
});

test('Help contains separate topics, traps remote focus and returns to its opener without device requests', async () => {
  const app = await launch(); await app.connect(); app.calls.length = 0;
  app.nodes.get('help').focus(); app.nodes.get('help').click();
  assert.equal(app.nodes.get('dialog-title').textContent, 'Help');
  assert.equal(app.nodes.get('dialog-form').hidden, true);
  assert.equal(app.nodes.get('help-sections').hidden, false);
  assert.equal(app.nodes.get('theme-options').hidden, true);
  assert.equal(app.nodes.get('surface-options').hidden, true);
  for (const topic of ['remote', 'playback', 'connection', 'artwork']) {
    app.nodes.get(`help-${topic}`).focus(); app.key('Enter', 13);
    assert.equal(app.nodes.get(`help-section-${topic}`).hidden, false);
    assert.equal(app.nodes.get(`help-${topic}`).getAttribute('aria-pressed'), 'true');
    for (const other of ['remote', 'playback', 'connection', 'artwork'].filter(value => value !== topic)) assert.equal(app.nodes.get(`help-section-${other}`).hidden, true);
  }
  app.nodes.get('home').focus(); app.key('ArrowRight', 39);
  assert.equal(app.document.activeElement.id, 'close-dialog');
  app.key('Escape', 27);
  assert.equal(app.document.activeElement.id, 'help');
  assert.equal(app.calls.length, 0);
  const card = app.nodes.get('menu').children[0];
  assert.equal(card.children[1].children.length, 1, 'cards show just their music title');
  const html = await readFile(new URL('../app/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html.split('<div id="overlay"')[0], /Audio plays on your Yamaha|Standby stops listening|Lyrics lookups send|Explore ·|ON YOUR YAMAHA/);
});

async function artistLibrary() {
  const artists = Array.from({length: 12}, (_, index) => ({text: `Artist ${index}`, attribute: 2}));
  const history = [];
  const app = await launch(undefined, {remote: {
    layer: 1, menu: 'Artists', items: artists,
    control(params, remote) {
      if (params.type === 'return') { Object.assign(remote, history.pop()); return; }
      if (params.type !== 'select') return;
      history.push({layer: remote.layer, menu: remote.menu, items: remote.items});
      const name = remote.items[params.index].text;
      Object.assign(remote, {layer: remote.layer + 1, menu: name, items: remote.menu === 'Artists' ? [{text: `${name} album`, attribute: 2}] : Array.from({length: 20}, (_, index) => ({text: `${name} song ${index}`, attribute: 4}))});
    }
  }});
  await app.connect();
  const open = async index => {
    if (index >= 8) { app.nodes.get('page-next').click(); await app.settle(); }
    const card = app.nodes.get('menu').children[index % 8]; card.focus(); card.click(); await app.settle();
    app.nodes.get('menu').children[0].focus(); app.nodes.get('menu').children[0].click(); await app.settle();
  };
  const hold = async (code, start = 1000) => {
    app.nodes.get('menu').children[0].focus();
    app.key('', code, false, false, start);
    app.key('', code, false, true, start + 300);
    app.key('', code, false, true, start + 600);
    await app.settle(); await app.settle();
  };
  const release = code => app.document.onkeyup({keyCode: code});
  return Object.assign(app, {artists, open, hold, release});
}

test('holding Left/Right keeps paging at a controlled pace, stops at edges and never starts playback', async () => {
  const app = await artistLibrary(); await app.open(7); app.calls.length = 0;
  await app.hold(39);
  assert.equal(app.nodes.get('menu-count').textContent, '9–16 of 20');
  app.key('', 39, false, true, 2000); await app.settle();
  assert.equal(app.nodes.get('menu-count').textContent, '9–16 of 20');
  app.key('', 39, false, true, 2500); await app.settle();
  assert.equal(app.nodes.get('menu-count').textContent, '17–20 of 20');
  app.key('', 39, false, true, 3500); await app.settle();
  assert.equal(app.nodes.get('menu-count').textContent, '17–20 of 20');
  const count = app.calls.length;
  app.key('', 39, false, true, 4500); await app.settle();
  assert.equal(app.calls.length, count, 'a held key stops requesting at the boundary');
  app.release(39); await app.hold(37, 5000);
  assert.equal(app.nodes.get('menu-count').textContent, '9–16 of 20');
  assert.equal(app.calls.some(call => /setListControl|setPlayback|setPower|setInput/.test(call.route)), false);
});

test('held Deezer directions work when remote keydowns do not set repeat', async () => {
  const app = await artistLibrary(); await app.open(7); app.calls.length = 0;
  app.nodes.get('menu').children[0].focus();
  for (const time of [1000, 1300, 1600]) app.key('', 39, false, false, time);
  await app.settle();
  assert.equal(app.nodes.get('menu-count').textContent, '9–16 of 20');
  app.key('', 39, false, false, 2500); await app.settle();
  assert.equal(app.nodes.get('menu-count').textContent, '17–20 of 20');
  app.release(39);
  assert.equal(app.calls.some(call => /setPlayback|setPower|setInput/.test(call.route)), false);
});

test('a single remote keydown pages after the hold threshold and keyup cancels every further page', async () => {
  const app = await artistLibrary(); await app.open(7); app.calls.length = 0;
  app.nodes.get('menu').children[0].focus();
  app.key('', 39, false, false, 1000);
  app.advance(1549); await app.settle();
  assert.equal(app.calls.length, 0);
  app.advance(1550); await app.settle();
  assert.equal(app.nodes.get('menu-count').textContent, '9–16 of 20');
  app.release(39); app.advance(5000); await app.settle();
  assert.equal(app.nodes.get('menu-count').textContent, '9–16 of 20');
  const count = app.calls.length;
  app.key('', 39, false, false, 6000); app.release(39);
  app.advance(7000); await app.settle();
  assert.equal(app.calls.length, count, 'a quick tap never becomes a later page change');
  app.nodes.get('menu').children[0].focus();
  app.key('', 37, false, false, 8000);
  app.advance(8550); await app.settle();
  assert.equal(app.nodes.get('menu-count').textContent, '1–8 of 20');
  app.release(37);
});

test('a single held keydown continues through artists without keyboard repeat events', async () => {
  const app = await artistLibrary(); await app.open(7); app.calls.length = 0;
  app.nodes.get('menu').children[0].focus();
  app.key('', 40, false, false, 1000);
  app.advance(1550); await app.settle(); await app.settle();
  assert.equal(app.nodes.get('menu-title').textContent, 'Artist 8');
  app.advance(2350); await app.settle(); await app.settle();
  assert.equal(app.nodes.get('menu-title').textContent, 'Artist 9');
  app.release(40); app.advance(5000); await app.settle();
  assert.equal(app.nodes.get('menu-title').textContent, 'Artist 9');
  app.nodes.get('menu').children[0].focus();
  app.key('', 38, false, false, 6000);
  app.advance(6550); await app.settle(); await app.settle();
  assert.equal(app.nodes.get('menu-title').textContent, 'Artist 8');
  app.release(38);
  assert.equal(app.calls.some(call => /setPlayback|setPower|setInput/.test(call.route)), false);
});

test('held Up/Down opens adjacent artists across pages from nested albums and updates the background', async () => {
  const app = await artistLibrary(); await app.open(7); app.calls.length = 0;
  await app.hold(40);
  assert.equal(app.nodes.get('menu-title').textContent, 'Artist 8');
  assert.equal(app.nodes.get('main-content').dataset.artist, 'Artist 8');
  assert.deepEqual(app.calls.filter(call => call.route === 'netusb/setListControl').map(call => call.params.type), ['return', 'return', 'select']);
  app.key('', 40, false, true, 2500); await app.settle(); await app.settle();
  assert.equal(app.nodes.get('menu-title').textContent, 'Artist 9');
  app.release(40); await app.hold(38, 3000);
  assert.equal(app.nodes.get('menu-title').textContent, 'Artist 8');
  app.key('', 38, false, true, 4500); await app.settle(); await app.settle();
  assert.equal(app.nodes.get('menu-title').textContent, 'Artist 7');
  assert.equal(app.calls.some(call => /setPlayback|setPower|setInput/.test(call.route)), false);
});

test('held repeats never queue pages during requests and stop after release', async () => {
  const app = await artistLibrary(); await app.open(7); app.calls.length = 0;
  await app.hold(39);
  app.key('', 39, false, true, 2500);
  app.key('', 39, false, true, 3500);
  app.key('', 39, false, true, 4500);
  app.release(39);
  await app.settle(); await app.settle();
  assert.equal(app.nodes.get('menu-count').textContent, '17–20 of 20');
  assert.equal(app.calls.filter(call => call.route === 'netusb/getListInfo').length, 4);
  const count = app.calls.length;
  app.key('', 39, false, true, 6500); await app.settle();
  assert.equal(app.calls.length, count);
});

test('artist shortcuts stop at collection boundaries and can start from an Artists list', async () => {
  const app = await artistLibrary(); await app.open(0); app.calls.length = 0;
  await app.hold(38);
  assert.equal(app.nodes.get('menu-title').textContent, 'Artist 0 album');
  assert.equal(app.calls.length, 0);
  app.release(38); app.key('Escape', 27); await app.settle();
  app.key('Escape', 27); await app.settle();
  assert.equal(app.nodes.get('menu-title').textContent, 'Artists');
  assert.equal(app.nodes.get('menu').getAttribute('aria-busy'), 'false');
  await app.hold(40, 3000);
  assert.equal(app.nodes.get('menu-title').textContent, 'Artist 1');
  const last = await artistLibrary(); await last.open(11); last.calls.length = 0;
  await last.hold(40);
  assert.equal(last.nodes.get('menu-title').textContent, 'Artist 11 album');
  assert.equal(last.calls.length, 0);
});

test('held shortcuts reject external menu changes and a reordered artist index before selecting', async () => {
  const changed = await artistLibrary(); await changed.open(7); changed.calls.length = 0;
  changed.remote.menu = 'External menu';
  await changed.hold(40);
  assert.equal(changed.calls.some(call => call.route === 'netusb/setListControl'), false);
  assert.match(changed.nodes.get('message').textContent, /menu changed/);
  const count = changed.calls.length;
  changed.key('', 40, false, true, 3000); await changed.settle();
  assert.equal(changed.calls.length, count, 'a menu error stops the held gesture');
  const reordered = await artistLibrary(); await reordered.open(7); reordered.calls.length = 0;
  reordered.artists[7] = {text: 'Different artist', attribute: 2};
  await reordered.hold(40);
  assert.equal(reordered.calls.some(call => call.route === 'netusb/setListControl' && call.params.type === 'select'), false);
  assert.match(reordered.nodes.get('message').textContent, /artist list changed/);
});

test('held shortcuts do not run in dialogs, after key release, when hidden or after changing screens', async () => {
  const app = await artistLibrary(); await app.open(7); app.calls.length = 0;
  app.nodes.get('help').click();
  app.key('', 39, false, false, 1000); app.key('', 39, false, true, 2000); await app.settle();
  assert.equal(app.calls.length, 0);
  app.key('Escape', 27);
  app.nodes.get('menu').children[0].focus();
  app.key('', 39, false, false, 3000); app.release(39);
  app.key('', 39, false, true, 4000); await app.settle();
  assert.equal(app.calls.length, 0);
  app.nodes.get('menu').children[0].focus();
  app.key('', 39, false, false, 5000);
  app.nodes.get('now-playing').click(); await app.settle(); app.calls.length = 0;
  app.key('', 39, false, true, 6000); await app.settle();
  assert.equal(app.calls.length, 0);
  app.key('Escape', 27);
  app.document.visibilityState = 'hidden'; await app.hold(40, 7000);
  assert.equal(app.calls.length, 0);
});

test('opening Help or hiding the app cancels an already armed hold without repeat events', async () => {
  const app = await artistLibrary(); await app.open(7); app.calls.length = 0;
  app.nodes.get('menu').children[0].focus();
  app.key('', 39, false, false, 1000);
  app.nodes.get('help').click();
  app.advance(2000); await app.settle();
  assert.equal(app.calls.length, 0);
  app.key('Escape', 27); app.release(39);
  app.nodes.get('menu').children[0].focus();
  app.key('', 39, false, false, 3000);
  app.document.visibilityState = 'hidden'; app.document.onvisibilitychange();
  app.document.visibilityState = 'visible'; app.document.onvisibilitychange();
  app.advance(4000); await app.settle();
  assert.equal(app.calls.length, 0, 'returning to the app does not resume an old hold');
  assert.equal(app.nodes.get('menu-count').textContent, '1–8 of 20');
});


test('saved demo and missing companion credentials never fall back to the saved Yamaha address', async () => {
  for (const mode of ['demo', 'companion']) {
    const app = await launch(undefined, {storage: new Map([['mosaicast-mode', mode], ['yamaha-host', '192.168.1.20']]), defaultHost: '10.0.0.9'});
    assert.equal(app.calls.length, 0);
    assert.equal(app.nodes.get('device-name').textContent, 'Preview mode');
    assert.equal(app.nodes.get('overlay').hidden, mode === 'demo');
    assert.equal(app.storage.get('mosaicast-mode'), mode);
  }
});

test('the TV bundle hides unsupported paired menus and keeps their input and playback controls', async () => {
  const snapshot = { model: 'Shared fixture', features: { controls: ['power'], connectivity: ['Ethernet', 'Wi-Fi', 'Bluetooth output'], sources: ['deezer', 'tidal'].map(id => ({ id, name: id, networkPlayer: true })) }, status: { power: 'on', input: 'deezer' }, track: { title: 'Fixture song', artist: '', album: '', playback: 'pause' }, trackUnavailable: false };
  const commands = [];
  const coordinator = new shared.CompanionCoordinator({ read: async () => snapshot, execute: async command => {
    commands.push(command);
    if (command.type === 'input') snapshot.status.input = command.value;
    if (command.type === 'playback') snapshot.track.playback = command.value;
    return snapshot;
  } }, 'ui-fixture');
  const pairing = { url: 'http://192.168.1.10:8095', receiver: '192.168.1.20', id: randomBytes(16).toString('hex'), key: randomBytes(32).toString('hex') };
  const phone = new shared.PhonePeerService(pairing.receiver, pairing.url, coordinator, n => new Uint8Array(randomBytes(n)), pairing, async () => {});
  const app = await launch({ keymanager: { getData: () => JSON.stringify(pairing) } }, {
    storage: new Map([['mosaicast-mode', 'companion']]), companionFetch: async (url, options = {}) => {
      const result = await phone.handle(options.method || 'GET', new URL(url).pathname, options.body ? JSON.parse(options.body) : undefined);
      return { ok: true, text: async () => JSON.stringify(result) };
    }
  });
  app.nodes.get('refresh').click(); await app.settle();
  app.nodes.get('sources').click(); await app.settle();
  const buttons = app.nodes.get('source-list').querySelectorAll('button').map(button => button.getAttribute('aria-label'));
  assert.ok(buttons.includes('Browse Deezer'));
  assert.ok(!buttons.includes('Browse TIDAL'));
  assert.match(app.nodes.get('capability-list').textContent, /Ethernet.*Wi-Fi.*Bluetooth output/);
  sourceButton(app, 'Switch Yamaha input to TIDAL').click(); await app.settle();
  assert.equal(snapshot.status.input, 'tidal');
  assert.equal(app.nodes.get('toggle-play').disabled, false);
  app.nodes.get('toggle-play').click(); await app.settle();
  assert.deepEqual(commands, [{ type: 'input', value: 'tidal' }, { type: 'playback', value: 'play' }]);
  assert.equal(app.calls.length, 0);
});

test('a companion menu stall leaves Now Playing and themes usable and cannot steal their focus on completion', async () => {
  const snapshot = {model: 'Shared fixture', features: {controls: ['volume', 'mute'], connectivity: [], sources: [{id: 'deezer', name: 'Deezer', networkPlayer: true}], volumeRange: {min: 0, max: 30, step: 1}}, status: {power: 'on', input: 'deezer', volume: 10, mute: false}, trackUnavailable: false};
  const page = {input: 'deezer', token: 'menu-fixture', layer: 0, title: 'Deezer', index: 0, total: 1, items: [{index: 0, text: 'Charts', selectable: true, playable: false, searchable: false}]};
  let gate, writes = 0;
  const coordinator = new shared.CompanionCoordinator({read: async () => snapshot, execute: async () => { writes++; return snapshot; }, browse: async () => { if (gate) await gate.promise; return page; }, browseAction: async () => ({page})}, 'ui-fixture');
  await coordinator.handle('setup', {version: 1, generation: 'ui-fixture', sequence: 1, operation: {type: 'reconcile'}});
  const pairing = {url: 'http://192.168.1.10:8095', receiver: '192.168.1.20', id: randomBytes(16).toString('hex'), key: randomBytes(32).toString('hex')};
  const operations = [];
  const handle = coordinator.handle.bind(coordinator);
  coordinator.handle = (client, request) => { operations.push(request.operation.type); return handle(client, request); };
  const phone = new shared.PhonePeerService(pairing.receiver, pairing.url, coordinator, n => new Uint8Array(randomBytes(n)), pairing, async () => {});
  let requests = 0;
  const companionFetch = async (url, options = {}) => {
    requests++;
    const result = await phone.handle(options.method || 'GET', new URL(url).pathname, options.body ? JSON.parse(options.body) : undefined);
    return {ok: true, text: async () => JSON.stringify(result)};
  };
  const app = await launch({keymanager: {getData: () => JSON.stringify(pairing)}}, {storage: new Map([['mosaicast-mode', 'companion']]), companionFetch});
  assert.equal(app.nodes.get('connection-badge').textContent, 'REFRESH CONNECTION');
  app.nodes.get('refresh').click(); await app.settle();
  app.nodes.get('source-list').querySelector('button').click(); await app.settle();
  gate = Promise.withResolvers();
  app.nodes.get('menu').children[0].click(); await app.settle();
  assert.equal(app.nodes.get('menu').getAttribute('aria-busy'), 'true');
  app.nodes.get('now-playing').click();
  assert.equal(app.nodes.get('track-panel').hidden, false);
  app.nodes.get('open-themes').click(); app.nodes.get('theme-record-store').click();
  const focus = app.document.activeElement;
  assert.equal(app.document.documentElement.dataset.theme, 'record-store');
  gate.resolve(); await app.settle();
  assert.equal(app.nodes.get('track-panel').hidden, false);
  assert.equal(app.document.activeElement, focus);
  assert.equal(app.nodes.get('overlay').hidden, false);
  assert.equal(writes, 0); assert.equal(app.calls.length, 0);
  assert.equal(operations.every(type => ['reconcile', 'browse', 'browseAction'].includes(type)), true);

  // A dialog or slow connect finishing after backgrounding must not renew authority.
  app.document.visibilityState = 'hidden'; app.document.onvisibilitychange();
  app.nodes.get('close-dialog').click();
  app.advance(6000);
  const hiddenRequests = requests;
  await app.poll();
  assert.equal(requests, hiddenRequests);
  app.document.visibilityState = 'visible'; app.document.onvisibilitychange();
  await app.poll();
  assert.ok(requests > hiddenRequests);

  let startingDocument, hideOnce = true;
  const hidden = await launch({keymanager: {getData: () => JSON.stringify(pairing)}}, {
    storage: new Map([['mosaicast-mode', 'companion']]), beforeStart: document => { startingDocument = document; },
    companionFetch: async (url, options) => {
      const response = await companionFetch(url, options);
      if (hideOnce) { hideOnce = false; startingDocument.visibilityState = 'hidden'; startingDocument.onvisibilitychange(); }
      return response;
    }
  });
  assert.equal(hidden.nodes.get('device-name').textContent, 'Preview mode');
  const finishedRequests = requests;
  await hidden.poll();
  assert.equal(requests, finishedRequests);
});


test('shared setup automatically discovers the coordinator without pairing, device writes or focus changes', async () => {
  const requests = [];
  const app = await launch(undefined, { webapis: { network: { getIp: () => '192.168.1.30' } },
    discoveryFetch: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, headers: { get: () => null }, text: async () => JSON.stringify(String(url).includes('192.168.1.10:') ? { service: 'mosaicast-peer', version: 1, url: 'http://192.168.1.10:8095', epoch: randomBytes(16).toString('hex') } : {}) };
    } });
  app.nodes.get('settings').click(); app.nodes.get('pair-companion').click();
  assert.equal(app.nodes.get('dialog-input').hidden, true);
  assert.ok(app.nodes.get('pairing-qr').src.startsWith('data:image/svg+xml;'));
  app.nodes.get('manual-pairing').click();
  assert.equal(app.nodes.get('pairing-qr').hidden, true);
  assert.equal(app.nodes.get('qr-status').textContent, '');
  assert.match(app.nodes.get('dialog-description').textContent, /Enter the address/);
  const focused = app.document.activeElement;
  for (let i = 0; i < 3; i++) await app.settle();
  assert.equal(requests.length, 253, 'the cancelled QR lookup must not start probes before the manual search');
  assert.ok(requests.every(({ options }) => options.method === 'GET' && !options.body && !options.headers));
  assert.equal(app.nodes.get('companion-results').children.length, 1);
  assert.equal(app.nodes.get('dialog-input').value, 'http://192.168.1.10:8095');
  assert.equal(app.document.activeElement, focused);
  assert.equal(app.calls.length, 0);
});

test('leaving shared setup cancels all discovery probes and ignores late results', async () => {
  const probes = [];
  const app = await launch(undefined, { webapis: { network: { getIp: () => '192.168.1.30' } },
    discoveryFetch: (_url, options) => new Promise(resolve => probes.push({ options, resolve })) });
  app.nodes.get('settings').click(); app.nodes.get('pair-companion').click();
  await app.settle();
  assert.equal(probes.length, 12);
  app.nodes.get('close-dialog').click();
  assert.ok(probes.every(({ options }) => options.signal.aborted));
  for (const { resolve } of probes) resolve({ ok: true, headers: { get: () => null }, text: async () => JSON.stringify({ service: 'mosaicast-peer', version: 1, url: 'http://192.168.1.10:8095', epoch: randomBytes(16).toString('hex') }) });
  await app.settle();
  assert.equal(probes.length, 12);
  assert.equal(app.nodes.get('companion-results').children.length, 0);
  assert.equal(app.nodes.get('overlay').hidden, true);
});

for (const [scenario, description] of [
  ['success', 'pairs both devices and reconnects after TV restart'],
  ['tv', 'blocks phone confirmation when TV mode cannot persist'],
  ['phone', 'keeps demo mode across a restart when the phone cannot save'],
]) test(`QR setup ${description}`, async () => {
  const records = new Map(), storage = new Map(); let phoneRecord, phoneSaves = 0;
  if (scenario === 'phone') storage.set('mosaicast-mode', 'demo');
  const state = { model: 'Fixture', features: { sources: [{ id: 'usb', name: 'USB', networkPlayer: true }], controls: [], connectivity: [] },
    status: { power: 'on', input: 'usb', volume: 10, mute: false }, track: {title: 'Paired song', playback: 'play'}, trackUnavailable: false };
  const coordinator = new shared.CompanionCoordinator({
    read: async () => state,
    playQueue: async index => ({start: index, total: 1, playingIndex: 0, tracks: [{index: 0, title: 'Paired song', artist: '', album: ''}]})
  }, 'fixture');
  const phone = new shared.PhonePeerService('192.168.1.20', 'http://192.168.1.10:8095', coordinator, n => new Uint8Array(randomBytes(n)), undefined, async record => {
    phoneSaves++;
    if (scenario === 'phone') throw new Error('Storage unavailable');
    phoneRecord = record;
  });
  const missing = () => Object.assign(new Error('Missing'), { name: 'NotFoundError' });
  const tizen = { systeminfo: { getPropertyValue(property, success) {
    success(property === 'NETWORK' ? { networkType: 'ETHERNET' } : { status: 'CONNECTED', ipAddress: '192.168.1.30' });
  } }, keymanager: {
    getData({ name }) { if (!records.has(name)) throw missing(); return records.get(name); },
    removeData({ name }) { if (!records.delete(name)) throw missing(); },
    saveData(name, raw, _password, success) { records.set(name, raw); success(); },
  } };
  const companionFetch = async (url, options = {}) => {
    const value = String(url).includes('192.168.1.10:') ? await phone.handle(options.method || 'GET', new URL(url).pathname, options.body ? JSON.parse(options.body) : undefined) : {};
    return { ok: true, headers: { get: () => null }, text: async () => JSON.stringify(value) };
  };
  const app = await launch(tizen, { storage, storageUnavailable: scenario === 'tv', companionFetch,
    onInvitation: code => phone.acceptInvitation(code.text) });
  app.nodes.get('settings').click(); app.nodes.get('pair-companion').click();
  for (let i = 0; i < 8; i++) await app.settle();
  if (scenario === 'tv') {
    assert.equal(phoneSaves, 0); assert.equal(records.size, 0);
    assert.match(app.nodes.get('dialog-error').textContent, /Could not save/);
    assert.equal(app.nodes.get('retry-qr').hidden, false);
    for (let retry = 0; retry < 2; retry++) {
      app.nodes.get('retry-qr').click(); await app.settle();
      assert.equal(app.nodes.get('retry-qr').hidden, false, 'every failed attempt keeps Retry available');
      assert.equal(phoneSaves, 0); assert.equal(records.size, 0);
    }
    app.nodes.get('close-dialog').click();
  } else if (scenario === 'phone') {
    assert.equal(phoneSaves, 1);
    assert.equal(app.nodes.get('retry-qr').hidden, false);
    assert.equal(storage.get('mosaicast-mode'), 'demo');
    app.nodes.get('close-dialog').click();
    const restarted = await launch(tizen, { storage, companionFetch });
    assert.equal(restarted.nodes.get('overlay').hidden, true);
    assert.equal(restarted.nodes.get('device-name').textContent, 'Preview mode');
    assert.equal(restarted.calls.length, 0);
  } else {
    assert.equal(phoneSaves, 1); assert.equal(records.size, 1);
    assert.equal(storage.get('mosaicast-mode'), 'companion');
    assert.equal(app.nodes.get('overlay').hidden, true);
    assert.equal(app.nodes.get('connection-badge').textContent, 'COMPANION CONNECTED', 'new QR setup completes its read-only refresh automatically');
    assert.ok([...records.values()].some(raw => JSON.parse(raw).record.key === phoneRecord.key));
    storage.set('yamaha-host', '192.168.1.99');
    let invitedReceiver;
    const restarted = await launch(tizen, { storage, companionFetch,
      onInvitation: code => { invitedReceiver = code.invitation.receiver; } });
    assert.equal(restarted.nodes.get('connection-badge').textContent, 'REFRESH CONNECTION');
    restarted.nodes.get('refresh').click(); await restarted.settle();
    assert.equal(restarted.nodes.get('connection-badge').textContent, 'COMPANION CONNECTED');
    restarted.nodes.get('now-playing').click(); await restarted.settle();
    restarted.nodes.get('open-playlist').click(); await restarted.settle();
    assert.match(restarted.nodes.get('playlist-tracks').textContent, /Paired song/);
    assert.equal(restarted.calls.length, 0);
    restarted.nodes.get('settings').click(); restarted.nodes.get('pair-companion').click();
    assert.equal(invitedReceiver, phoneRecord.receiver);
    restarted.nodes.get('close-dialog').click();
  }
  assert.equal(app.calls.length, 0); phone.close();
});

test('pairing QR is discarded on backgrounding and closing', async () => {
  const app = await launch(); app.nodes.get('settings').click(); app.nodes.get('pair-companion').click();
  app.document.visibilityState = 'hidden'; app.document.onvisibilitychange();
  assert.equal(app.nodes.get('retry-qr').hidden, true);
  assert.match(app.nodes.get('qr-status').textContent, /expired/);
  app.document.visibilityState = 'visible'; app.document.onvisibilitychange();
  app.nodes.get('refresh-qr').click(); app.nodes.get('close-dialog').click();
  assert.equal(app.nodes.get('overlay').hidden, true);
});


test('QR setup explains unavailable discovery and slow phone discovery without a false success', async () => {
  const denied = await launch();
  denied.nodes.get('settings').click(); denied.nodes.get('pair-companion').click(); await denied.settle();
  assert.match(denied.nodes.get('qr-status').textContent, /Could not search/);
  assert.equal(denied.nodes.get('pairing-qr').hidden, false);
  denied.nodes.get('close-dialog').click();
  const slow = await launch(undefined, { webapis: { network: { getIp: () => '192.168.1.30' } },
    discoveryFetch: async () => ({ ok: true, headers: { get: () => null }, text: async () => '{}' }) });
  slow.nodes.get('settings').click(); slow.nodes.get('pair-companion').click();
  for (let i = 0; i < 8; i++) await slow.settle();
  slow.advance(31000);
  for (let i = 0; i < 8; i++) await slow.settle();
  assert.match(slow.nodes.get('qr-status').textContent, /Still looking/);
  assert.equal(slow.nodes.get('overlay').hidden, false);
  assert.equal(slow.nodes.get('retry-qr').hidden, true);
  slow.nodes.get('close-dialog').click();
});


test('a shared Refresh clears the TV recovery warning without hiding unrelated errors', async () => {
  const snapshot = {model: 'Shared fixture', features: {controls: ['volume'], connectivity: [], sources: [{id: 'deezer', name: 'Deezer', networkPlayer: true}], volumeRange: {min: 0, max: 30, step: 1}}, status: {power: 'on', input: 'deezer', volume: 10}, trackUnavailable: false};
  let readFailed = false, finishCommand;
  const coordinator = new shared.CompanionCoordinator({read: async () => { if (readFailed) throw new Error('receiver unavailable'); return snapshot; }, execute: async () => { await new Promise(resolve => { finishCommand = resolve; }); return snapshot; }}, 'ui-fixture');
  const pairing = {url: 'http://192.168.1.10:8095', receiver: '192.168.1.20', id: randomBytes(16).toString('hex'), key: randomBytes(32).toString('hex')};
  const phone = new shared.PhonePeerService(pairing.receiver, pairing.url, coordinator, n => new Uint8Array(randomBytes(n)), pairing, async () => {});
  const app = await launch({keymanager: {getData: () => JSON.stringify(pairing)}}, {
    storage: new Map([['mosaicast-mode', 'companion']]), companionFetch: async (url, options = {}) => {
      const result = await phone.handle(options.method || 'GET', new URL(url).pathname, options.body ? JSON.parse(options.body) : undefined);
      return {ok: true, text: async () => JSON.stringify(result)};
    }
  });
  coordinator.invalidate(); await app.poll();
  assert.match(app.nodes.get('message').textContent, /[Cc]hoose Refresh/);
  assert.equal(app.nodes.get('volume-up').disabled, true);
  const handset = new shared.CompanionController(pairing.receiver, phone.localExchange);
  await handset.reconcile(); await app.poll();
  assert.equal(app.nodes.get('connection-badge').textContent, 'COMPANION CONNECTED');
  assert.equal(app.nodes.get('message').textContent, '');
  assert.equal(app.nodes.get('volume-up').disabled, false);
  const pending = handset.execute({type: 'volume', value: 'up'});
  await app.settle(); await app.poll();
  assert.equal(coordinator.state.activity, 'command');
  assert.equal(app.nodes.get('connection-badge').textContent, 'COMPANION CONNECTED', 'ordinary phone activity keeps a stable connection badge');
  assert.equal(app.nodes.get('message').textContent, '');
  finishCommand(); await pending;
  readFailed = true; await coordinator.poll(); await app.poll();
  assert.equal(app.nodes.get('connection-badge').textContent, 'RECONNECTING');
  assert.match(app.nodes.get('message').textContent, /Reconnecting/);
  assert.doesNotMatch(app.nodes.get('message').textContent, /one minute|Refresh/);
  assert.equal(app.nodes.get('volume-up').disabled, true);
  readFailed = false; await coordinator.poll(); await app.poll();
  assert.equal(app.nodes.get('connection-badge').textContent, 'COMPANION CONNECTED');
  assert.equal(app.nodes.get('message').textContent, '');
  assert.equal(app.nodes.get('volume-up').disabled, false);
  app.nodes.get('message').textContent = 'Deezer menu unavailable';
  await coordinator.poll(); await app.poll();
  assert.equal(app.nodes.get('message').textContent, 'Deezer menu unavailable');
  assert.equal(app.calls.length, 0);
});

test('TV offers menu takeover beside Browse and follows the phone page without moving local navigation', async () => {
  const snapshot = {model: 'Shared fixture', features: {controls: ['volume'], connectivity: [], sources: [{id: 'deezer', name: 'Deezer', networkPlayer: true}, {id: 'usb', name: 'USB', networkPlayer: true}], volumeRange: {min: 0, max: 30, step: 1}}, status: {power: 'on', input: 'deezer', volume: 10}, trackUnavailable: false};
  let revision = 0, title = 'Deezer', writes = 0;
  const page = input => ({input, token: String(++revision), layer: title === 'Deezer' ? 0 : 1, title, index: 0, total: 1, items: [{index: 0, text: title === 'Deezer' ? 'Charts' : 'Popular songs', selectable: true, playable: false, searchable: false}]});
  const coordinator = new shared.CompanionCoordinator({read: async () => snapshot, execute: async () => { writes++; return snapshot; }, browse: async input => page(input), browseAction: async () => { writes++; title = 'Charts'; return {page: page('deezer')}; }}, 'menu-ui');
  const pairing = {url: 'http://192.168.1.10:8095', receiver: '192.168.1.20', id: randomBytes(16).toString('hex'), key: randomBytes(32).toString('hex')};
  const service = new shared.PhonePeerService(pairing.receiver, pairing.url, coordinator, n => new Uint8Array(randomBytes(n)), pairing, async () => {});
  const companionFetch = async (url, options = {}) => {
    const result = await service.handle(options.method || 'GET', new URL(url).pathname, options.body ? JSON.parse(options.body) : undefined);
    return {ok: true, text: async () => JSON.stringify(result)};
  };
  const app = await launch({keymanager: {getData: () => JSON.stringify(pairing)}}, {storage: new Map([['mosaicast-mode', 'companion']]), companionFetch});
  app.nodes.get('refresh').click(); await app.settle();
  const phone = new shared.CompanionController(pairing.receiver, service.localExchange);
  await phone.browse('deezer');
  sourceButton(app, 'Browse Deezer').click(); await app.settle();
  const takeover = app.nodes.get('continue-menu');
  assert.match(app.nodes.get('message').textContent, /Take over menu/);
  assert.equal(takeover.hidden, false);
  assert.equal(takeover.dataset.input, 'deezer');
  assert.equal(app.nodes.get('overlay').hidden, true);
  takeover.focus(); app.key('Enter', 13); await app.settle();
  assert.equal(app.nodes.get('menu-title').textContent, 'Deezer');
  assert.equal(takeover.hidden, true); assert.equal(writes, 0);

  const remote = await phone.browse('deezer', 0, true);
  await phone.browseAction({type: 'select', token: remote.token, index: 0});
  await app.poll();
  assert.equal(app.nodes.get('menu-title').textContent, 'Charts');
  assert.match(app.nodes.get('menu').textContent, /Popular songs/);
  const focused = app.document.activeElement;
  await app.poll();
  assert.equal(app.document.activeElement, focused, 'unchanged pages must not rebuild the menu');
  title = 'Updated Charts'; revision--;
  await phone.browse('deezer'); await app.poll();
  assert.equal(app.nodes.get('menu-title').textContent, 'Updated Charts', 'changed contents must update even if a restarted coordinator reuses a token');
  assert.equal(writes, 1, 'following the phone is read-only');
  app.nodes.get('menu').children[0].click(); await app.settle();
  assert.equal(writes, 1, 'following a page cannot borrow the phone lease');
  assert.equal(takeover.hidden, false);
  app.nodes.get('now-playing').click();
  await phone.browse('deezer'); await app.poll();
  assert.equal(app.nodes.get('track-panel').hidden, false, 'phone navigation must not open Browse over Now Playing');

  app.nodes.get('sources').click();
  sourceButton(app, 'Browse USB').click(); await app.settle();
  assert.equal(takeover.dataset.input, 'usb');
  takeover.click(); await app.settle();
  assert.equal(app.nodes.get('browse-label').textContent, 'USB');
  assert.equal(writes, 1, 'explicit takeover only reads the requested menu');
});

for (const whole of [true, false]) test(`cold-start Now Playing reads a ${whole ? 'full' : 'paged'} Yamaha queue without menu or playback writes`, async () => {
  const tracks = Array.from({length: 18}, (_, index) => ({track: `Queue song ${index + 1}`, artist: 'Artist', album: 'Album'}));
  const app = await launch(undefined, {remote: {menuCode: 4, info: {track: 'Queue song 11', artist: 'Artist'},
    queue: index => ({index: whole ? 0 : index, max_line: tracks.length, playing_index: 10, track_info: whole ? tracks : tracks.slice(index, index + 8)})}});
  await app.connect(); app.nodes.get('now-playing').click(); await app.settle(); app.calls.length = 0;
  app.nodes.get('open-playlist').click(); await app.settle();
  assert.equal(app.nodes.get('playlist-panel').hidden, false);
  assert.match(app.nodes.get('playlist-status').textContent, /9–16 of 18/);
  const rows = app.nodes.get('playlist-tracks').children;
  assert.equal(rows[2].attributes['aria-current'], 'true');
  assert.match(rows[2].textContent, /Queue song 11.*Now playing/);
  assert.deepEqual(app.calls.filter(c => c.route === 'netusb/getPlayQueue').map(c => c.params.index), [0, 8]);
  assert.equal(app.calls.some(c => /getListInfo|set|prepareInputChange/.test(c.route)), false);
  app.nodes.get('playlist-next').click(); await app.settle();
  assert.match(app.nodes.get('playlist-status').textContent, /17–18 of 18/);
  assert.equal(app.nodes.get('playlist-next').disabled, true);
  app.remote.info = {track: 'Different song', artist: 'Artist'}; await app.poll();
  assert.equal(app.nodes.get('playlist-tracks').children.length, 0);
  assert.match(app.nodes.get('playlist-status').textContent, /Playback changed/);
});

test('short receiver pages open at the current song and navigate both ways without skipping tracks', async () => {
  const tracks = Array.from({length: 8}, (_, index) => ({track: 'Song ' + (index + 1)}));
  const app = await launch(undefined, {remote: {queue: index => ({
    index, max_line: tracks.length, playing_index: 4, track_info: tracks.slice(index, index + 3)
  })}});
  await app.connect(); app.nodes.get('now-playing').click(); await app.settle();
  app.nodes.get('open-playlist').click(); await app.settle();
  assert.match(app.nodes.get('playlist-tracks').children[1].textContent, /Song 5.*Now playing/);
  for (const [direction, expected] of [['next', '7–8'], ['prev', '4–6'], ['prev', '1–3']]) {
    app.nodes.get('playlist-' + direction).click(); await app.settle();
    assert.match(app.nodes.get('playlist-status').textContent, new RegExp(expected + ' of 8'));
  }
});

test('TV Back dismisses the playlist before leaving Now Playing and restores remote focus', async () => {
  const app = await launch();
  app.nodes.get('now-playing').click(); await app.settle();
  app.nodes.get('open-playlist').click(); await app.settle();
  assert.equal(app.document.activeElement.id, 'playlist-refresh');
  app.key('Back', 10009);
  assert.equal(app.nodes.get('track-panel').hidden, false);
  assert.equal(app.nodes.get('playlist-panel').hidden, true);
  assert.equal(app.nodes.get('open-playlist').getAttribute('aria-expanded'), 'false');
  assert.equal(app.document.activeElement.id, 'open-playlist');
  app.key('Back', 10009);
  assert.equal(app.nodes.get('track-panel').hidden, true);
});

test('unsupported queue leaves playback usable and shows an explicit unavailable state', async () => {
  const app = await launch(); await app.connect(); app.nodes.get('now-playing').click(); await app.settle();
  app.nodes.get('open-playlist').click(); await app.settle();
  assert.match(app.nodes.get('playlist-status').textContent, /unavailable from Yamaha/);
  assert.equal(app.nodes.get('toggle-play').disabled, false);
  assert.equal(app.nodes.get('playlist-next').disabled, true);
});

test('queue paging recovers when another controller replaces it with a shorter queue', async () => {
  let total = 20;
  const app = await launch(undefined, {remote: {queue: index => ({index, max_line: total, playing_index: 0,
    track_info: Array.from({length: Math.max(0, Math.min(8, total - index))}, (_, offset) => ({track: `Song ${index + offset + 1}`}))})}});
  await app.connect(); app.nodes.get('now-playing').click(); await app.settle();
  app.nodes.get('open-playlist').click(); await app.settle();
  total = 2; app.nodes.get('playlist-next').click(); await app.settle();
  assert.match(app.nodes.get('playlist-status').textContent, /1–2 of 2/);
  assert.equal(app.nodes.get('playlist-tracks').children.length, 2);
  assert.equal(app.nodes.get('playlist-prev').disabled, true);
});

test('an input change clears an open queue even before track metadata arrives', async () => {
  const app = await launch(undefined, {remote: {info: {}, queue: () => ({max_line: 1, track_info: [{track: 'Queued song'}]})}});
  await app.connect(); app.nodes.get('now-playing').click(); await app.settle();
  app.nodes.get('open-playlist').click(); await app.settle();
  assert.equal(app.nodes.get('playlist-tracks').children.length, 1);
  app.remote.input = 'cd'; await app.poll();
  assert.equal(app.nodes.get('playlist-tracks').children.length, 0);
  assert.match(app.nodes.get('playlist-status').textContent, /Playback changed/);
});

test('artist click finds Deezer search from an unrelated cold-start menu and opens releases', async () => {
  const artist = 'Скрябін';
  const root = {layer: 0, menu: 'Deezer', items: [{text: 'Search', attribute: 2}]};
  const app = await launch(undefined, {remote: {layer: 3, menu: 'Old playlist', items: [{text: 'Old song', attribute: 4}], info: {artist, track: 'Я живу'},
    control(params, remote) {
      if (params.type === 'return') Object.assign(remote, root);
      else if (remote.menu === 'Deezer') Object.assign(remote, {layer: 1, menu: 'Search', items: [{text: 'Artists', attribute: 10}]});
      else if (remote.menu === 'Artists') Object.assign(remote, {layer: 3, menu: artist, items: [{text: 'Albums', attribute: 2}, {text: 'Singles & EPs', attribute: 2}]});
    },
    search(params, remote) { assert.equal(params.string, artist); Object.assign(remote, {layer: 2, menu: 'Artists', items: [{text: artist, attribute: 2}, ...Array.from({length: 39}, (_, i) => ({text: `Other artist ${i}`, attribute: 2}))]}); }
  }});
  await app.connect(); app.nodes.get('now-playing').click(); await app.settle(); app.calls.length = 0;
  app.nodes.get('browse-artist').click(); for (let i = 0; i < 10; i++) await app.settle();
  assert.equal(app.nodes.get('track-panel').hidden, true);
  assert.equal(app.nodes.get('menu-title').textContent, artist);
  assert.match(app.nodes.get('menu').textContent, /Albums/); assert.match(app.nodes.get('menu').textContent, /Singles/);
  assert.equal(app.calls.filter(c => c.route === 'netusb/setSearchString').length, 1);
  assert.equal(app.calls.some(c => c.route === 'netusb/getListInfo' && c.params.index > 0), false, 'a first-page artist match does not scan the remaining results');
  assert.equal(app.calls.some(c => /setPlayback|setInput|setPower/.test(c.route) || c.params?.type === 'play'), false);
});

for (const location of ['Albums', 'Singles & EPs', 'missing']) {
  test(`album click searches this artist's paginated releases: ${location}`, async () => {
    const artist = 'Скрябін', album = 'Казки', parents = [];
    const releases = [{text: 'Albums', attribute: 2}, {text: 'Singles & EPs', attribute: 2}];
    const app = await launch(undefined, {remote: {items: [{text: 'Search', attribute: 10}], info: {artist, album, track: 'Я живу'},
      search(params, remote) { assert.equal(params.string, artist); parents.push({layer: remote.layer, menu: remote.menu, items: remote.items}); Object.assign(remote, {layer: 1, menu: 'Artists', items: [{text: artist, attribute: 2}]}); },
      control(params, remote) {
        if (params.type === 'return') { Object.assign(remote, parents.pop()); return; }
        assert.equal(params.type, 'select');
        const selected = remote.items[params.index].text;
        parents.push({layer: remote.layer, menu: remote.menu, items: remote.items});
        const items = selected === artist ? releases : selected === album ? [{text: 'Я живу', attribute: 4}] : Array.from({length: 10}, (_, i) => ({text: i === 9 && selected === location ? album : `Other release ${i}`, attribute: 2}));
        Object.assign(remote, {layer: remote.layer + 1, menu: selected, items});
      }
    }});
    await app.connect(); app.nodes.get('now-playing').click(); await app.settle(); app.calls.length = 0;
    assert.equal(app.nodes.get('browse-album').disabled, false);
    app.nodes.get('browse-album').click(); for (let i = 0; i < 30; i++) await app.settle();
    if (location === 'missing') {
      assert.equal(app.nodes.get('menu-title').textContent, artist);
      assert.match(app.nodes.get('message').textContent, /not found/);
    } else {
      assert.equal(app.nodes.get('menu-title').textContent, album);
      assert.match(app.nodes.get('menu').textContent, /Я живу/);
      assert.equal(app.calls.some(c => c.route === 'netusb/getListInfo' && c.params.index === 8), true);
      app.nodes.get('back').click(); await app.settle();
      assert.equal(app.nodes.get('menu-title').textContent, location);
    }
    assert.equal(app.calls.some(c => /setPlayback|setInput|setPower/.test(c.route) || c.params?.type === 'play'), false);
  });
}

test('album browsing is disabled for missing album or artist metadata and standby', async () => {
  const app = await launch(undefined, {remote: {info: {artist: 'Artist', album: 'Album', track: 'Song'}}});
  await app.connect();
  assert.equal(app.nodes.get('browse-album').disabled, false);
  for (const info of [{artist: 'Artist', track: 'Song'}, {album: 'Album', track: 'Song'}, {artist: 'Artist', album: 'a'.repeat(129), track: 'Song'}]) {
    app.remote.info = info; await app.poll(); assert.equal(app.nodes.get('browse-album').disabled, true);
  }
  app.remote.info = {artist: 'Artist', album: 'Album', track: 'Song'}; app.remote.power = 'standby'; await app.poll();
  assert.equal(app.nodes.get('browse-album').disabled, true);
});

test('clock and calendar follow local time and update immediately after resume', async () => {
  const app = await launch();
  const date = app.nodes.get('room-date'), clock = app.nodes.get('room-time');
  assert.ok(clock.textContent.length > 3); assert.ok(date.textContent.length > 8);
  assert.ok(app.nodes.get('player').contains(clock));
  assert.equal(app.nodes.get('appearance').contains(clock), false);
  const before = clock.attributes.datetime;
  app.document.visibilityState = 'hidden'; app.advance(86400000); await app.poll();
  assert.equal(clock.attributes.datetime, before);
  app.document.visibilityState = 'visible'; app.document.onvisibilitychange();
  const expected = new Date(Date.now() + 86400000);
  assert.equal(date.attributes.datetime, `${expected.getFullYear()}-${String(expected.getMonth()+1).padStart(2,'0')}-${String(expected.getDate()).padStart(2,'0')}`);
  assert.notEqual(clock.attributes.datetime, before);
});

test('Ukrainian TVs show localized pairing, appearance and playlist controls', async () => {
  const app = await launch(undefined, {language: 'uk-UA', remote: {queue: () => ({max_line: 0})}});
  assert.equal(app.nodes.get('pair-companion').textContent, 'Підключити телефон і ТВ');
  assert.equal(app.nodes.get('surface-clear').textContent, 'Прозора');
  await app.connect(); app.nodes.get('now-playing').click(); await app.settle();
  app.nodes.get('open-playlist').click(); await app.settle();
  assert.equal(app.nodes.get('playlist-status').textContent, 'Поточний список відтворення Yamaha порожній.');
});
