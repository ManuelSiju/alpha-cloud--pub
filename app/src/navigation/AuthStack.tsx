import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import SplashScreen from '../screens/SplashScreen';
import PINLockScreen from '../screens/PINLockScreen';
import ConnectScreen from '../screens/ConnectScreen';
import type { AuthStackParamList } from '../types/navigation';

const Stack = createNativeStackNavigator<AuthStackParamList>();

export default function AuthStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false, animation: 'fade' }}>
      <Stack.Screen name="Splash" component={SplashScreen} />
      <Stack.Screen name="Connect" component={ConnectScreen} />
      <Stack.Screen name="PINLock" component={PINLockScreen} />
    </Stack.Navigator>
  );
}
