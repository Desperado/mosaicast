const { test } = require('node:test');
const assert = require('node:assert/strict');
const { rememberTrack, queuePage } = require('../src/state/recent.ts');

test('observed songs ignore artwork and elapsed updates, distinguish rooms and remain bounded', () => {
  const song = { title: 'Sunday', artist: 'A', album: 'B', artwork: 'volatile', elapsed: 5 };
  const first = rememberTrack([], 'livingRoom', 'usb', song);
  assert.deepEqual(first, [{ room: 'livingRoom', input: 'usb', title: 'Sunday', artist: 'A', album: 'B' }]);
  assert.equal(rememberTrack(first, 'livingRoom', 'usb', { ...song, elapsed: 6 }), first);
  let entries = rememberTrack(first, 'studio', 'usb', song);
  assert.equal(entries.length, 2);
  for (let n = 0; n < 100; n++) entries = rememberTrack(entries, 'studio', 'usb', { ...song, title: String(n) });
  assert.equal(entries.length, 64);
  assert.equal(entries[0].title, '99');
});

test('queue follows current page on open, respects manual navigation and recovers after shrink', async () => {
  const calls = [];
  const read = async start => {
    calls.push(start);
    return { start, total: 97, playingIndex: 43, tracks: Array.from({ length: 8 }, (_, i) => ({ index: start + i })) };
  };
  assert.equal((await queuePage(read)).start, 40);
  assert.equal((await queuePage(read, 8)).start, 8);
  assert.equal((await queuePage(read, 104)).start, 0);
  assert.deepEqual(calls, [0, 40, 8, 104, 0]);
  assert.equal(await queuePage(async () => undefined), undefined);
});
