const { test } = require('node:test');
const assert = require('node:assert/strict');
const { timedLines, lookup } = require('../src/state/lyrics.ts');

test('lyrics handle repeated, fractional and out-of-order timestamps', () => {
  assert.deepEqual(timedLines('[ti:Song]\n[00:04.25][00:10.050]Again\n[00:01]Start\n[00:99]Invalid'), [
    { at: 1, text: 'Start' }, { at: 4.25, text: 'Again' }, { at: 10.05, text: 'Again' },
  ]);
});

test('lyrics reject different recordings and allow a plain text fallback', async t => {
  const track = { title: 'Sunday', artist: 'Band', album: 'Home', duration: 200 };
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    trackName: 'Sunday', artistName: 'Band', albumName: 'Home', duration: 200, plainLyrics: 'Start',
  })));
  assert.equal(await lookup(track), 'Start');
  assert.equal(await lookup({ ...track, duration: 210 }), '');
  assert.equal(await lookup({ ...track, album: 'Live' }), '');
});
