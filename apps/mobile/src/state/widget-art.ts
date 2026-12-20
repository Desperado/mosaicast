import { Asset } from 'expo-asset';
import { fetch } from 'expo/fetch';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { widgetsDirectory } from 'expo-widgets';

// Use validated receiver or catalog artwork and bundled demo assets. Keep two
// thumbnails so an older widget render can finish while the next is prepared.
let slot = 0;
export async function saveCover(url: string | number, signal: AbortSignal) {
  if (!widgetsDirectory || signal.aborted) return;
  const abort = new AbortController();
  const stop = () => abort.abort();
  signal.addEventListener('abort', stop);
  const timeout = setTimeout(stop, 5000);
  const source = new File(Paths.cache, `mosaicast-${Date.now()}.jpg`);
  try {
    let uri = source.uri;
    if (typeof url === 'number') {
      const asset = await Asset.fromModule(url).downloadAsync();
      if (!asset.localUri) return;
      uri = asset.localUri;
    } else {
      const response = await fetch(url, { signal: abort.signal, credentials: 'omit', redirect: 'error' });
      if (!response.ok || !response.body) return;
      const reader = response.body.getReader();
      source.create();
      const file = source.open();
      try {
        let size = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 4 * 1024 * 1024 || abort.signal.aborted) return;
          await file.writeBytes(value);
        }
      } finally { file.close(); }
    }
    const context = ImageManipulator.manipulate(uri, { maxWidth: 240, maxHeight: 240 });
    const bitmap = await context.renderAsync();
    const thumbnail = new File((await bitmap.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 })).uri);
    try {
      if (abort.signal.aborted) return;
      const target = new File(widgetsDirectory, `album-${slot}.jpg`);
      if (target.exists) target.delete();
      await thumbnail.copy(target);
      slot = 1 - slot;
      return target.uri;
    } finally { thumbnail.delete(); }
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
    stop();
    if (source.exists) source.delete();
  }
}
