const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MusicCastClient, CommandRejectedError, demoController } = require('../dist');

function receiver() {
  const writes = [];
  const info = { input: 'deezer', playback: 'play', track: 'First', shuffle: 'off', repeat: 'one',
    attribute: 128 + 256 + 8192 + 2 ** 27, audio_format: 'FLAC', bit_rate: 920, sampling_fs: 44100 };
  const tracks = ['First', 'Second', 'Third'];
  const list = tracks.slice();
  const client = new MusicCastClient('192.168.1.20', async value => {
    const url = new URL(value), route = url.pathname.split('/').at(-1);
    const data = {
      getFeatures: { system: { input_list: [{ id: 'deezer', play_info_type: 'netusb' }] }, zone: [{ id: 'main', input_list: ['deezer'] }] },
      getStatus: { input: 'deezer', power: 'on' }, getPlayInfo: info,
      getPlayQueue: { max_line: 3, playing_index: 0, track_info: tracks.map(track => ({ track })) },
      getListInfo: { menu_layer: 1, index: 0, max_line: 3, menu_name: 'Album', list_info: list.map(text => ({ text, attribute: 4 })) },
    };
    if (!route.startsWith('get')) {
      writes.push(route + url.search);
      if (route === 'toggleShuffle') info.shuffle = 'on';
      if (route === 'toggleRepeat') info.repeat = 'all';
      if (route === 'setListControl') info.track = list[Number(url.searchParams.get('index'))];
      if (info.lost) throw Error('Lost');
    }
    return new Response(JSON.stringify({ response_code: 0, ...data[route] }));
  }, async () => {});
  return { client, writes, info, list };
}

test('modes confirm and Deezer commands require a fresh capability and song match', async () => {
  const { client, writes, info } = receiver();
  const { track } = await client.read();
  assert.equal(track.quality, 'FLAC · 920 kbps · 44.1 kHz');
  const run = value => client.execute({ type: 'music', track, value });
  assert.equal((await run('shuffle')).track.shuffle, 'on');
  assert.equal((await run('repeat')).track.repeat, 'all');
  await run('favorite');
  await run('playlist');
  info.track = 'Changed';
  await assert.rejects(run('favorite'), CommandRejectedError);
  info.attribute = 0;
  info.track = 'First';
  await assert.rejects(run('playlist'), CommandRejectedError);
  assert.equal((await client.read()).track.shuffle, undefined);
  assert.deepEqual(writes, ['toggleShuffle', 'toggleRepeat', 'managePlay?type=add_bookmark&timeout=8000', 'managePlay?type=add_to_playlist&timeout=8000']);
});

test('lost response never repeats a playlist addition', async () => {
  const { client, info, writes } = receiver();
  info.lost = true;
  await assert.rejects(client.execute({ type: 'music', track: (await client.read()).track, value: 'playlist' }), /uncertain/);
  assert.equal(writes.length, 1);
});

test('queue jumps only within matching playable pages', async () => {
  const { client, list, writes } = receiver();
  const command = { type: 'queueTrack', input: 'deezer', page: await client.playQueue(), value: 2 };
  list[0] = 'Other';
  await assert.rejects(client.execute(command), CommandRejectedError);
  assert.equal(writes.length, 0);
  list[0] = 'First';
  assert.equal((await client.execute(command)).track.title, 'Third');
  assert.deepEqual(writes, ['setListControl?list_id=main&type=play&index=2&zone=main']);
});

test('demo selects a nonadjacent item and keeps modes locally', async () => {
  const demo = demoController();
  const page = await demo.playQueue();
  await demo.execute({ type: 'music', value: 'repeat', track: (await demo.read()).track });
  const result = await demo.execute({ type: 'queueTrack', page, input: 'deezer', value: 2 });
  assert.equal(result.track.title, page.tracks[2].title);
  assert.equal(result.track.repeat, 'all');
  assert.equal(result.track.playback, 'play');
});

test('demo repeat-one restarts the same recording and repeat-all wraps the queue', async () => {
  let now = 0;
  const demo = demoController(() => now);
  const page = await demo.playQueue();
  const { track } = await demo.execute({ type: 'queueTrack', value: 2, input: 'deezer', page });
  await demo.execute({ type: 'music', value: 'repeat', track });
  now += track.duration * 1000;
  const first = demo.finishTrack().track;
  assert.equal(first.title, page.tracks[0].title);
  await demo.execute({ type: 'music', value: 'repeat', track: first });
  now += first.duration * 1000;
  const replay = demo.finishTrack().track;
  assert.equal(replay.title, first.title);
  assert.equal(replay.elapsed, 0);
});
