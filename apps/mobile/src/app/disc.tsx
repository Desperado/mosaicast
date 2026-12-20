import { useState } from 'react';
import { TextInput } from 'react-native';
import { router } from 'expo-router';
import { spacing, radius } from '@mosaicast/design';
import { useApp } from '../state/app';
import { searchAlbums, loadAlbum, type Candidate } from '../state/cd-catalog';
import { ActionRow, Button, Copy, Screen, SongList, ScrollArea } from '../components/ui';
import { time } from '../components/track-progress';

export default function Disc() {
  const { snapshot, preferences, t } = useApp();
  const disc = snapshot?.track?.cd;
  return <Screen title={t('cdTracks')}>
    {disc && preferences.connection === 'direct' ? <Contents key={disc.count + '/' + disc.seconds}/> : <Copy>{t('noTrack')}</Copy>}
  </Screen>;
}

function Contents() {
  const { t, colors, snapshot, cdAlbum, chooseAlbum, busy, controlsDisabled, execute } = useApp();
  const disc = snapshot!.track!.cd!;
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Candidate[]>([]);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  async function lookup(id?: number) {
    if (loading) return;
    setLoading(true);
    setMessage('');
    try {
      if (id === undefined) {
        const matches = await searchAlbums(query);
        setResults(matches);
        if (!matches.length) setMessage(t('cdNoMatch'));
      } else {
        const album = id ? await loadAlbum(id, disc) : undefined;
        if (id && !album) return setMessage(t('cdNoMatch'));
        await chooseAlbum(album);
        setResults([]);
      }
    } catch { setMessage(t('cdError')); }
    finally { setLoading(false); }
  }
  return <ScrollArea>
    <Copy kind="heading">{cdAlbum ? cdAlbum.artist + ' · ' + cdAlbum.title : 'CD'} · {time(disc.seconds)}</Copy>
    {cdAlbum ? <Button label={t('cdRemove')} disabled={loading} onPress={() => void lookup(0)}/> : disc.seconds > 0 && <>
      <Copy kind="small">{t('cdLookup')}</Copy>
      <TextInput value={query} onChangeText={setQuery} accessibilityLabel={t('searchQuery')} maxLength={120}
        returnKeyType="search" onSubmitEditing={() => { if (query.trim()) void lookup(); }}
        style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, padding: spacing.medium, borderRadius: radius.card }}/>
      <Button label={t('search')} icon="search" disabled={!query.trim()} pending={loading} working={loading} onPress={() => void lookup()}/>
      {results.map(a => <ActionRow key={a.id} label={a.title} detail={a.artist + ' · ' + a.count} disabled={loading || a.count < disc.count} onPress={() => void lookup(a.id)}/>)}
    </>}
    {!!message && <Copy accessibilityRole="alert">{message}</Copy>}
    <SongList cover={cdAlbum?.artwork}>
      {Array.from({ length: disc.count }, (_, i) => {
        const song = cdAlbum?.songs[i];
        return <ActionRow key={i} label={(i + 1) + ' · ' + (song?.title || 'CD')} detail={song && time(song.duration)}
          icon={disc.number === i + 1 ? 'check' : 'play'} forward={false} disabled={busy || controlsDisabled}
          onPress={() => { void execute({ type: 'cdTrack', value: i + 1 }); router.back(); }}/>;
      })}
    </SongList>
  </ScrollArea>;
}
