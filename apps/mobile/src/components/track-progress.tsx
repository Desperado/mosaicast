import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import { useApp } from '../state/app';
import { Copy } from './ui';

function time(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export function TrackProgress({ elapsed, duration, playing }: { elapsed: number; duration: number; playing: boolean }) {
  const { colors, t, demoPosition, seekDemo, snapshot, execute, pendingCommand, preferences, busy, controlsDisabled } = useApp();
  const [tick, setTick] = useState(() => ({ elapsed, value: demoPosition?.() ?? elapsed }));
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!hint) return;
    const timeout = setTimeout(() => setHint(false), 3500);
    return () => clearTimeout(timeout);
  }, [hint]);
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
  const track = snapshot?.track;
  const server = preferences.connection === 'direct' && snapshot?.status.input === 'server' &&
    snapshot.features.sources.some(source => source.id === 'server' && source.networkPlayer);
  const seekable = !!demoPosition || (server && !!track && track.playback !== 'stop' && Number.isSafeInteger(duration));
  function seek(seconds: number) {
    if (demoPosition) seekDemo(seconds);
    else if (seekable && track) void execute({ type: 'seek', value: seconds, track });
  }
  const pending = pendingCommand?.type === 'seek' ? pendingCommand.value : undefined;
  const position = preview ?? pending ?? clamp(tick.elapsed === elapsed ? tick.value : elapsed);
  const ratio = position / duration;
  const enabled = seekable && !busy && !controlsDisabled && width > 16;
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
      seek(next);
    } else setPreview(next);
  }
  const clock: import('react-native').TextStyle = { fontVariant: ['tabular-nums'], fontSize: 12 };
  if (hint && !seekable) return <Pressable onPress={() => setHint(false)} style={{ minHeight: 44, justifyContent: 'center', marginVertical: -8 }}>
    <Copy kind="small" accessibilityRole="alert">{t('seekUnavailable')}</Copy>
  </Pressable>;
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: -8 }}>
    <Copy kind="small" style={clock} color={preview === undefined ? colors.muted : colors.text}>{time(position)}</Copy>
    <View accessible accessibilityRole={seekable ? 'adjustable' : 'progressbar'} accessibilityLabel={t(seekable ? 'seek' : 'nowPlaying')}
      aria-valuemin={0} aria-valuemax={duration} aria-valuenow={position} aria-valuetext={time(position)}
      accessibilityActions={enabled ? [{ name: 'increment' }, { name: 'decrement' }] : undefined}
      onAccessibilityAction={({ nativeEvent }) => { if (enabled) seek(clamp(position + (nativeEvent.actionName === 'increment' ? 5 : -5))); }}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      accessibilityHint={!seekable ? t('seekUnavailable') : undefined}
      onStartShouldSetResponder={() => enabled}
      onResponderTerminationRequest={() => false}
      onResponderGrant={event => {
        left.current = event.nativeEvent.pageX - event.nativeEvent.locationX;
        move(event);
      }}
      onResponderStart={({ nativeEvent }) => { if (nativeEvent.touches.length > 1) cancel(); }}
      onResponderMove={event => move(event)}
      onResponderRelease={event => move(event, true)}
      onResponderTerminate={cancel}
      style={{ height: 44, flex: 1, justifyContent: 'center', ...Platform.select({ web: { touchAction: 'pan-y' } }) }}>
      {!seekable && !controlsDisabled && <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={() => setHint(true)}/>}
      <View pointerEvents="none" style={{ marginHorizontal: 8, height: thickness, borderRadius: 4, backgroundColor: colors.border }}>
        <View style={{ height: thickness, borderRadius: 4, backgroundColor: colors.accent, width: `${ratio * 100}%` }}/>
        {seekable && <View style={{ position: 'absolute', top: thickness / 2 - radius, left: `${ratio * 100}%`, marginLeft: -radius, width: radius * 2, height: radius * 2, borderRadius: radius, backgroundColor: colors.accent }}/>}
      </View>
    </View>
    <Copy kind="small" style={clock}>{time(duration)}</Copy>
  </View>;
}
