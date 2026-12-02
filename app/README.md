# Alpha Cloud App

The Android app for Alpha Cloud, your family's private photo and file cloud. It connects to your Alpha Cloud server through Tailscale.

- **Family members:** read [docs/family-guide.md](../docs/family-guide.md).
- **The person who set up the server:** read [Build the app (APK)](#build-the-app-apk) first, then share the APK and [the family guide](../docs/family-guide.md) with your family.

The server must be set up first. See the [main README](../README.md).

---

## Build the app (APK)

Do this on a Linux or Mac computer, not on the server. On Windows, use WSL (Ubuntu). The result is one `.apk` file you send to everyone.

### One command

You need **Git**, **make**, and **Node.js 22** from https://nodejs.org. Everything else is set up automatically.

Before the first build, set your own support contact in [`src/config.ts`](src/config.ts) (see [Your settings](#your-settings)). Then, from the repository root:

```bash
cd app
make release        # or, from the repository root: make app-release
```

`make release` runs these stages in order and stops with a clear message if one fails. Running it again is safe.

| Stage | What happens | Fallback / protection |
|-------|--------------|-----------------------|
| Tools | Finds Java 17 and the Android SDK | Downloads them into `~/.alpha-cloud` if missing, with no admin rights needed. Rejects the wrong Java version. |
| Dependencies | `npm ci` with the exact tested versions | Retries, then clears the npm cache and tries again |
| Checks | TypeScript, lint (zero warnings) and tests | Stops before building broken code |
| Build | Gradle release build | On failure, resets Gradle and retries once |
| Verify | Checks the signature, the name "Alpha Cloud", the launcher icon, the required permissions and the JavaScript bundle | Catches a broken APK before you share it |
| Package | Copies the APK to `dist/AlphaCloud-v<version>-<code>.apk` with a SHA-256 checksum | |

The first run takes 10 to 30 minutes, mostly downloads. Later runs take about 2 minutes. Every run is logged to `logs/`.

Send the file in `dist/` to your family by Google Drive, WhatsApp, email or USB. It works on every Android phone.

### Your settings

[`src/config.ts`](src/config.ts) holds build-time settings for your copy of the app:

| Setting | Default | What it does |
|---------|---------|--------------|
| `SUPPORT_EMAIL` | empty | Where "Report a problem" and "Email support" send mail, usually the person who runs the server. Empty hides those rows. |

### Sign with your own key (do this once, before sharing)

By default the APK is signed with Android's shared **debug** key, which anyone could also use to sign a fake "update". Create your own key:

```bash
make keystore
make release
```

`make keystore` asks for a password, creates `~/.alpha-cloud/release.keystore`, and adds the settings to `~/.gradle/gradle.properties`. That file is in your home folder, never in git. It never overwrites an existing key.

> 🔒 **Back up `~/.alpha-cloud/release.keystore` and its password.** Without them, future versions can't install over the old app. Everyone would have to uninstall and reinstall, which doesn't delete any files on the server.

### Share an update later

```bash
git pull            # or however you update your copy
make bump            # raises the version number (add VERSION=1.1 to set the name)
make release
```

Send the new APK from `dist/`. Installing it over the old one keeps the phone's settings.

### Install on a phone over USB (optional)

1. On the phone, open **Settings → About phone** and tap **Build number** 7 times.
2. Go to **Settings → Developer options** and turn on **USB debugging**, then connect the cable.
3. Run:

```bash
make phone     # install the APK
make smoke     # install, launch and confirm it does not crash
```

The first time, the phone asks **Allow USB debugging?** Unlock it and tap **Allow**. Tick **Always allow from this computer** so it does not ask again.

With more than one phone connected, choose one by serial number (shown by `adb devices`):

```bash
make phone SERIAL=R58M123ABC
```

### All make commands

Run `make` on its own to see the list. `make clean` removes Android build folders, which fixes most odd Gradle errors.

### Build problems?

Each failure prints one line starting with ✖, plus the path of the full log in `logs/`. Fix the cause and run the same `make` command again.

| Message | Cause | What to do |
|---------|-------|-----------|
| "Another build is already running." | Another `make` command is using the same folder. Only one runs at a time. | Wait for it to finish. If none is running, run `fuser -v .build.lock` to see what holds the lock. If it is `adb` (started by an older version of the script), run `adb kill-server` and try again. |
| "Phone connected but not authorised." | The phone has not accepted this computer yet. | Unlock the phone and tap **Allow** on the USB debugging prompt. If no prompt appears, unplug and reconnect the cable. |
| "No phone found." | No phone with USB debugging is connected. | Check the cable and turn on USB debugging (see above). Use a cable that carries data, not one that only charges. Run `adb devices` to check. |
| "Install failed." | Usually the installed app was signed with a different key. | Uninstall Alpha Cloud from the phone, then run `make phone` again. Files on the server are not affected. |
| "No APK found. Run: make apk" | `make phone` or `make smoke` ran before a build. | Run `make release` first. |
| "App crashed" / "App is not running 10s after launch." | The app started and then stopped on the phone. | See why with `adb logcat -b crash`. |
| "Only N GB free; the build needs about 5 GB." | Not enough disk space. | Free up space, or run `make clean`. |
| "npm ci failed" | Network problem or broken npm cache. | Check your internet connection and run it again. |
| "Gradle build failed twice" | A Gradle or Android SDK error. | Run `make clean`, then `make release`. If it still fails, look in the log for the first line with `error:`. |
| "Signing key … is missing." | `~/.gradle/gradle.properties` points to a keystore that no longer exists. | Restore `~/.alpha-cloud/release.keystore` from your backup. |
| `cd: app: No such file or directory` | You are already in the folder, or not at the repository root. | Run the `make` command inside `app/`. |

<details>
<summary>Manual build without make</summary>

Install Node.js 22, JDK 17 (https://adoptium.net) and Android Studio, then set `ANDROID_HOME`:

```bash
npm ci
cd android && ./gradlew assembleRelease
# -> android/app/build/outputs/apk/release/app-release.apk
```

To sign with your own key by hand, add `ALPHA_RELEASE_STORE_FILE`, `ALPHA_RELEASE_STORE_PASSWORD`, `ALPHA_RELEASE_KEY_ALIAS` and `ALPHA_RELEASE_KEY_PASSWORD` to `~/.gradle/gradle.properties`.
</details>

---

## For developers

### Checks

```bash
npm run typecheck   # TypeScript
npm run lint        # ESLint + Prettier, zero warnings allowed
npm test            # Jest
npm run check       # all three
```

`npm ci` points git at the repository's pre-commit hook (`../.githooks/pre-commit`), which runs these checks when files under `app/` are committed. GitHub Actions (`.github/workflows/app.yml` at the repository root) runs the same checks plus a debug APK build when `app/` changes.

### Run in development

```bash
npm start                 # Metro bundler
npm run android           # build and launch on an emulator or USB phone
```

To develop against a local server, start the core in loopback-only dev mode (`cd ../server && make quickstart`, see the [main README](../README.md#quick-start)), then forward its port to the emulator or USB phone and use `http://localhost:3000` as the server address:

```bash
adb reverse tcp:3000 tcp:3000
```

Dev mode (`DEV_AUTH_BYPASS=true`, refused when `NODE_ENV=production`) treats every request as one local admin user, so no Tailscale is needed. Debug builds allow plain `http://`.

### Optional server features

Servers report what they support beyond the core at `GET /system/capabilities` (`api/system.ts`, `store/capabilitiesStore.ts`, refreshed on Menu and Admin Panel focus). `useCapability(name)` hides screens and buttons the server can't serve: Menu → Disks (`plugInDisks`), Format… (`diskFormat`), the backup reminder (`plugInDisks`), the qBittorrent section (`qbittorrentSwitch`). Such routes answer `501 NOT_AVAILABLE` anyway. Older servers without the endpoint are treated as having everything.

### How login works

The app never sends who the user is. `tailscale serve` on the server adds verified `Tailscale-User-*` headers to each request, and the app only adds a device name.

The PIN (or first PIN setup) returns a **session token** (2 hours) that every request carries as `Authorization: Bearer …` (`api/session.ts`, stored in the Android Keystore through `react-native-keychain`; images and videos get it through `authedSource()`). While the app is used, replies may carry a renewed token in `X-Session-Token` / `X-Session-Expires`, which `api/client.ts` stores quietly (`applyRenewal`), up to 12 hours after the PIN. Fingerprint unlock only reuses a still-valid token. A 401 with a `SESSION_*` code locks the app back to the PIN screen. The server address is stored on the phone and read on every request, so changing it in Settings applies immediately.

### Navigation

```
Splash
├── Connect              first run, or when the server can't be reached
└── PINLock              create or enter PIN
    └── Main
        ├── Onboarding   once, after the first unlock (biometrics, theme)
        ├── Tabs: Home · Photos · (+ Upload) · Family · Menu
        ├── Modals: Upload, AccountSettings (tabs: Account, Security, Activity*, Appearance, About), Notifications
        ├── Files, Folder, People, PersonPhotos, Search, RecentDownloads, RecycleBin,
        │   SharedLinks, Help, ChangePin
        ├── Disks → DiskBrowse (one per folder) → DiskImageViewer
        ├── FileViewer, VideoPlayer
        └── AdminPanel*, Activity*             * admins only
```

### Design system

The UI follows the Alpha Cloud design spec. Everything visual goes through `src/theme` and `src/ui`; screens never hard-code colours or font sizes.

- **Tokens** (`theme/colors.ts`): dark (default) and light palettes, e.g. accent `#00D9FF`, background `#0F1419`, surface `#1A1F28`. `useTokens()` returns the active set; the user picks Dark, Light or System.
- **Typography** (`theme/typography.ts`): locked sizes per width (phone under 480 px, tablet above) times the user's preference (85%, 100% or 115%). `ui/Text` sets `allowFontScaling={false}`, so the phone's font-size setting does not stretch layouts. The font is Inter, bundled in `android/app/src/main/assets/fonts` (SIL Open Font License).
- **Spacing**: 8 px grid (`xs 4, sm 8, md 12, lg 16, xl 24, xxl 32, xxxl 48`), radii 8/12/16/24.
- **Components** (`src/ui`): Text, Button, Card, Badge, Chip, Input/SearchInput, ActionSheet (bottom sheet, drag to close), Toast, Skeleton, ProgressBar (wave), SuccessCheck, StorageDonut, EmptyState, Header and layout helpers. Icons are Lucide (`lucide-react-native`), the set shadcn/ui uses.
- **Motion** (`utils/motion.ts`): 150-300 ms ease-out, only where it explains something (press feedback, tab fade, sheet slide, upload wave, success tick). Everything turns instant when the phone or the in-app **Reduced motion** switch asks for it. Haptics come from `react-native-haptic-feedback` and can be turned off.

- **Layout**: follows the live window size. Photo grids use 3, 4 or 5 columns depending on width, and the PIN screen switches to side-by-side in landscape.
- **Logo and icons**: the launcher icon is generated from `src/assets/images/alphacloudapplogo.png` (adaptive, with a monochrome layer for themed icons on Android 13+). The in-app logo is `alphacloud-mark.png`, a transparent version tinted to the theme.

Equivalents used instead of the spec's web or Expo packages: shadcn/ui → `src/ui` + Lucide, Lottie → SVG stroke animation, Moti skeleton → `ui/Skeleton`, framer-motion → Reanimated, expo-haptics → react-native-haptic-feedback.

### Behaviour worth knowing

- **Auto-lock** (`navigation/AppNavigator.tsx`, `utils/lock.ts`): the app locks only after being in the background for the chosen timeout. Anything that leaves the app as part of using it (camera, gallery, file picker, permission dialog, device-PIN fallback for biometrics, share sheet) runs inside `withoutAutoLock()` from `store/authStore.ts`. New code that opens such screens must do the same.
- **Uploads** (`store/uploadStore.ts`, `api/resumable.ts`, `services/foregroundTask.ts`): one file at a time, each a resumable tus upload to `/api/v1/uploads` in 8 MB pieces with per-piece retries. The queue runs inside an Android foreground service (`react-native-background-actions`, service type `dataSync`) that shows a progress notification with the `ic_stat_alpha` icon. The queue and each file's upload address are saved in MMKV, so unfinished files resume after a restart (on unlock) from the server's offset. The queue id is the server-side upload key, so nothing is ever stored twice. Sign-out cancels and clears the queue. If Android refuses to start the service, the queue runs without it (3 s watchdog).
- **Native helpers** (`utils/nativeFiles.ts`, module `AlphaFiles` in `android/app/src/main/java/com/alphacloud/downloads`): downloads through Android's DownloadManager (system notification, saved to Downloads/Alpha Cloud; Android 9 and older ask for storage permission first), and deleting an upload's temporary copy afterwards (refuses any path outside the app's cache folder).
- **Delete rules** (`canDelete` in `utils/fileActions.ts`): admins anywhere; members only their own files, only in personal views. Screens listing everyone's files pass scope `family` (Family Stash, Search, People, Recent Downloads, and the viewer opened from them).
- **Picked file names:** picker temp names (`rn_image_picker_lib_temp_…`) become `IMG_YYYYMMDD_HHMMSS.jpg` / `VID_…mp4`; documents are copied into the app's cache so an upload can resume after a restart.
- **Lists** (`hooks/usePaged.ts`): paging, pull-to-refresh and automatic refetch after any upload or delete.
- **Notifications** (`store/notificationsStore.ts`): kept on the phone (last 20, 7 days). Sources: finished or failed uploads, server storage at 75% and 90%, and for admins a summary of new family uploads. There are no push notifications.
- **Server notifications** (`store/serverNotificationsStore.ts`): `GET /notifications` every 30 s while unlocked and when the app comes to the front (started by `MainStack`). Each new one is shown once as a toast (the last id shown is kept in MMKV); the bell lists the open ones with their action buttons.
- **Toasts** (`ui/Toast.tsx`): one at a time, `TOAST_MS` durations (short 2 s, normal 2.5 s, with a button or error 4 s), swipe sideways to dismiss (gesture-handler pan).
- **Disk browsing** (`screens/DiskBrowseScreen.tsx`, `DiskImageViewerScreen.tsx`): the view (`diskView` in the settings store) sets the FlatList columns (`diskColumns` in `utils/helpers.ts`; the list re-mounts when it changes). Tiles and the list use the server's 512 px preview, the viewer its 1600 px one, never the original file. The viewer's swipe comes from `ZoomableImage`'s `onSwipe` (only while not zoomed).

### Project structure

```
src/
  api/          HTTP layer, one file per resource
  animations/   Splash and PIN screen animations
  components/   App pieces built from ui/ (MediaTile, FileRow, UploadRow, ActivityFeed, SettingsControls…)
  hooks/        usePaged, useSelection
  navigation/   Stacks and the custom tab bar
  screens/      One file per screen
  store/        Zustand stores (auth, settings, uploads, files, notifications, downloads, admin, capabilities)
  theme/        Design tokens, typography, spacing
  types/        TypeScript types
  ui/           Design-system components
  utils/        Pickers, file actions, haptics, motion, lock, helpers
  config.ts     Build-time settings for your copy (support email)
tools/shims/    Safe replacements for vulnerable React Native tooling packages (see its README)
```

### Dependency notes

- Native libraries are pinned to exact versions that are compatible with React Native 0.73. Upgrade them together with React Native, not one at a time. This includes `react-native-svg` 14.1.0 (used by `lucide-react-native` 0.395.0), `react-native-haptic-feedback` 2.2.0 and `react-native-background-actions` 4.0.1 (4.1+ needs compileSdk 35). `tus-js-client` is imported from its browser build (`tus-js-client/lib.es5/browser/index.js`) because Metro doesn't apply its browser field.
- `tools/shims/` replaces `ip`, `image-size` and `decode-uri-component` through `overrides` in `package.json`, so `npm audit` reports 0 vulnerabilities. Remove them after upgrading React Native.
