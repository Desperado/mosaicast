const { test } = require('node:test');
const assert = require('node:assert/strict');
// Use the compiled shared package as in the other native Node tests.
require('node:module').registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === '@mosaicast/musiccast' ? require.resolve('../../../packages/musiccast/dist/index.js') : specifier, context);
  },
});
const { defaults, rememberReceivers, parsePreferences, resolveLanguage, resolveAppearance, preferenceWriter, bluetoothDeviceKey, updateHiddenBluetoothDevices } = require('../src/state/preferences.ts');

test('saved preferences restore only known fields and reject corrupt or unknown versions', () => {
  assert.deepEqual(parsePreferences(null), defaults);
  const stored = { ...defaults, language: 'uk', appearance: 'dark', demoStarted: true, address: '192.168.1.40' };
  assert.deepEqual(parsePreferences(JSON.stringify(stored)), stored);
  assert.throws(() => parsePreferences('{broken'));
  assert.throws(() => parsePreferences('null'));
  assert.throws(() => parsePreferences('{"version":2}'));
  const sanitized = parsePreferences(JSON.stringify({ version: 1, language: 'de', appearance: false, demoStarted: 'true', address: 123, unknown: 'ignored' }));
  assert.deepEqual(sanitized, defaults);
});

test('system preferences follow OS values without overriding explicit choices', () => {
  assert.equal(resolveLanguage('system', 'uk-UA'), 'uk');
  assert.equal(resolveLanguage('system', 'de'), 'en');
  assert.equal(resolveLanguage('system', null), 'en');
  assert.equal(resolveLanguage('en', 'uk'), 'en');
  assert.equal(resolveAppearance('system', 'dark'), 'dark');
  assert.equal(resolveAppearance('system', null), 'light');
  assert.equal(resolveAppearance('dark', 'light'), 'dark');
});

test('a saved draft address never opts an old demo installation into live control', () => {
  const old = { version: 1, demoStarted: true, address: '192.168.1.40' };
  assert.equal(parsePreferences(JSON.stringify(old)).mode, 'demo');
  assert.equal(parsePreferences(JSON.stringify({ ...old, mode: 'device' })).mode, 'device');
  assert.equal(parsePreferences(JSON.stringify(old)).connection, 'direct');
  assert.equal(parsePreferences(JSON.stringify({ ...old, mode: 'device', connection: 'companion' })).connection, 'companion');
  assert.equal(parsePreferences(JSON.stringify({ ...old, connection: 'unknown' })).connection, 'direct');
});

test('rapid changes persist in order even when an earlier write fails', async () => {
  const calls = [];
  let release;
  const first = new Promise(resolve => { release = resolve; });
  const write = preferenceWriter(async value => {
    const saved = JSON.parse(value);
    calls.push(saved.language);
    if (saved.language === 'en') { await first; throw new Error('Storage unavailable'); }
  });
  const a = write({ ...defaults, language: 'en' });
  const rejected = assert.rejects(a, /Storage unavailable/);
  const b = write({ ...defaults, language: 'uk' });
  await Promise.resolve();
  assert.deepEqual(calls, ['en']);
  release();
  await rejected;
  await b;
  assert.deepEqual(calls, ['en', 'uk']);
});

test('removed headphones stay removed after reload and can be restored for one Yamaha only', () => {
  const first = '192.168.1.40', other = '192.168.1.41';
  const address = 'aabbccddeeff';
  let hidden = updateHiddenBluetoothDevices([], first, address);
  hidden = updateHiddenBluetoothDevices(hidden, other, address);
  hidden = updateHiddenBluetoothDevices(hidden, first, address.toUpperCase());
  assert.equal(hidden.length, 2);
  const restored = parsePreferences(JSON.stringify({ ...defaults, hiddenBluetoothDevices: hidden }));
  assert.ok(restored.hiddenBluetoothDevices.includes(bluetoothDeviceKey(first, address)));
  assert.deepEqual(updateHiddenBluetoothDevices(restored.hiddenBluetoothDevices, first), [bluetoothDeviceKey(other, address)]);
  assert.deepEqual(parsePreferences('{"version":1,"mode":"device","address":"192.168.1.40"}'), { ...defaults, mode: 'device', address: first, receivers: [{ host: first, model: 'Yamaha' }] });
});

test('removed headphone records reject malformed values and stay bounded', () => {
  const valid = '192.168.1.40/AABBCCDDEEFF';
  const preferences = parsePreferences(JSON.stringify({ ...defaults, hiddenBluetoothDevices: [null, {}, '../bad', '192.168.1.40/invalid', valid.toLowerCase(), valid] }));
  assert.deepEqual(preferences.hiddenBluetoothDevices, [valid]);
  const many = Array.from({ length: 600 }, (_, index) => bluetoothDeviceKey('192.168.1.40', index.toString(16).padStart(12, '0')));
  assert.equal(parsePreferences(JSON.stringify({ ...defaults, hiddenBluetoothDevices: many })).hiddenBluetoothDevices.length, 512);
  assert.equal(updateHiddenBluetoothDevices(many, '192.168.1.41', '001122334455').length, 512);
});

test('saved receivers survive restart, deduplicate by IP and do not opt demo users in', () => {
  const a = { host: '192.168.1.40', model: 'CD-NT670D' };
  const b = { host: '192.168.1.41', model: 'RX-V4A' };
  const receivers = rememberReceivers([a, b], [{ ...b, model: 'RX-A2A', extra: true }]);
  assert.deepEqual(receivers, [{ host: b.host, model: 'RX-A2A' }, a]);
  const dirty = [null, {}, { host: '8.8.8.8' }, { host: 'localhost' }, { host: '192.168.1.255' }, ...receivers, b];
  const saved = parsePreferences(JSON.stringify({ version: 1, address: a.host, receivers: dirty }));
  assert.deepEqual(saved.receivers, receivers);
  assert.equal(saved.mode, 'demo');
  assert.deepEqual(parsePreferences(JSON.stringify({ version: 1, address: a.host })).receivers, []);
  assert.deepEqual(parsePreferences(JSON.stringify({ version: 1, address: a.host, mode: 'device', connection: 'companion' })).receivers, []);
  assert.deepEqual(parsePreferences(JSON.stringify({ ...saved, receivers: [] })).receivers, []);
  const many = rememberReceivers([], Array.from({ length: 60 }, (_, i) => ({ host: '10.0.0.' + (i + 1), model: 'X'.repeat(100) })));
  assert.equal(many.length, 32);
  assert.equal(many[0].model.length, 80);
});

test('player widget starts enabled on new and upgraded installs and remembers opt-out', () => {
  assert.equal(parsePreferences(null).playerWidget, true);
  assert.equal(parsePreferences('{"version":1}').playerWidget, true);
  assert.equal(parsePreferences('{"version":1,"playerWidget":false}').playerWidget, false);
});

test('recent inputs are bounded and restricted to valid rooms and IDs', () => {
  const recentSources = [{ room: 'studio', inputs: ['usb', 'usb', 3, '', 'server', 'deezer', 'cd', 'airplay'] },
    { room: 'not a receiver', inputs: ['cd'] }, null];
  assert.deepEqual(parsePreferences(JSON.stringify({ version: 1, recentSources })).recentSources,
    [{ room: 'studio', inputs: ['usb', 'server', 'deezer', 'cd'] }]);
});

test('history restores only bounded display fields, timestamps and valid rooms', () => {
  const song = { at: 123, room: 'livingRoom', title: 'Sunday', album: 'Home', artist: 'Band', input: 'usb' };
  const load = listens => parsePreferences(JSON.stringify({ version: 1, listens })).listens;
  assert.deepEqual(load([{ ...song, artwork: 'omit' }, { ...song, at: -1 }, { ...song, room: 'other' }]), [song]);
  assert.equal(load(Array(250).fill(song)).length, 200);
});
