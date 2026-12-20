import type { BrowsePage, Snapshot } from '@mosaicast/musiccast';

const normalize = (text: string) => text.trim().normalize('NFC').toLowerCase();

export function browseArt(page?: BrowsePage, snapshot?: Snapshot) {
  const track = snapshot?.track;
  if (!snapshot || !page || !track?.artwork || snapshot.status.input !== page.input || snapshot.status.power !== 'on') return;
  if (!page.items.length || !page.items.every(item => item.playable && !item.selectable && !item.searchable)) return;
  if (normalize(page.title) && normalize(page.title) === normalize(track.album)) return track.artwork;
}
