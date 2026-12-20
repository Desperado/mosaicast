import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { spacing } from '@mosaicast/design';
import type { Track } from '@mosaicast/musiccast';
import { Button, Copy, Screen, ScrollArea, styles } from '../components/ui';
import { useApp } from '../state/app';
import { lookup, type Line } from '../state/lyrics';
import { deezerLink } from '../state/cd-catalog';

export default function Song() {
  const { snapshot, activeRoom, deviceState, t } = useApp();
  const track = snapshot?.track;
  const key = JSON.stringify([activeRoom, deviceState.host, snapshot?.status.input, track?.title, track?.artist, track?.album, track?.duration]);
  return <Screen title={t('songDetails')}>
    {track && snapshot?.status.power === 'on' ? <Details key={key} track={track}/> : <Copy>{t('noTrack')}</Copy>}
  </Screen>;
}

function Details({ track }: { track: Track }) {
  const { t, real, preferences, execute, busy, controlsDisabled, commandError, deviceState, snapshot, colors } = useApp();
  const [lyrics, setLyrics] = useState(false);
  const [action, setAction] = useState('');
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const direct = !real || (preferences.connection === 'direct' && Platform.OS !== 'web');
  function music(value: 'shuffle' | 'repeat' | 'favorite' | 'playlist') {
    setAction(value);
    void execute({ type: 'music', value, track });
  }
  async function open(kind: 'album' | 'artist' | 'track') {
    setOpening(true);
    setFailed(false);
    try {
      const url = await deezerLink(track, kind);
      if (mounted.current) await Linking.openURL(url);
    } catch { setFailed(true); }
    finally { setOpening(false); }
  }
  if (lyrics) return <>
    <Button label={track.title + ' · ' + t('back')} onPress={() => setLyrics(false)}/>
    <Lyrics track={track}/>
  </>;
  return <ScrollArea>
    <Copy kind="title">{track.title}</Copy>
    <Copy>{[track.artist, track.album].filter(Boolean).join(' · ')}</Copy>
    {!!track.quality && <Copy kind="label" color={colors.accent}>{track.quality}</Copy>}
    {direct && (track.shuffle || track.repeat) && <View style={styles.row}>
      {track.shuffle && <View style={{ flex: 1 }}><Button label={t('shuffle') + ' · ' + t(track.shuffle === 'on' ? 'modeOn' : 'modeOff')}
        selected={track.shuffle === 'on'} pending={busy} disabled={controlsDisabled} onPress={() => music('shuffle')}/></View>}
      {track.repeat && <View style={{ flex: 1 }}><Button label={t('repeat') + ' · ' + t(track.repeat === 'one' ? 'modeOne' : track.repeat === 'all' ? 'modeAll' : 'modeOff')}
        selected={track.repeat !== 'off'} pending={busy} disabled={controlsDisabled} onPress={() => music('repeat')}/></View>}
    </View>}
    {!!track.artist && <Button primary label={t('lyrics') + (real ? ' · LRCLIB' : '')} onPress={() => setLyrics(true)}/>}
    <Button label={t('queue')} onPress={() => router.push('/queue')}/>
    <Button label={t('listenHistory')} onPress={() => router.push('/history')}/>
    {(real || snapshot?.status.input === 'deezer') && <Copy kind="label">Deezer</Copy>}
    {direct && track.canFavorite && <Button label={t('deezerFavorite')} pending={busy} disabled={controlsDisabled} onPress={() => music('favorite')}/>}
    {direct && track.canPlaylist && <Button label={t('deezerPlaylist')} pending={busy} disabled={controlsDisabled} onPress={() => music('playlist')}/>}
    {commandError ? <Copy accessibilityRole="alert">{t(commandError)}</Copy> :
      !busy && (action === 'favorite' || action === 'playlist') && (!real || deviceState.outcome === 'accepted') &&
      <Copy>{t(real ? 'deezerSent' : 'demoSaved')}</Copy>}
    {real && <>
      {!!track.artist && <Button label={t('openArtist') + ' · ' + track.artist} pending={opening} onPress={() => void open('artist')}/>}
      {!!track.album && <Button label={t('openAlbum') + ' · ' + track.album} pending={opening} onPress={() => void open('album')}/>}
      <Button label={t('openDeezerTrack')} pending={opening} onPress={() => void open('track')}/>
      {failed && <Copy accessibilityRole="alert">{t('error')}</Copy>}
    </>}
  </ScrollArea>;
}

function Lyrics({ track }: { track: Track }) {
  const { real, demoPosition, colors, t, controlsDisabled } = useApp();
  const [song] = useState(track);
  const [result, setResult] = useState<string | Line[] | undefined>(() => real ? undefined :
    Array.from({ length: 32 }, (_, i) => ({ at: i * 8, text: [song.title, 'Sunlight slips across the floor', 'I hear the waves beyond the door', 'Stay a little longer'][i % 4] })));
  const [tick, setTick] = useState({ base: track.elapsed, value: demoPosition?.() ?? track.elapsed ?? 0 });
  const elapsed = tick.base === track.elapsed && track.playback === 'play' ? tick.value : track.elapsed ?? 0;
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef<number[]>([]);
  useEffect(() => {
    if (!real) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    void lookup(song, controller.signal).then(setResult, () => setResult('')).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [real, song]);
  useEffect(() => {
    const start = Date.now();
    const base = track.elapsed ?? 0;
    if (controlsDisabled || track.playback !== 'play' || track.elapsed === undefined) return;
    const timer = setInterval(() => setTick({ base, value: demoPosition?.() ?? base + (Date.now() - start) / 1000 }), 250);
    return () => clearInterval(timer);
  }, [track.elapsed, track.playback, demoPosition, controlsDisabled]);
  const active = Array.isArray(result) && track.elapsed !== undefined ? result.reduce((pos, line, i) => line.at <= elapsed ? i : pos, -1) : -1;
  function follow(index: number) {
    const y = offsets.current[index];
    if (y !== undefined) scroll.current?.scrollTo({ y: Math.max(0, y - 96), animated: true });
  }
  useEffect(() => follow(active), [active]);
  if (result === undefined) return <ActivityIndicator color={colors.accent}/>;
  return <ScrollView ref={scroll} contentContainerStyle={{ gap: spacing.medium, paddingBottom: 140 }}>
    {typeof result === 'string' ? <Copy>{result || t('lyricsMissing')}</Copy> : result.map((line, i) =>
      <View key={i} onLayout={e => { offsets.current[i] = e.nativeEvent.layout.y; if (i === active) follow(i); }}>
        <Copy kind="heading" color={i === active ? colors.accent : undefined} style={{ opacity: active < 0 || i === active ? 1 : 0.64 }}>{line.text}</Copy>
      </View>)}
  </ScrollView>;
}
