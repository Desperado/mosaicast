import { useEffect, useCallback, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { demoCover } from '../state/demo-cover';
import Constants from 'expo-constants';
import { requireOptionalNativeModule, uuid } from 'expo';
import { useApp } from '../state/app';
import { privateIPv4 } from '@mosaicast/musiccast';
import { registerWidget, demoWidgetTap } from '../state/widget-actions';
import { placeholder, playerCard, type PlayerCard } from '../state/widget-data';

// Expo Go and binaries built before widgets must still open the player.
type Surface = typeof import('./player-widget');
const native = requireOptionalNativeModule<{ setMosaicastTarget?(value: string): void }>('ExpoWidgets');
const available = !!native;
const interactive = Platform.OS !== 'ios' || parseInt(String(Platform.Version), 10) >= 17;
const link = Constants.expoConfig?.scheme === 'mosaicast-dev' ? 'mosaicast-dev:///listen' : 'mosaicast:///listen';
function instances(activity?: Surface['activity']) {
  try { return activity?.getInstances() ?? []; }
  catch { return []; }
}
function staleDate(card: PlayerCard) {
  return new Date(Math.min(Date.now() + 30000, card.end ?? Infinity));
}

export function NowPlayingProvider({ children }: { children: ReactNode }) {
  const { snapshot, cdAlbum, real, ready, activeRoom, widgetPlayback, deviceState, controlsDisabled, preferences, demoPosition, t } = useApp();
  const track = !controlsDisabled && snapshot?.status.power === 'on' ? snapshot.track : undefined;
  // An iOS intent may cold-start the process in the background. Do not
  // overwrite its valid target with the initial, still-restoring room.
  const [surface, setSurface] = useState<Surface>();
  useEffect(() => {
    if (!available) return;
    const load = () => { void import('./player-widget').then(setSurface).catch(() => {}); };
    if (AppState.currentState === 'active') return load();
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      subscription.remove();
      load();
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!surface || real) return;
    let active = true;
    let subscription: { remove(): void } | undefined;
    void import('expo-widgets').then(api => {
      if (active) subscription = api.addUserInteractionListener(event => demoWidgetTap(event.target));
    });
    return () => { active = false; subscription?.remove(); };
  }, [surface, real]);
  const activity = surface?.activity;
  const [image, setImage] = useState<{ key: string; uri?: string }>();
  const lastUpdate = useRef(0);
  const lastStart = useRef<number | undefined>(undefined);
  const lastLive = useRef('');
  const [revision, setRevision] = useState(0);
  const art = !real && track ? demoCover(track.title) : preferences.connection === 'direct' ? track?.artwork : undefined;
  const key = art ? track?.cd ? String(art) : JSON.stringify([art, track?.title, track?.artist, track?.album]) : '';
  const loadingCover = !!key && image?.key !== key;
  const cover = key && image?.key === key ? image.uri : undefined;
  const label = track ? (real ? t('lastTrack') : t('demo')) : t('noTrack');
  const status = !real ? t('demo') : t(track?.playback === 'play' ? 'playing' : track?.playback === 'pause' ? 'paused' : 'stopped');
  const enabled = ready && preferences.playerWidget && preferences.demoStarted;
  const canPublish = enabled && (real || preferences.mode === 'demo') && (!real || deviceState.phase !== 'connecting');

  useEffect(() => {
    if (!surface || !canPublish) return;
    const controller = new AbortController();
    if (art) void import('../state/widget-art')
      .then(({ saveCover }) => saveCover(art, controller.signal))
      .catch(() => undefined)
      .then(uri => { if (!controller.signal.aborted) setImage({ key, uri }); });
    return () => controller.abort();
  }, [key, art, canPublish, surface]);

  const getCard = useCallback(() => ({ ...playerCard(track && demoPosition ? { ...track, elapsed: demoPosition() } : track, label, status, Date.now()), cover, link }), [track, label, status, cover, demoPosition]);

  // Receiver polling and elapsed time must not consume the OS widget reload budget.
  const playing = track?.playback === 'play';
  const host = deviceState.host;
  const controllable = interactive && !!track && (!real || (preferences.connection === 'direct' && !!host && privateIPv4(host) && !!native?.setMosaicastTarget));
  const signature = JSON.stringify([track?.cd, track?.title, track?.artist, track?.album, track?.playback, snapshot?.status.input, activeRoom, deviceState.host, cover, label, preferences.language]);
  const receiverButtons = useRef<{ scope: string; buttons: NonNullable<PlayerCard['buttons']> } | undefined>(undefined);
  const controls = useRef<Pick<PlayerCard, 'buttons' | 'labels'>>({});
  const publish = useEffectEvent((target: Surface) => {
    const card = getCard();
    const targetId = () => (real ? 'receiver-' : 'demo-') + uuid.v4();
    // A home widget reload may be delayed. Keep its targets valid for this
    // receiver and source, and read the actual playback state on each tap.
    const scope = JSON.stringify([host, snapshot?.status.input, track?.cd?.count, track?.cd?.seconds]);
    const buttons = !controllable ? undefined : real && receiverButtons.current?.scope === scope
      ? receiverButtons.current.buttons : { previous: targetId(), toggle: targetId(), next: targetId() };
    receiverButtons.current = real && buttons ? { scope, buttons } : undefined;
    const labels = { previous: t('previousTrack'), toggle: t(playing ? 'pause' : 'play'), next: t('nextTrack') };
    native?.setMosaicastTarget?.(real && buttons ? JSON.stringify({
      buttons, host, input: snapshot?.status.input, cd: track?.cd, songs: cdAlbum?.songs, album: cdAlbum?.title,
      play: t('play'), pause: t('pause'), playing: t('playing'), paused: t('paused'), stopped: t('stopped'),
    }) : '');
    controls.current = buttons ? { buttons, labels } : {};
    try {
      if (!loadingCover) target.widget.updateSnapshot({
        title: card.title, artist: card.artist, label, link, playing, status: '',
        ...(cover ? { cover } : {}), ...controls.current,
      });
    } catch { /* Live Activities can still handle taps. */ }
    if (!buttons || real) return;
    return registerWidget(buttons, playing, action => {
      void widgetPlayback(action).finally(() => setRevision(n => n + 1));
    });
  });
  useEffect(() => {
    if (!surface || !ready) return;
    if (!enabled || !canPublish) { receiverButtons.current = undefined; native?.setMosaicastTarget?.(''); }
    if (!enabled) {
      try { surface.widget.updateSnapshot({ ...placeholder, link }); } catch { /* Widget unavailable. */ }
    } else if (canPublish) return publish(surface);
  }, [surface, ready, enabled, canPublish, signature, controllable, revision, loadingCover]);

  const attemptedStart = useRef(false);
  const refreshActivity = useEffectEvent(() => {
    if (!activity || !ready || (enabled && !canPublish)) return;
    const live = instances(activity);
    if (!enabled || !track || track.playback === 'stop') {
      attemptedStart.current = false;
      lastLive.current = '';
      for (const instance of live) void instance.end('immediate').catch(() => {});
      return;
    }
    const now = Date.now();
    const signatureLive = JSON.stringify([signature, status, track.playback, controls.current.buttons, demoPosition ? track.elapsed : undefined]);
    const card = { ...getCard(), ...controls.current };
    const jumped = card.start !== undefined && lastStart.current !== undefined && Math.abs(card.start - lastStart.current) > 2000;
    if (!jumped && lastLive.current === signatureLive && now - lastUpdate.current < 15000) return;
    if (!live.length) {
      if (attemptedStart.current || AppState.currentState !== 'active') return;
      attemptedStart.current = true;
      try { activity.start(card, link, staleDate(card)); }
      catch { return; } // Respect system authorization. Don't retry on every poll.
    } else {
      for (const instance of live) void instance.update(card, staleDate(card)).catch(() => { lastUpdate.current = 0; });
    }
    lastStart.current = card.start;
    lastLive.current = signatureLive;
    lastUpdate.current = now;
  });
  useEffect(() => {
    refreshActivity();
  }, [activity, ready, enabled, canPublish, getCard, track, signature, status, demoPosition, revision, controllable, loadingCover]);

  useEffect(() => {
    if (!activity || !canPublish) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        attemptedStart.current = false;
        lastUpdate.current = 0;
        refreshActivity();
      }
    });
    return () => subscription.remove();
  }, [activity, canPublish]);

  // Demo playback has no receiver polls to renew the 30-second freshness window.
  useEffect(() => {
    if (!activity || real || !canPublish || !playing) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') refreshActivity();
    }, 20000);
    return () => clearInterval(timer);
  }, [activity, real, canPublish, playing]);

  return children;
}
