import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform, useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLocales } from 'expo-localization';
import { themes } from '@mosaicast/design';
import { translate, type TranslationKey } from '@mosaicast/i18n';
import { BrowseError, demoController, type DemoSignal, DeviceSession, type BrowseAction, type DeviceState, type DiscoveredDevice, type Command, type Snapshot } from '@mosaicast/musiccast';
import { PhoneCompanion, type PeerStatus } from './phone-companion';
import { rememberTrack, type RecentTrack } from './recent';
import { useDisc } from './use-disc';
import { deviceController } from './device-controller';
import { useHardwareVolume } from './hardware-volume';
import { lifecycleChange } from './lifecycle';
import { launchedForPairing } from './pairing-link';
import { defaults, parsePreferences, preferenceWriter, preferencesKey, rememberReceivers, resolveAppearance, resolveLanguage, updateHiddenBluetoothDevices, type Preferences } from './preferences';

export const demoRooms = ['livingRoom', 'studio'] as const;
type DemoRoom = typeof demoRooms[number];
type Room = DemoRoom | 'device';

function useAppState() {
  const systemTheme = useColorScheme();
  const locales = useLocales();
  const [preferences, setPreferences] = useState<Preferences>({ ...defaults });
  const preferencesRef = useRef(preferences);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState<'loadError' | 'saveError'>();
  const loadRequest = useRef(0);
  const mounted = useRef(false);
  const [activeRoom, setActiveRoom] = useState<Room>('livingRoom');
  const [controllers] = useState(() => ({ livingRoom: demoController(), studio: demoController() }));
  const [snapshots, setSnapshots] = useState<Partial<Record<DemoRoom, Snapshot>>>({});
  const [demoBrowse, setDemoBrowse] = useState<Partial<Record<DemoRoom, Pick<DeviceState, 'browse' | 'browseError' | 'browseAccepted'>>>>({});
  const [deviceState, setDeviceState] = useState<DeviceState>({ phase: 'disconnected', busy: false, needsRefresh: false });
  const companionMode = useRef(false);
  const phoneCompanion = useRef<PhoneCompanion | undefined>(undefined);
  const [peerStatus, setPeerStatus] = useState<PeerStatus>({});
  const [session] = useState(() => new DeviceSession(host => {
    if (!companionMode.current) { phoneCompanion.current = undefined; return deviceController(host); }
    const controller = new PhoneCompanion(host, setPeerStatus);
    phoneCompanion.current = controller;
    return controller;
  }, setDeviceState));
  const [busy, setBusy] = useState<Partial<Record<Room, boolean>>>({});
  const [pendingCommands, setPendingCommands] = useState<Partial<Record<DemoRoom, Command>>>({});
  const commandLocks = useRef(new Set<Room>());
  const [commandError, setCommandError] = useState<Room>();
  const [writer] = useState(() => preferenceWriter(value => AsyncStorage.setItem(preferencesKey, value)));
  const latestSave = useRef(0);

  const readPreferences = useCallback(() => AsyncStorage.getItem(preferencesKey).then(parsePreferences), []);
  const retryLoadPreferences = useCallback(() => {
    setReady(false);
    const request = ++loadRequest.current;
    return readPreferences().then(value => {
      if (mounted.current && request === loadRequest.current) {
        preferencesRef.current = value;
        setPreferences(value);
        setStorageError(undefined);
      }
      return true;
    }).catch(() => {
      if (mounted.current && request === loadRequest.current) setStorageError('loadError');
      return false;
    }).finally(() => {
      if (mounted.current && request === loadRequest.current) setReady(true);
    });
  }, [readPreferences]);

  useEffect(() => {
    let active = true;
    mounted.current = true;
    const request = ++loadRequest.current;
    readPreferences().then(value => {
      if (active && request === loadRequest.current) {
        preferencesRef.current = value;
        setPreferences(value);
        setStorageError(undefined);
      }
    }).catch(() => {
      if (active && request === loadRequest.current) setStorageError('loadError');
    }).finally(() => {
      if (active && request === loadRequest.current) setReady(true);
    });
    Promise.all(demoRooms.map(async room => [room, await controllers[room].read()] as const))
      .then(entries => { if (active) setSnapshots(Object.fromEntries(entries)); })
      .catch(() => { if (active) setCommandError('livingRoom'); });
    return () => { active = false; mounted.current = false; };
  }, [controllers, readPreferences]);

  const savePreferences = useCallback(async (patch: Partial<Omit<Preferences, 'version'>>): Promise<boolean> => {
    if (!ready || storageError === 'loadError') return false;
    const next = { ...preferencesRef.current, ...patch };
    preferencesRef.current = next;
    setPreferences(next);
    const request = ++latestSave.current;
    try {
      await writer(next);
      if (request === latestSave.current) setStorageError(undefined);
      return true;
    } catch {
      if (request === latestSave.current) setStorageError('saveError');
      return false;
    }
  }, [ready, storageError, writer]);

  useEffect(() => {
    if (!ready || launchedForPairing()) return;
    const restored = preferencesRef.current;
    if (restored.mode === 'device') {
      setActiveRoom('device');
      companionMode.current = restored.connection === 'companion';
      if (restored.address) void session.connect(restored.address);
    }
  }, [ready, session]);

  const saveReceivers = useCallback((devices: DiscoveredDevice[]) => {
    const current = preferencesRef.current.receivers;
    const receivers = rememberReceivers(current, devices);
    if (receivers.length !== current.length || receivers.some((d, i) => d.host !== current[i].host || d.model !== current[i].model)) {
      void savePreferences({ receivers });
    }
  }, [savePreferences]);

  // Upgrade a restored single-address record after its first successful read.
  const currentModel = deviceState.snapshot?.model;
  useEffect(() => {
    if (currentModel && deviceState.host && preferences.mode === 'device' && preferences.connection === 'direct' &&
        preferences.address === deviceState.host && !companionMode.current) {
      saveReceivers([{ host: deviceState.host, model: currentModel }]);
    }
  }, [currentModel, deviceState.host, preferences.address, preferences.connection, preferences.mode, saveReceivers]);

  function forgetReceiver(host: string) {
    if (session.state.busy) return;
    const prefs = preferencesRef.current;
    const clearAddress = prefs.address === host && prefs.connection !== 'companion';
    if (!companionMode.current && session.state.host === host) session.disconnect();
    lastListen.current.delete(host);
    setHistory(value => value.filter(item => item.room !== host));
    void savePreferences({ listens: prefs.listens.filter(item => item.room !== host), recentSources: prefs.recentSources.filter(item => item.room !== host), receivers: prefs.receivers.filter(d => d.host !== host), ...(clearAddress ? { address: '' } : {}) });
  }

  // Lifecycle applies in every room: a background companion must stop with its native listener.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      const { active } = lifecycleChange(state);
      if (active !== undefined) session.setActive(active);
    });
    return () => { subscription.remove(); session.disconnect(); };
  }, [session]);

  useEffect(() => {
    if (activeRoom !== 'device') return;
    let foreground = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    // A phone companion receives coordinator updates; only direct connections poll Yamaha.
    const poll = () => {
      const visible = foreground && (Platform.OS !== 'web' || !document.hidden);
      session.setForeground(visible);
      if (!companionMode.current && visible) void session.poll();
    };
    const subscription = AppState.addEventListener('change', state => {
      foreground = lifecycleChange(state).foreground;
      poll();
    });
    if (Platform.OS === 'web') document.addEventListener('visibilitychange', poll);
    poll();
    const timer = setInterval(poll, 1000);
    return () => {
      clearInterval(timer);
      subscription.remove();
      if (Platform.OS === 'web') document.removeEventListener('visibilitychange', poll);
    };
  }, [activeRoom, session]);

  async function resetPreferences(): Promise<boolean> {
    if (!ready || storageError !== 'loadError') return false;
    const next = { ...defaults };
    preferencesRef.current = next;
    setPreferences(next);
    const request = ++latestSave.current;
    try {
      await writer(next);
      if (request === latestSave.current) setStorageError(undefined);
      return true;
    } catch {
      if (request === latestSave.current) setStorageError('saveError');
      return false;
    }
  }

  async function execute(command: Command) {
    if (activeRoom === 'device') { await session.execute(command); return; }
    const room = activeRoom;
    if (commandLocks.current.has(room)) return;
    commandLocks.current.add(room);
    setPendingCommands(value => ({ ...value, [room]: command }));
    setBusy(value => ({ ...value, [room]: true }));
    setCommandError(undefined);
    try {
      const snapshot = await controllers[room].execute(command);
      setSnapshots(value => ({ ...value, [room]: snapshot }));
    } catch { setCommandError(room); }
    finally { commandLocks.current.delete(room); setBusy(value => ({ ...value, [room]: false })); setPendingCommands(value => ({ ...value, [room]: undefined })); }
  }

  async function widgetPlayback(value: Extract<Command, { type: 'playback' }>['value']) {
    if (activeRoom === 'device' || preferencesRef.current.mode !== 'demo') return;
    await execute({ type: 'playback', value });
  }

  async function connect(host: string) {
    if (session.state.busy) return false;
    companionMode.current = false;
    const success = await session.connect(host);
    if (success) {
      setActiveRoom('device');
      const receivers = rememberReceivers(preferencesRef.current.receivers, [{ host, model: session.state.snapshot?.model || 'Yamaha' }]);
      await savePreferences({ address: host, mode: 'device', demoStarted: true, connection: 'direct', receivers });
    }
    return success && session.state.host === host && session.state.phase === 'connected' && preferencesRef.current.mode === 'device';
  }

  async function connectCompanion(host: string, invitation?: string) {
    if (session.state.busy) return false;
    companionMode.current = true;
    const success = await session.connect(host);
    if (!success) return false;
    const controller = phoneCompanion.current;
    let completed = false;
    try {
      if (!await savePreferences({ address: host, mode: 'device', demoStarted: true, connection: 'companion' })) return false;
      if (!controller || phoneCompanion.current !== controller || !companionMode.current) return false;
      if (invitation) {
        await controller.acceptInvitation(invitation);
      }
      if (phoneCompanion.current !== controller || !companionMode.current) return false;
      setActiveRoom('device');
      completed = true;
      return session.state.host === host && session.state.phase === 'connected' && preferencesRef.current.mode === 'device';
    } finally {
      // A failed setup must not leave a listener or Yamaha polling in demo mode.
      if (!completed && controller && phoneCompanion.current === controller && companionMode.current) session.disconnect();
    }
  }

  const loadBrowse = useCallback(async (input: string, index = 0, takeover = false) => {
    if (activeRoom === 'device') { await session.loadBrowse(input, index, takeover); return; }
    const room = activeRoom;
    if (commandLocks.current.has(room)) return;
    commandLocks.current.add(room);
    setBusy(value => ({ ...value, [room]: true }));
    setDemoBrowse(value => ({ ...value, [room]: { browse: value[room]?.browse } }));
    try {
      const browse = await controllers[room].browse(input, index);
      setDemoBrowse(value => ({ ...value, [room]: { browse } }));
    } catch (error) {
      setDemoBrowse(value => ({ ...value, [room]: { browseError: error instanceof BrowseError ? error.code : 'browseReadError' } }));
    } finally { commandLocks.current.delete(room); setBusy(value => ({ ...value, [room]: false })); }
  }, [activeRoom, controllers, session]);

  async function browseAction(action: BrowseAction) {
    if (activeRoom === 'device') { await session.browseAction(action); return; }
    const room = activeRoom;
    if (commandLocks.current.has(room)) return;
    commandLocks.current.add(room);
    setBusy(value => ({ ...value, [room]: true }));
    try {
      const result = await controllers[room].browseAction(action);
      setDemoBrowse(value => ({ ...value, [room]: { browse: result.page, browseAccepted: action.type === 'play' } }));
      if (result.snapshot) setSnapshots(value => ({ ...value, [room]: result.snapshot }));
    } catch (error) {
      setDemoBrowse(value => ({ ...value, [room]: { browseError: error instanceof BrowseError ? error.code : 'browseReadError' } }));
    } finally { commandLocks.current.delete(room); setBusy(value => ({ ...value, [room]: false })); }
  }

  function startDemo() {
    session.disconnect();
    phoneCompanion.current = undefined;
    setActiveRoom('livingRoom');
    void savePreferences({ mode: 'demo', demoStarted: true });
  }

  function hideBluetoothDevice(address?: string) {
    const host = session.state.host;
    if (!host || session.state.phase !== 'connected' || session.state.busy) return;
    // Disconnect first. Hiding must never conceal an active audio connection.
    if (address && (!/^[\da-f]{12}$/i.test(address) || session.state.snapshot?.bluetooth?.connected?.address === address.toUpperCase())) return;
    return savePreferences({ hiddenBluetoothDevices: updateHiddenBluetoothDevices(preferencesRef.current.hiddenBluetoothDevices, host, address) });
  }

  const locale = resolveLanguage(preferences.language, locales[0]?.languageCode);
  const theme = resolveAppearance(preferences.appearance, systemTheme);
  const real = activeRoom === 'device';
  const reconnecting = real && preferences.connection === 'direct' && deviceState.phase === 'stale' &&
    (deviceState.error === 'readError' || deviceState.error === 'bridgeError');
  const demo = real ? undefined : controllers[activeRoom];
  const scanning = !real && snapshots[activeRoom]?.tuner?.scanning;
  useEffect(() => {
    if (activeRoom === 'device' || !scanning) return;
    const timer = setInterval(() => {
      if (commandLocks.current.has(activeRoom)) return;
      const next = controllers[activeRoom].advanceDemoScan();
      setSnapshots(previous => ({ ...previous, [activeRoom]: next }));
    }, 300);
    return () => clearInterval(timer);
  }, [activeRoom, controllers, scanning]);

  function seekDemo(seconds: number) {
    if (activeRoom === 'device' || commandLocks.current.has(activeRoom)) return;
    const next = controllers[activeRoom].seek(seconds);
    setSnapshots(previous => ({ ...previous, [activeRoom]: next }));
  }

  function changeDemoSignal(signal: DemoSignal) {
    if (activeRoom === 'device' || commandLocks.current.has(activeRoom) || scanning) return;
    const next = controllers[activeRoom].setDemoSignal(signal);
    setSnapshots(previous => ({ ...previous, [activeRoom]: next }));
  }

  const hardwareVolumeUnavailable = useHardwareVolume(real && deviceState.phase === 'connected' && !deviceState.needsRefresh &&
    deviceState.snapshot?.status.power === 'on' && typeof deviceState.snapshot.status.volume === 'number' && !!deviceState.snapshot?.features.volumeRange &&
    deviceState.snapshot.features.controls.includes('volume'), session);
  const { cdAlbum, chooseAlbum, discSnapshot } = useDisc(real && preferences.connection === 'direct' ? deviceState.snapshot : undefined);
  const snapshot = real ? discSnapshot ?? deviceState.snapshot : snapshots[activeRoom];
  useEffect(() => {
    const track = snapshot?.track;
    if (!demo || activeRoom === 'device' || track?.playback !== 'play' || !track.duration) return;
    const timer = setTimeout(() => {
      const next = demo.finishTrack();
      setSnapshots(previous => ({ ...previous, [activeRoom]: next }));
    }, Math.max(0, track.duration - demo.position()) * 1000 + 50);
    return () => clearTimeout(timer);
  }, [demo, activeRoom, snapshot]);
  const room = real ? deviceState.host : activeRoom;
  const [history, setHistory] = useState<RecentTrack[]>([]);
  const lastListen = useRef(new Map<string, string>());
  const confirmed = ready && (real ? deviceState.phase === 'connected' && !deviceState.needsRefresh
    : preferences.mode === 'demo' && preferences.demoStarted);
  useEffect(() => {
    if (!confirmed || !room) return;
    if (snapshot?.status.power !== 'on' || snapshot.track?.playback === 'stop') lastListen.current.delete(room);
    if (snapshot?.status.power !== 'on') return;
    const input = snapshot.status.input;
    if (snapshot.track?.playback === 'play' && snapshot.track.title.trim()) {
      const track = snapshot.track;
      setHistory(items => rememberTrack(items, room, input, track));
      const { title, artist, album } = track;
      const key = JSON.stringify([input, title, artist, album, track.cd?.number]);
      if (lastListen.current.get(room) !== key) {
        lastListen.current.set(room, key);
        const entry = { at: Date.now(), room, input, title, artist, album };
        void savePreferences({ listens: [entry, ...preferencesRef.current.listens].slice(0, 200) });
      }
    }
    const saved = preferencesRef.current.recentSources;
    const ids = saved.find(item => item.room === room)?.inputs ?? [];
    if (ids[0] === input || !snapshot.features.sources.some(source => source.id === input)) return;
    const inputs = [input, ...ids.filter(id => id !== input)].slice(0, 4);
    void savePreferences({ recentSources: [{ room, inputs }, ...saved.filter(item => item.room !== room)].slice(0, 34) });
  }, [confirmed, room, snapshot, savePreferences]);
  const loadQueue = useCallback(async (index: number) => demo ? demo.playQueue?.(index) : session.playQueue(index), [demo, session]);
  function clearListens() {
    setHistory(items => items.filter(item => item.room !== room));
    void savePreferences({ listens: preferencesRef.current.listens.filter(item => item.room !== room) });
  }
  return { loadQueue, clearListens, listens: preferences.listens.filter(item => item.room === room), recentTracks: history.filter(item => item.room === room).slice(0, 12),
    recentSources: preferences.recentSources.find(item => item.room === room)?.inputs ?? [],
    cdAlbum, chooseAlbum, demoPosition: demo?.position, seekDemo, demoSignal: demo?.signal, changeDemoSignal, ready, preferences, savePreferences, retryLoadPreferences, resetPreferences, storageError, activeRoom, setActiveRoom, snapshots,
    snapshot, busy: real ? deviceState.busy : busy[activeRoom] ?? false,
    pendingCommand: real ? deviceState.pendingCommand : pendingCommands[activeRoom],
    refreshing: real && !!deviceState.refreshing, reconnecting,
    commandError: real ? deviceState.error : commandError === activeRoom ? 'error' as const : undefined,
    deviceState, real, connect, saveReceivers, forgetReceiver, connectCompanion, peerStatus, approvePeer: () => phoneCompanion.current?.approve(), cancelPeer: () => phoneCompanion.current?.cancelPairing(), takePeerControl: () => phoneCompanion.current?.takeControl(), startDemo, hideBluetoothDevice, hardwareVolumeUnavailable, refresh: () => session.refresh(),
    browseState: real ? deviceState : demoBrowse[activeRoom] ?? {}, loadBrowse, browseAction,
    controlsDisabled: real && (deviceState.phase !== 'connected' || deviceState.needsRefresh),
    execute, widgetPlayback, locale, theme, colors: themes[theme], t: (key: TranslationKey) => translate(locale, key) };
}

const AppContext = createContext<ReturnType<typeof useAppState> | null>(null);
export function AppProvider({ children }: { children: ReactNode }) {
  return <AppContext.Provider value={useAppState()}>{children}</AppContext.Provider>;
}
export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error('AppProvider is required');
  return value;
}
