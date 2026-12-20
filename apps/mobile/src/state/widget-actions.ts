import type { Command } from '@mosaicast/musiccast';

type Action = Extract<Command, { type: 'playback' }>['value'];
export type WidgetLinks = { previous: string; toggle: string; next: string };
let active: { links: WidgetLinks; playing: boolean; run: (action: Action) => void } | undefined;

// Demo taps are local to the running player. URLs never dispatch commands.
export function registerWidget(links: WidgetLinks, playing: boolean, run: (action: Action) => void) {
  const registration = { links, playing, run };
  active = registration;
  return () => { if (active === registration) active = undefined; };
}

export function redirectWidget(path: string) {
  if (!/^mosaicast(?:-dev)?:\/\/\/listen\?widget=/.test(path)) return;
  return '/listen';
}

export function demoWidgetTap(path: string) {
  if (active && path?.startsWith('demo-')) {
    const { links, playing, run } = active;
    const action = path === links.previous ? 'previous' : path === links.next ? 'next'
      : path === links.toggle ? (playing ? 'pause' : 'play') : undefined;
    if (action) {
      active = undefined;
      run(action);
    }
  }
}
