import { Box, Column, Image, Row, Text } from '@expo/ui/jetpack-compose';
import { background, cornerRadius, fillMaxSize, paddingAll, openURL, size } from '@expo/ui/jetpack-compose/modifiers';
import { createWidget, type LiveActivityFactory } from 'expo-widgets';
import { placeholder, type PlayerCard } from '../state/widget-data';

// Android. Metro selects player-widget.ios.tsx on iPhone.
function HomeCard(props: PlayerCard) {
  'widget';
  return <Row verticalAlignment="center" modifiers={[fillMaxSize(), background('#18181b'), cornerRadius(18), paddingAll(6), openURL(props.link || 'mosaicast:///listen')]}>
    {props.cover ? <Image source={{ uri: props.cover }} modifiers={[size(54, 54), cornerRadius(10)]}/> :
      <Text color="#818cf8" style={{ fontSize: 32 }}>♪</Text>}
    <Column modifiers={[paddingAll(4)]}>
      <Text color="#a1a1aa" style={{ fontSize: 12 }} maxLines={1}>{props.label}</Text>
      <Text color="#fafafa" style={{ fontSize: 16, fontWeight: 'bold' }} maxLines={1}>{props.title}</Text>
      <Text color="#a1a1aa" style={{ fontSize: 13 }} maxLines={1}>{props.artist}</Text>
      {props.buttons ? <Row verticalAlignment="center">
        <Box contentAlignment="center" modifiers={[size(44, 44), openURL(props.buttons.previous)]}>
          <Text color="#fafafa" style={{ fontSize: 17 }}>◀◀</Text>
        </Box>
        <Box contentAlignment="center" modifiers={[size(44, 44), background('#6259ed'), cornerRadius(22), openURL(props.buttons.toggle)]}>
          <Text color="#ffffff" style={{ fontSize: 20 }}>{props.playing ? 'Ⅱ' : '▶'}</Text>
        </Box>
        <Box contentAlignment="center" modifiers={[size(44, 44), openURL(props.buttons.next)]}>
          <Text color="#fafafa" style={{ fontSize: 17 }}>▶▶</Text>
        </Box>
      </Row> : null}
    </Column>
  </Row>;
}

export const widget = createWidget('MosaicastPlayer', HomeCard, placeholder);
export const activity: LiveActivityFactory<PlayerCard> | undefined = undefined;
