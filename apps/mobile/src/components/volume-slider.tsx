import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { useApp } from '../state/app';

export function VolumeSlider({ min, max, step, value, label, disabled, preview, onPreview }: {
  min: number; max: number; step: number; value: number; label: string; disabled: boolean;
  preview?: number; onPreview: (value?: number) => void;
}) {
  const { colors, execute } = useApp();
  const [width, setWidth] = useState(0);
  const start = useRef<number | null>(null);
  useEffect(() => () => onPreview(undefined), [onPreview]);
  const level = preview ?? value;
  const travel = width - 20;
  const ratio = Math.max(0, Math.min(1, (level - min) / (max - min)));
  const available = !disabled && travel > 0;
  function target(x: number) {
    // Relative dragging avoids a jump when a finger lands away from the thumb.
    if (start.current === null || !available || Math.abs(x - start.current) < 4) return value;
    const steps = Math.round((value - min + (x - start.current) / travel * (max - min)) / step);
    return min + Math.max(0, Math.min(Math.floor((max - min) / step), steps)) * step;
  }
  function cancel() {
    start.current = null;
    onPreview(undefined);
  }
  function commit(next: number) {
    if (available && next !== value && next >= min && next <= max) void execute({ type: 'volume', value: next });
  }
  return <View accessible accessibilityRole="adjustable" accessibilityLabel={label}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={level} accessibilityState={{ disabled }}
    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    onAccessibilityAction={({ nativeEvent }) => commit(value + (nativeEvent.actionName === 'increment' ? step : -step))}
    onLayout={event => setWidth(event.nativeEvent.layout.width)}
    onStartShouldSetResponder={() => available}
    onResponderGrant={event => { start.current = event.nativeEvent.pageX; }}
    onResponderMove={event => onPreview(target(event.nativeEvent.pageX))}
    onResponderTerminate={cancel}
    onResponderRelease={event => {
      const next = target(event.nativeEvent.pageX);
      cancel();
      commit(next);
    }}
    style={{ height: 44, marginVertical: -8, justifyContent: 'center', opacity: disabled ? 0.4 : 1, ...Platform.select({ web: { touchAction: 'pan-y' } }) }}>
    <View pointerEvents="none" style={{ marginHorizontal: 10, height: 5, borderRadius: 3, backgroundColor: colors.border }}>
      <View style={{ width: `${ratio * 100}%`, height: 5, borderRadius: 3, backgroundColor: colors.accent }}/>
      <View style={{ position: 'absolute', top: -7.5, left: `${ratio * 100}%`, marginLeft: -10, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.accent }}/>
    </View>
  </View>;
}
