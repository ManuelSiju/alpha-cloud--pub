import type { NavigatorScreenParams } from '@react-navigation/native';

export type AuthStackParamList = {
  Splash: undefined;
  Connect: undefined;
  PINLock: { mode: 'verify' | 'setup' };
};

/** My Stash filters: everything, or one kind of upload. */
export type StashFilter = 'all' | 'photo' | 'video' | 'docs';

export type MainTabParamList = {
  Home: undefined;
  /** Your own uploads (everyone's for admins). filter: open on that tab. */
  Stash: { filter?: StashFilter } | undefined;
  /** Placeholder route behind the centre (+) button; it opens Upload. */
  UploadTab: undefined;
  /** memberId: open showing only that family member's uploads. */
  Family: { memberId?: number } | undefined;
  Menu: undefined;
};

export type SettingsTab = 'account' | 'security' | 'activity' | 'appearance' | 'about';

export type MainStackParamList = {
  Onboarding: undefined;
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
  Upload: undefined;
  People: undefined;
  Search: undefined;
  Notifications: undefined;
  Activity: undefined;
  AccountSettings: { tab?: SettingsTab } | undefined;
  RecentDownloads: undefined;
  RecycleBin: undefined;
  Help: undefined;
  /** scope 'family': opened from a shared list, so only admins may delete. */
  FileViewer: { fileId: number; scope?: 'personal' | 'family' };
  /** scope as for FileViewer: decides whether "Share link" is offered. */
  VideoPlayer: { fileId: number; scope?: 'personal' | 'family' };
  AdminPanel: undefined;
  /** A folder (yours or a family member's). name: shown until it loads. */
  Folder: { folderId: number; name?: string };
  /** Plug-in disks connected to the server. */
  Disks: undefined;
  /** One folder on a plug-in disk (path '' = the top). */
  DiskBrowse: { diskId: string; name?: string; path?: string };
  /** Photos of one disk folder; opens at `index`. */
  DiskImageViewer: {
    diskId: string;
    images: { path: string; name: string; size: number | null }[];
    index: number;
  };
  /** Your public share links (admins: everyone's), with Withdraw. */
  SharedLinks: undefined;
  PersonPhotos: { personId: number; personName: string | null };
  ChangePin: undefined;
};
