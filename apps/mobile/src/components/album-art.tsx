import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Modal, Platform, StyleSheet, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useKeepAwake } from 'expo-keep-awake';
import { radius, spacing } from '@mosaicast/design';
import type { Track } from '@mosaicast/musiccast';
import { useApp } from '../state/app';
import { Copy, IconButton, styles } from './ui';
import { Icon } from './icon';
import { TrackProgress, time } from './track-progress';
import { demoCover } from '../state/demo-cover';
import { sourceLabel } from '@mosaicast/i18n';

export function Transport({ track }: { track: Track }) {
  const { t, preferences, busy, pendingCommand, controlsDisabled, execute } = useApp();
  const { height } = useWindowDimensions();
  const pending = pendingCommand?.type === 'playback' ? pendingCommand.value : undefined;
  const toggle = track.playback === 'play' ? 'pause' : 'play';
  const cd = track.cd && preferences.connection === 'direct';
  const scan = (value: 'reverse' | 'forward') => cd && <IconButton name={value === 'forward' ? 'fastForward' : 'rewind'}
    size={44} label={t(value === 'forward' ? 'cdForward' : 'cdRewind')} pending={busy}
    working={pendingCommand?.type === 'cdScan' && pendingCommand.value === value} disabled={controlsDisabled || track.playback !== 'play'}
    onPress={() => void execute({ type: 'cdScan', value })}/>;
  return <View style={[styles.row, { alignSelf: 'center', gap: cd ? 4 : 24, paddingVertical: 4 }]}>
    <IconButton name="previous" label={t('previousTrack')} pending={busy} working={pending === 'previous'} disabled={controlsDisabled} onPress={() => void execute({ type: 'playback', value: 'previous' })}/>
    {scan('reverse')}
    <IconButton name={toggle} label={t(toggle)} size={cd || height < 740 ? 56 : 72} primary pending={busy} working={pending === 'play' || pending === 'pause'} disabled={controlsDisabled} onPress={() => void execute({ type: 'playback', value: toggle })}/>
    {scan('forward')}
    <IconButton name="next"  label={t('nextTrack')} pending={busy} working={pending === 'next'} disabled={controlsDisabled} onPress={() => void execute({ type: 'playback', value: 'next' })}/>
  </View>;
}

type Point = { x: number; y: number; time: number };

function Artwork({ track, uri, size, toggle, onError, full = false }: {
  track: Track; uri?: string; size: number; toggle: () => void; onError: () => void; full?: boolean;
}) {
  const { t, colors, real, busy, controlsDisabled, execute } = useApp();
  const start = useRef<Point | null>(null);
  const tap = useRef<Point | null>(null);
  const [offset] = useState(() => new Animated.Value(0));
  function cancel() {
    start.current = null;
    tap.current = null;
    Animated.spring(offset, { toValue: 0, speed: 24, bounciness: 2, useNativeDriver: Platform.OS !== 'web' }).start();
  }
  function release({ nativeEvent: e }: GestureResponderEvent) {
    const origin = start.current;
    const previous = tap.current;
    cancel();
    if (!origin || busy || controlsDisabled || e.touches.length) return;
    const dx = e.pageX - origin.x, dy = e.pageY - origin.y;
    if (Math.abs(dx) >= Math.min(54, size * 0.35) && Math.abs(dx) > Math.abs(dy) * 1.6) {
      void execute({ type: 'playback', value: dx < 0 ? 'next' : 'previous' });
    } else if (Date.now() - origin.time < 350 && Math.hypot(dx, dy) < 12) {
      if (previous && origin.time - previous.time < 330 && Math.hypot(origin.x - previous.x, origin.y - previous.y) < 32) toggle();
      else tap.current = { ...origin, time: Date.now() };
    }
  }
  return <View style={{ width: size, height: size, alignSelf: 'center', borderRadius: radius.card, overflow: 'hidden', backgroundColor: colors.tint }}>
    <View testID={full ? 'large-cover' : 'album-cover'} accessible accessibilityRole="image"
      accessibilityLabel={track.album || track.title || t('nowPlaying')} accessibilityHint={t('artHint')}
      style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', ...Platform.select({ web: { touchAction: 'pan-y' } }) }]}
      onStartShouldSetResponder={() => !busy && !controlsDisabled}
      onResponderGrant={({ nativeEvent: e }) => { start.current = { x: e.pageX, y: e.pageY, time: Date.now() }; }}
      onResponderStart={({ nativeEvent: e }) => { if (e.touches.length > 1) cancel(); }}
      onResponderMove={({ nativeEvent: e }) => {
        if (!start.current) return;
        const dx = e.pageX - start.current.x;
        if (Math.abs(e.pageY - start.current.y) > Math.max(24, Math.abs(dx))) return cancel();
        offset.setValue(Math.max(-size / 5, Math.min(size / 5, dx / 3)));
      }}
      onResponderTerminate={cancel} onResponderRelease={release}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { transform: [{ translateX: offset }], justifyContent: 'center', alignItems: 'center' }]}>
        {uri ? <Image source={{ uri }} resizeMode="cover" onError={onError} style={StyleSheet.absoluteFill}/> :
          real ? <Icon name="music" size={size * 0.4} color={colors.accent}/> : <Image source={demoCover(track.title)} style={{ width: size, height: size }}/>}
      </Animated.View>
    </View>
    {!full && <View style={{ position: 'absolute', right: 4, bottom: 4 }}>
      <IconButton name="expand" label={t('expandArt')} size={44} disabled={controlsDisabled} onPress={toggle}/>
    </View>}
  </View>;
}

export function AlbumArt({ track, size }: { track: Track; size: number }) {
  const { commandError, controlsDisabled, snapshot, activeRoom, deviceState } = useApp();
  const [full, setFull] = useState(false);
  const [failed, setFailed] = useState<string>();
  const uri = failed === track.artwork ? undefined : track.artwork;
  const key = JSON.stringify([activeRoom, deviceState.host, snapshot?.status.input, track.cd?.number, track.title, track.artist, track.album, track.artwork]);
  const available = !commandError && !controlsDisabled;
  const props = { track, uri, onError: () => setFailed(track.artwork) };
  return <>
    <Artwork key={key} {...props} size={size} toggle={() => setFull(true)}/>
    {full && available && <Modal animationType="fade" onRequestClose={() => setFull(false)} supportedOrientations={['portrait', 'landscape']}>
      <Immersive {...props} trackKey={key} close={() => setFull(false)}/>
    </Modal>}
  </>;
}

function Immersive({ track, trackKey, uri, close, onError }: { track: Track; trackKey: string; uri?: string; close: () => void; onError: () => void }) {
  const { colors, t, snapshot, locale, real } = useApp();
  const input = snapshot?.status.input ?? '';
  const background = uri ? { uri } : real ? undefined : demoCover(track.title);
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  const [space, setSpace] = useState(0);
  useKeepAwake(undefined, { suppressDeactivateWarnings: true });
  return <GestureHandlerRootView testID="immersive" style={{ flex: 1, backgroundColor: colors.background }} accessibilityViewIsModal>
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: 0.32, justifyContent: 'center', overflow: 'hidden' }]}>
      {background && <Image source={background} blurRadius={50} style={[StyleSheet.absoluteFill, { width: '100%', height: '100%', transform: [{ scale: 1.15 }] }]}/>}
    </View>
    <SafeAreaView style={{ flex: 1, padding: spacing.medium, gap: spacing.small }}>
      <View style={styles.spread}>
        <Copy kind="label" lines={1} style={{ flex: 1 }} color={colors.text}>{t('nowPlaying')} · {sourceLabel(locale, input, input)}</Copy>
        <IconButton name="close" size={44} label={t('collapseArt')} onPress={close}/>
      </View>
      <View style={{ flex: 1, flexDirection: landscape ? 'row' : 'column', gap: spacing.medium }}>
        <View style={{ flex: 1, minHeight: 0, justifyContent: 'center' }} onLayout={({ nativeEvent: { layout } }) => setSpace(Math.floor(Math.min(layout.width, layout.height)))}>
          {space > 0 && <Artwork key={trackKey} full track={track} size={space} uri={uri} onError={onError} toggle={close}/>}
        </View>
        <View style={{ flex: landscape ? 1 : undefined, minWidth: 0, justifyContent: 'center', gap: spacing.small }}>
          <ScrollingTitle key={track.title} title={track.title || t('noTrack')}/>
          <Copy lines={1} color={colors.muted}>{[track.artist, track.album].filter(Boolean).join(' · ')}</Copy>
          {track?.cd && !track.duration && <Copy kind="small">{time(track.elapsed ?? 0)}</Copy>}
          {!!track.duration && track.duration > 0 && track.elapsed !== undefined &&
            <TrackProgress key={JSON.stringify([trackKey, track.duration])} elapsed={track.elapsed} duration={track.duration} playing={track.playback === 'play'}/>}
          <Transport track={track}/>
        </View>
      </View>
    </SafeAreaView>
  </GestureHandlerRootView>;
}

function ScrollingTitle({ title }: { title: string }) {
  const [reduce, setReduce] = useState(true);
  const [width, setWidth] = useState(0);
  const [content, setContent] = useState(0);
  const [x] = useState(() => new Animated.Value(0));
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduce);
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => listener.remove();
  }, []);
  useEffect(() => {
    x.setValue(0);
    if (reduce || !width || content <= width) return;
    const move = (toValue: number) => Animated.timing(x, { toValue, duration: Math.max(1200, (content - width) * 32), easing: Easing.linear, useNativeDriver: Platform.OS !== 'web', isInteraction: false });
    const loop = Animated.loop(Animated.sequence([Animated.delay(1500), move(width - content), Animated.delay(1000), move(0)]));
    loop.start();
    return () => loop.stop();
  }, [x, width, content, reduce]);
  return <View testID="track-title" style={{ overflow: 'hidden' }} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
    {reduce ? <Copy kind="title" lines={2}>{title}</Copy> :
      <Animated.View style={{ flexDirection: 'row', transform: [{ translateX: x }] }}>
        <View style={{ flexShrink: 0 }} onLayout={e => setContent(e.nativeEvent.layout.width)}><Copy kind="title" lines={1}>{title}</Copy></View>
      </Animated.View>}
  </View>;
}
