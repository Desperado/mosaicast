import { BrowseError, type BrowseErrorCode } from './browsing';
import { CompanionError } from './companion';
import { CommandRejectedError } from './command-error';
import type { BrowseAction, BrowsePage, Command, Controller, Snapshot } from './types';

export interface DeviceState {
  host?: string;
  snapshot?: Snapshot;
  phase: 'disconnected' | 'connecting' | 'connected' | 'stale';
  busy: boolean;
  pendingCommand?: Command;
  refreshing?: boolean;
  needsRefresh: boolean;
  error?: 'connectError' | 'bridgeError' | 'readError' | 'uncertainError' | 'refreshRequired' | 'companionBusy' | 'commandRejected';
  outcome?: 'confirmed' | 'accepted' | 'bluetoothSearchStarted';
  browse?: BrowsePage;
  browseError?: BrowseErrorCode;
  browseAccepted?: boolean;
}

// Owns one connection. Generation checks discard replies after disconnect or replacement.
export class DeviceSession {
  state: DeviceState = { phase: 'disconnected', busy: false, needsRefresh: false };
  private controller?: Controller;
  private generation = 0;
  private foreground = true;
  private changed = false;
  private stopListening?: () => void;
  private stopWatching?: () => void;
  private reading?: Promise<void>;
  private nextPoll = 0;
  private nextFullRead = 0;
  private pollFailures = 0;
  private scanUntil = 0;
  constructor(private readonly create: (host: string) => Controller, private readonly notify: (state: DeviceState) => void = () => {}, private readonly now = Date.now) {}
  private update(patch: Partial<DeviceState>) { this.state = { ...this.state, ...patch }; this.notify(this.state); }

  private schedulePoll(failed = false) {
    this.pollFailures = failed ? this.pollFailures + 1 : 0;
    const scanning = this.state.snapshot?.bluetooth?.updating && this.now() < this.scanUntil;
    const delay = failed ? Math.min(120000, 5000 * 2 ** (this.pollFailures - 1)) : scanning ? 3000 : 5000;
    this.nextPoll = this.now() + delay;
  }

  private listen(controller: Controller) {
    if (!this.foreground || !controller.listen) return;
    const generation = this.generation;
    try {
      this.stopListening = controller.listen(() => {
        if (generation === this.generation && this.foreground) this.changed = true;
      });
    } catch { /* Event registration is optional. Polling still works. */ }
  }

  private stopEvents() {
    this.stopListening?.();
    this.stopListening = undefined;
    this.changed = false;
  }

  setForeground(foreground: boolean) {
    if (foreground === this.foreground) return;
    this.foreground = foreground;
    if (!foreground) this.stopEvents();
    else if (this.controller) {
      this.listen(this.controller);
      this.nextFullRead = 0;
      this.changed = true;
    }
  }

  // The one-second app tick coalesces bursts. Keep a pending change while
  // a command or read is in flight, but never override uncertainty or backoff.
  async poll() {
    if (!this.foreground || this.reading || this.state.busy || this.state.needsRefresh) return;
    if (this.now() < this.nextPoll && (!this.changed || this.pollFailures)) return;
    this.changed = false;
    await this.refresh(false);
  }

  async connect(host: string): Promise<boolean> {
    if (this.state.busy) return false;
    const generation = ++this.generation;
    this.stopEvents();
    this.stopWatching?.();
    this.controller?.close?.();
    this.reading = undefined;
    this.scanUntil = 0;
    this.controller = undefined;
    this.state = { host, phase: 'connecting', busy: true, needsRefresh: false };
    this.notify(this.state);
    let created: Controller | undefined;
    try {
      const controller = this.create(host); created = controller;
      this.listen(controller);
      const snapshot = await controller.read();
      if (generation !== this.generation) { controller.close?.(); return false; }
      this.controller = controller;
      if (!this.stopListening) this.listen(controller);
      this.update({ snapshot, phase: 'connected', busy: false });
      this.nextFullRead = this.now() + 30000;
      this.schedulePoll();
      this.stopWatching = controller.watch?.(observed => {
        if (generation !== this.generation) return;
        this.update({ ...(observed.snapshot ? { snapshot: observed.snapshot } : {}),
          ...('browse' in observed ? { browse: observed.browse } : {}),
          phase: observed.stale ? 'stale' : 'connected', needsRefresh: observed.needsRefresh || (this.state.needsRefresh && this.state.error === 'uncertainError'),
          ...(observed.needsRefresh ? { error: this.state.error === 'uncertainError' ? 'uncertainError' : 'refreshRequired' }
            : this.state.error === 'refreshRequired' ? { error: undefined } : {}) });
      });
      return true;
    } catch (error) {
      if (generation === this.generation) this.stopEvents();
      created?.close?.();
      if (generation === this.generation) this.update({ phase: 'disconnected', busy: false, error: error instanceof Error && error.name === 'BridgeUnavailableError' ? 'bridgeError' : 'connectError' });
      return false;
    }
  }

  setActive(active: boolean) { this.controller?.setActive?.(active); }

  disconnect() {
    this.stopEvents();
    this.stopWatching?.(); this.stopWatching = undefined;
    this.controller?.close?.();
    ++this.generation;
    this.reading = undefined;
    this.scanUntil = 0;
    this.controller = undefined;
    this.state = { phase: 'disconnected', busy: false, needsRefresh: false };
    this.notify(this.state);
  }

  async refresh(explicit = true) {
    if (!this.controller || this.state.busy || (!explicit && this.state.needsRefresh)) return;
    if (!explicit && this.reading) return this.reading;
    const generation = this.generation, controller = this.controller, previous = this.reading;
    // Silent polls leave controls enabled; an explicit Refresh reserves the session.
    if (explicit) this.update({ busy: true, refreshing: true, outcome: undefined });
    const request = (async () => {
      let failed = false;
      try {
        // Never overlap device work: an explicit Refresh waits for an in-flight silent read.
        await previous;
        if (generation !== this.generation) return;
        const full = explicit || this.now() >= this.nextFullRead || this.state.snapshot?.bluetooth?.updating;
        const snapshot = await (explicit && controller.reconcile ? controller.reconcile() : full ? controller.read() : controller.read('playback'));
        if (generation === this.generation && full) this.nextFullRead = this.now() + 30000;
        if (generation === this.generation) this.update({ snapshot, phase: 'connected', needsRefresh: !explicit && this.state.needsRefresh, error: !explicit && this.state.needsRefresh ? this.state.error : undefined,
          ...(this.state.needsRefresh ? { browse: undefined, browseError: undefined, browseAccepted: false } : {}) });
      } catch (error) {
        failed = true;
        if (generation === this.generation) this.update({ phase: 'stale', error: this.state.needsRefresh ? this.state.error : error instanceof Error && error.name === 'BridgeUnavailableError' ? 'bridgeError' : 'readError' });
      } finally {
        if (generation === this.generation) {
          this.schedulePoll(failed);
          if (explicit) this.update({ busy: false, refreshing: false });
        }
      }
    })();
    this.reading = request;
    try { await request; }
    finally { if (this.reading === request) this.reading = undefined; }
  }

  // Reserve the action immediately, then wait for an in-flight silent read.
  // Never overlap device work or silently discard an enabled control's tap.
  // Callers skip this when idle so the action dispatches in the same turn.
  private async afterRead(generation: number) {
    await this.reading;
    return generation === this.generation && this.state.phase === 'connected' && !this.state.needsRefresh;
  }

  async execute(command: Command) {
    if (!this.controller || this.state.busy || this.state.phase !== 'connected' || this.state.needsRefresh) return;
    const generation = this.generation;
    const controller = this.controller;
    this.update({ busy: true, pendingCommand: command, error: undefined, outcome: undefined });
    try {
      if (this.reading && !await this.afterRead(generation)) return;
      const snapshot = await controller.execute(command);
      if (generation === this.generation) {
        if (command.type === 'bluetoothScan') this.scanUntil = this.now() + 30000;
        this.update({ snapshot, outcome: command.type === 'bluetoothScan' ? 'bluetoothSearchStarted' : (command.type === 'music' && ['favorite', 'playlist'].includes(command.value)) || (command.type === 'playback' && ['next', 'previous'].includes(command.value)) || ['tunerTune', 'tunerService', 'tunerPreset', 'tunerScan'].includes(command.type) ? 'accepted' : 'confirmed' });
      }
    } catch (error) {
      if (generation === this.generation) {
        if (error instanceof CommandRejectedError || (error instanceof CompanionError && ['busy', 'invalid', 'sequence'].includes(error.code))) {
          this.update({ error: error instanceof CompanionError && error.code === 'busy' ? 'companionBusy' : 'commandRejected' });
        } else if (error instanceof CompanionError && ['reconcile', 'generation', 'offline'].includes(error.code)) {
          // These replies reject the operation before any Yamaha write.
          this.update({ phase: 'stale', needsRefresh: true, error: 'refreshRequired' });
        } else this.update({ phase: 'stale', needsRefresh: true, error: 'uncertainError' });
      }
    } finally {
      if (generation === this.generation) {
        if (this.state.phase === 'connected' && !this.state.needsRefresh) this.schedulePoll();
        this.update({ busy: false, pendingCommand: undefined });
      }
    }
  }

  async playQueue(index = 0) {
    const controller = this.controller;
    if (!controller?.playQueue || this.state.busy || this.state.phase !== 'connected' || this.state.needsRefresh) return;
    const generation = this.generation;
    this.update({ busy: true });
    try {
      if (this.reading && !await this.afterRead(generation)) return;
      const queue = await controller.playQueue(index);
      if (generation === this.generation && this.state.phase === 'connected' && !this.state.needsRefresh) return queue;
    } finally {
      if (generation === this.generation) this.update({ busy: false });
    }
  }

  async loadBrowse(input: string, index = 0, takeover = false) {
    if (!this.controller || this.state.busy || this.state.phase !== 'connected' || this.state.needsRefresh) return;
    const generation = this.generation;
    const controller = this.controller;
    this.update({ busy: true, browseError: undefined, browseAccepted: false });
    try {
      if (this.reading && !await this.afterRead(generation)) return;
      const browse = await controller.browse(input, index, takeover);
      if (generation === this.generation) this.update({ browse });
    } catch (error) {
      if (generation === this.generation) this.update({
        browse: error instanceof BrowseError && error.code === 'companionOwned' && this.state.browse?.input === input ? this.state.browse : undefined,
        browseError: error instanceof BrowseError ? error.code : 'browseReadError',
      });
    } finally { if (generation === this.generation) this.update({ busy: false }); }
  }

  async browseAction(action: BrowseAction) {
    if (!this.controller || this.state.busy || this.state.phase !== 'connected' || this.state.needsRefresh) return;
    const generation = this.generation;
    const controller = this.controller;
    this.update({ busy: true, browseError: undefined, browseAccepted: false });
    try {
      if (this.reading && !await this.afterRead(generation)) return;
      const result = await controller.browseAction(action);
      if (generation === this.generation) this.update({ browse: result.page, ...(result.snapshot ? { snapshot: result.snapshot } : {}), browseAccepted: action.type === 'play' });
    } catch (error) {
      const code = error instanceof BrowseError ? error.code : 'uncertainError';
      if (generation === this.generation) this.update({ browse: undefined, browseError: code,
        ...(code === 'uncertainError' ? { phase: 'stale', needsRefresh: true, error: 'uncertainError' } : {}) });
    } finally { if (generation === this.generation) this.update({ busy: false }); }
  }
}
