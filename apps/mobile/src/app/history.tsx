import { useState } from 'react';
import { FlatList, View } from 'react-native';
import { spacing } from '@mosaicast/design';
import { sourceLabel } from '@mosaicast/i18n';
import { Button, Copy, Screen, styles } from '../components/ui';
import { useApp } from '../state/app';

export default function History() {
  const { listens, clearListens, t, locale, snapshot } = useApp();
  const [confirm, setConfirm] = useState(false);
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'long' });
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
  return <Screen title={t('listenHistory')}>
    <FlatList data={listens} keyExtractor={(item, i) => item.at + '-' + i}
      ListEmptyComponent={<Copy>{t('emptyListens')}</Copy>}
      renderItem={({ item, index }) => <View style={{ paddingVertical: spacing.small, gap: spacing.small }}>
        {(!index || day.format(item.at) !== day.format(listens[index - 1].at)) &&
          <Copy kind="heading" accessibilityRole="header">{day.format(item.at)}</Copy>}
        <View style={styles.row}>
          <Copy kind="small">{time.format(item.at)}</Copy>
          <View style={{ flex: 1 }}>
            <Copy lines={2}>{item.title}</Copy>
            <Copy kind="small" lines={2}>{[item.artist, item.album,
              sourceLabel(locale, item.input, snapshot?.features.sources.find(s => s.id === item.input)?.name ?? item.input)].filter(Boolean).join(' · ')}</Copy>
          </View>
        </View>
      </View>}/>
    {!!listens.length && <Button label={t(confirm ? 'confirmClearListens' : 'clearListens')} onPress={() => {
      if (confirm) clearListens();
      setConfirm(!confirm);
    }}/>}
  </Screen>;
}
