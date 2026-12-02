import React from 'react';
import { StatusBar, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AppNavigator from './src/navigation/AppNavigator';
import { ToastHost } from './src/ui/Toast';
import { useThemeMode, useTokens } from './src/theme';

export default function App() {
  const mode = useThemeMode();
  const t = useTokens();

  return (
    <GestureHandlerRootView style={[styles.root, { backgroundColor: t.bg }]}>
      <SafeAreaProvider>
        <StatusBar
          barStyle={mode === 'dark' ? 'light-content' : 'dark-content'}
          backgroundColor={t.bg}
          translucent={false}
        />
        <AppNavigator />
        <ToastHost />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
