import { demoStations, privateIPv4, type DiscoveredDevice } from '@mosaicast/musiccast';

const maxReceivers = 32;

// Newly selected receivers come first. Store labels and addresses only.
export function rememberReceivers(current: DiscoveredDevice[], incoming: DiscoveredDevice[]): DiscoveredDevice[] {
  const saved = new Map<string, DiscoveredDevice>();
  for (const device of [...incoming, ...current]) {
    if (!device || typeof device.host !== 'string' || !privateIPv4(device.host) || saved.has(device.host)) continue;
    const model = typeof device.model === 'string' ? device.model.trim().slice(0, 80) : '';
    saved.set(device.host, { host: device.host, model: model || 'Yamaha' });
    if (saved.size === maxReceivers) break;
  }
  return [...saved.values()];
}

export type Listen = { room: string; input: string; title: string; artist: string; album: string; at: number };

export interface Preferences {
  version: 1;
  appearance: 'system' | 'light' | 'dark';
  language: 'system' | 'en' | 'uk';
  playerWidget: boolean;
  demoStarted: boolean;
  demoFavorites: string[];
  mode: 'demo' | 'device';
  address: string;
  connection?: 'direct' | 'companion';
  receivers: DiscoveredDevice[];
  hiddenBluetoothDevices: string[];
  listens: Listen[];
  recentSources: { room: string; inputs: string[] }[];
}

export const defaults: Preferences = { version: 1, appearance: 'system', language: 'system', playerWidget: true, demoStarted: false, demoFavorites: [], mode: 'demo', address: '', connection: 'direct', receivers: [], hiddenBluetoothDevices: [], listens: [], recentSources: [] };
export const preferencesKey = 'mosaicast.preferences.v1';

export function parsePreferences(raw: string | null): Preferences {
  if (raw === null) return { ...defaults };
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1) throw new Error('Invalid preferences');
  const record = value as Record<string, unknown>;
  const address = typeof record.address === 'string' && privateIPv4(record.address) ? record.address : '';
  const legacy = record.mode === 'device' && record.connection !== 'companion' && address ? [{ host: address, model: 'Yamaha' }] : [];
  return {
    ...defaults,
    appearance: record.appearance === 'light' || record.appearance === 'dark' ? record.appearance : 'system',
    language: record.language === 'en' || record.language === 'uk' ? record.language : 'system',
    demoFavorites: demoStations.map(s => s.name).filter(name => Array.isArray(record.demoFavorites) && record.demoFavorites.includes(name)),
    playerWidget: record.playerWidget !== false,
    demoStarted: record.demoStarted === true,
    mode: record.mode === 'device' ? 'device' : 'demo',
    connection: record.connection === 'companion' ? 'companion' : 'direct',
    address,
    receivers: rememberReceivers([], Array.isArray(record.receivers) ? record.receivers : legacy),
    listens: Array.isArray(record.listens) ? record.listens.slice(0, 200).flatMap(entry => {
      if (!entry || !Number.isSafeInteger(entry.at) || entry.at < 0 || entry.at > 8640000000000000 ||
          typeof entry.room !== 'string' || (!['livingRoom', 'studio'].includes(entry.room) && !privateIPv4(entry.room)) ||
          ![entry.input, entry.title, entry.artist, entry.album].every(v => typeof v === 'string' && v.length <= 512)) return [];
      const { at, room, input, title, artist, album } = entry;
      return [{ at, room, input, title, artist, album }];
    }) : [],
    recentSources: Array.isArray(record.recentSources) ? record.recentSources.slice(0, 34).flatMap(entry => {
      if (!entry || typeof entry.room !== 'string' || !Array.isArray(entry.inputs) ||
          (!['livingRoom', 'studio'].includes(entry.room) && !privateIPv4(entry.room))) return [];
      const inputs = entry.inputs.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 80);
      return [{ room: entry.room, inputs: [...new Set<string>(inputs)].slice(0, 4) }];
    }) : [],
    hiddenBluetoothDevices: Array.isArray(record.hiddenBluetoothDevices)
      ? [...new Set(record.hiddenBluetoothDevices.filter((key): key is string => typeof key === 'string' && /^\d{1,3}(?:\.\d{1,3}){3}\/[\da-f]{12}$/i.test(key)).map(key => key.toUpperCase()))].slice(-512)
      : [],
  };
}

// These keys only filter the app's list; they never unpair a device on Yamaha.
export function bluetoothDeviceKey(host: string, address: string): string {
  return `${host}/${address.toUpperCase()}`;
}

export function updateHiddenBluetoothDevices(current: string[], host: string, address?: string): string[] {
  return address
    ? [...new Set([...current, bluetoothDeviceKey(host, address)])].slice(-512)
    : current.filter(key => !key.startsWith(`${host}/`));
}

export function resolveLanguage(preference: Preferences['language'], systemLanguage: string | null | undefined): 'en' | 'uk' {
  return preference === 'system' ? (systemLanguage?.split('-')[0].toLowerCase() === 'uk' ? 'uk' : 'en') : preference;
}

export function resolveAppearance(preference: Preferences['appearance'], systemAppearance: string | null | undefined): 'light' | 'dark' {
  return preference === 'system' ? (systemAppearance === 'dark' ? 'dark' : 'light') : preference;
}

// Keep asynchronous storage writes ordered. A rejected write must not poison the queue.
export function preferenceWriter(write: (value: string) => Promise<void>) {
  let pending = Promise.resolve();
  return (preferences: Preferences): Promise<void> => {
    const value = JSON.stringify(preferences);
    const result = pending.then(() => write(value));
    pending = result.catch(() => undefined);
    return result;
  };
}
