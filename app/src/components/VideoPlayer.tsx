import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Video, { type VideoRef } from 'react-native-video';
import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react-native';
import Text from '../ui/Text';
import { useTokens } from '../theme';
import { formatDuration } from '../utils/helpers';
import { authedSource } from '../api/session';

interface VideoPlayerProps {
  uri: string;
  style?: StyleProp<ViewStyle>;
}

export default function VideoPlayer({ uri, style }: VideoPlayerProps) {
  const t = useTokens();
  const videoRef = useRef<VideoRef>(null);
  const [paused, setPaused] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const [barWidth, setBarWidth] = useState(0);

  const progress = duration > 0 ? currentTime / duration : 0;
  const seekBy = (s: number) =>
    videoRef.current?.seek(Math.min(Math.max(currentTime + s, 0), duration));

  return (
    <Pressable style={[styles.container, style]} onPress={() => setShowControls((s) => !s)}>
      <Video
        ref={videoRef}
        source={authedSource(uri)}
        style={styles.video}
        paused={paused}
        resizeMode="contain"
        onLoad={(data) => {
          setDuration(data.duration);
          setLoading(false);
        }}
        onProgress={(data) => setCurrentTime(data.currentTime)}
        onBuffer={({ isBuffering }) => setLoading(isBuffering)}
        onError={() => {
          setLoading(false);
          setError(true);
        }}
        repeat
      />

      {loading ? (
        <View style={styles.overlay}>
          <ActivityIndicator color={t.accent} size="large" />
        </View>
      ) : null}
      {error ? (
        <View style={styles.overlay}>
          <Text variant="body" color="#fff" center>
            This video could not be played.{'\n'}Try Download instead.
          </Text>
        </View>
      ) : null}

      {showControls && !loading && !error ? (
        <>
          <View style={styles.center} pointerEvents="box-none">
            <Pressable
              onPress={() => seekBy(-10)}
              hitSlop={10}
              style={styles.round}
              accessibilityLabel="Back 10 seconds"
            >
              <RotateCcw size={24} color="#fff" />
            </Pressable>
            <Pressable
              onPress={() => setPaused((p) => !p)}
              style={[styles.round, styles.play]}
              accessibilityLabel={paused ? 'Play' : 'Pause'}
            >
              {paused ? (
                <Play size={32} color="#fff" fill="#fff" />
              ) : (
                <Pause size={32} color="#fff" fill="#fff" />
              )}
            </Pressable>
            <Pressable
              onPress={() => seekBy(10)}
              hitSlop={10}
              style={styles.round}
              accessibilityLabel="Forward 10 seconds"
            >
              <RotateCw size={24} color="#fff" />
            </Pressable>
          </View>
          <View style={styles.bottom}>
            <Pressable
              style={styles.track}
              onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
              onPress={(e) =>
                barWidth && videoRef.current?.seek((e.nativeEvent.locationX / barWidth) * duration)
              }
              hitSlop={{ top: 12, bottom: 12 }}
            >
              <View
                style={[styles.fill, { backgroundColor: t.accent, width: `${progress * 100}%` }]}
              />
            </Pressable>
            <Text variant="tiny" color="#fff">
              {formatDuration(currentTime)} / {formatDuration(duration)}
            </Text>
          </View>
        </>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: '#000', overflow: 'hidden' },
  video: { width: '100%', height: '100%' },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  center: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 40,
  },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  play: { width: 72, height: 72, borderRadius: 36 },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: 16,
    paddingBottom: 32,
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  track: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.3)',
    overflow: 'hidden',
  },
  fill: { height: '100%' },
});
