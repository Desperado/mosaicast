import type { Command, TunerBand, TunerPreset, TunerState } from './types';

export type DemoSignal = 'strong' | 'weak' | 'none';
export const demoStations: readonly (TunerPreset & { name: string; text: string })[] = [
  { band: 'fm', slot: 1, number: 94500, name: 'Tide FM', text: 'Marrow Coast · Silver Bay' },
  { band: 'fm', slot: 2, number: 101200, name: 'Orchard FM', text: 'June Pines · Golden Hour' },
  { band: 'fm', slot: 3, number: 104650, name: 'Lunar FM', text: 'Blue Comet · Orbit' },
  { band: 'dab', slot: 1, number: 100, name: 'Harbour Jazz', text: 'Nina Reed Trio · After Rain' },
  { band: 'dab', slot: 2, number: 110, name: 'Glasshouse', text: 'Soft Echo · Drift' },
  { band: 'dab', slot: 3, number: 120, name: 'Meadow Folk', text: 'June Pines · Willow' },
  { band: 'dab', slot: 4, number: 130, name: 'Night Tram', text: 'Mono River · Last Stop' },
];

export class DemoRadio {
  signal: DemoSignal = 'strong';
  private band: TunerBand = 'fm';
  private number = 94500;
  private progress?: number;

  private get stations() {
    return demoStations.filter(s => s.band === this.band && (this.signal === 'strong' || (this.signal === 'weak' && s.slot <= 2)));
  }

  snapshot(): TunerState {
    const stations = this.stations;
    const scanning = this.progress !== undefined;
    const current = scanning ? undefined : stations.find(s => s.number === this.number);
    return {
      band: this.band, frequency: this.band === 'fm' ? this.number : undefined,
      station: current?.name ?? '', text: current?.text ?? '', preset: current?.slot,
      scanning, scanProgress: this.progress, ready: !scanning && !!current,
      stationCount: this.band === 'dab' ? Math.floor(stations.length * (this.progress ?? 100) / 100) : undefined,
      presets: scanning ? [] : stations.map(({ slot, number, band }) => ({ slot, number, band })),
    };
  }

  setSignal(signal: DemoSignal) {
    if (this.progress !== undefined) return;
    this.signal = signal;
    if (!this.stations.some(s => s.number === this.number)) this.number = this.stations[0]?.number ?? this.number;
  }

  advance() {
    if (this.progress !== undefined) this.progress = this.progress === 100 ? undefined : this.progress + 5;
  }

  execute(command: Extract<Command, { type: `tuner${string}` }>) {
    if (command.type === 'tunerScan') {
      if (this.band !== 'dab') throw new Error('DAB scan unavailable.');
      this.progress = command.value === 'start' ? 0 : undefined;
      return;
    }
    if (this.progress !== undefined) throw new Error('Scan in progress.');
    if (command.type === 'tunerBand') {
      if (this.band !== command.value) {
        this.band = command.value;
        this.number = demoStations.find(s => s.band === this.band)!.number;
      }
      return;
    }
    const stations = this.stations;
    if (command.type === 'tunerPreset') {
      const station = stations.find(s => s.slot === command.value);
      if (!station) throw new Error('Station unavailable.');
      this.number = station.number;
    } else if (command.type === 'tunerTune' && !command.value.startsWith('auto')) {
      this.number = Math.max(87500, Math.min(108000, this.number + (command.value === 'up' ? 50 : -50)));
    } else if (stations.length) {
      const forward = command.value === 'auto_up' || command.value === 'next';
      if (!forward) stations.reverse();
      this.number = (stations.find(s => forward ? s.number > this.number : s.number < this.number) ?? stations[0]).number;
    }
  }
}
