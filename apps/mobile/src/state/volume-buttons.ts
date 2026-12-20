import type { DeviceSession } from '@mosaicast/musiccast';

type Direction = 'up' | 'down';
export type VolumeOutput = {
  setActive(active: boolean, async: boolean): Promise<void>;
  getVolume(): Promise<{ volume: number }>;
  setVolume(volume: number, options: { showUI: boolean }): Promise<void>;
  showNativeVolumeUI(options: { enabled: boolean }): Promise<void>;
  addVolumeListener(listener: (event: { volume: number }) => void): { remove(): void };
};

// Read the session at the press, rather than using a rendered snapshot. Never
// queue a press behind an uncertain write or invent a device's volume limits.
export function sendVolumeStep(session: Pick<DeviceSession, 'state' | 'execute'>, direction: Direction) {
  const state = session.state;
  const snapshot = state.snapshot;
  const range = snapshot?.features.volumeRange;
  const volume = snapshot?.status.volume;
  if (state.phase !== 'connected' || state.busy || state.needsRefresh || snapshot?.status.power !== 'on' ||
    !snapshot.features.controls.includes('volume') || !range || volume === undefined) return;
  const max = Math.min(range.max, snapshot.status.maxVolume ?? range.max);
  if (direction === 'up' ? volume >= max : volume <= range.min) return;
  void session.execute({ type: 'volume', value: direction });
}

// iOS exposes output-volume changes, not a public physical-button event. Keep
// the phone at a midpoint so both buttons work even at its original endpoints.
// Midpoint callbacks are our own changes and must never become Yamaha writes.
export function captureVolumeButtons(output: VolumeOutput, onStep: (direction: Direction) => void, onFailure: () => void) {
  const anchor = 0.5;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
  let stopped = false;
  let armed = false;
  let changed = false;
  let original: number | undefined;
  let previous = anchor;
  let subscription: { remove(): void } | undefined;
  let pending = Promise.resolve();

  function fail() {
    if (!stopped) onFailure();
    stopped = true;
    subscription?.remove();
    void stop();
  }

  const ready = (async () => {
    // VolumeManager only reactivates on foreground if listeners survived
    // backgrounding. We deliberately detach them to restore phone volume.
    await output.setActive(true, false);
    if (stopped) return;
    const value = (await output.getVolume()).volume;
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error('Invalid volume');
    original = value;
    if (stopped) return;
    changed = true;
    await output.showNativeVolumeUI({ enabled: false });
    if (stopped) return;
    armed = near(value, anchor);
    subscription = output.addVolumeListener(({ volume }) => {
      if (stopped || !Number.isFinite(volume) || volume < 0 || volume > 1) return;
      if (near(volume, anchor)) { previous = anchor; armed = true; return; }
      if (!armed || near(volume, previous)) return;
      const direction = volume > previous ? 'up' : 'down';
      previous = volume;
      onStep(direction);
      pending = pending.then(async () => {
        if (stopped) return;
        await output.setVolume(anchor, { showUI: false });
        // Some routes coalesce the midpoint notification. A confirmed
        // reset makes the next identical volume-down value a new press.
        if (!stopped && previous !== anchor && near((await output.getVolume()).volume, anchor)) previous = anchor;
      }).catch(fail);
    });
    await output.setVolume(anchor, { showUI: false });
    if (!stopped) {
      // iOS schedules the slider update on the main queue.
      for (let attempt = 0; !near((await output.getVolume()).volume, anchor); attempt++) {
        if (stopped) return;
        if (attempt === 4) throw new Error('Volume capture unavailable');
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      armed = true;
    }
  })().catch(fail);

  let stopping: Promise<void> | undefined;
  function stop() {
    stopped = true;
    subscription?.remove();
    return stopping ??= (async () => {
      await ready;
      await pending;
      subscription?.remove();
      if (!changed) return;
      try {
        if (original !== undefined) await output.setVolume(original, { showUI: true });
      } catch { onFailure(); }
      try { await output.showNativeVolumeUI({ enabled: true }); }
      catch { onFailure(); }
    })();
  }
  return { ready, stop };
}
