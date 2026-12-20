const { test } = require('node:test');
const assert = require('node:assert/strict');
const { matchAlbum } = require('../src/state/cd-catalog.ts');

test('only attach a complete matching sequence and a validated catalog cover', () => {
  const disc = { count: 11, seconds: 2530 };
  const songs = Array.from({ length: 21 }, (_, i) => ({ title: String(i + 1), duration: i ? 230 : 222 }));
  const album = { title: 'Deluxe', artist: 'Band', songs, artwork: 'https://cdn-images.dzcdn.net/images/cover/' + 'a'.repeat(32) + '/500x500.jpg' };
  const result = matchAlbum(album, disc);
  assert.equal(result.artwork, album.artwork);
  assert.equal(result.songs.length, 11);
  assert.equal(result.songs[10].title, '11');
  assert.equal(matchAlbum({ ...album, artwork: 'http://192.168.1.1/' }, disc).artwork, undefined);
  assert.equal(matchAlbum({ ...album, songs: songs.slice(0, 10) }, disc), undefined);
  assert.equal(matchAlbum(album, { ...disc, seconds: 2450 }), undefined);
  assert.equal(matchAlbum({ ...album, songs: [null, ...songs] }, disc), undefined);
});
