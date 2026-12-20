import type { Track } from '@mosaicast/musiccast';

type Disc = Pick<NonNullable<Track['cd']>, 'count' | 'seconds'>;
type Song = { title: string; artist: string; duration: number };
export type Album = { title: string; artist: string; artwork?: string; songs: Song[] };
export type Candidate = { id: number; title: string; artist: string; count: number };

const name = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 120) : '';
const cover = /^https:\/\/(?:cdn-images|e-cdns-images|cdn-images-[a-z]+)\.dzcdn\.net\/images\/cover\/[a-f0-9]{32}\/[0-9x-]+\.jpg$/;

export function matchAlbum(value: Album, disc: Disc): Album | undefined {
  if (!disc.seconds || !name(value?.title) || !name(value.artist) || !Array.isArray(value.songs)) return;
  // Deluxe editions can append bonus tracks. Require the whole original
  // sequence and allow a second per track for rounding plus CD pregap.
  const songs = value.songs.slice(0, disc.count);
  if (songs.length !== disc.count || songs.some(s => !name(s?.title) || !Number.isSafeInteger(s.duration) || s.duration <= 0)) return;
  if (Math.abs(songs.reduce((sum, s) => sum + s.duration, 0) - disc.seconds) > disc.count + 2) return;
  return { title: name(value.title), artist: name(value.artist),
    artwork: typeof value.artwork === 'string' && cover.test(value.artwork) ? value.artwork : undefined,
    songs: songs.map(s => ({ title: name(s.title), artist: name(s.artist) || name(value.artist), duration: s.duration })) };
}

async function catalog(path: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch('https://api.deezer.com/' + path, { signal: controller.signal, credentials: 'omit', redirect: 'error' });
    if (!response.ok) throw Error();
    const data = await response.json();
    if (data.error) throw Error();
    return data;
  } finally { clearTimeout(timer); }
}

export async function searchAlbums(query: string): Promise<Candidate[]> {
  const result = await catalog('search/album?q=' + encodeURIComponent(query.trim().slice(0, 120)) + '&limit=10');
  return result.data.slice(0, 10).map((a: { id: number; title: string; artist: { name: string }; nb_tracks: number }) =>
    ({ id: a.id, title: name(a.title), artist: name(a.artist?.name), count: a.nb_tracks }))
    .filter((a: Candidate) => Number.isSafeInteger(a.id) && a.title && a.artist && Number.isSafeInteger(a.count));
}

export async function loadAlbum(id: number, disc: Disc) {
  if (!Number.isSafeInteger(id) || id < 1) throw Error();
  const data = await catalog('album/' + id);
  return matchAlbum({ title: data.title, artist: data.artist.name, artwork: data.cover_big,
    songs: data.tracks.data.map((s: { title: string; duration: number; artist?: { name: string } }) =>
      ({ title: s.title, duration: s.duration, artist: s.artist?.name })) }, disc);
}

export async function deezerLink(track: Track, kind: 'album' | 'artist' | 'track') {
  const query = encodeURIComponent([track.artist, kind === 'album' ? track.album : kind === 'track' ? track.title : ''].join(' ').trim());
  const same = (a: unknown, b: string) => name(a).toLowerCase() === name(b).toLowerCase();
  try {
    const results = await catalog((kind === 'track' ? 'search' : 'search/' + kind) + '?q=' + query + '&limit=10');
    for (const row of results.data.slice(0, 10)) {
      if (!Number.isSafeInteger(row?.id) || row.id <= 0) continue;
      if (kind === 'artist' ? same(row.name, track.artist) :
          same(row.artist?.name, track.artist) && same(row.title, kind === 'track' ? track.title : track.album) &&
          (kind !== 'track' || !track.album || same(row.album?.title, track.album))) return 'https://www.deezer.com/' + kind + '/' + row.id;
    }
  } catch { /* Let the listener choose a match on Deezer. */ }
  return 'https://www.deezer.com/search/' + query;
}
