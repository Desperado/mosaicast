import { AppState } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { MusicCastClient, type Controller } from '@mosaicast/musiccast';

type Events = {
  startReceiverEvents?(host: string): number;
  stopReceiverEvents(): void;
  addListener(event: 'receiverChanged', listener: (event: { port: number }) => void): { remove(): void };
};

export function deviceController(host: string): Controller {
  const events = requireOptionalNativeModule<Events>('MosaicastPeer');
  let port = 0;
  const client = new MusicCastClient(host, (url, init) => {
    if (!port) return fetch(url, init);
    const headers = new Headers(init?.headers);
    headers.set('X-AppName', 'MusicCast/0.1.0(iOS)');
    headers.set('X-AppPort', String(port));
    return fetch(url, { ...init, headers });
  }, undefined, ms => new Promise<void>(resolve => {
    // Release fast-forward before the OS can suspend the JS timer.
    if (AppState.currentState !== 'active') return resolve();
    const timer = setTimeout(finish, ms);
    const listener = AppState.addEventListener('change', state => { if (state !== 'active') finish(); });
    function finish() { clearTimeout(timer); listener.remove(); resolve(); }
  }));
  // An older native binary, Android or a failed bind still gets silent reads.
  if (!events?.startReceiverEvents) return client;
  return Object.assign(client, {
    listen(changed: () => void) {
      const subscription = events.addListener('receiverChanged', event => {
        if (port && event.port === port) changed();
      });
      try { port = events.startReceiverEvents!(host); }
      catch { port = 0; }
      return () => {
        subscription.remove();
        if (port) events.stopReceiverEvents();
        port = 0;
      };
    },
  });
}
