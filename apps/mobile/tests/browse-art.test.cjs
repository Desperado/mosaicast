const test = require('node:test');
const assert = require('node:assert/strict');
const { browseArt } = require('../src/state/browse-art.ts');

test('only a matching album on the active source gets the receiver cover across pages', () => {
  const page = { input: 'server', title: 'Добряк', items: [{ playable: true }] };
  const snapshot = { status: { input: 'server', power: 'on' }, track: { album: ' ДОБРЯК ', artwork: 'cover' } };
  assert.equal(browseArt(page, snapshot), 'cover');
  assert.equal(browseArt({ ...page, index: 8 }, snapshot), 'cover');
  for (const change of [{ input: 'usb' }, { title: 'Other' }, { items: [] }, { items: [{ playable: true, selectable: true }] }]) {
    assert.equal(browseArt({ ...page, ...change }, snapshot), undefined);
  }
  assert.equal(browseArt(page), undefined);
});
