import { useState } from 'react';
import { Platform, Switch, View } from 'react-native';
import { Host, Picker } from '@expo/ui';
import { Link, router } from 'expo-router';
import { useApp } from '../state/app';
import { ActionRow, Card, Copy, InfoDialog, LoadingScreen, Screen, ScrollArea, styles } from '../components/ui';

export default function Settings() {
  const { t, colors, ready, preferences, savePreferences } = useApp();

  const [aboutOpen, setAboutOpen] = useState(false);
  if (!ready) return <LoadingScreen/>;
  return <Screen title={t('settings')}>
    <ScrollArea>
      <ActionRow icon="connection" label={t('connection')} detail={preferences.mode === 'device' ? preferences.address : t('demo')} onPress={() => router.push('/connection')}/>
      <Card>
        <Preference title={t('appearance')} value={preferences.appearance} options={['system', 'light', 'dark']}
          label={value => t(value)} onChange={appearance => void savePreferences({ appearance })}/>
        <Preference title={t('language')} value={preferences.language} options={['system', 'en', 'uk']}
          label={value => t(value === 'en' ? 'english' : value === 'uk' ? 'ukrainian' : 'system')} onChange={language => void savePreferences({ language })}/>
        {Platform.OS !== 'web' && <View style={styles.spread}>
          <View style={{ flex: 1 }}>
            <Copy kind="label">{t('playerWidget')}</Copy>
            <Copy kind="small">{t(Platform.OS === 'ios' ? 'activityHint' : 'widgetHint')}</Copy>
          </View>
          <Switch accessibilityLabel={t('playerWidget')} value={preferences.playerWidget}
            onValueChange={playerWidget => void savePreferences({ playerWidget })}/>
        </View>}
      </Card>
      <ActionRow icon="queue" label={t('listenHistory')} onPress={() => router.push('/history')}/>
      <ActionRow label={t('about')} onPress={() => setAboutOpen(true)}/>
      <ActionRow label={t('showWelcome')} onPress={() => router.push('/?welcome=1')}/>
    </ScrollArea>
    <InfoDialog visible={aboutOpen} title={t('about')} onClose={() => setAboutOpen(false)}>
      <Copy>{t('aboutBody')}</Copy>
      <Copy kind="label">{t('author')}</Copy>
      <Copy>
        <Link href="https://desperado.github.io/" target="_blank" rel="noopener noreferrer"
          style={{ color: colors.accent, textDecorationLine: 'underline' }}>
          {t('authorName')}
        </Link>
      </Copy>
    </InfoDialog>
  </Screen>;
}

function Preference<T extends string>({ title, value, options, label, onChange }: {
  title: string; value: T; options: T[]; label: (option: T) => string; onChange: (option: T) => void;
}) {
  const { theme, colors } = useApp();
  return <View style={[styles.spread, { flexWrap: 'wrap', minHeight: 48 }]}>
    <Copy>{title}</Copy>
    <Host colorScheme={theme} seedColor={colors.accent} matchContents>
      <Picker selectedValue={value} onValueChange={onChange}>
        {options.map(option => <Picker.Item key={option} value={option} label={label(option)}/>)}
      </Picker>
    </Host>
  </View>;
}
