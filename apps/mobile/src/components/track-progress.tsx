import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, GestureStateManager, useManualGesture } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useApp } from '../state/app';
import { Copy } from './ui';

const trackInset = 8;

export function time(seconds: number) {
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
  const holding = useSharedValue(false);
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
  const enabled = seekable && !busy && !controlsDisabled && width > trackInset * 2;
  function seek(seconds: number) {
    if (!enabled) return;
    if (demoPosition) seekDemo(seconds);
    else if (track) void execute({ type: 'seek', value: seconds, track });
  }
  function finish(seconds: number) {
    setPreview(undefined);
    seek(seconds);
  }
  function positionAt(x: number) {
    'worklet';
    const fraction = (x - trackInset) / (width - trackInset * 2);
    return Math.round(Math.max(0, Math.min(1, fraction)) * duration);
  }
  const scrub = useManualGesture({
    enabled,
    shouldCancelWhenOutside: false,
    onBegin: ({ handlerTag }) => {
      // Android delivers the first touch before the handler reaches BEGAN.
      if (holding.get()) GestureStateManager.activate(handlerTag);
    },
    onTouchesDown: ({ changedTouches: [finger], handlerTag, numberOfTouches }) => {
      if (!finger || numberOfTouches !== 1) {
        holding.set(false);
        GestureStateManager.fail(handlerTag);
        return;
      }
      holding.set(true);
      scheduleOnRN(setPreview, positionAt(finger.x));
    },
    onTouchesMove: ({ changedTouches: [finger] }) => {
      if (finger && holding.get()) scheduleOnRN(setPreview, positionAt(finger.x));
    },
    onTouchesUp: ({ changedTouches: [finger], handlerTag }) => {
      if (!finger || !holding.get()) return;
      holding.set(false);
      scheduleOnRN(finish, positionAt(finger.x));
      GestureStateManager.deactivate(handlerTag);
    },
    onTouchesCancel: ({ handlerTag }) => {
      if (!holding.get()) return;
      holding.set(false);
      GestureStateManager.fail(handlerTag);
    },
    onFinalize: () => {
      holding.set(false);
      scheduleOnRN(setPreview, undefined);
    },
  });
  const pending = pendingCommand?.type === 'seek' ? pendingCommand.value : undefined;
  const selection = enabled ? preview : undefined;
  const position = selection ?? pending ?? clamp(playing && tick.elapsed === elapsed ? tick.value : elapsed);
  const ratio = position / duration;
  const thickness = selection === undefined ? 4 : 8;
  const radius = selection === undefined ? 6 : 10;
  const clock: import('react-native').TextStyle = { fontVariant: ['tabular-nums'], fontSize: 12 };
  if (hint && !seekable) return <Pressable onPress={() => setHint(false)} style={{ minHeight: 44, justifyContent: 'center', marginVertical: -8 }}>
    <Copy kind="small" accessibilityRole="alert">{t('seekUnavailable')}</Copy>
  </Pressable>;
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: -8 }}>
    <View style={{ justifyContent: 'center' }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={{ opacity: 0 }}>
        <Copy kind="small" style={clock}>{time(duration)}</Copy>
      </View>
      <Copy kind="small" style={[clock, { position: 'absolute' }]} color={selection === undefined ? colors.muted : colors.text}>{time(position)}</Copy>
    </View>
    <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)} style={{ flex: 1 }}>
      <GestureDetector gesture={scrub} touchAction="none">
        <View accessible accessibilityRole={seekable ? 'adjustable' : 'progressbar'} accessibilityLabel={t(seekable ? 'seek' : 'nowPlaying')}
          aria-valuemin={0} aria-valuemax={duration} aria-valuenow={position} aria-valuetext={time(position)}
          accessibilityActions={enabled ? [{ name: 'increment' }, { name: 'decrement' }] : undefined}
          onAccessibilityAction={({ nativeEvent }) => {
            const action = nativeEvent.actionName;
            if (action === 'increment' || action === 'decrement') seek(clamp(position + (action === 'increment' ? 5 : -5)));
          }}
          accessibilityHint={!seekable ? t('seekUnavailable') : undefined}
          style={{ height: 44, justifyContent: 'center' }}>
          {!seekable && !controlsDisabled && <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={() => setHint(true)}/>}
          <View pointerEvents="none" style={{ marginHorizontal: trackInset, height: thickness, borderRadius: 4, backgroundColor: colors.border }}>
            <View style={{ height: thickness, borderRadius: 4, backgroundColor: colors.accent, width: `${ratio * 100}%` }}/>
            {seekable && <View style={{ position: 'absolute', top: thickness / 2 - radius, left: `${ratio * 100}%`, marginLeft: -radius, width: radius * 2, height: radius * 2, borderRadius: radius, backgroundColor: colors.accent }}/>}
          </View>
        </View>
      </GestureDetector>
    </View>
    <Copy kind="small" style={clock}>{time(duration)}</Copy>
  </View>;
}
