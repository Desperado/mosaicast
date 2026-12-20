const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MusicCastClient, demoController } = require('../dist');
const { parseFeatures, parseTrack, privateIPv4 } = require('../dist/parsers');

// Fictional device responses. Every fetch is injected; tests never contact LAN.
const host = '192.168.1.50';
const features = () => ({
  system: { func_list: ['wired_lan', 'airplay'], input_list: [{ id: 'deezer', play_info_type: 'netusb' }, { id: 'cd', play_info_type: 'cd' }, { id: 'tuner' }] },
  zone: [{ id: 'main', func_list: ['power', 'volume', 'mute'], input_list: ['deezer', 'cd'], range_step: [{ id: 'volume', min: 0, max: 63, step: 1 }] }],
});
function device(options = {}) {
  const calls = [];
  const status = { power: 'on', input: 'deezer', volume: 12, max_volume: 63, mute: false, ...options.status };
  let playback = 'pause', acknowledged = false, confirmationReads = 0;
  const fetcher = async (value, init) => {
    const url = new URL(String(value));
    const route = url.pathname.replace('/YamahaExtendedControl/v1/', '');
    calls.push({ route, params: Object.fromEntries(url.searchParams), init });
    let result;
    if (route === 'system/getDeviceInfo') result = { model_name: 'Example Yamaha' };
    else if (route === 'system/getFeatures') result = options.features ?? features();
    else if (route === 'main/getStatus') {
      if (acknowledged && ++confirmationReads <= (options.confirmationFailures || 0)) throw new TypeError('Simulated lost status reply');
      result = { ...status };
    }
    else if (route === 'cd/getPlayInfo') {
      result = { device_status: 'ready', playback, track_number: 1, total_tracks: 11, disc_time: 2530, play_time: 13, total_time: 0, ...options.disc };
    }
    else if (route === 'netusb/getPlayInfo') {
      if (options.trackFails) throw new TypeError('Simulated unreachable');
      result = { input: status.input, track: 'Example song', artist: 'Example artist', playback, ...options.track };
    } else {
      if (options.writeFails) throw Object.assign(new Error('Simulated timeout'), { name: 'AbortError' });
      if (!options.ignoreWrite) {
        if (route === 'main/setPower') status.power = url.searchParams.get('power');
        else if (route === 'main/setInput') status.input = url.searchParams.get('input');
        else if (route === 'main/setMute') status.mute = url.searchParams.get('enable') === 'true';
        else if (route === 'main/setVolume') {
          const level = url.searchParams.get('volume');
          status.volume = level === 'up' ? status.volume + 1 : level === 'down' ? status.volume - 1 : Number(level);
        }
        else if (route === 'netusb/setPlayPosition') options.track.play_time = Number(url.searchParams.get('position'));
        else if (route === 'cd/setPlayback') {
          const value = url.searchParams.get('playback');
          if (value === 'track_select') options.disc.track_number = Number(url.searchParams.get('num'));
          if (value === 'play' || value === 'pause') playback = value;
        }
        else if (route === 'netusb/setPlayback') playback = url.searchParams.get('playback');
      }
      acknowledged = true; result = {};
    }
    return new Response(JSON.stringify({ response_code: 0, ...result }));
  };
  return { client: new MusicCastClient(host, fetcher, async () => {}, options.scanDelay), calls };
}
const writes = calls => calls.filter(call => call.route.includes('/set'));

test('only explicitly supported private IPv4 hosts can become clients', () => {
  for (const value of ['127.0.0.1', '8.8.8.8', '192.168.1.50/path', '192.168.01.50', '192.168.1.256', '172.32.1.5', 'device.local']) {
    assert.equal(privateIPv4(value), false);
    assert.throws(() => new MusicCastClient(value));
  }
  for (const value of [host, '10.20.30.40', '172.16.1.2', '172.31.1.2']) assert.equal(privateIPv4(value), true);
});

test('capabilities exclude sources outside the main zone and reject malformed payloads', () => {
  assert.deepEqual(parseFeatures(features()).sources.map(source => source.id), ['deezer', 'cd']);
  assert.throws(() => parseFeatures({ system: {}, zone: [] }), /main zone/);
});

test('artwork must stay on the device and track metadata must match current input', () => {
  const status = { power: 'on', input: 'deezer' };
  const track = { input: 'deezer', track: 'Example', playback: 'pause' };
  for (const url of ['https://external.example/image.jpg', 'http://192.168.1.51/YamahaRemoteControl/AlbumART/a.jpg', '/YamahaRemoteControl/AlbumART/a.jpg?token=example', '/other/a.jpg']) {
    assert.equal(parseTrack({ ...track, albumart_url: url }, status, host).artwork, undefined);
  }
  assert.equal(parseTrack({ ...track, albumart_url: '/YamahaRemoteControl/AlbumART/a.jpg' }, status, host).artwork, `http://${host}/YamahaRemoteControl/AlbumART/a.jpg`);
  assert.equal(parseTrack({ ...track, input: 'usb' }, status, host), undefined);
});

test('source changes disable autoplay and unsupported sources never produce writes', async () => {
  const { client, calls } = device();
  const result = await client.execute({ type: 'input', value: 'cd' });
  assert.equal(result.status.input, 'cd');
  assert.deepEqual(writes(calls)[0].params, { input: 'cd', mode: 'autoplay_disabled' });
  await assert.rejects(client.execute({ type: 'input', value: 'tuner' }), /no longer available/);
  assert.equal(writes(calls).length, 1);
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.credentials, 'omit');
});

test('write timeout is uncertain and never retried; client can be refreshed afterward', async () => {
  const { client, calls } = device({ writeFails: true });
  await assert.rejects(client.execute({ type: 'power', value: 'standby' }), /result is uncertain/);
  assert.equal(writes(calls).length, 1);
  assert.equal((await client.read()).status.power, 'on');
});

test('acknowledgement without observed power change cannot report success', async () => {
  const { client, calls } = device({ ignoreWrite: true });
  await assert.rejects(client.execute({ type: 'power', value: 'standby' }), /did not confirm/);
  assert.equal(writes(calls).length, 1);
});

test('play/pause requires observed playback rather than just an accepted request', async () => {
  const ignored = device({ ignoreWrite: true });
  await assert.rejects(ignored.client.execute({ type: 'playback', value: 'play' }), /did not confirm/);
  assert.equal(writes(ignored.calls).length, 1);
  const working = device();
  assert.equal((await working.client.execute({ type: 'playback', value: 'play' })).track.playback, 'play');
});

test('volume at the device limit produces no writes and standby blocks volume', async () => {
  const maxed = device({ status: { volume: 20, max_volume: 20 } });
  assert.equal((await maxed.client.execute({ type: 'volume', value: 'up' })).status.volume, 20);
  assert.equal(writes(maxed.calls).length, 0);
  const standby = device({ status: { power: 'standby' } });
  await assert.rejects(standby.client.execute({ type: 'volume', value: 'down' }), /unavailable/);
  assert.equal(writes(standby.calls).length, 0);
});

test('overlapping commands are rejected before a second write', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const client = new MusicCastClient(host, async (...args) => {
    await gate;
    const route = new URL(String(args[0])).pathname;
    const result = route.endsWith('getDeviceInfo') ? { model_name: 'Example' } : route.endsWith('getFeatures') ? features() : { power: 'standby', input: 'cd' };
    return new Response(JSON.stringify({ response_code: 0, ...result }));
  });
  const first = client.execute({ type: 'power', value: 'standby' });
  await assert.rejects(client.execute({ type: 'power', value: 'on' }), /current command/);
  release();
  assert.equal((await first).status.power, 'standby');
});

test('missing track info preserves usable device status and marks unavailable metadata', async () => {
  const { client } = device({ trackFails: true });
  const result = await client.read();
  assert.equal(result.status.power, 'on');
  assert.equal(result.trackUnavailable, true);
  assert.equal(result.track, undefined);
});

test('demo instances and returned snapshots cannot change another room', async () => {
  const a = demoController(), b = demoController();
  const snapshot = await a.read();
  snapshot.status.volume = 50;
  assert.equal((await a.read()).status.volume, 12);
  await a.execute({ type: 'power', value: 'standby' });
  assert.equal((await a.read()).track, undefined);
  assert.equal((await b.read()).status.power, 'on');
});


test('demo skips wrap through fictional tracks and clear unsupported-source metadata', async () => {
  const controller = demoController();
  const original = (await controller.read()).track.title;
  await controller.execute({ type: 'playback', value: 'previous' });
  assert.notEqual((await controller.read()).track.title, original);
  await controller.execute({ type: 'playback', value: 'next' });
  assert.equal((await controller.read()).track.title, original);
  await controller.execute({ type: 'input', value: 'cd' });
  assert.equal((await controller.read()).track, undefined);
  await controller.execute({ type: 'input', value: 'server' });
  assert.equal((await controller.read()).track.title, original);
  assert.equal((await controller.read()).track.playback, 'stop');
});


test('an acknowledged volume change survives a lost confirmation read without repeating the write', async () => {
  const { client, calls } = device({ confirmationFailures: 1 });
  const result = await client.execute({ type: 'volume', value: 'up' });
  assert.equal(result.status.volume, 13);
  assert.equal(writes(calls).length, 1);
  assert.equal(calls.filter(call => call.route === 'main/getStatus').length, 4);
});

test('failed confirmation reads stay bounded and require Refresh without repeating the write', async () => {
  const { client, calls } = device({ confirmationFailures: 4 });
  await assert.rejects(client.execute({ type: 'volume', value: 'up' }), /result is uncertain/);
  assert.equal(writes(calls).length, 1);
  assert.equal(calls.filter(call => call.route === 'main/getStatus').length, 6);
});

test('volume and mute confirm status without waiting for optional metadata; background reads still refresh it', async () => {
  const { client, calls } = device();
  const before = await client.read();
  const track = JSON.parse(JSON.stringify(before.track));
  before.track.title = 'Caller changed its copy';
  calls.length = 0;
  const louder = await client.execute({ type: 'volume', value: 'up' });
  assert.equal(louder.status.volume, 13);
  assert.deepEqual(louder.track, track);
  louder.track.title = 'Another caller changed its copy';
  assert.deepEqual(calls.map(call => call.route), ['main/getStatus', 'main/setVolume', 'main/getStatus']);
  calls.length = 0;
  const muted = await client.execute({ type: 'mute', value: true });
  assert.equal(muted.status.mute, true);
  assert.deepEqual(muted.track, track);
  assert.deepEqual(calls.map(call => call.route), ['main/getStatus', 'main/setMute', 'main/getStatus']);
  calls.length = 0;
  await client.read();
  assert.ok(calls.some(call => call.route === 'netusb/getPlayInfo'));
});

test('sound changes cannot reuse metadata from an externally changed input', async () => {
  let input = 'deezer';
  const calls = [];
  const client = new MusicCastClient(host, async value => {
    const route = new URL(String(value)).pathname.split('/').pop(); calls.push(route);
    const data = route === 'getDeviceInfo' ? { model_name: 'Fixture' } : route === 'getFeatures' ? features() : route === 'getStatus' ? { power: 'on', input, volume: 12, mute: true } : route === 'getPlayInfo' ? { input, track: 'Old track', playback: 'pause' } : {};
    return new Response(JSON.stringify({ response_code: 0, ...data }));
  });
  assert.equal((await client.read()).track.title, 'Old track');
  input = 'cd';
  const result = await client.execute({ type: 'mute', value: true });
  assert.equal(result.status.input, 'cd');
  assert.equal(result.track, undefined);
});

test('absolute volume respects the current cap, step and standby before dispatch', async () => {
  const limits = features();
  limits.zone[0].range_step[0] = { id: 'volume', min: 2, max: 62, step: 2 };
  const { client, calls } = device({ features: limits, status: { max_volume: 20 } });
  for (const value of [0, 3, 12.5, 22, NaN]) await assert.rejects(client.execute({ type: 'volume', value }), /range or step/);
  await client.execute({ type: 'volume', value: 12 });
  assert.equal(writes(calls).length, 0);
  assert.equal((await client.execute({ type: 'volume', value: 20 })).status.volume, 20);
  assert.deepEqual(writes(calls).map(c => c.params), [{ volume: '20' }]);
  const asleep = device({ status: { power: 'standby' } });
  await assert.rejects(asleep.client.execute({ type: 'volume', value: 8 }));
  assert.equal(writes(asleep.calls).length, 0);
});

test('demo accepts slider levels and simulates incremental DAB scans and signal loss', async () => {
  const controller = demoController();
  assert.equal((await controller.execute({ type: 'volume', value: 23 })).status.volume, 23);
  await controller.execute({ type: 'input', value: 'tuner' });
  await controller.execute({ type: 'tunerBand', value: 'dab' });
  const scan = value => controller.execute({ type: 'tunerScan', value });
  assert.equal((await scan('start')).tuner.scanProgress, 0);
  assert.equal(controller.advanceDemoScan().tuner.scanProgress, 5);
  assert.equal((await scan('cancel')).tuner.station, 'Harbour Jazz');
  assert.equal(controller.advanceDemoScan().tuner.scanning, false);
  for (const [signal, count] of [['strong', 4], ['weak', 2], ['none', 0]]) {
    controller.setDemoSignal(signal);
    await scan('start');
    for (let progress = 5; progress <= 100; progress += 5) {
      const { tuner } = controller.advanceDemoScan();
      assert.equal(tuner.scanProgress, progress);
      assert.equal(tuner.stationCount, Math.floor(count * progress / 100));
    }
    const { tuner } = controller.advanceDemoScan();
    assert.equal(tuner.scanning, false);
    assert.equal(tuner.ready, count > 0);
    assert.equal(tuner.presets.length, count);
  }
  assert.equal(demoController().signal, 'strong');
  controller.setDemoSignal('strong');
  await controller.execute({ type: 'tunerBand', value: 'fm' });
  const tune = async value => (await controller.execute({ type: 'tunerTune', value })).tuner;
  assert.equal((await tune('up')).station, '');
  assert.equal((await tune('auto_up')).station, 'Orchard FM');
  assert.equal((await tune('auto_down')).frequency, 94500);
  assert.equal((await tune('auto_down')).station, 'Lunar FM');
});

test('demo seeks exactly and keeps time through pause and unrelated writes', async () => {
  let now = 0;
  const room = demoController(() => now);
  assert.equal(room.seek(109).track.elapsed, 109);
  now += 3000;
  assert.equal(room.position(), 109);
  await room.execute({ type: 'playback', value: 'play' });
  now += 5200;
  assert.equal((await room.execute({ type: 'volume', value: 10 })).track.elapsed, 114);
  assert.equal(room.seek(0).track.elapsed, 0);
  now += 2700;
  await room.execute({ type: 'playback', value: 'pause' });
  now += 5000;
  assert.equal(room.position(), 2);
  for (const bad of [Infinity, NaN, -1, 219, 0.1]) assert.throws(() => room.seek(bad), RangeError);
  await room.execute({ type: 'power', value: 'standby' });
  assert.throws(() => room.seek(0), RangeError);
});

function serverDevice(options = {}) {
  const capabilities = features();
  capabilities.system.input_list.push({ id: 'server', play_info_type: 'netusb' });
  capabilities.zone[0].input_list.push('server');
  return device({ features: capabilities, status: { input: 'server' }, track: { play_time: 42, total_time: 218 }, ...options });
}

test('direct Server seek writes whole seconds once and confirms from playback', async () => {
  const { client, calls } = serverDevice();
  const { track } = await client.read();
  const result = await client.execute({ type: 'seek', value: 111, track });
  assert.equal(result.track.elapsed, 111);
  assert.deepEqual(writes(calls).map(({ route, params }) => [route, params]), [['netusb/setPlayPosition', { position: '111' }]]);
});

test('reject unsupported sources, stale tracks and invalid positions before seeking', async () => {
  const { client, calls } = serverDevice();
  const { track } = await client.read();
  for (const value of [-1, 0.1, 219, NaN, Infinity]) await assert.rejects(client.execute({ type: 'seek', value, track }));
  await assert.rejects(client.execute({ type: 'seek', value: 60, track: { ...track, title: 'Old song' } }));
  assert.equal(writes(calls).length, 0);
  const deezer = device({ track: { play_time: 42, total_time: 218 } });
  await assert.rejects(deezer.client.execute({ type: 'seek', value: 60, track }));
  assert.equal(writes(deezer.calls).length, 0);
});

test('ignored and uncertain seeks do not repeat the write', async () => {
  for (const options of [{ ignoreWrite: true }, { writeFails: true }]) {
    const { client, calls } = serverDevice(options);
    const { track } = await client.read();
    await assert.rejects(client.execute({ type: 'seek', value: 111, track }));
    assert.equal(writes(calls).length, 1);
  }
});

test('CD transport uses the advertised CD route and 1-based selection without CD-Text', async () => {
  const disc = {};
  const { client, calls } = device({ status: { input: 'cd' }, disc });
  const { track } = await client.read();
  assert.deepEqual(track.cd, { number: 1, count: 11, seconds: 2530 });
  assert.equal(track.title, 'CD · 1 / 11');
  assert.equal(track.duration, undefined);
  assert.equal(track.elapsed, 13);
  assert.equal((await client.execute({ type: 'cdTrack', value: 11 })).track.cd.number, 11);
  for (const value of ['play', 'previous', 'next', 'pause']) await client.execute({ type: 'playback', value });
  assert.deepEqual(writes(calls)[0].params, { playback: 'track_select', num: '11' });
  assert.ok(calls.every(c => !c.route.startsWith('netusb/')));
  for (const value of [0, 12, 1.5]) await assert.rejects(client.execute({ type: 'cdTrack', value }));
  await assert.rejects(client.execute({ type: 'cdScan', value: 'forward' }));
  disc.disc_time = 1200;
  await assert.rejects(client.execute({ type: 'playback', value: 'next' }));
  assert.equal(writes(calls).length, 5);
});

test('CD scan always releases once, including when the start reply is lost', async () => {
  for (const writeFails of [false, true]) {
    const delays = [];
    const { client, calls } = device({ status: { input: 'cd' }, disc: { playback: 'play' }, writeFails, scanDelay: async ms => delays.push(ms) });
    await client.read();
    const scan = client.execute({ type: 'cdScan', value: 'reverse' });
    if (writeFails) await assert.rejects(scan);
    else await scan;
    assert.deepEqual(delays, writeFails ? [] : [2500]);
    assert.deepEqual(writes(calls).map(c => c.params.playback), ['fast_reverse_start', 'fast_reverse_end']);
  }
});

test('no CD commands on another input, unadvertised CD, invalid media or an open tray', async () => {
  const unsupported = features();
  delete unsupported.system.input_list[1].play_info_type;
  for (const options of [{ status: { input: 'deezer' } }, { features: unsupported }, { disc: { track_number: 12 } }, { disc: { device_status: 'open' } }]) {
    const { client, calls } = device({ status: { input: 'cd' }, ...options });
    assert.equal((await client.read()).track?.cd, undefined);
    await assert.rejects(client.execute({ type: 'cdTrack', value: 1 }));
    assert.equal(writes(calls).length, 0);
  }
});
