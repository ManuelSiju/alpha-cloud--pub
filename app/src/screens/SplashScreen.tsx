import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSplashAnimation, useLoadingDots } from '../animations/logoAnimations';
import Logo from '../components/Logo';
import Text from '../ui/Text';
import { getPinMode, useAuthStore } from '../store/authStore';
import { spacing, useTokens } from '../theme';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { AuthStackParamList } from '../types/navigation';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'Splash'>;
};

export default function SplashScreen({ navigation }: Props) {
  const t = useTokens();
  const { cloudStyle, alphaStyle, textStyle, play } = useSplashAnimation();
  const { dot1Style, dot2Style, dot3Style, start: startDots } = useLoadingDots();

  useEffect(() => {
    startDots();
    play(() => {
      // AppNavigator has already tried to reach the server by now.
      if (useAuthStore.getState().user) {
        navigation.replace('PINLock', { mode: getPinMode() });
      } else {
        navigation.replace('Connect');
      }
    });
  }, [navigation, play, startDots]);

  return (
    <View style={[styles.container, { backgroundColor: t.bg }]}>
      <Animated.View style={[styles.logoContainer, cloudStyle]}>
        <Logo size={120} animatedStyle={alphaStyle} color={t.accent} />
      </Animated.View>

      <Animated.View style={[styles.textContainer, textStyle]}>
        <Text variant="display" style={styles.title}>
          ALPHA CLOUD
        </Text>
        <View style={styles.dots}>
          <Animated.View style={[styles.dot, { backgroundColor: t.accent }, dot1Style]} />
          <Animated.View style={[styles.dot, { backgroundColor: t.accent }, dot2Style]} />
          <Animated.View style={[styles.dot, { backgroundColor: t.accent }, dot3Style]} />
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xl,
  },
  logoContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  textContainer: {
    alignItems: 'center',
    gap: spacing.lg,
  },
  title: {
    letterSpacing: 4,
    textTransform: 'uppercase',
  },
  dots: {
    flexDirection: 'row',
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});
