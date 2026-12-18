import { useEffect, useCallback, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { demoCover } from '../state/demo-cover';
import Constants from 'expo-constants';
import { requireOptionalNativeModule, uuid } from 'expo';
import { useApp } from '../state/app';
import { registerWidget } from '../state/widget-actions';
import { placeholder, playerCard, type PlayerCard } from '../state/widget-data';

// Expo Go and binaries built before widgets must still open the player.
type Surface = typeof import('./player-widget');
const available = !!requireOptionalNativeModule('ExpoWidgets');
const link = Constants.expoConfig?.scheme === 'mosaicast-dev' ? 'mosaicast-dev:///listen' : 'mosaicast:///listen';
function instances(activity?: Surface['activity']) {
  try { return activity?.getInstances() ?? []; }
  catch { return []; }
}
function staleDate(card: PlayerCard) {
  return new Date(Math.min(Date.now() + 30000, card.end ?? Infinity));
}

export function NowPlayingProvider({ children }: { children: ReactNode }) {
  const { snapshot, real, ready, activeRoom, widgetPlayback, deviceState, controlsDisabled, preferences, demoPosition, t } = useApp();
  const track = !controlsDisabled && snapshot?.status.power === 'on' ? snapshot.track : undefined;
  const [surface, setSurface] = useState<Surface>();
  useEffect(() => {
    if (available) void import('./player-widget').then(setSurface).catch(() => {});
  }, []);
  const activity = surface?.activity;
  const [image, setImage] = useState<{ key: string; uri?: string }>();
  const lastUpdate = useRef(0);
  const lastStart = useRef<number | undefined>(undefined);
  const lastLive = useRef('');
  const [revision, setRevision] = useState(0);
  const art = !real && track ? demoCover(track.title) : preferences.connection === 'direct' ? track?.artwork : undefined;
  const key = art ? JSON.stringify([art, track?.title, track?.artist, track?.album]) : '';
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
  const controllable = !!track && (!real || preferences.connection === 'direct');
  const signature = JSON.stringify([track?.title, track?.artist, track?.album, playing, snapshot?.status.input, activeRoom, deviceState.host, cover, label, preferences.language]);
  const controls = useRef<Pick<PlayerCard, 'buttons' | 'labels'>>({});
  const publish = useEffectEvent((target: Surface) => {
    const card = getCard();
    const url = () => link + '?widget=' + uuid.v4();
    const buttons = controllable ? { previous: url(), toggle: url(), next: url() } : undefined;
    const labels = { previous: t('previousTrack'), toggle: t(playing ? 'pause' : 'play'), next: t('nextTrack') };
    controls.current = buttons ? { buttons, labels } : {};
    try {
      if (!loadingCover) target.widget.updateSnapshot({
        title: card.title, artist: card.artist, label, link, playing, status: '',
        ...(cover ? { cover } : {}), ...controls.current,
      });
    } catch { /* Live Activities can still handle taps. */ }
    if (!buttons) return;
    return registerWidget(buttons, playing, action => {
      void widgetPlayback(action).finally(() => setRevision(n => n + 1));
    });
  });
  useEffect(() => {
    if (!surface || !ready) return;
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
