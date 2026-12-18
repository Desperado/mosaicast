import { useEffect, useRef, useState } from 'react';
import { Platform, View, type GestureResponderEvent } from 'react-native';
import { useApp } from '../state/app';
import { Copy } from './ui';

function time(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export function TrackProgress({ elapsed, duration, playing }: { elapsed: number; duration: number; playing: boolean }) {
  const { colors, t, demoPosition, seekDemo, busy, controlsDisabled } = useApp();
  const [tick, setTick] = useState(() => ({ elapsed, value: demoPosition?.() ?? elapsed }));
  const [preview, setPreview] = useState<number>();
  const [width, setWidth] = useState(0);
  const left = useRef<number | null>(null);
  useEffect(() => {
    if (!playing) return;
    const start = Date.now();
    const timer = setInterval(() => {
      const value = demoPosition?.() ?? elapsed + Math.floor((Date.now() - start) / 1000);
      setTick({ elapsed, value });
    }, 1000);
    return () => clearInterval(timer);
  }, [demoPosition, elapsed, playing]);

  const clamp = (n: number) => Math.min(duration, Math.max(0, Math.round(n)));
  const position = preview ?? clamp(tick.elapsed === elapsed ? tick.value : elapsed);
  const ratio = position / duration;
  const enabled = !!demoPosition && !busy && !controlsDisabled && width > 16;
  const thickness = preview === undefined ? 4 : 8;
  const radius = preview === undefined ? 6 : 10;
  function cancel() {
    left.current = null;
    setPreview(undefined);
  }
  function move({ nativeEvent: e }: GestureResponderEvent, release = false) {
    if (!enabled || left.current === null || e.touches.length > 1) return cancel();
    const next = clamp((e.pageX - left.current - 8) * duration / (width - 16));
    if (release) {
      cancel();
      seekDemo(next);
    } else setPreview(next);
  }
  const clock: import('react-native').TextStyle = { fontVariant: ['tabular-nums'], fontSize: 12 };
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: -8 }}>
    <Copy kind="small" style={clock} color={preview === undefined ? colors.muted : colors.text}>{time(position)}</Copy>
    <View accessible accessibilityRole={demoPosition ? 'adjustable' : 'progressbar'} accessibilityLabel={t(demoPosition ? 'seek' : 'nowPlaying')}
      aria-valuemin={0} aria-valuemax={duration} aria-valuenow={position} aria-valuetext={time(position)}
      accessibilityActions={enabled ? [{ name: 'increment' }, { name: 'decrement' }] : undefined}
      onAccessibilityAction={({ nativeEvent }) => { if (enabled) seekDemo(clamp(position + (nativeEvent.actionName === 'increment' ? 5 : -5))); }}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      onStartShouldSetResponder={() => enabled}
      onResponderGrant={event => {
        left.current = event.nativeEvent.pageX - event.nativeEvent.locationX;
        move(event);
      }}
      onResponderStart={({ nativeEvent }) => { if (nativeEvent.touches.length > 1) cancel(); }}
      onResponderMove={event => move(event)}
      onResponderRelease={event => move(event, true)}
      onResponderTerminate={cancel}
      style={{ height: 44, flex: 1, justifyContent: 'center', ...Platform.select({ web: { touchAction: 'pan-y' } }) }}>
      <View pointerEvents="none" style={{ marginHorizontal: 8, height: thickness, borderRadius: 4, backgroundColor: colors.border }}>
        <View style={{ height: thickness, borderRadius: 4, backgroundColor: colors.accent, width: `${ratio * 100}%` }}/>
        {!!demoPosition && <View style={{ position: 'absolute', top: thickness / 2 - radius, left: `${ratio * 100}%`, marginLeft: -radius, width: radius * 2, height: radius * 2, borderRadius: radius, backgroundColor: colors.accent }}/>}
      </View>
    </View>
    <Copy kind="small" style={clock}>{time(duration)}</Copy>
  </View>;
}
