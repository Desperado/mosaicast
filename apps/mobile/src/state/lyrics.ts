import type { Track } from '@mosaicast/musiccast';

export type Line = { at: number; text: string };
export function timedLines(raw: string): Line[] {
  const lines: Line[] = [];
  const stamp = /\[(\d{1,3}):([0-5]\d(?:\.\d{1,3})?)\]/g;
  for (const row of raw.slice(0, 50000).split('\n')) {
    const text = row.replace(stamp, '').trim();
    if (!text) continue;
    for (const match of row.matchAll(stamp)) {
      lines.push({ at: Number(match[1]) * 60 + Number(match[2]), text: text.slice(0, 512) });
      if (lines.length >= 500) break;
    }
    if (lines.length >= 500) break;
  }
  return lines.sort((a, b) => a.at - b.at);
}

export async function lookup(track: Track, signal: AbortSignal): Promise<Line[] | string> {
  const query = new URLSearchParams({ artist_name: track.artist, track_name: track.title });
  if (track.album) query.set('album_name', track.album);
  if (track.duration) query.set('duration', String(track.duration));
  const response = await fetch('https://lrclib.net/api/get?' + query, { credentials: 'omit', redirect: 'error', signal });
  if (!response.ok) return '';
  const data = await response.json();
  const norm = (v: unknown) => typeof v === 'string' ? v.trim().toLowerCase().normalize() : '';
  if (norm(data.trackName) !== norm(track.title) || norm(data.artistName) !== norm(track.artist) ||
      (track.album && norm(data.albumName) !== norm(track.album)) ||
      (track.duration && (!Number.isFinite(data.duration) || Math.abs(track.duration - data.duration) > 2))) return '';
  const lines = timedLines(typeof data.syncedLyrics === 'string' ? data.syncedLyrics : '');
  return lines.length ? lines : typeof data.plainLyrics === 'string' ? data.plainLyrics.trim().slice(0, 50000) : '';
}
