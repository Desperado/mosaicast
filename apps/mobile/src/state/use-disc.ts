import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Snapshot } from '@mosaicast/musiccast';
import { matchAlbum, type Album } from './cd-catalog';

export function useDisc(snapshot?: Snapshot) {
  const track = snapshot?.track;
  const disc = track?.cd;
  const count = disc?.count, seconds = disc?.seconds;
  const key = disc?.seconds ? 'mosaicast.disc.' + disc.count + '.' + disc.seconds : '';
  const [selection, setSelection] = useState<{ key: string; album?: Album }>();
  useEffect(() => {
    if (!key || !count || !seconds) return;
    let active = true;
    void AsyncStorage.getItem(key).then(raw => {
      if (active) setSelection({ key, album: raw ? matchAlbum(JSON.parse(raw), { count, seconds }) : undefined });
    }).catch(() => { if (active) setSelection({ key }); });
    return () => { active = false; };
  }, [key, count, seconds]);
  const cdAlbum = selection?.key === key ? selection.album : undefined;
  async function chooseAlbum(album?: Album) {
    if (!key) return;
    if (album) await AsyncStorage.setItem(key, JSON.stringify(album));
    else await AsyncStorage.removeItem(key);
    setSelection({ key, album });
  }
  const song = disc && cdAlbum?.songs[disc.number - 1];
  const current = track && cdAlbum ? { ...track, artist: song?.artist || cdAlbum.artist, album: cdAlbum.title,
    title: song?.title ?? track.title, duration: track.duration ?? song?.duration, artwork: cdAlbum.artwork } : track;
  return { cdAlbum, chooseAlbum, discSnapshot: snapshot && current !== track ? { ...snapshot, track: current } : snapshot };
}
