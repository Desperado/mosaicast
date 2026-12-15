import { Pressable, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { sourceLabel } from '@mosaicast/i18n';
import { demoRooms, useApp } from '../../state/app';
import { ActionRow, Button, Card, Copy, DemoBadge, IconButton, Screen, ScrollArea, styles } from '../../components/ui';
import { Icon } from '../../components/icon';

export default function Rooms() {
  const { colors, t, locale, activeRoom, setActiveRoom, snapshots, snapshot, real, deviceState, preferences, connect } = useApp();
  const { width, height } = useWindowDimensions();
  async function switchDevice(host: string) {
    if (await connect(host)) router.navigate('/(tabs)/listen');
  }
  function open(room: typeof activeRoom) { setActiveRoom(room); router.navigate('/(tabs)/listen'); }
  return <Screen tab header={<View style={styles.spread}><Copy kind="heading">{t('roomsTitle')}</Copy><View style={styles.row}>{!real && <DemoBadge/>}<IconButton name="settings" label={t('settings')} onPress={() => router.push('/settings')}/></View></View>}
    footer={snapshot?.status.power === 'on' && snapshot.track && <Pressable accessibilityRole="button" accessibilityLabel={`${t('nowPlaying')}: ${snapshot.track.title}`} onPress={() => open(activeRoom)}>
      <Card style={{ backgroundColor: colors.tint }}><View style={styles.row}><Icon name="listen" color={colors.accent}/><View style={{ flex: 1, minWidth: 0 }}><Copy kind="small" lines={1}>{real ? snapshot.model : t(activeRoom === 'studio' ? 'studio' : 'livingRoom')}</Copy><Copy lines={1}>{snapshot.track.title}</Copy></View><Icon name="forward" color={colors.accent}/></View></Card>
    </Pressable>}>
    {real ? <ScrollArea>
      {deviceState.host && <ActionRow icon="rooms" label={snapshot?.model ?? preferences.receivers.find(d => d.host === deviceState.host)?.model ?? 'Yamaha'}
        disabled={deviceState.busy} onPress={() => !snapshot && preferences.connection === 'direct' ? void switchDevice(deviceState.host!) : open('device')}
        detail={[t(deviceState.phase === 'connecting' ? 'connecting' : deviceState.phase !== 'connected' ? 'disconnected' : snapshot?.status.power === 'standby' ? 'standby' : 'connected'), deviceState.host].join(' · ')}/>}
      {deviceState.phase === 'disconnected' && deviceState.error && <Copy accessibilityRole="alert">{t(deviceState.error)}</Copy>}
      {preferences.connection === 'direct' && preferences.receivers.filter(d => d.host !== deviceState.host).map(device =>
        <ActionRow key={device.host} icon="connection" label={device.model} detail={device.host}
          accessibilityLabel={`${device.model} · ${device.host}`} disabled={deviceState.busy} onPress={() => void switchDevice(device.host)}/>)}
    </ScrollArea> : <View style={{ flexDirection: width > height ? 'row' : 'column', gap: 8 }}>
    {demoRooms.map(room => {
      const state = snapshots[room];
      const source = state?.features.sources.find(value => value.id === state.status.input);
      return <Pressable key={room} style={width > height ? { flex: 1 } : undefined} accessibilityRole="button" accessibilityLabel={`${t('openRoom')}: ${t(room)}`} accessibilityState={{ selected: room === activeRoom }} onPress={() => open(room)}>
        <Card style={{ borderColor: room === activeRoom ? colors.accent : colors.border }}>
          <View style={styles.spread}><Copy kind="heading" lines={1} style={{ flex: 1 }}>{t(room)}</Copy><Icon name={room === activeRoom ? 'check' : 'forward'} color={room === activeRoom ? colors.accent : colors.muted}/></View>
          <Copy lines={1}>{state?.status.power === 'standby' ? t('standby') : state?.track?.title ?? t('noTrack')}</Copy>
          <Copy kind="small" lines={1}>{source ? sourceLabel(locale, source.id, source.name) : t('loading')} · {t('volume')} {state?.status.volume ?? '—'}</Copy>
        </Card>
      </Pressable>;
    })}</View>}
    <Button label={t('addDevice')} icon="plus" disabled={real && deviceState.busy} onPress={() => router.push('/connection')}/>
  </Screen>;
}
