import type { WidgetLinks } from './widget-actions';
import type { Track } from '@mosaicast/musiccast';

// Only this display data crosses into the widget. Never pass a snapshot, host or LAN URL.
export type PlayerCard = {
  title: string; artist: string; label: string; status: string; cover?: string; link?: string;
  buttons?: WidgetLinks; labels?: WidgetLinks;
  playing: boolean; start?: number; end?: number;
};

export function playerCard(track: Track | undefined, label: string, status: string, now: number): PlayerCard {
  const playing = track?.playback === 'play';
  const card: PlayerCard = {
    title: track?.title.slice(0, 120) || 'Mosaicast',
    artist: [track?.artist, track?.album].filter(Boolean).join(' · ').slice(0, 120),
    label, status, playing,
  };
  if (playing && track.duration && track.duration <= 86400 && track.elapsed !== undefined &&
      track.elapsed >= 0 && track.elapsed < track.duration) {
    card.start = now - track.elapsed * 1000;
    card.end = card.start + track.duration * 1000;
  }
  return card;
}

export const placeholder: PlayerCard = { title: 'Mosaicast', artist: '', label: '', status: '', playing: false };
