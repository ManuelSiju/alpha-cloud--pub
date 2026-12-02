import React, { useEffect, useRef, useState } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AppState, AppStateStatus } from 'react-native';
import AuthStack from './AuthStack';
import MainStack from './MainStack';
import { isAutoLockPaused, useAuthStore } from '../store/authStore';
import { useSettingsStore } from '../store/settingsStore';
import { useThemeMode, useTokens } from '../theme';
import { shouldLock } from '../utils/lock';

const Root = createNativeStackNavigator();

export default function AppNavigator() {
  const { user, isPINVerified, initAuth, lockApp } = useAuthStore();
  const mode = useThemeMode();
  const t = useTokens();
  const [appReady, setAppReady] = useState(false);

  useEffect(() => {
    initAuth().finally(() => setAppReady(true));
  }, [initAuth]);

  // Lock only when the user has really left the app: it went to the background
  // (not just 'inactive', which system dialogs cause) and stayed away for at
  // least the chosen timeout. Pickers opened via withoutAutoLock() never count.
  const backgroundedAt = useRef<number | null>(null);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'background') {
        backgroundedAt.current = isAutoLockPaused() ? null : Date.now();
      } else if (state === 'active') {
        const since = backgroundedAt.current;
        backgroundedAt.current = null;
        if (shouldLock(since, Date.now(), useSettingsStore.getState().lockTimeoutMs)) {
          lockApp();
        }
      }
    });
    return () => sub.remove();
  }, [lockApp]);

  if (!appReady) {
    return null;
  }

  const isAuthenticated = !!user && isPINVerified;

  return (
    <NavigationContainer
      theme={{
        dark: mode === 'dark',
        colors: {
          primary: t.accent,
          background: t.bg,
          card: t.surface,
          text: t.textPrimary,
          border: t.border,
          notification: t.error,
        },
      }}
    >
      <Root.Navigator screenOptions={{ headerShown: false, animation: 'fade' }}>
        {isAuthenticated ? (
          <Root.Screen name="Main" component={MainStack} />
        ) : (
          <Root.Screen name="Auth" component={AuthStack} />
        )}
      </Root.Navigator>
    </NavigationContainer>
  );
}
