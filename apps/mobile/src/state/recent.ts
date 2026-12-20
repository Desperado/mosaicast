import type { Track, PlayQueue } from '@mosaicast/musiccast';

export type RecentTrack = Pick<Track, 'title' | 'artist' | 'album'> & { room: string; input: string };

export function rememberTrack(items: RecentTrack[], room: string, input: string, { title, artist, album }: Track) {
  const match = (item: RecentTrack) => item.room === room && item.input === input &&
    item.title === title && item.artist === artist && item.album === album;
  if (items.length && match(items[0])) return items;
  return [{ room, input, title, artist, album }, ...items.filter(item => !match(item))].slice(0, 64);
}

// Open at the playing track, even when it lies beyond the first receiver page.
export async function queuePage(read: (start: number) => Promise<PlayQueue | undefined>, start?: number) {
  const page = await read(start ?? 0);
  if (!page) return;
  if (start === undefined && page.playingIndex !== null && !page.tracks.some(item => item.index === page.playingIndex)) {
    return read(Math.floor(page.playingIndex / 8) * 8);
  }
  if (page.total && page.start >= page.total) return read(0);
  return page;
}
