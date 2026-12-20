import { HStack, Image, Button, ProgressView, Text, VStack } from '@expo/ui/swift-ui';
import { buttonStyle, accessibilityLabel, containerBackground, widgetURL, cornerRadius, font, frame, labelsHidden, lineLimit, padding, resizable } from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, createWidget, type LiveActivityEnvironment } from 'expo-widgets';
import { placeholder, type PlayerCard } from '../state/widget-data';

function HomeCard(props: PlayerCard) {
  'widget';
  return <HStack spacing={12} modifiers={[
    containerBackground({ type: 'material', material: 'regular' }, 'widget'),
    widgetURL(props.link || 'mosaicast:///listen'),
  ]}>
    {props.cover ? <Image uiImage={props.cover} modifiers={[resizable(), frame({ width: 88, height: 88 }), cornerRadius(12)]}/> :
      <Image systemName="music.note" size={34} color="#818cf8"/>}
    <VStack alignment="leading" spacing={4}>
      <Text modifiers={[font({ size: 12, weight: 'medium' }), lineLimit(1)]}>{props.label}</Text>
      <Text modifiers={[font({ size: 17, weight: 'bold' }), lineLimit(1)]}>{props.title}</Text>
      <Text modifiers={[font({ size: 13 }), lineLimit(1)]}>{props.artist}</Text>
      {props.buttons && props.labels ? <HStack spacing={6}>
        <Button target={props.buttons.previous} modifiers={[buttonStyle('plain'), accessibilityLabel(props.labels.previous)]}>
          <Image systemName="backward.fill" size={19} modifiers={[frame({ width: 44, height: 44 })]}/>
        </Button>
        <Button target={props.buttons.toggle} modifiers={[buttonStyle('plain'), accessibilityLabel(props.labels.toggle)]}>
          <Image systemName={props.playing ? 'pause.circle.fill' : 'play.circle.fill'} color="#818cf8" size={38} modifiers={[frame({ width: 44, height: 44 })]}/>
        </Button>
        <Button target={props.buttons.next} modifiers={[buttonStyle('plain'), accessibilityLabel(props.labels.next)]}>
          <Image systemName="forward.fill" size={19} modifiers={[frame({ width: 44, height: 44 })]}/>
        </Button>
      </HStack> : null}
    </VStack>
  </HStack>;
}

function LiveCard(props: PlayerCard, environment: LiveActivityEnvironment) {
  'widget';
  const controls = props.buttons && props.labels ? <HStack spacing={6}>
    <Button target={props.buttons.previous} modifiers={[buttonStyle('plain'), accessibilityLabel(props.labels.previous)]}>
      <Image systemName="backward.fill" size={19} modifiers={[frame({ width: 44, height: 44 })]}/>
    </Button>
    <Button target={props.buttons.toggle} modifiers={[buttonStyle('plain'), accessibilityLabel(props.labels.toggle)]}>
      <Image systemName={props.playing ? 'pause.circle.fill' : 'play.circle.fill'} color="#818cf8" size={38} modifiers={[frame({ width: 44, height: 44 })]}/>
    </Button>
    <Button target={props.buttons.next} modifiers={[buttonStyle('plain'), accessibilityLabel(props.labels.next)]}>
      <Image systemName="forward.fill" size={19} modifiers={[frame({ width: 44, height: 44 })]}/>
    </Button>
  </HStack> : null;
  const fresh = !environment.isStale;
  const symbol = !fresh ? 'clock' : props.playing ? 'waveform' : 'pause.fill';
  const detail = <VStack alignment="leading" spacing={4}>
    <Text modifiers={[font({ size: 12 }), lineLimit(1)]}>{fresh ? props.status : props.label}</Text>
    <Text modifiers={[font({ size: 16, weight: 'bold' }), lineLimit(1)]}>{props.title}</Text>
    <Text modifiers={[font({ size: 13 }), lineLimit(1)]}>{props.artist}</Text>
    {fresh && props.start && props.end ? <ProgressView modifiers={[labelsHidden()]} countsDown={false} timerInterval={{ lower: new Date(props.start), upper: new Date(props.end) }}/> : null}
  </VStack>;
  const art = props.cover ? <Image uiImage={props.cover} modifiers={[resizable(), frame({ width: 58, height: 58 }), cornerRadius(8)]}/> : <Image systemName="music.note" size={26}/>;
  return {
    banner: <VStack spacing={2} modifiers={[padding({ all: 8 })]}>
      <HStack spacing={12}>{art}{detail}</HStack>
      {controls}
    </VStack>,
    compactLeading: props.cover ? <Image uiImage={props.cover} modifiers={[resizable(), frame({ width: 21, height: 21 }), cornerRadius(4)]}/> : <Image systemName="music.note"/>,
    compactTrailing: fresh ? <HStack spacing={3}>
      <Image systemName={symbol} size={11} color="#818cf8"/>
      <Text modifiers={[font({ size: 12, weight: 'medium' }), lineLimit(1), frame({ maxWidth: 62 }), accessibilityLabel(props.title)]}>{props.title}</Text>
    </HStack> : <Image systemName={symbol} color="#818cf8"/>,
    minimal: <Image systemName={symbol}/>,
    expandedLeading: art,
    expandedCenter: detail,
    expandedBottom: controls ?? undefined,
  };
}

export const widget = createWidget('MosaicastPlayer', HomeCard, placeholder);
export const activity = createLiveActivity('MosaicastListening', LiveCard);
