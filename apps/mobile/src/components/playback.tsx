import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, View, useWindowDimensions } from 'react-native';
import { radius } from '@mosaicast/design';
import { demoStations } from '@mosaicast/musiccast';
import { sourceLabel } from '@mosaicast/i18n';
import { useApp } from '../state/app';
import { Button, Copy, IconButton, InfoDialog, Mosaic, styles } from './ui';
import { Icon } from './icon';

const frequency = (value?: number) => value === undefined ? 'FM' : `${Number((value / 1000).toFixed(2))} MHz`;

export function PlaybackPanel() {
  const { snapshot, colors, t, real, demoSignal, locale, activeRoom, controlsDisabled, busy, pendingCommand, execute } = useApp();
  const { width, height, fontScale } = useWindowDimensions();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [failedArtwork, setFailedArtwork] = useState<string>();
  if (!snapshot) return null;
  const { track, tuner, status } = snapshot;
  const on = status.power === 'on';
  const input = snapshot.features.sources.find(source => source.id === status.input);
  const radio = on && input?.tuner;
  const largeText = fontScale > 1.35;
  const compact = !largeText && (height < 700 || width > height || size.height < 240);
  const artSize = compact ? Math.min(128, Math.max(64, size.width * 0.4), Math.max(64, size.height)) : largeText ? 220 : Math.max(64, Math.min(440, size.width, size.height - 140));
  const powerDisabled = controlsDisabled || !snapshot.features.controls.includes('power');
  const poweringOn = pendingCommand?.type === 'power' && pendingCommand.value === 'on';
  const title = !on ? t('standby') : radio && tuner?.scanning ? 'DAB' : radio ? tuner?.station || (tuner?.band === 'fm' ? frequency(tuner.frequency) : tuner?.band.toUpperCase() || t('radio')) : track?.title || sourceLabel(locale, status.input, input?.name ?? status.input);
  const scanStatus = tuner?.scanning ? [t('scanningStations'), tuner.scanProgress !== undefined && `${tuner.scanProgress}%`].filter(Boolean).join(' ') : undefined;
  const reception = demoSignal === 'none' ? t('noStations') : demoSignal === 'weak' && tuner?.ready ? [t('weakSignal'), tuner.text].join(' · ') : undefined;
  const subtitle = !on ? t(real ? 'liveStandby' : 'standbyBody') : radio ? tuner ? scanStatus || reception || tuner.text || (tuner.ready ? tuner.band.toUpperCase() : t('radioNotReady')) : t('radioUnavailable') : track ? [track.artist, track.album].filter(Boolean).join(' · ') : t(real ? 'liveNoTrack' : 'noTrackBody');
  return <View testID="playback-panel" onLayout={event => setSize(event.nativeEvent.layout)} style={{ flex: 1, minHeight: largeText ? 380 : 88, minWidth: 0, justifyContent: 'center', gap: compact ? 12 : 16, alignItems: compact ? 'center' : 'stretch', flexDirection: compact ? 'row' : 'column' }}>
    {!on ? <Pressable accessibilityRole="button" accessibilityLabel={t('powerOn')}
      disabled={busy || powerDisabled} accessibilityState={{ disabled: busy || powerDisabled, busy: poweringOn }}
      onPress={() => void execute({ type: 'power', value: 'on' })}
      style={({ pressed }) => ({ width: artSize, height: artSize, alignSelf: 'center', borderRadius: radius.card,
        backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', opacity: powerDisabled ? 0.4 : pressed ? 0.7 : 1 })}>
      {poweringOn ? <ActivityIndicator size="large" color={colors.accentText}/> :
        <Icon name="power" size={artSize * 0.4} color={colors.accentText}/>}
      {artSize >= 120 && !largeText && <Copy color={colors.accentText}>{t('powerOn')}</Copy>}
    </Pressable> : <View style={{ width: artSize, height: artSize, alignSelf: 'center', borderRadius: radius.card, overflow: 'hidden', backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center', borderWidth: track?.artwork ? 0 : 1, borderColor: colors.border }}>
      {track?.artwork && failedArtwork !== track.artwork ? <Image source={{ uri: track.artwork }} accessibilityLabel={track.album || track.title} resizeMode="cover" onError={() => setFailedArtwork(track.artwork)} style={{ width: '100%', height: '100%' }}/>
        : track && !real ? <Mosaic fill variant={activeRoom === 'studio' ? 1 : 0}/>
        : radio && tuner?.band === 'fm' ? <Copy kind="title" lines={1} style={{ fontSize: Math.min(compact ? 22 : 48, artSize * 0.16), lineHeight: compact ? 30 : 58, letterSpacing: -1, textAlign: 'center' }}>{frequency(tuner.frequency)}</Copy>
        : <Icon name={radio ? 'radio' : 'music'} size={artSize * 0.4} color={colors.accent}/>}
    </View>}
    <View style={{ flex: compact ? 1 : undefined, minWidth: 0, gap: 4 }}>
      <Copy kind="label" lines={1}>{!on ? sourceLabel(locale, status.input, input?.name ?? status.input) : radio ? t('radio') : t('nowPlaying')}{on && track ? ` · ${t(track.playback === 'play' ? 'playing' : track.playback === 'pause' ? 'paused' : 'stopped')}` : ''}</Copy>
      <Copy kind={compact ? 'heading' : 'title'} lines={2}>{title}</Copy>
      <Copy kind="small" lines={on ? 2 : 4}>{subtitle}</Copy>
      {radio && tuner?.band === 'dab' && tuner.stationCount !== undefined && <Copy kind="small">{t('stationsFound')} · {tuner.stationCount}</Copy>}
      {on && track && track.duration !== undefined && track.duration > 0 && track.elapsed !== undefined &&
        <TrackProgress elapsed={track.elapsed} duration={track.duration} playing={real && !controlsDisabled && track.playback === 'play'} key={JSON.stringify([track.title, track.artist, track.elapsed, track.duration, track.playback])}/>}
    </View>
  </View>;
}

function TrackProgress({ elapsed, duration, playing }: { elapsed: number; duration: number; playing: boolean }) {
  const { colors, t } = useApp();
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setOffset(value => value + 1), 1000);
    return () => clearInterval(timer);
  }, [playing]);
  const position = Math.max(0, Math.min(duration, elapsed + offset));
  return <View style={{ height: 3, marginTop: 8, backgroundColor: colors.border, borderRadius: 2, overflow: 'hidden' }}
    accessible accessibilityRole="progressbar" accessibilityLabel={t('nowPlaying')} aria-valuemin={0} aria-valuemax={duration} aria-valuenow={position}>
    <View style={{ height: '100%', width: `${position / duration * 100}%`, backgroundColor: colors.accent }}/>
  </View>;
}

export function RadioControls() {
  const { snapshot, t, busy, pendingCommand, controlsDisabled, execute } = useApp();
  if (!snapshot?.features.tuner) return null;
  const { tuner } = snapshot;
  const features = snapshot.features.tuner;
  const disabled = controlsDisabled || snapshot.status.power !== 'on';
  const fm = tuner?.band === 'fm';
  const canTune = !!tuner && (fm ? !!features.fmRange && tuner.frequency !== undefined : tuner.ready);
  return <View style={{ gap: 8 }}>
    <View style={[styles.row, { gap: 8 }]}>
      {features.bands.map(band => <View key={band} style={{ flex: 1 }}><Button label={band.toUpperCase()} selected={tuner?.band === band} pending={busy} working={pendingCommand?.type === 'tunerBand' && pendingCommand.value === band} disabled={disabled || tuner?.scanning} onPress={() => void execute({ type: 'tunerBand', value: band })}/></View>)}
    </View>
    {tuner?.band === 'dab' && (!tuner.ready || tuner.scanning) && features.initialScan ? <Button label={t(tuner.scanning ? 'cancelScan' : 'scanStations')} pending={busy} working={pendingCommand?.type === 'tunerScan'} disabled={disabled} onPress={() => void execute({ type: 'tunerScan', value: tuner.scanning ? 'cancel' : 'start' })}/> : tuner && <View style={[styles.row, { gap: 8 }]}>
      <IconButton name="previous" label={t(fm ? 'seekDown' : 'previousStation')} pending={busy} working={pendingCommand?.type === (fm ? 'tunerTune' : 'tunerService') && pendingCommand.value === (fm ? 'auto_down' : 'previous')} disabled={disabled || !canTune} onPress={() => void execute(fm ? { type: 'tunerTune', value: 'auto_down' } : { type: 'tunerService', value: 'previous' })}/>
      {fm && <IconButton name="minus" label={t('tuneDown')} pending={busy} working={pendingCommand?.type === 'tunerTune' && pendingCommand.value === 'down'} disabled={disabled || !canTune} onPress={() => void execute({ type: 'tunerTune', value: 'down' })}/>}
      {!fm && features.initialScan ? <View style={{ flex: 1 }}><Button label={t('rescan')} pending={busy} working={pendingCommand?.type === 'tunerScan'} disabled={disabled} onPress={() => void execute({ type: 'tunerScan', value: 'start' })}/></View> :
      <Copy kind="small" lines={1} style={{ flex: 1, textAlign: 'center' }}>{fm ? frequency(tuner.frequency) : 'DAB'}</Copy>}
      {fm && <IconButton name="plus" label={t('tuneUp')} pending={busy} working={pendingCommand?.type === 'tunerTune' && pendingCommand.value === 'up'} disabled={disabled || !canTune} onPress={() => void execute({ type: 'tunerTune', value: 'up' })}/>}
      <IconButton name="next" label={t(fm ? 'seekUp' : 'nextStation')} pending={busy} working={pendingCommand?.type === (fm ? 'tunerTune' : 'tunerService') && pendingCommand.value === (fm ? 'auto_up' : 'next')} disabled={disabled || !canTune} onPress={() => void execute(fm ? { type: 'tunerTune', value: 'auto_up' } : { type: 'tunerService', value: 'next' })}/>
    </View>}
  </View>;
}

export function RadioPresetsButton() {
  const { snapshot, t, busy, pendingCommand, controlsDisabled, execute } = useApp();
  const { demoSignal } = useApp();
  const [presetsOpen, setPresetsOpen] = useState(false);
  if (!snapshot?.features.tuner?.presets) return null;
  const { tuner } = snapshot;
  const disabled = controlsDisabled || snapshot.status.power !== 'on';
  return <>
    <Button label={t(demoSignal ? 'stations' : 'presets')} disabled={disabled || tuner?.scanning} onPress={() => setPresetsOpen(true)}/>
    <InfoDialog visible={presetsOpen} title={t(demoSignal ? 'stations' : 'presets')} onClose={() => setPresetsOpen(false)}>
      {demoSignal ? <DemoStationList close={() => setPresetsOpen(false)}/> : <>
      {tuner?.station && <Copy kind="heading">{tuner.station}</Copy>}
      {tuner?.band === 'dab' && tuner.stationCount !== undefined && <Copy>{t('stationsFound')} · {tuner.stationCount}</Copy>}
      {tuner?.presets?.length ? tuner.presets.map(preset => <Button key={preset.slot} label={`${t('preset')} ${preset.slot} · ${preset.band === 'fm' ? frequency(preset.number) : 'DAB ' + preset.number}`} selected={tuner.preset === preset.slot && tuner.band === preset.band} pending={busy} working={pendingCommand?.type === 'tunerPreset' && pendingCommand.value === preset.slot} disabled={disabled || tuner.scanning} onPress={() => { void execute({ type: 'tunerPreset', value: preset.slot }).then(() => setPresetsOpen(false)); }}/>) : <Copy>{t(tuner?.presets ? 'noPresets' : 'radioUnavailable')}</Copy>}
      </>}
    </InfoDialog>
  </>;
}

function DemoStationList({ close }: { close: () => void }) {
  const { snapshot, demoSignal, changeDemoSignal, t, busy, execute, preferences, savePreferences } = useApp();
  const tuner = snapshot?.tuner;
  if (!demoSignal || !tuner) return null;
  const favorites = preferences.demoFavorites;
  const stations = demoStations.filter(s => s.band === tuner.band && tuner.presets?.some(p => p.slot === s.slot))
    .sort((a, b) => Number(favorites.includes(b.name)) - Number(favorites.includes(a.name)));
  return <>
    <Copy kind="label">{t('demoReception')}</Copy>
    <View style={[styles.row, { flexWrap: 'wrap', gap: 8 }]}>
      {(['strong', 'weak', 'none'] as const).map(signal => <View key={signal} style={{ flexGrow: 1 }}>
        <Button label={t(signal)} selected={demoSignal === signal} disabled={busy} onPress={() => changeDemoSignal(signal)}/>
      </View>)}
    </View>
    <Copy kind="label">{tuner.band.toUpperCase()} · {t('stationsFound')} · {stations.length}</Copy>
    {!stations.length && <Copy>{t('noStations')}</Copy>}
    {stations.map(({ name, slot, band, number }) => {
      const saved = favorites.includes(name);
      return <View key={name} style={[styles.row, { gap: 8 }]}>
        <View style={{ flex: 1 }}>
          <Button label={band === 'fm' ? `${name} · ${frequency(number)}` : name} selected={tuner.preset === slot}
            pending={busy} onPress={() => void execute({ type: 'tunerPreset', value: slot }).then(close)}/>
        </View>
        <View style={{ width: 48 }}>
          <Button label={saved ? '★' : '☆'} selected={saved} accessibilityLabel={`${t(saved ? 'removeFavorite' : 'addFavorite')} · ${name}`}
            onPress={() => void savePreferences({ demoFavorites: saved ? favorites.filter(item => item !== name) : [...favorites, name] })}/>
        </View>
      </View>;
    })}
  </>;
}
