import { NowPlayingProvider } from '../components/now-playing';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AppProvider, useApp } from '../state/app';

export default function Layout() {
  return <GestureHandlerRootView><AppProvider><NowPlayingProvider><Navigation/></NowPlayingProvider></AppProvider></GestureHandlerRootView>;
}
function Navigation() {
  const { theme, colors } = useApp();
  return <><StatusBar style={theme === 'dark' ? 'light' : 'dark'}/><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}/></>;
}
