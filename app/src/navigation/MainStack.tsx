import React, { useEffect } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import BottomTabNavigator from './BottomTabNavigator';
import OnboardingScreen from '../screens/OnboardingScreen';
import UploadScreen from '../screens/UploadScreen';
import RecycleBinScreen from '../screens/RecycleBinScreen';
import PeopleScreen from '../screens/PeopleScreen';
import SearchScreen from '../screens/SearchScreen';
import NotificationsScreen from '../screens/NotificationsScreen';
import ActivityScreen from '../screens/ActivityScreen';
import AccountSettingsScreen from '../screens/AccountSettingsScreen';
import RecentDownloadsScreen from '../screens/RecentDownloadsScreen';
import HelpScreen from '../screens/HelpScreen';
import AdminPanelScreen from '../screens/AdminPanelScreen';
import FileViewerScreen from '../screens/FileViewerScreen';
import VideoPlayerScreen from '../screens/VideoPlayerScreen';
import PersonPhotosScreen from '../screens/PersonPhotosScreen';
import FolderScreen from '../screens/FolderScreen';
import SharedLinksScreen from '../screens/SharedLinksScreen';
import DisksScreen from '../screens/DisksScreen';
import DiskBrowseScreen from '../screens/DiskBrowseScreen';
import DiskImageViewerScreen from '../screens/DiskImageViewerScreen';
import ShareLinkSheet from '../components/ShareLinkSheet';
import ChangePinScreen from '../screens/ChangePinScreen';
import { useSettingsStore } from '../store/settingsStore';
import { useUploadStore } from '../store/uploadStore';
import { startServerNotifications } from '../store/serverNotificationsStore';
import type { MainStackParamList } from '../types/navigation';

const Stack = createNativeStackNavigator<MainStackParamList>();

export default function MainStack() {
  // Read once: onboarding is only ever the first screen after the first unlock.
  const onboardingDone = useSettingsStore.getState().onboardingDone;

  // Continue uploads left unfinished when the app was closed. Runs on screen
  // (after unlock), which Android requires to start the upload service.
  useEffect(() => {
    useUploadStore.getState().resumePending();
  }, []);

  // Server notifications (disks, backups, qBittorrent) while the app is unlocked.
  useEffect(() => startServerNotifications(), []);

  return (
    <>
      <Stack.Navigator
        initialRouteName={onboardingDone ? 'MainTabs' : 'Onboarding'}
        screenOptions={{ headerShown: false, animation: 'slide_from_right' }}
      >
        <Stack.Screen
          name="Onboarding"
          component={OnboardingScreen}
          options={{ animation: 'fade' }}
        />
        <Stack.Screen
          name="MainTabs"
          component={BottomTabNavigator}
          options={{ animation: 'fade' }}
        />
        <Stack.Screen
          name="Upload"
          component={UploadScreen}
          options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="AccountSettings"
          component={AccountSettingsScreen}
          options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="Notifications"
          component={NotificationsScreen}
          options={{ presentation: 'transparentModal', animation: 'none' }}
        />
        <Stack.Screen name="Search" component={SearchScreen} options={{ animation: 'fade' }} />
        <Stack.Screen name="RecycleBin" component={RecycleBinScreen} />
        <Stack.Screen name="People" component={PeopleScreen} />
        <Stack.Screen name="Activity" component={ActivityScreen} />
        <Stack.Screen name="RecentDownloads" component={RecentDownloadsScreen} />
        <Stack.Screen name="Help" component={HelpScreen} />
        <Stack.Screen name="AdminPanel" component={AdminPanelScreen} />
        <Stack.Screen
          name="FileViewer"
          component={FileViewerScreen}
          options={{ animation: 'fade' }}
        />
        <Stack.Screen
          name="VideoPlayer"
          component={VideoPlayerScreen}
          options={{ animation: 'fade' }}
        />
        <Stack.Screen name="PersonPhotos" component={PersonPhotosScreen} />
        <Stack.Screen
          name="Folder"
          component={FolderScreen}
          // One screen per folder: the breadcrumb goes back to a folder already open.
          getId={({ params }) => String(params.folderId)}
        />
        <Stack.Screen name="ChangePin" component={ChangePinScreen} />
        <Stack.Screen name="SharedLinks" component={SharedLinksScreen} />
        <Stack.Screen name="Disks" component={DisksScreen} />
        <Stack.Screen
          name="DiskBrowse"
          component={DiskBrowseScreen}
          getId={({ params }) => `${params.diskId}/${params.path ?? ''}`}
        />
        <Stack.Screen
          name="DiskImageViewer"
          component={DiskImageViewerScreen}
          options={{ animation: 'fade' }}
        />
      </Stack.Navigator>
      {/* Above every screen: "Share link" can be opened from anywhere. */}
      <ShareLinkSheet />
    </>
  );
}
