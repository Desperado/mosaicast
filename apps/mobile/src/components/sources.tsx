import { Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { spacing, radius } from '@mosaicast/design';
import { sourceLabel } from '@mosaicast/i18n';
import { useApp } from '../state/app';
import { Copy, DemoBadge, IconButton, styles } from './ui';
import { Icon } from './icon';

export function Sources({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors, t, locale, snapshot, busy, pendingCommand, execute, real, controlsDisabled, recentSources } = useApp();
  const sheet = Platform.OS === 'ios';
  const sources = snapshot?.features.sources ?? [];
  const recent = recentSources.flatMap(id => sources.filter(item => item.id === id));
  const others = sources.filter(item => !recent.includes(item));
  function renderSource(source: typeof sources[number], tile: boolean) {
    if (!snapshot) return null;
    const icon = source.id === 'usb' || source.id === 'airplay' || source.id === 'bluetooth' ? source.id
      : source.tuner ? 'radio' : source.id === 'cd' ? 'listen' : source.networkPlayer ? 'music' : 'connection';
    const selected = source.id === snapshot.status.input;
    return <Pressable key={source.id} aria-busy={pendingCommand?.type === 'input' && pendingCommand.value === source.id} accessibilityRole="button" accessibilityLabel={sourceLabel(locale, source.id, source.name)} accessibilityState={{ selected, busy: pendingCommand?.type === 'input' && pendingCommand.value === source.id, disabled: busy || controlsDisabled || snapshot.status.power !== 'on' }}
      disabled={busy || controlsDisabled || snapshot.status.power !== 'on'} onPress={() => { if (selected) { onClose(); return; } void execute({ type: 'input', value: source.id }).then(onClose); }}
      style={({ pressed }) => ({ padding: spacing.small, minHeight: tile ? 84 : 48, width: tile ? 100 : undefined, borderRadius: radius.control, backgroundColor: selected ? colors.tint : colors.raised, opacity: pressed || controlsDisabled || snapshot.status.power !== 'on' ? 0.5 : 1, flexDirection: tile ? 'column' : 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.small })}>
      {pendingCommand?.type === 'input' && pendingCommand.value === source.id && <View pointerEvents="none" style={{ position: 'absolute', inset: 0, borderWidth: 2, borderRadius: 12, borderColor: colors.accent }}/>}
      <Icon name={icon} color={selected ? colors.accent : colors.muted}/>
      <View style={{ flex: tile ? undefined : 1, minWidth: 0 }}><Copy kind={tile ? 'small' : 'body'} style={tile ? { textAlign: 'center' } : undefined}>{sourceLabel(locale, source.id, source.name)}</Copy></View>
      {selected && !tile && <Icon name="check" color={colors.accent}/>}
    </Pressable>;
  }
  return <Modal visible={visible} animationType="slide" transparent={!sheet} presentationStyle={sheet ? 'pageSheet' : 'overFullScreen'} allowSwipeDismissal={sheet} onRequestClose={onClose}>
    <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: sheet ? colors.surface : '#00000088' }}>
      {!sheet && <Pressable accessible={false} onPress={onClose} style={{ flex: 1 }}/>}
      <SafeAreaView edges={['bottom', 'left', 'right']} accessibilityViewIsModal style={{ backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, flex: sheet ? 1 : undefined, maxHeight: sheet ? '100%' : '85%', width: '100%', maxWidth: 600, alignSelf: 'center' }}>
        <View style={[styles.spread, { padding: 12 }]}><Copy kind="heading" style={{ flex: 1 }}>{t('chooseSource')}</Copy>{!real && <DemoBadge/>}<IconButton name="close" label={t('close')} onPress={onClose}/></View>
        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
          {snapshot?.status.power === 'standby' && <Copy>{t('standbySources')}</Copy>}
          {recent.length > 0 && <>
            <Copy kind="label">{t('recentSources')}</Copy>
            <ScrollView horizontal contentContainerStyle={{ gap: spacing.small }}>{recent.map(source => renderSource(source, true))}</ScrollView>
            {others.length > 0 && <Copy kind="label">{t('sources')}</Copy>}
          </>}
          {others.map(source => renderSource(source, false))}
        </ScrollView>
      </SafeAreaView>
    </View>
  </Modal>;
}
