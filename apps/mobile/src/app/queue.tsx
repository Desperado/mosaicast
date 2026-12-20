import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { ActivityIndicator, Pressable, Platform, Image, ScrollView, View } from 'react-native';
import { radius, spacing } from '@mosaicast/design';
import { sourceLabel } from '@mosaicast/i18n';
import type { PlayQueue } from '@mosaicast/musiccast';
import { useApp } from '../state/app';
import { demoCover } from '../state/demo-cover';
import { queuePage } from '../state/recent';
import { Transport } from '../components/album-art';
import { Icon } from '../components/icon';
import { Button, Copy, IconButton, Screen, ScrollArea, styles } from '../components/ui';

export default function Queue() {
  const { t, snapshot, activeRoom, deviceState, controlsDisabled } = useApp();
  const track = snapshot?.track;
  const input = snapshot?.status.input;
  const network = snapshot?.features.sources.some(item => item.id === input && item.networkPlayer);
  const identity = JSON.stringify([activeRoom, deviceState.host, input, track?.title, track?.artist, track?.album, controlsDisabled]);
  return <Screen title={t('queue')}>
    <Button label={t('listenHistory')} onPress={() => router.push('/history')}/>
    {snapshot?.status.power === 'on' ? <Contents key={identity} readable={!!network && !controlsDisabled}/> : <Copy>{t('noTrack')}</Copy>}
  </Screen>;
}

function Contents({ readable }: { readable: boolean }) {
  const { colors, t, locale, snapshot, real, recentTracks, loadQueue, busy, execute, preferences, commandError } = useApp();
  const selectable = readable && (!real || (preferences.connection === 'direct' && Platform.OS !== 'web'));
  const [request, setRequest] = useState<{ start?: number }>({});
  const [page, setPage] = useState<PlayQueue | null>();
  const track = snapshot?.track;
  const input = snapshot!.status.input;
  const label = (id: string) => sourceLabel(locale, id, snapshot?.features.sources.find(source => source.id === id)?.name ?? id);
  // Receiver cover URLs can change in place. Only reuse the live cover for a matching album.
  function cover(song: { title: string; artist: string; album: string }, size: number, source = input) {
    const sameAlbum = song.album && song.album === track?.album && song.artist === track.artist;
    const image = !real ? demoCover(song.title) : source === input && track?.artwork && (song === track || sameAlbum)
      ? { uri: track.artwork } : undefined;
    return image ? <Image source={image} style={{ width: size, height: size, borderRadius: spacing.small }}/> : null;
  }
  const history = recentTracks.filter(item => item.input !== input || item.title !== track?.title || item.artist !== track.artist || item.album !== track.album);
  useEffect(() => {
    if (!readable) return;
    let active = true;
    void queuePage(async start => active ? loadQueue(start) : undefined, request.start)
      .then(result => { if (active) setPage(result ?? null); })
      .catch(() => { if (active) setPage(null); });
    return () => { active = false; };
  }, [loadQueue, readable, request]);
  function show(start?: number) {
    setPage(undefined);
    setRequest({ start });
  }
  const loading = readable && page === undefined;
  const current = page?.playingIndex ?? null;
  const end = page ? page.start + page.tracks.length : 0;
  return <>
    <ScrollArea resetKey={request.start ?? 'current'}>
      {track && <View style={[styles.row, { padding: spacing.small, backgroundColor: colors.tint, borderRadius: radius.card }]}>
        {cover(track, 64) ?? <Icon name="music" size={36} color={colors.accent}/>}
        <View style={{ flex: 1 }}>
          <Copy kind="label" color={colors.accent}>{t('nowPlaying')} · {label(input)}</Copy>
          <Copy kind="heading" lines={2}>{track.title || t('noTrack')}</Copy>
          <Copy kind="small" lines={1}>{[track.artist, track.album].filter(Boolean).join(' · ')}</Copy>
        </View>
      </View>}
      {history.length > 0 && <>
        <Copy kind="label">{t('recentTracks')}</Copy>
        <ScrollView horizontal contentContainerStyle={{ gap: spacing.small }}>
          {history.map((item, index) => <View key={index} accessible style={{ backgroundColor: colors.raised, width: 156, padding: spacing.small, borderRadius: radius.control }}>
            <View style={styles.row}>
              {cover(item, 32, item.input)}
              <Copy kind="small" style={{ flexShrink: 1 }} lines={1}>{label(item.input)}</Copy>
            </View>
            <Copy lines={2}>{item.title}</Copy>
            {!!item.artist && <Copy kind="small" lines={1}>{item.artist}</Copy>}
          </View>)}
        </ScrollView>
      </>}
      <View style={styles.spread}>
        <Copy kind="heading">{t('queue')}{page ? ' (' + page.total + ')' : ''}</Copy>
        {readable && <IconButton name="refresh" label={t('refresh')} disabled={busy || loading} onPress={() => show()}/>}
      </View>
      {commandError && <Copy accessibilityRole="alert">{t(commandError === 'commandRejected' ? 'queueMismatch' : commandError)}</Copy>}
      {loading ? <ActivityIndicator color={colors.accent}/> : !page ? <Copy>{t('queueUnavailable')}</Copy> :
        !page.total ? <Copy>{t('queueEmpty')}</Copy> : <>
          {page.tracks.map(item => {
            const selected = item.index === current;
            const section = current === null ? undefined : item.index === page.start && item.index < current ? 'earlier'
              : item.index === Math.max(page.start, current + 1) ? 'upNext' : undefined;
            return <View key={item.index} style={{ gap: spacing.small }}>
              {section && <Copy kind="label">{t(section)}</Copy>}
              <Pressable accessible accessibilityRole={selectable ? 'button' : undefined} disabled={!selectable || selected || busy}
                accessibilityState={{ selected, disabled: !selectable || selected || busy }}
                onPress={() => void execute({ type: 'queueTrack', value: item.index, input, page })} style={[styles.row, { padding: spacing.small, borderRadius: radius.control, backgroundColor: selected ? colors.tint : colors.surface }]}>
                <View style={{ width: 44, alignItems: 'center' }}>
                  {selected ? <Icon name="volume" color={colors.accent}/> : cover(item, 44) ?? <Copy kind="small">{item.index + 1}</Copy>}
                </View>
                <View style={{ flex: 1 }}>
                  {selected && <Copy kind="label" color={colors.accent}>{t('nowPlaying')}</Copy>}
                  <Copy lines={2}>{item.title}</Copy>
                  <Copy kind="small" lines={1}>{[item.artist, item.album].filter(Boolean).join(' · ') || label(input)}</Copy>
                </View>
                {selectable && !selected && <Icon name="play" color={colors.accent}/>}
              </Pressable>
            </View>;
          })}
          {(page.start > 0 || end < page.total) && <View style={styles.spread}>
            <IconButton name="back" label={t('previousPage')} disabled={busy || !page.start} onPress={() => show(Math.max(0, page.start - 8))}/>
            <Copy>{page.start + 1}–{end} / {page.total}</Copy>
            <IconButton name="forward" label={t('nextPage')} disabled={busy || end >= page.total} onPress={() => show(end)}/>
          </View>}
        </>}
    </ScrollArea>
    {track && readable && <Transport track={track}/>}
  </>;
}
