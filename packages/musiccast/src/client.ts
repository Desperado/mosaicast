import { parsePresets, parseTuner } from './tuner';
import { CommandRejectedError } from './command-error';
import { parsePlayQueue, validQueueIndex } from './play-queue';
import { parseBluetoothInfo, parseBluetoothList, parseCD, parseFeatures, parseStatus, parseTrack, privateIPv4, record } from './parsers';
import { BrowseError, canBrowseSource, parseBrowsePage, sameBrowsePage, validBrowseAction, validBrowseIndex } from './browsing';
import type { BluetoothCommand, BluetoothState, BrowseAction, BrowsePage, BrowseResult, Command, Controller, Features, Snapshot, Status } from './types';

type Fetch = typeof globalThis.fetch;
type Write = (route: string, params: Record<string, string>, timeout?: number) => Promise<unknown>;
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export class MusicCastClient implements Controller {
  readonly mode = 'device' as const;
  private features?: Features;
  private model = 'Yamaha';
  private operating = false;
  private page?: BrowsePage;
  private revision = 0;
  private lastSnapshot?: Snapshot;

  constructor(readonly host: string, private readonly fetcher: Fetch = (url, options) => globalThis.fetch(url, options), private readonly delay = wait, private readonly scanDelay = delay) {
    if (!privateIPv4(host)) throw new Error('Enter a private IPv4 address, such as 192.168.1.50.');
  }

  private async request(route: string, params: Record<string, string> = {}, options: { timeout?: number; body?: Record<string, unknown> } = {}): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeout ?? 5000);
    try {
      const query = new URLSearchParams(params).toString();
      const response = await this.fetcher(`http://${this.host}/YamahaExtendedControl/v1/${route}${query ? `?${query}` : ''}`, {
        signal: controller.signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
        ...(options.body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options.body) } : {}),
      });
      if (!response.ok) throw new Error('The Yamaha could not complete this request.');
      const data = record(await response.json());
      if (data.response_code !== 0) {
        if (route === 'netusb/getListInfo') throw new BrowseError('browseUnavailable');
        throw new Error(`MusicCast reported error ${typeof data.response_code === 'number' ? data.response_code : 'unknown'}.`);
      }
      return data;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw new Error('The Yamaha timed out. Check Wi-Fi and Network Standby.');
      if (error instanceof TypeError) throw new Error('The Yamaha could not be reached. Check its address, Wi-Fi and local-network permission.');
      throw error;
    } finally { clearTimeout(timer); }
  }

  private async capabilities(): Promise<Features> {
    this.features = parseFeatures(await this.request('system/getFeatures'));
    return this.features;
  }

  private async operation<T>(run: () => Promise<T>): Promise<T> {
    if (this.operating) throw new Error('Wait for the current command or read to finish.');
    this.operating = true;
    try { return await run(); }
    finally { this.operating = false; }
  }

  read(scope?: 'playback'): Promise<Snapshot> { return this.operation(() => this.readSnapshot(scope)); }

  playQueue(index = 0) {
    return this.operation(async () => {
      if (!validQueueIndex(index)) throw new Error('Invalid playlist index.');
      const features = this.features || await this.capabilities();
      const status = parseStatus(await this.request('main/getStatus'));
      if (status.power !== 'on' || !features.sources.some(source => source.id === status.input && source.networkPlayer)) throw new Error('Playlist unavailable for this input.');
      return parsePlayQueue(await this.request('netusb/getPlayQueue', { index: String(index) }), index);
    });
  }

  private async readSnapshot(scope?: 'playback'): Promise<Snapshot> {
    if (!this.features) {
      const device = await this.request('system/getDeviceInfo');
      this.model = typeof device.model_name === 'string' ? device.model_name.slice(0, 80) : 'Yamaha';
      await this.capabilities();
    }
    const status = parseStatus(await this.request('main/getStatus'));
    // Avoid reloading the headphone list on every volume change or playback tick.
    const bluetooth = scope === 'playback' && status.power === 'on' ? this.lastSnapshot?.bluetooth : undefined;
    return this.snapshot(status, bluetooth);
  }

  private async readBluetooth(): Promise<BluetoothState> {
    const bluetooth = parseBluetoothInfo(await this.request('system/getBluetoothInfo'));
    return bluetooth.enabled ? { ...bluetooth, ...parseBluetoothList(await this.request('system/getBluetoothDeviceList')) } : bluetooth;
  }

  private async snapshot(status: Status, bluetooth?: BluetoothState): Promise<Snapshot> {
    const features = this.features!;
    let track: Snapshot['track'], trackUnavailable = false;
    const source = features.sources.find(item => item.id === status.input);
    if (status.power === 'on' && (source?.networkPlayer || source?.cd)) {
      try {
        track = source.cd ? parseCD(await this.request('cd/getPlayInfo'))
          : parseTrack(await this.request('netusb/getPlayInfo'), status, this.host);
      }
      catch { trackUnavailable = true; }
    }
    let tuner: Snapshot['tuner'];
    if (status.power === 'on' && features.tuner && features.sources.some(source => source.id === status.input && source.tuner)) {
      try { tuner = parseTuner(await this.request('tuner/getPlayInfo'), features.tuner); }
      catch { /* Status and volume remain usable when tuner metadata is unavailable. */ }
      if (tuner && features.tuner.presets) {
        try { tuner.presets = parsePresets(await this.request('tuner/getPresetInfo', { band: features.tuner.presets.type === 'common' ? 'common' : tuner.band }), features.tuner); }
        catch { /* Keep tuning available; unavailable presets are not offered. */ }
      }
    }
    if (features.bluetoothOutput && status.power === 'on' && !bluetooth) {
      try { bluetooth = await this.readBluetooth(); }
      catch { /* Optional Bluetooth failures must not disable the main player. */ }
    }
    const snapshot = { model: this.model, features, status, track, trackUnavailable, tuner, bluetooth };
    this.lastSnapshot = JSON.parse(JSON.stringify(snapshot));
    return snapshot;
  }

  private soundSnapshot(status: Status): Promise<Snapshot> {
    // Volume/mute are confirmed by getStatus. Optional metadata must not hold
    // these controls busy; the next normal read refreshes it on both screens.
    const previous = this.lastSnapshot;
    if (previous && previous.status.input === status.input && previous.status.power === status.power) {
      return Promise.resolve({ ...JSON.parse(JSON.stringify(previous)), status });
    }
    return this.snapshot(status);
  }

  execute(command: Command): Promise<Snapshot> {
    return this.operation(async () => {
      let dispatched = false;
      const write: Write = (route, params, timeout) => { dispatched = true; return this.request(route, params, timeout ? { timeout } : {}); };
      try { return await this.performCommand(command, write); }
      catch (error) { if (!dispatched) throw new CommandRejectedError(error instanceof Error ? error.message : undefined); throw error; }
    });
  }

  private async performCommand(command: Command, write: Write): Promise<Snapshot> {
    if (!this.features) await this.readSnapshot();
    if (command.type === 'tunerBand' || command.type === 'tunerTune' || command.type === 'tunerService' || command.type === 'tunerPreset' || command.type === 'tunerScan') return this.performTunerCommand(command, write);
    if (command.type === 'bluetoothOutput' || command.type === 'bluetoothScan' || command.type === 'bluetoothConnect' || command.type === 'bluetoothDisconnect') return this.performBluetoothCommand(command, write);
    const features = command.type === 'input' ? await this.capabilities() : this.features!;
    const status = parseStatus(await this.request('main/getStatus'));
    let route: string, params: Record<string, string>, confirms: ((value: Status) => boolean) | undefined;
    if (command.type === 'queueTrack') {
      const { page, input, value } = command;
      if (status.power !== 'on' || status.input !== input || !validBrowseIndex(page.start) ||
          !features.sources.some(source => source.id === input && canBrowseSource(source))) throw Error('Queue unavailable.');
      const current = parsePlayQueue(await this.request('netusb/getPlayQueue', { index: String(page.start) }), page.start);
      const target = current.tracks.find(item => item.index === value);
      if (!target || target.title === 'Untitled track' || JSON.stringify(current) !== JSON.stringify(page)) throw Error('Queue changed.');
      // Queue indices are not browse indices. Only play a verified matching list.
      const list = await this.list(input, page.start);
      if (list.total !== current.total || list.items.length !== current.tracks.length ||
          !list.items.every((item, i) => item.text === current.tracks[i].title && item.playable) ||
          list.items.filter(item => item.text === target.title).length !== 1) throw Error('Queue and playable list differ.');
      const latest = parseStatus(await this.request('main/getStatus'));
      if (latest.input !== input || latest.power !== 'on') throw Error('Source changed.');
      route = 'netusb/setListControl';
      params = { list_id: 'main', type: 'play', index: String(value), zone: 'main' };
      confirms = updated => updated.input === input && updated.power === 'on';
    } else if (command.type === 'music') {
      const source = features.sources.find(item => item.id === status.input);
      const { track, value } = command;
      if (status.power !== 'on' || status.input !== this.lastSnapshot?.status.input ||
          (!source?.networkPlayer && !source?.cd)) throw Error('Playback changed.');
      const current = source.cd ? parseCD(await this.request('cd/getPlayInfo'))
        : parseTrack(await this.request('netusb/getPlayInfo'), status, this.host);
      if (!current || (current.cd ? JSON.stringify(current.cd) !== JSON.stringify(track.cd)
          : current.title !== track.title || current.album !== track.album || current.artist !== track.artist)) throw Error('Track changed.');
      if (value === 'repeat' || value === 'shuffle') {
        if (!current[value] || current[value] !== track[value]) throw Error('Mode unavailable.');
        route = (source.cd ? 'cd/' : 'netusb/') + (value === 'repeat' ? 'toggleRepeat' : 'toggleShuffle');
        params = {};
      } else {
        if (status.input !== 'deezer' || !(value === 'favorite' ? current.canFavorite : current.canPlaylist)) throw Error('Action unavailable.');
        route = 'netusb/managePlay';
        params = { type: value === 'favorite' ? 'add_bookmark' : 'add_to_playlist', timeout: '8000' };
      }
      confirms = updated => updated.input === status.input && updated.power === 'on';
    } else if (command.type === 'seek') {
      // Yamaha Extended Control §7.4 limits absolute positioning to Server.
      if (status.power !== 'on' || status.input !== 'server' || !features.sources.some(s => s.id === 'server' && s.networkPlayer)) {
        throw new Error('Seeking requires Server playback.');
      }
      const current = parseTrack(await this.request('netusb/getPlayInfo'), status, this.host);
      const expected = command.track;
      if (!current || current.playback === 'stop' || current.playback !== expected.playback ||
          current.title !== expected.title || current.artist !== expected.artist || current.album !== expected.album ||
          !current.duration || current.duration !== expected.duration || current.elapsed === undefined ||
          !Number.isSafeInteger(command.value) || command.value < 0 || command.value > current.duration) {
        throw new Error('Invalid position or track changed.');
      }
      route = 'netusb/setPlayPosition'; params = { position: String(command.value) };
    } else if (command.type === 'playback' || command.type === 'cdScan' || command.type === 'cdTrack') {
      const source = features.sources.find(item => item.id === status.input);
      if (status.power !== 'on' || status.input !== this.lastSnapshot?.status.input) throw new Error('Playback input changed.');
      if (source?.cd) {
        const current = parseCD(await this.request('cd/getPlayInfo'));
        const disc = this.lastSnapshot.track?.cd;
        if (!disc || !current?.cd || current.cd.seconds !== disc.seconds || current.cd.count !== disc.count ||
            current.cd.number !== disc.number) throw new Error('Disc or track changed.');
        route = 'cd/setPlayback';
        if (command.type === 'cdScan') {
          if (current.playback !== 'play' || !['forward', 'reverse'].includes(command.value)) throw new Error('CD is not playing.');
          // End is a distinct release command, even when the start reply is lost.
          try {
            await write(route, { playback: `fast_${command.value}_start` }, 1500);
            await this.scanDelay(2500);
          } finally {
            await write(route, { playback: `fast_${command.value}_end` });
          }
          await this.delay(500);
          const result = await this.readSnapshot('playback');
          if (!result.track?.cd) throw new Error('Check CD playback.');
          return result;
        }
        if (command.type === 'cdTrack') {
          if (!Number.isInteger(command.value) || command.value < 1 || command.value > disc.count) throw new Error('Invalid CD track.');
          params = { playback: 'track_select', num: String(command.value) };
        } else params = { playback: command.value };
      } else {
        if (!source?.networkPlayer || command.type !== 'playback') throw new Error('Playback unavailable.');
        route = 'netusb/setPlayback'; params = { playback: command.value };
      }
      confirms = updated => updated.input === status.input && updated.power === 'on';
    } else {
      const capability = command.type === 'input' ? 'input' : command.type;
      if (capability !== 'input' && !features.controls.includes(capability)) throw new Error('This Yamaha does not support that control.');
      switch (command.type) {
        case 'power':
          if (status.power === command.value) return this.snapshot(status);
          route = 'main/setPower'; params = { power: command.value }; confirms = value => value.power === command.value;
          break;
        case 'input':
          if (!features.sources.some(source => source.id === command.value)) throw new Error('This source is no longer available.');
          if (status.input === command.value) return this.snapshot(status);
          route = 'main/setInput'; params = { input: command.value, mode: 'autoplay_disabled' }; confirms = value => value.input === command.value;
          break;
        case 'mute':
          if (typeof status.mute !== 'boolean') throw new Error('Mute state is unavailable. Refresh before trying again.');
          if (status.mute === command.value) return this.soundSnapshot(status);
          route = 'main/setMute'; params = { enable: String(command.value) }; confirms = value => value.mute === command.value;
          break;
        case 'volume': {
          const range = features.volumeRange;
          if (status.power !== 'on' || status.volume === undefined || !range) throw new Error('Volume controls are unavailable for this state.');
          const max = Math.min(range.max, status.maxVolume ?? range.max);
          const value = command.value;
          if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0 || value < range.min ||
              value > max || !Number.isInteger((value - range.min) / range.step))) {
            throw new Error('Volume is outside the available range or step.');
          }
          const target = typeof value === 'number' ? value : Math.max(range.min, Math.min(max, status.volume + (value === 'up' ? range.step : -range.step)));
          if (target === status.volume) return this.soundSnapshot(status);
          route = 'main/setVolume'; params = { volume: String(value) }; confirms = value => value.volume === target;
          break;
        }
      }
    }
    // Send each write once: a timeout can mean it reached the device already.
    try {
      await write(route, params, route === 'netusb/managePlay' ? 10000 : undefined);
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) await this.delay(200 * attempt);
        let updated: Status;
        try { updated = parseStatus(await this.request('main/getStatus')); }
        catch (error) {
          // Only retry confirmation reads after an acknowledged write. The
          // write above is sent once, even if every status reply is lost.
          if (attempt === 3) throw error;
          continue;
        }
        if (!confirms || confirms(updated)) {
          const snapshot: Snapshot = await (command.type === 'volume' || command.type === 'mute' ? this.soundSnapshot(updated) : this.snapshot(updated));
          if (command.type === 'seek') {
            const track = snapshot.track;
            if (updated.input === 'server' && track?.title === command.track.title && track.artist === command.track.artist &&
                track.album === command.track.album && track.duration === command.track.duration && track.elapsed !== undefined &&
                track.elapsed >= command.value && track.elapsed <= command.value + (track.playback === 'play' ? 2 : 0)) return snapshot;
            continue;
          }
          if (command.type === 'music' && (command.value === 'shuffle' || command.value === 'repeat') &&
              (!snapshot.track?.[command.value] || snapshot.track[command.value] === command.track[command.value])) continue;
          if (command.type === 'queueTrack') {
            const target = command.page.tracks.find(item => item.index === command.value)!;
            if (snapshot.track?.playback !== 'play' || snapshot.track.title !== target.title ||
                (target.artist && snapshot.track.artist !== target.artist)) continue;
          }
          if (command.type === 'cdTrack' && snapshot.track?.cd?.number !== command.value) continue;
          if (command.type !== 'playback' || !['play', 'pause'].includes(command.value) || snapshot.track?.playback === command.value) return snapshot;
        }
      }
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : 'Command failed.'} Its result is uncertain; refresh before trying again.`);
    }
    throw new Error('The Yamaha did not confirm the change. Refresh before trying again.');
  }

  private async performBluetoothCommand(command: BluetoothCommand, write: Write): Promise<Snapshot> {
    const features = await this.capabilities();
    const status = parseStatus(await this.request('main/getStatus'));
    if (!features.bluetoothOutput) throw new Error('This Yamaha does not support Bluetooth output.');
    if (status.power !== 'on') throw new Error('Power on the Yamaha before using Bluetooth output.');
    const before = await this.readBluetooth();
    if (command.type !== 'bluetoothOutput' && !before.enabled) throw new Error('Enable Bluetooth output first.');
    if (status.input === 'bluetooth' && !(command.type === 'bluetoothOutput' && !command.value) && command.type !== 'bluetoothDisconnect') throw new Error('Choose another input before using Bluetooth output.');
    let route: string, params: Record<string, string> = {};
    let confirms: (state: BluetoothState) => boolean;
    switch (command.type) {
      case 'bluetoothOutput':
        if (before.enabled === command.value) return this.snapshot(status, before);
        route = 'system/setBluetoothTxSetting'; params = { enable: String(command.value) };
        confirms = state => state.enabled === command.value;
        break;
      case 'bluetoothScan':
        if (before.updating) throw new Error('Wait for the Bluetooth search to finish.');
        route = 'system/updateBluetoothDeviceList'; confirms = () => true;
        break;
      case 'bluetoothConnect': {
        if (!/^[\da-f]{12}$/i.test(command.value)) throw new Error('Invalid Bluetooth address.');
        const address = command.value.toUpperCase();
        if (before.connected?.address === address) return this.snapshot(status, before);
        if (before.updating) throw new Error('Wait for the Bluetooth search to finish.');
        if (!before.devices.some(device => device.address === address)) throw new Error('Search again; this Bluetooth device is no longer available.');
        route = 'system/connectBluetoothDevice'; params = { address };
        confirms = state => state.connected?.address === address;
        break;
      }
      case 'bluetoothDisconnect':
        if (!before.connected) return this.snapshot(status, before);
        route = 'system/disconnectBluetoothDevice'; confirms = state => !state.connected;
        break;
    }
    try {
      // Bluetooth connection can take longer than an ordinary status request.
      // Dispatch once; only the observation reads below may be repeated.
      await write(route, params, command.type === 'bluetoothConnect' ? 20000 : undefined);
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) await this.delay(500 * attempt);
        const bluetooth = await this.readBluetooth();
        if (confirms(bluetooth)) return this.snapshot(status, bluetooth);
      }
    } catch {
      throw new Error('Bluetooth command result is uncertain; refresh before trying again.');
    }
    throw new Error('The Yamaha did not confirm the Bluetooth change. Refresh before trying again.');
  }

  private async performTunerCommand(command: Extract<Command, { type: 'tunerBand' | 'tunerTune' | 'tunerService' | 'tunerPreset' | 'tunerScan' }>, write: Write): Promise<Snapshot> {
    const features = await this.capabilities();
    const status = parseStatus(await this.request('main/getStatus'));
    if (status.power !== 'on' || !features.tuner || !features.sources.some(source => source.id === status.input && source.tuner)) throw new Error('Tuner controls are unavailable for this source.');
    const info = parseTuner(await this.request('tuner/getPlayInfo'), features.tuner);
    let route: string, params: Record<string, string>;
    if (info?.scanning && command.type !== 'tunerScan') throw new Error('Wait for DAB scanning to finish.');
    if (command.type === 'tunerBand') {
      if (!features.tuner.bands.includes(command.value)) throw new Error('This radio band is unavailable.');
      if (info?.band === command.value) return this.snapshot(status);
      route = 'tuner/setBand'; params = { band: command.value };
    } else {
      if (!info) throw new Error('Refresh tuner information before tuning.');
      if (command.type === 'tunerTune') {
        const range = features.tuner.fmRange;
        if (info.band !== 'fm' || !range || info.frequency === undefined || info.frequency < range.min || info.frequency > range.max || !['up', 'down', 'auto_up', 'auto_down'].includes(command.value)) throw new Error('FM tuning is unavailable.');
        route = 'tuner/setFreq'; params = { band: 'fm', tuning: command.value };
      } else if (command.type === 'tunerService') {
        if (info.band !== 'dab' || !info.ready || !['previous', 'next'].includes(command.value)) throw new Error('DAB stations are not ready.');
        route = 'tuner/setDabService'; params = { dir: command.value };
      } else if (command.type === 'tunerScan') {
        if (info.band !== 'dab' || !features.tuner.initialScan || !['start', 'cancel'].includes(command.value) || (command.value === 'cancel') !== !!info.scanning) throw new Error('DAB scanning is unavailable.');
        route = command.value === 'start' ? 'tuner/startDabInitialScan' : 'tuner/cancelDabInitialScan'; params = {};
      } else {
        const preset = features.tuner.presets;
        if (!preset || !Number.isInteger(command.value) || command.value < 1 || command.value > preset.num) throw new Error('This preset is unavailable.');
        const band = preset.type === 'common' ? 'common' : info.band;
        const presets = parsePresets(await this.request('tuner/getPresetInfo', { band }), features.tuner);
        if (!presets.some(item => item.slot === command.value && (preset.type === 'common' || item.band === info.band))) throw new Error('This preset is empty or no longer available.');
        route = 'tuner/recallPreset'; params = { zone: 'main', band, num: String(command.value) };
      }
    }
    // Acknowledged tuning can continue asynchronously. Observe it without replaying the write.
    try {
      await write(route, params, route === 'netusb/managePlay' ? 10000 : undefined);
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) await this.delay(200 * attempt);
        const next = await this.readSnapshot();
        if (next.status.power === 'on' && next.status.input === status.input && next.tuner && (command.type !== 'tunerBand' || next.tuner.band === command.value)) return next;
      }
    } catch { throw new Error('The radio command result is uncertain; refresh before trying again.'); }
    throw new Error('The radio did not report its state; refresh before trying again.');
  }

  private remember(page: BrowsePage): BrowsePage {
    this.page = { ...page, token: String(++this.revision) };
    return { ...this.page, items: this.page.items.map(item => ({ ...item })) };
  }

  private async browseReady(input: string) {
    const features = await this.capabilities();
    if (!features.sources.some(source => source.id === input && canBrowseSource(source))) throw new BrowseError('browseUnavailable');
    const status = parseStatus(await this.request('main/getStatus'));
    if (status.power !== 'on') throw new BrowseError('browseUnavailable');
  }

  private async list(input: string, index: number): Promise<BrowsePage> {
    // Yamaha can block all other commands while retrieving a menu for up to 30 seconds.
    return parseBrowsePage(await this.request('netusb/getListInfo', { input, list_id: 'main', index: String(index), size: '8', lang: 'en' }, { timeout: 35000 }), input, index);
  }

  browse(input: string, index = 0): Promise<BrowsePage> {
    return this.operation(async () => {
      this.page = undefined;
      try {
        if (!validBrowseIndex(index)) throw new BrowseError('browseReadError');
        await this.browseReady(input);
        return this.remember(await this.list(input, index));
      } catch (error) { throw error instanceof BrowseError ? error : new BrowseError('browseReadError'); }
    });
  }

  browseAction(action: BrowseAction): Promise<BrowseResult> {
    return this.operation(async () => {
      const expected = this.page;
      this.page = undefined;
      if (!validBrowseAction(action) || !expected || action.token !== expected.token) throw new BrowseError('browseChanged');
      // Other remotes share this menu. Re-read the same page before using an index.
      try {
        await this.browseReady(expected.input);
        if (!sameBrowsePage(expected, await this.list(expected.input, expected.index))) throw new BrowseError('browseChanged');
      } catch (error) { throw error instanceof BrowseError ? error : new BrowseError('browseReadError'); }
      const item = action.type === 'back' ? undefined : expected.items.find(item => item.index === action.index);
      if (action.type === 'back' ? expected.layer === 0 : !item || !(action.type === 'search' ? item.searchable : action.type === 'play' ? item.playable : item.selectable && !item.searchable)) throw new BrowseError('browseChanged');
      try {
        if (action.type === 'search') {
          await this.request('netusb/setSearchString', {}, { body: { list_id: 'main', index: action.index, string: action.text.trim() } });
        } else {
          await this.request('netusb/setListControl', { list_id: 'main', type: action.type === 'back' ? 'return' : action.type,
            ...(action.type !== 'back' ? { index: String(action.index) } : {}), ...(action.type === 'play' ? { zone: 'main' } : {}) });
        }
        const page = this.remember(await this.list(expected.input, action.type === 'play' ? expected.index : 0));
        return { page, ...(action.type === 'play' ? { snapshot: await this.readSnapshot() } : {}) };
      } catch { this.page = undefined; throw new BrowseError('uncertainError'); }
    });
  }
}
