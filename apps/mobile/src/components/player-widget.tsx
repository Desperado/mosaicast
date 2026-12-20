import { Column, Image, Row, Text } from '@expo/ui/jetpack-compose';
import { background, cornerRadius, fillMaxSize, paddingAll, createModifier, openURL, size } from '@expo/ui/jetpack-compose/modifiers';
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
      {props.buttons && props.labels ? <Row verticalAlignment="center">
        <Image source={{ uri: 'mosaicast_previous' }} contentDescription={props.labels.previous}
          modifiers={[size(48, 48), createModifier('clickable', { target: props.buttons.previous }), paddingAll(10)]}/>
        <Image source={{ uri: props.playing ? 'mosaicast_pause' : 'mosaicast_play' }} contentDescription={props.labels.toggle}
          modifiers={[size(48, 48), background('#6259ed'), cornerRadius(24), createModifier('clickable', { target: props.buttons.toggle }), paddingAll(8)]}/>
        <Image source={{ uri: 'mosaicast_next' }} contentDescription={props.labels.next}
          modifiers={[size(48, 48), createModifier('clickable', { target: props.buttons.next }), paddingAll(10)]}/>
      </Row> : null}
    </Column>
  </Row>;
}

export const widget = createWidget('MosaicastPlayer', HomeCard, placeholder);
export const activity: LiveActivityFactory<PlayerCard> | undefined = undefined;
