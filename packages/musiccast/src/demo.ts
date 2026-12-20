import type { Command, Controller, Snapshot } from './types';
import { demoBrowsing } from './demo-browsing';

import { DemoRadio, type DemoSignal } from './demo-radio';

export function demoController(now = Date.now): Controller & {
  position(): number;
  finishTrack(): Snapshot;
  seek(seconds: number): Snapshot;
  readonly signal: DemoSignal;
  setDemoSignal(signal: DemoSignal): Snapshot;
  advanceDemoScan(): Snapshot;
} {
  const tracks = [
    { title: 'A slower kind of Sunday', artist: 'The Quiet Hours', album: 'Low tide hours', duration: 218 },
    { title: 'Light through the window', artist: 'Marrow Coast', album: 'Low tide hours', duration: 246 },
    { title: 'The blue hour', artist: 'The Quiet Hours', album: 'Evening shapes', duration: 193 },
  ];
  let trackIndex = 0;
  let repeat = 'off', shuffle = 'off';
  const favorites = new Set<string>(), playlist = new Set<string>();
  const radio = new DemoRadio();
  let state: Snapshot = {
    model: 'Example listening room', trackUnavailable: false,
    features: {
      controls: ['power', 'volume', 'mute'], connectivity: ['Ethernet', 'Wi-Fi', 'AirPlay', 'Network standby'],
      tuner: { bands: ['fm', 'dab'], initialScan: true, fmRange: { min: 87500, max: 108000, step: 50 }, presets: { type: 'separate', num: 40 } },
      volumeRange: { min: 0, max: 63, step: 1 },
      sources: [
        { id: 'deezer', name: 'Deezer', networkPlayer: true }, { id: 'server', name: 'PC / NAS', networkPlayer: true },
        { id: 'usb', name: 'USB', networkPlayer: true }, { id: 'airplay', name: 'AirPlay', networkPlayer: true },
        { id: 'net_radio', name: 'Internet radio', networkPlayer: true },
        { id: 'cd', name: 'CD', networkPlayer: false }, { id: 'tuner', name: 'FM / DAB', networkPlayer: false, tuner: true },
      ],
    },
    status: { power: 'on', input: 'deezer', volume: 12, maxVolume: 63, mute: false },
    track: { ...tracks[trackIndex], playback: 'pause', elapsed: 42 },
  };
  let started = now();
  function position() {
    const track = state.track;
    const delta = track?.playback === 'play' ? Math.max(0, Math.floor((now() - started) / 1000)) : 0;
    return Math.min(track?.duration ?? Infinity, (track?.elapsed ?? 0) + delta);
  }
  function move(direction: number) {
    const step = shuffle === 'on' ? 1 + Math.floor(Math.random() * (tracks.length - 1)) : 1;
    trackIndex = (trackIndex + tracks.length + direction * step) % tracks.length;
    state.track = { ...tracks[trackIndex], playback: 'play', elapsed: 0 };
    started = now();
  }
  const copy = () => JSON.parse(JSON.stringify({ ...state, track: state.track && { ...state.track, elapsed: position(), repeat, shuffle,
    quality: 'FLAC · 928 kbps · 44.1 kHz',
    canFavorite: state.status.input === 'deezer' && !favorites.has(state.track.title),
    canPlaylist: state.status.input === 'deezer' && !playlist.has(state.track.title) }, tuner: state.status.power === 'on' && state.status.input === 'tuner' ? radio.snapshot() : undefined })) as Snapshot;
  return {
    mode: 'demo',
    position,
    finishTrack() {
      const track = state.track;
      if (track?.playback === 'play' && track.duration && position() >= track.duration) {
        if (repeat === 'one') {
          track.elapsed = 0;
          started = now();
        } else if (repeat === 'off' && trackIndex === tracks.length - 1) {
          track.playback = 'stop';
          track.elapsed = 0;
        } else move(1);
      }
      return copy();
    },
    seek(seconds) {
      const track = state.track;
      if (!track?.duration || !Number.isInteger(seconds) || seconds < 0 || seconds > track.duration) throw new RangeError('Invalid demo position');
      track.elapsed = seconds;
      started = now();
      return copy();
    },
    get signal() { return radio.signal; },
    setDemoSignal(signal) { radio.setSignal(signal); return copy(); },
    advanceDemoScan() { radio.advance(); return copy(); },
    async playQueue(start = 0) {
      if (!state.track) throw new Error('Queue unavailable');
      const current = state.track;
      return { start, total: tracks.length, playingIndex: trackIndex,
        tracks: tracks.map((entry, index) => {
          const { title, artist, album } = index === trackIndex ? current : entry;
          return { index, title, artist, album };
        }).slice(start) };
    },
    ...demoBrowsing(copy, (input, title) => {
      started = now();
      state = { ...state, status: { ...state.status, input }, track: { duration: tracks[trackIndex].duration, title, artist: 'The Quiet Hours', album: 'Low tide hours', playback: 'play', elapsed: 0 } };
      return copy();
    }),
    async read() { return copy(); },
    async execute(command: Command) {
      if (command.type === 'bluetoothOutput' || command.type === 'bluetoothScan' || command.type === 'bluetoothConnect' || command.type === 'bluetoothDisconnect') throw new Error('Bluetooth output is not simulated in demo mode.');
      const status = { ...state.status };
      switch (command.type) {
        case 'power': status.power = command.value; break;
        case 'input':
          if (!state.features.sources.some(source => source.id === command.value)) throw new Error('Unknown example source.');
          status.input = command.value; break;
        case 'volume': {
          const value = command.value;
          if (status.power !== 'on' || (typeof value === 'number' && (!Number.isInteger(value) || value < 0 || value > 63))) throw new Error('Invalid demo volume.');
          status.volume = typeof value === 'number' ? value : Math.max(0, Math.min(63, status.volume! + (value === 'up' ? 1 : -1)));
          break;
        }
        case 'mute': status.mute = command.value; break;
        case 'tunerBand': case 'tunerTune': case 'tunerScan': case 'tunerService': case 'tunerPreset':
          radio.execute(command);
          break;
        case 'music':
          if (!state.track) throw Error('No track.');
          if (command.value === 'shuffle') shuffle = shuffle === 'off' ? 'on' : 'off';
          else if (command.value === 'repeat') repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
          else (command.value === 'favorite' ? favorites : playlist).add(state.track.title);
          break;
        case 'queueTrack':
          if (!state.track || !tracks[command.value] || status.input !== command.input) throw Error('Unknown track.');
          trackIndex = command.value;
          started = now();
          state.track = { ...tracks[trackIndex], elapsed: 0, playback: 'play' };
          break;
        case 'playback':
          if (state.track) state.track.elapsed = position();
          started = now();
          if (command.value === 'previous' || command.value === 'next') {
            move(command.value === 'next' ? 1 : -1);
          }
          if (state.track) state.track = { ...state.track, playback: command.value === 'pause' ? 'pause' : 'play' };
          break;
      }
      const supported = status.power === 'on' && state.features.sources.some(source => source.id === status.input && source.networkPlayer);
      state = { ...state, status, track: supported ? state.track || { ...tracks[trackIndex], playback: 'stop', elapsed: 0 } : undefined };
      return copy();
    },
  };
}
