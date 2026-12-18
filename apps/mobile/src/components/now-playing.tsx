import { createContext, useContext, useEffect, useCallback, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { demoCover } from '../state/demo-cover';
import Constants from 'expo-constants';
import { requireOptionalNativeModule, uuid } from 'expo';
import { useApp } from '../state/app';
import { registerWidget } from '../state/widget-actions';
import { playerCard, type PlayerCard } from '../state/widget-data';
import { Button, Copy } from './ui';

// Expo Go and binaries built before widgets must still open the player.
type Surface = typeof import('./player-widget');
const available = !!requireOptionalNativeModule('ExpoWidgets');
const link = Constants.expoConfig?.scheme === 'mosaicast-dev' ? 'mosaicast-dev:///listen' : 'mosaicast:///listen';
const ActivityContext = createContext<{ activity: NonNullable<Surface['activity']>; getCard: () => PlayerCard } | null>(null);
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
  const lastLive = useRef('');
  const [revision, setRevision] = useState(0);
  const art = !real && track ? demoCover(track.title) : preferences.connection === 'direct' ? track?.artwork : undefined;
  const key = art ? JSON.stringify([art, track?.title, track?.artist, track?.album]) : '';
  const loadingCover = !!key && image?.key !== key;
  const cover = key && image?.key === key ? image.uri : undefined;
  const label = track ? (real ? t('lastTrack') : t('demo')) : t('noTrack');
  const status = !real ? t('demo') : t(track?.playback === 'play' ? 'playing' : track?.playback === 'pause' ? 'paused' : 'stopped');
  const canPublish = ready && preferences.demoStarted && (!real || deviceState.phase !== 'connecting');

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
  const publish = useEffectEvent((target: Surface) => {
    const card = getCard();
    const url = () => link + '?widget=' + uuid.v4();
    const buttons = controllable ? { previous: url(), toggle: url(), next: url() } : undefined;
    const labels = { previous: t('previousTrack'), toggle: t(playing ? 'pause' : 'play'), next: t('nextTrack') };
    try {
      target.widget.updateSnapshot({
        title: card.title, artist: card.artist, label, link, playing, status: '',
        ...(cover ? { cover } : {}), ...(buttons ? { buttons, labels } : {}),
      });
    } catch { return; }
    if (!buttons) return;
    return registerWidget(buttons, playing, action => {
      void widgetPlayback(action).finally(() => setRevision(n => n + 1));
    });
  });
  useEffect(() => {
    // Publish the cover and its controls together, with a fallback after a failed download.
    if (surface && canPublish && !loadingCover) return publish(surface);
  }, [surface, canPublish, signature, controllable, revision, loadingCover]);

  const refreshActivity = useEffectEvent(() => {
    if (!surface || !canPublish) return;
    const card = getCard();
    if (!activity) return;
    const live = instances(activity);
    if (!track || track.playback === 'stop') {
      for (const instance of live) void instance.end('immediate').catch(() => {});
      return;
    }
    if (!live.length) return;
    const now = Date.now();
    const signatureLive = JSON.stringify([signature, status, track.playback, demoPosition ? track.elapsed : undefined]);
    if (lastLive.current === signatureLive && now - lastUpdate.current < 15000) return;
    lastLive.current = signatureLive;
    lastUpdate.current = now;
    for (const instance of live) void instance.update(card, staleDate(card)).catch(() => { lastUpdate.current = 0; });
  });
  useEffect(() => {
    refreshActivity();
  }, [activity, surface, canPublish, getCard, track, signature, status, demoPosition]);

  // Demo playback has no receiver polls to renew the 30-second freshness window.
  useEffect(() => {
    if (!activity || real || !canPublish || !playing) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') refreshActivity();
    }, 20000);
    return () => clearInterval(timer);
  }, [activity, real, canPublish, playing]);

  return <ActivityContext.Provider value={activity && track && track.playback !== 'stop' ? { activity, getCard } : null}>{children}</ActivityContext.Provider>;
}

export function ActivityButton() {
  const controls = useContext(ActivityContext);
  const { t } = useApp();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(() => !!instances(controls?.activity).length);
  if (!controls) return null;
  const { activity, getCard } = controls;
  async function toggle() {
    setBusy(true); setError(false);
    try {
      const live = activity.getInstances();
      if (live.length) await Promise.all(live.map(instance => instance.end('immediate')));
      else {
        const card = getCard();
        activity.start(card, link, staleDate(card));
      }
      setActive(!live.length);
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <>
    <Button label={t(active ? 'hideActivity' : 'showActivity')} pending={busy} working={busy} onPress={() => void toggle()}/>
    {error && <Copy kind="small" accessibilityRole="alert">{t('activityError')}</Copy>}
  </>;
}
