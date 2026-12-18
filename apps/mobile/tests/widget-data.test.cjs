const test = require('node:test');
const assert = require('node:assert/strict');
const { playerCard } = require('../src/state/widget-data.ts');

test('widget shares bounded display metadata and only runs a valid playing clock', () => {
  const track = { title: 'X'.repeat(500), artist: 'A', album: 'B', playback: 'play', duration: 120, elapsed: 45, artwork: 'receiver-only' };
  const make = changes => playerCard({ ...track, ...changes }, 'Last track', 'Demo', 60000);
  assert.deepEqual(make({}), { title: 'X'.repeat(120), artist: 'A · B', playing: true, label: 'Last track', status: 'Demo', start: 15000, end: 135000 });
  for (const change of [{ playback: 'pause' }, { elapsed: 120 }, { duration: 0 }, { elapsed: -1 }]) assert.equal(make(change).end, undefined);
});

const { redirectWidget, registerWidget, samePlayback } = require('../src/state/widget-actions.ts');
test('widget accepts a single matching action and ignores arbitrary, stale and repeated links', () => {
  const calls = [];
  const base = 'mosaicast:///listen?widget=';
  const links = { previous: base + 'a', toggle: base + 'b', next: base + 'c' };
  assert.equal(redirectWidget(links.next), '/listen');
  assert.equal(redirectWidget('mosaicast:///listen'), undefined);
  for (const [action, playing, expected] of [['previous', true, 'previous'], ['toggle', true, 'pause'], ['toggle', false, 'play'], ['next', false, 'next']]) {
    const cleanup = registerWidget(links, playing, value => calls.push(value));
    redirectWidget(base + 'next');
    redirectWidget(links[action]);
    redirectWidget(links[action]);
    cleanup();
    assert.deepEqual(calls.splice(0), [expected]);
  }
  registerWidget(links, false, value => calls.push(value))();
  redirectWidget(links.previous);
  assert.deepEqual(calls, []);
});

test('a changed track, source, power or playback invalidates a widget tap', () => {
  const track = { title: 'Sunday', playback: 'play', elapsed: 3 };
  const expected = { status: { input: 'deezer', power: 'on' }, track };
  assert.equal(samePlayback(expected, { ...expected, track: { ...track, elapsed: 7 } }), true);
  for (const change of [{ track: undefined }, { track: { ...track, title: 'Monday' } }, { track: { ...track, playback: 'pause' } },
    { status: { input: 'usb', power: 'on' } }, { status: { input: 'deezer', power: 'standby' } }]) {
    assert.equal(samePlayback(expected, { ...expected, ...change }), false);
  }
});
