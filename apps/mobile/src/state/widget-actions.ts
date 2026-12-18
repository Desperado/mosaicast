import type { Command, Snapshot } from '@mosaicast/musiccast';

type Action = Extract<Command, { type: 'playback' }>['value'];
export type WidgetLinks = { previous: string; toggle: string; next: string };
let active: { links: WidgetLinks; playing: boolean; run: (action: Action) => void } | undefined;

// Only links issued by this running player can dispatch. Keep them out of
// router history and discard a tap before starting any asynchronous work.
export function registerWidget(links: WidgetLinks, playing: boolean, run: (action: Action) => void) {
  const registration = { links, playing, run };
  active = registration;
  return () => { if (active === registration) active = undefined; };
}

export function redirectWidget(path: string) {
  if (!/^mosaicast(?:-dev)?:\/\/\/listen\?widget=/.test(path)) return;
  if (active) {
    const { links, playing, run } = active;
    const action = path === links.previous ? 'previous' : path === links.next ? 'next'
      : path === links.toggle ? (playing ? 'pause' : 'play') : undefined;
    if (action) {
      active = undefined;
      run(action);
    }
  }
  return '/listen';
}

export function samePlayback(expected: Snapshot, current?: Snapshot) {
  const a = expected.track, b = current?.track;
  return !!a && !!b && current.status.power === 'on' && current.status.input === expected.status.input &&
    a.playback === b.playback && a.title === b.title && a.artist === b.artist && a.album === b.album;
}
