#!/usr/bin/env bash
# Alpha Cloud app automation. Normally run through `make` (see Makefile).
#
#   Prevention: preflight checks + typecheck/lint/tests before every build, and
#               the finished APK is inspected for known regressions.
#   Fallbacks:  finds Java 17 / Android SDK in common places and downloads them
#               if missing; npm and Gradle steps retry with a clean state.
#   Safe:       never overwrites an existing keystore or signing settings.
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

TOOLS="${ALPHA_TOOLS:-$HOME/.alpha-cloud}"   # where auto-downloaded tools go
GRADLE_PROPS="$HOME/.gradle/gradle.properties"
KEYSTORE_DEFAULT="$TOOLS/release.keystore"
APK="$ROOT/android/app/build/outputs/apk/release/app-release.apk"
BUILD_GRADLE="$ROOT/android/app/build.gradle"
SDK_PACKAGES=("platform-tools" "platforms;android-34" "build-tools;34.0.0")
REQUIRED_PERMISSIONS="INTERNET CAMERA VIBRATE USE_BIOMETRIC READ_MEDIA_IMAGES FOREGROUND_SERVICE_DATA_SYNC POST_NOTIFICATIONS"

mkdir -p "$ROOT/logs"
LOG="$ROOT/logs/build-$(date +%Y%m%d-%H%M%S)-$$.log"
exec > >(tee -a "$LOG") 2>&1

if [ -t 1 ]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; C=$'\e[36m'; N=$'\e[0m'
else B=; G=; Y=; R=; C=; N=; fi
STEP="starting"
step() { STEP="$*"; echo; echo "${B}${C}==> $*${N}"; }
ok()   { echo "${G}  ✔ $*${N}"; }
warn() { echo "${Y}  ! $*${N}" >&2; }
info() { echo "    $*"; }
die()  {
  # stderr, so the message still shows when die runs inside $(...)
  {
  echo "${R}  ✖ $*${N}"
  echo "    Log: $LOG"
  echo "    Fix this and run the same make command again."
  } >&2
  exit 1
}
trap 'c=$?; echo; echo "${R}${B}Failed during: $STEP (exit $c)${N}"; echo "  Full log: $LOG"; exit $c' ERR

exec 9>"$ROOT/.build.lock"
flock -n 9 2>/dev/null || { command -v flock >/dev/null && die "Another build is already running."; }

# Like `grep -q`, but reads all input so upstream commands are never killed
# by SIGPIPE (which `set -o pipefail` would report as a failure).
qgrep() { grep "$@" >/dev/null; }
have() { command -v "$1" >/dev/null 2>&1; }
retry() {
  local n=$1; shift; local i=1
  until "$@"; do
    [ "$i" -ge "$n" ] && return 1
    warn "Attempt $i/$n failed; retrying in $((i * 10))s..."; sleep $((i * 10)); i=$((i + 1))
  done
}
os()   { case "$(uname -s)" in Linux) echo linux;; Darwin) echo mac;; *) echo other;; esac; }
arch() { case "$(uname -m)" in x86_64|amd64) echo x64;; arm64|aarch64) echo aarch64;; *) uname -m;; esac; }

# ------------------------------------------------------------------ tools --
java_major() { "$1" -version 2>&1 | awk -F'"' '/version/ {split($2,v,"."); print (v[1]=="1") ? v[2] : v[1]; exit}'; }

find_java17() {
  local c
  for c in "${JAVA_HOME:-}" "$TOOLS/jdk17" "$HOME/jdk17" /usr/lib/jvm/*17* /opt/*jdk*17* \
           /Library/Java/JavaVirtualMachines/*17*/Contents/Home; do
    [ -n "$c" ] && [ -x "$c/bin/java" ] && [ "$(java_major "$c/bin/java")" = 17 ] && { echo "$c"; return 0; }
  done
  if have java && [ "$(java_major java)" = 17 ]; then
    dirname "$(dirname "$(readlink -f "$(command -v java)")")"; return 0
  fi
  return 1
}

install_java17() {
  local o; o=$(os); [ "$o" = other ] && die "Install JDK 17 from https://adoptium.net and re-run."
  local url
  url="https://api.adoptium.net/v3/binary/latest/17/ga/$o/$(arch)/jdk/hotspot/normal/eclipse"
  info "Downloading Temurin JDK 17 into $TOOLS/jdk17 ..."
  mkdir -p "$TOOLS"; rm -rf "$TOOLS/jdk17" "$TOOLS/jdk17.tar.gz"
  retry 3 curl -fL --max-time 900 -o "$TOOLS/jdk17.tar.gz" "$url"
  mkdir -p "$TOOLS/jdk17"
  tar -xzf "$TOOLS/jdk17.tar.gz" -C "$TOOLS/jdk17" --strip-components=1
  rm -f "$TOOLS/jdk17.tar.gz"
  [ "$o" = mac ] && [ -d "$TOOLS/jdk17/Contents/Home" ] && mv "$TOOLS/jdk17" "$TOOLS/jdk17-mac" && ln -s "$TOOLS/jdk17-mac/Contents/Home" "$TOOLS/jdk17"
  return 0
}

find_sdk() {
  local c
  for c in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" "$HOME/Android/Sdk" "$HOME/Library/Android/sdk" "$TOOLS/android-sdk"; do
    [ -n "$c" ] && [ -d "$c" ] && { echo "$c"; return 0; }
  done
  return 1
}

sdkmanager_bin() {
  local s
  for s in "$1"/cmdline-tools/latest/bin/sdkmanager "$1"/cmdline-tools/*/bin/sdkmanager "$1"/tools/bin/sdkmanager; do
    [ -x "$s" ] && { echo "$s"; return 0; }
  done
  return 1
}

install_cmdline_tools() { # into $1
  local o; o=$(os); [ "$o" = other ] && die "Install Android Studio and re-run."
  local zip="commandlinetools-$o-11076708_latest.zip"; [ "$o" = mac ] && zip="commandlinetools-mac-11076708_latest.zip"
  info "Downloading Android command-line tools..."
  mkdir -p "$1/cmdline-tools"
  retry 3 curl -fL --max-time 900 -o "$TOOLS/clt.zip" "https://dl.google.com/android/repository/$zip"
  rm -rf "$1/cmdline-tools/latest" "$1/cmdline-tools/cmdline-tools"
  (cd "$1/cmdline-tools" && unzip -q "$TOOLS/clt.zip" && mv cmdline-tools latest)
  rm -f "$TOOLS/clt.zip"
}

cmd_doctor() {
  step "Node.js"
  have node || die "Node.js not found. Install Node 22 LTS from https://nodejs.org"
  local nv; nv=$(node -p 'process.versions.node.split(".")[0]')
  if [ "$nv" -lt 18 ]; then die "Node $nv is too old; install Node 22 LTS."
  elif [ "$nv" = 22 ]; then ok "Node $(node -v)"
  else warn "Node $(node -v) works, but 22 is the tested version (.nvmrc)."; fi
  have npm || die "npm not found (it comes with Node.js)."

  step "Java 17"
  local jh
  if ! jh=$(find_java17); then
    warn "JDK 17 not found; downloading it (no admin rights needed)."
    install_java17; jh=$(find_java17) || die "Could not set up JDK 17."
  fi
  export JAVA_HOME="$jh"; export PATH="$JAVA_HOME/bin:$PATH"
  ok "JAVA_HOME=$JAVA_HOME"

  step "Android SDK"
  local sdk
  if ! sdk=$(find_sdk); then
    sdk="$TOOLS/android-sdk"; warn "Android SDK not found; setting one up in $sdk"
    mkdir -p "$sdk"
  fi
  export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
  local sm; sm=$(sdkmanager_bin "$sdk") || { install_cmdline_tools "$sdk"; sm=$(sdkmanager_bin "$sdk"); }
  local missing=() p
  for p in "${SDK_PACKAGES[@]}"; do [ -d "$sdk/${p//;//}" ] || missing+=("$p"); done
  if [ "${#missing[@]}" -gt 0 ]; then
    info "Installing SDK packages: ${missing[*]}"
    yes 2>/dev/null | "$sm" --licenses >/dev/null 2>&1 || true
    retry 3 "$sm" --install "${missing[@]}" >/dev/null
  fi
  ok "ANDROID_HOME=$sdk (platform 34, build-tools 34 present)"
  # Gradle reads the SDK path from here (file is gitignored).
  echo "sdk.dir=$sdk" > "$ROOT/android/local.properties"

  step "Disk space"
  local free; free=$(df -Pk "$ROOT" | awk 'NR==2 {print int($4/1048576)}')
  [ "$free" -ge 5 ] && ok "${free} GB free" || die "Only ${free} GB free; the build needs about 5 GB."

  step "Release signing"
  if qgrep '^ALPHA_RELEASE_STORE_FILE=' "$GRADLE_PROPS" 2>/dev/null; then
    local ks; ks=$(grep '^ALPHA_RELEASE_STORE_FILE=' "$GRADLE_PROPS" | cut -d= -f2-)
    [ -f "$ks" ] && ok "Your own key: $ks" || die "Signing key $ks (from $GRADLE_PROPS) is missing. Restore it from your backup."
  else
    warn "No release key yet: the APK will use the shared debug key. Run 'make keystore' once before sharing."
  fi
}

env_for_gradle() { # re-derive JAVA_HOME/ANDROID_HOME quietly for sub-commands
  local jh sdk
  jh=$(find_java17) && export JAVA_HOME="$jh" PATH="$jh/bin:$PATH"
  sdk=$(find_sdk) && export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
}

# ---------------------------------------------------------------- stages --
cmd_deps() {
  step "JavaScript dependencies (npm ci)"
  if [ -d node_modules ] && [ node_modules/.package-lock.json -nt package-lock.json ] && [ -f node_modules/.package-lock.json ]; then
    ok "Already installed and up to date with package-lock.json"; return 0
  fi
  if ! retry 2 npm ci --no-audit --no-fund; then
    warn "npm ci failed; clearing npm cache and node_modules, then trying once more"
    npm cache clean --force >/dev/null 2>&1 || true
    rm -rf node_modules
    npm ci --no-audit --no-fund || die "npm ci failed (see log). Check your internet connection."
  fi
  ok "Dependencies installed"
}

cmd_check() {
  step "Code checks (typecheck, lint, tests)"
  npm run --silent typecheck && ok "TypeScript"
  npm run --silent lint && ok "Lint (0 warnings)"
  npm test --silent -- --silent >/dev/null && ok "Tests"
}

gradle() { (cd android && ./gradlew --no-daemon "$@"); }

cmd_apk() {
  env_for_gradle
  step "Building release APK (first build: 5-15 minutes)"
  rm -f "$APK"
  if ! gradle assembleRelease -q; then
    warn "Gradle build failed; stopping Gradle, cleaning and retrying once"
    gradle --stop >/dev/null 2>&1 || true
    rm -rf android/app/build android/build android/.gradle
    gradle assembleRelease || die "Gradle build failed twice (see log)."
  fi
  [ -f "$APK" ] || die "Build finished but no APK was produced."
  ok "Built $(du -h "$APK" | cut -f1) APK"
}

build_tool() { local t; t=$(ls -d "$ANDROID_HOME"/build-tools/*/ 2>/dev/null | sort -V | tail -1); echo "${t%/}/$1"; }

cmd_verify() {
  env_for_gradle
  step "Verifying the APK"
  [ -f "$APK" ] || die "No APK found. Run: make apk"
  local aapt apksigner badging perms
  aapt=$(build_tool aapt); apksigner=$(build_tool apksigner)
  "$apksigner" verify "$APK" || die "APK signature is invalid."
  ok "Signature valid ($("$apksigner" verify --print-certs "$APK" | sed -n 's/.*certificate DN: //p' | head -1))"
  badging=$("$aapt" dump badging "$APK")
  echo "$badging" | qgrep "application-label:'Alpha Cloud'" || die "App name is not 'Alpha Cloud'."
  echo "$badging" | qgrep "application-icon-" || die "APK has no launcher icon."
  ok "Name 'Alpha Cloud' and launcher icon present"
  perms=$("$aapt" dump permissions "$APK")
  local p; for p in $REQUIRED_PERMISSIONS; do
    echo "$perms" | qgrep "android.permission.$p'" || die "Missing permission $p (the app would crash or fail)."
  done
  ok "Required permissions present ($REQUIRED_PERMISSIONS)"
  unzip -p "$APK" assets/index.android.bundle | strings | qgrep "Connect to your family server" \
    || die "The JavaScript bundle inside the APK looks wrong or outdated."
  ok "JavaScript bundle included"
  local font
  for font in Inter-Regular Inter-Medium Inter-SemiBold Inter-Bold; do
    unzip -l "$APK" | qgrep "assets/fonts/$font.ttf" || die "Font $font missing from the APK (text would fall back to the system font)."
  done
  ok "Inter fonts included"
  # Features that need both the JavaScript and the app's native module.
  local bundle; bundle=$(unzip -p "$APK" assets/index.android.bundle | strings)
  local marker; for marker in "Create link" "Shared links" "Withdraw link" "New folder" "Server health" "Safely unplug" "Import folder"; do
    echo "$bundle" | qgrep "$marker" || die "The bundle is missing \"$marker\" (outdated build?)."
  done
  local dex; dex=$(unzip -p "$APK" 'classes*.dex' | strings)
  echo "$dex" | qgrep "oblador/keychain/KeychainModule" || die "Keystore module (react-native-keychain) missing: sessions could not be stored."
  local m; for m in copyText enqueue deleteCachedFile; do
    echo "$dex" | qgrep "^$m\$" || die "Native method AlphaFiles.$m missing (copy PIN / downloads would fail)."
  done
  ok "Share links, folders and native helpers included"
}

version_name() { sed -n 's/.*versionName "\(.*\)"/\1/p' "$BUILD_GRADLE" | head -1; }
version_code() { sed -n 's/.*versionCode \([0-9]*\).*/\1/p' "$BUILD_GRADLE" | head -1; }

cmd_dist() {
  step "Packaging"
  mkdir -p dist
  local out
  out="dist/AlphaCloud-v$(version_name)-$(version_code).apk"
  cp -f "$APK" "$out"
  if have sha256sum; then (cd dist && sha256sum "$(basename "$out")" > "$(basename "$out").sha256")
  else (cd dist && shasum -a 256 "$(basename "$out")" > "$(basename "$out").sha256"); fi
  ok "Ready to share: $out"
  info "Checksum: $(cut -d' ' -f1 "$out.sha256")"
}

cmd_release() {
  cmd_doctor; cmd_deps; cmd_check; cmd_apk; cmd_verify; cmd_dist
  echo; echo "${G}${B}Done.${N} Send the APK in dist/ to your family (see README)."
  echo "  Log: $LOG"
}

# ------------------------------------------------------------- utilities --
cmd_keystore() {
  step "Release signing key"
  if qgrep '^ALPHA_RELEASE_STORE_FILE=' "$GRADLE_PROPS" 2>/dev/null; then
    ok "Already configured in $GRADLE_PROPS (not changed)"; return 0
  fi
  [ -t 0 ] || die "Run 'make keystore' in a terminal; it asks for a password."
  env_for_gradle
  local ks="${KEYSTORE:-$KEYSTORE_DEFAULT}" pw pw2
  [ -f "$ks" ] && die "$ks already exists but is not configured. Add it to $GRADLE_PROPS by hand (see README)."
  read -rsp "Choose a key password (min 6 characters): " pw; echo
  read -rsp "Repeat it: " pw2; echo
  [ "$pw" = "$pw2" ] || die "Passwords do not match."
  [ "${#pw}" -ge 6 ] || die "Password too short."
  mkdir -p "$(dirname "$ks")"
  keytool -genkeypair -v -storetype PKCS12 -keystore "$ks" -alias alpha -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass "$pw" -keypass "$pw" -dname "CN=Alpha Cloud" >/dev/null
  chmod 600 "$ks"
  mkdir -p "$(dirname "$GRADLE_PROPS")"
  [ -f "$GRADLE_PROPS" ] && cp "$GRADLE_PROPS" "$GRADLE_PROPS.bak.$(date +%s)"
  { echo; echo "# Alpha Cloud release signing (added by make keystore)"
    echo "ALPHA_RELEASE_STORE_FILE=$ks"; echo "ALPHA_RELEASE_STORE_PASSWORD=$pw"
    echo "ALPHA_RELEASE_KEY_ALIAS=alpha"; echo "ALPHA_RELEASE_KEY_PASSWORD=$pw"; } >> "$GRADLE_PROPS"
  chmod 600 "$GRADLE_PROPS"
  ok "Key created: $ks"
  warn "BACK UP $ks and the password. Without them you cannot publish updates."
}

cmd_bump() {
  step "Version bump"
  local code; code=$(version_code); [ -n "$code" ] || die "versionCode not found in $BUILD_GRADLE"
  sed -i.bak "s/versionCode $code/versionCode $((code + 1))/" "$BUILD_GRADLE"
  if [ -n "${VERSION:-}" ]; then sed -i.bak "s/versionName \".*\"/versionName \"$VERSION\"/" "$BUILD_GRADLE"; fi
  rm -f "$BUILD_GRADLE.bak"
  ok "versionCode $code -> $((code + 1)), versionName $(version_name)"
}

adb_bin() { env_for_gradle; [ -x "$ANDROID_HOME/platform-tools/adb" ] && echo "$ANDROID_HOME/platform-tools/adb" || echo adb; }

pick_device() {
  local adb=$1 devices
  # Start the adb server with the lock fd closed, otherwise the long-lived
  # daemon inherits it and every later run sees "Another build is already running".
  "$adb" start-server 9>&- >/dev/null 2>&1 || true
  devices=$("$adb" devices | awk 'NR>1 && $2=="device" {print $1}')
  if "$adb" devices | awk 'NR>1 {print $2}' | qgrep unauthorized; then
    die "Phone connected but not authorised. Unlock it and tap 'Allow' on the USB debugging prompt."
  fi
  [ -n "$devices" ] || die "No phone found. Connect it by USB with USB debugging on (see README)."
  echo "${SERIAL:-$(echo "$devices" | head -1)}"
}

cmd_phone() {
  step "Install on phone"
  local adb dev; adb=$(adb_bin); dev=$(pick_device "$adb")
  [ -f "$APK" ] || die "No APK found. Run: make apk"
  if ! "$adb" -s "$dev" install -r "$APK"; then
    warn "Install failed. If the app was signed with a different key, uninstall it from the phone first."
    die "Install failed."
  fi
  ok "Installed on $dev"
}

cmd_smoke() {
  step "Smoke test on device"
  local adb dev before after; adb=$(adb_bin); dev=$(pick_device "$adb")
  cmd_phone
  before=$("$adb" -s "$dev" logcat -b crash -d 2>/dev/null | grep -c "Process: com.alphacloud" || true)
  "$adb" -s "$dev" shell monkey -p com.alphacloud -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  sleep 10
  "$adb" -s "$dev" shell pidof com.alphacloud >/dev/null || die "App is not running 10s after launch."
  after=$("$adb" -s "$dev" logcat -b crash -d 2>/dev/null | grep -c "Process: com.alphacloud" || true)
  [ "$after" = "$before" ] || die "App crashed (see: adb logcat -b crash)."
  ok "App launched and is still running on $dev with no crash"
}

cmd_clean() {
  step "Clean build outputs"
  (cd android && ./gradlew --stop >/dev/null 2>&1 || true)
  rm -rf android/app/build android/build android/.gradle
  ok "Removed Android build folders (node_modules and dist/ kept)"
}

usage() { sed -n 's/^## \{0,1\}//p' "$ROOT/Makefile"; }

case "${1:-}" in
  release) cmd_release ;;  doctor) cmd_doctor ;;  deps) cmd_deps ;;  check) cmd_check ;;
  apk) cmd_apk ;;  verify) cmd_verify ;;  dist) cmd_dist ;;  keystore) cmd_keystore ;;
  bump) cmd_bump ;;  phone) cmd_phone ;;  smoke) cmd_smoke ;;  clean) cmd_clean ;;
  *) usage; exit 1 ;;
esac
