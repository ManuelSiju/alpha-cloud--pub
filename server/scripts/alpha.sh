#!/usr/bin/env bash
# Alpha Cloud server automation. Normally run through `make` (see Makefile).
#
# Design:
#   - Every step is idempotent: re-running skips work that is already done.
#   - Prevention: preflight checks stop early with a clear fix before anything
#     is changed.
#   - Fallbacks: network steps retry; docker compose v2 or v1; dnf, apt,
#     pacman or zypper; firewalld, ufw or no firewall.
#   - Portable core: storage is STORAGE_HOT (+ optional STORAGE_COLD); Linux
#     host extras (plug-in disks, SMART, qBittorrent switch, ...) are optional
#     and `make doctor` says which ones work here and why not.
#   - Recovery: builds keep the previous image and roll back automatically if
#     the new one is not healthy. `update` also restores the previous code.
#   - Nothing destructive: never formats disks, never overwrites backend/.env,
#     never deletes data.
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# ---------------------------------------------------------------- settings --
# Stored in ./.env (read by docker compose for path substitution).
TOP_ENV="$ROOT/.env"
# Values given on the command line win over saved ones, which win over defaults.
CLI_HOT="${STORAGE_HOT:-}"; CLI_COLD="${STORAGE_COLD:-}"; CLI_DATA="${ALPHA_DATA:-}"
# shellcheck source=/dev/null
if [ -f "$TOP_ENV" ]; then set -a; . "$TOP_ENV"; set +a; fi
# Older installs saved ALPHA_SSD / ALPHA_HDD.
STORAGE_HOT="${CLI_HOT:-${STORAGE_HOT:-${ALPHA_SSD:-/srv/alpha-cloud/hot}}}"
STORAGE_COLD="${CLI_COLD:-${STORAGE_COLD:-${ALPHA_HDD:-}}}"
# One storage path: cold is the same folder (compose needs both set).
[ -n "$STORAGE_COLD" ] || STORAGE_COLD="$STORAGE_HOT"
ALPHA_DATA="${CLI_DATA:-${ALPHA_DATA:-/var/lib/alpha-cloud}}"
export STORAGE_HOT STORAGE_COLD ALPHA_DATA

APP_ENV="$ROOT/backend/.env"
IMAGE="alpha-cloud-backend"
CONTAINER="alpha-cloud-backend"
HEALTH_URL="http://127.0.0.1:3000/health"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"
MODEL_BASE="https://raw.githubusercontent.com/vladmandic/face-api/master/model"
# name:expected-bytes (guards against truncated downloads)
MODELS="ssd_mobilenetv1_model-weights_manifest.json:28233 ssd_mobilenetv1_model.bin:5616957
face_landmark_68_model-weights_manifest.json:8485 face_landmark_68_model.bin:356840
face_recognition_model-weights_manifest.json:19615 face_recognition_model.bin:6444032"

# ---------------------------------------------------------------- logging --
mkdir -p "$ROOT/logs"
LOG="$ROOT/logs/make-$(date +%Y%m%d-%H%M%S)-$$.log"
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
  echo "    Safe to re-run the same make command after fixing this; finished steps are skipped."
  } >&2
  exit 1
}

on_error() {
  local code=$?
  echo
  echo "${R}${B}Failed during: $STEP (exit $code)${N}"
  echo "  Full log: $LOG"
  echo "  It is safe to fix the problem and run the same make command again;"
  echo "  finished steps are skipped."
  exit "$code"
}
trap on_error ERR

# Only one make run at a time. `update` re-runs this script for its second
# half and passes the lock on fd 9: keep that one instead of opening a new
# one (the log's tee inherited it, so a fresh lock would look taken).
if [ "${1:-}" = update-apply ] && [ -n "${ALPHA_UPDATE_FROM:-}" ] && { true >&9; } 2>/dev/null; then :
else exec 9>"$ROOT/.alpha.lock"; fi
if command -v flock >/dev/null; then flock -n 9 || die "Another Alpha Cloud make command is already running."; fi

# ---------------------------------------------------------------- helpers --
if [ "$(id -u)" -eq 0 ]; then SUDO=""; else SUDO="sudo"; fi
# Like `grep -q`, but reads all input so upstream commands are never killed
# by SIGPIPE (which `set -o pipefail` would report as a failure).
qgrep() { grep "$@" >/dev/null; }
qgrepE() { grep -E "$@" >/dev/null; }
have() { command -v "$1" >/dev/null 2>&1; }

retry() { # retry <attempts> <cmd...>
  local n=$1; shift; local i=1
  until "$@"; do
    [ "$i" -ge "$n" ] && return 1
    warn "Attempt $i/$n failed; retrying in $((i * 10))s..."
    sleep $((i * 10)); i=$((i + 1))
  done
}

# The core file, plus the Linux host extras once `make ctl` has set them up
# (ALPHA_CTL_GID saved in .env).
compose_files() {
  COMPOSE_FILES=(-f docker-compose.yml)
  if [ -n "${ALPHA_CTL_GID:-}" ]; then COMPOSE_FILES+=(-f docker-compose.extras.yml); fi
}
compose_files
compose() {
  if docker compose version >/dev/null 2>&1; then docker compose "${COMPOSE_FILES[@]}" "$@"
  elif have docker-compose; then docker-compose "${COMPOSE_FILES[@]}" "$@"
  else die "Docker Compose not found. Run: make deps"; fi
}

# Package manager: dnf, apt, pacman or zypper.
pkg_manager() {
  local m; for m in dnf apt-get pacman zypper; do have "$m" && { echo "$m"; return 0; }; done
  echo none
}
PKG=$(pkg_manager)

# Distro package name for a tool (same name where not listed).
pkg_name() {
  case "$PKG:$1" in
    dnf:sqlite3|zypper:sqlite3|pacman:sqlite3) echo sqlite ;;
    *:smartctl) echo smartmontools ;;
    *:mkfs.exfat) echo exfatprogs ;;
    *) echo "$1" ;;
  esac
}

pkg_install() {
  case "$PKG" in
    dnf) $SUDO dnf install -y "$@" ;;
    apt-get) $SUDO apt-get update -y && $SUDO apt-get install -y "$@" ;;
    pacman) $SUDO pacman -S --needed --noconfirm "$@" ;;
    zypper) $SUDO zypper --non-interactive install "$@" ;;
    *) die "No supported package manager (dnf, apt, pacman, zypper). Install manually: $*" ;;
  esac
}

# One field of /etc/os-release (ID, ID_LIKE, VERSION_ID, ...), or empty.
os_field() { [ -r /etc/os-release ] && sed -n "s/^$1=//p" /etc/os-release | tr -d '"' | head -1; }

# ":z" (SELinux relabel) for Docker volumes, only where SELinux enforces.
selinux_enforcing() { have getenforce && [ "$(getenforce 2>/dev/null)" = Enforcing ]; }
if selinux_enforcing; then VOLUME_OPT=":z"; else VOLUME_OPT=""; fi
export VOLUME_OPT

is_placeholder() { case "$1" in ""|change-this*|adminadmin|alpha-cloud-salt-change-in-production) return 0;; esac; return 1; }
env_get() { grep -E "^$1=" "$APP_ENV" 2>/dev/null | tail -1 | cut -d= -f2-; }

save_paths() {
  cat > "$TOP_ENV" <<EOF
# Where Alpha Cloud keeps data (used by docker-compose.yml). Written by make.
# One storage path: STORAGE_COLD equals STORAGE_HOT (tiering is then off).
STORAGE_HOT=$STORAGE_HOT
STORAGE_COLD=$STORAGE_COLD
STORAGE_LAYOUT=$([ "$STORAGE_COLD" = "$STORAGE_HOT" ] && echo single || echo tiered)
ALPHA_DATA=$ALPHA_DATA
ALPHA_CTL_GID=${ALPHA_CTL_GID:-}
VOLUME_OPT=$VOLUME_OPT
TZ=${TZ:-$(timedatectl show -p Timezone --value 2>/dev/null || echo UTC)}
EOF
}

health_ok() { curl -fsS --max-time 5 "$HEALTH_URL" >/dev/null 2>&1; }
wait_healthy() {
  local waited=0
  info "Waiting up to ${HEALTH_TIMEOUT}s for the backend to become healthy..."
  while [ "$waited" -lt "$HEALTH_TIMEOUT" ]; do
    if health_ok; then ok "Backend healthy after ${waited}s"; return 0; fi
    if [ "$(docker inspect -f '{{.State.Status}}' "$CONTAINER" 2>/dev/null)" = "exited" ]; then break; fi
    sleep 5; waited=$((waited + 5))
  done
  warn "Backend not healthy. Last log lines:"
  docker logs --tail 25 "$CONTAINER" 2>&1 | sed 's/^/      /' || true
  return 1
}

# ------------------------------------------------------------------ steps --
# True when Alpha Cloud itself holds the port (a running install, e.g. during make doctor).
port_is_ours() {
  docker ps --format '{{.Ports}}' 2>/dev/null | qgrepE "(^|[ ,])[^ ,]*:$1->" && return 0
  case "$1" in
    3000) health_ok ;;
    8090) [ "$(docker inspect -f '{{.State.Running}}' qbittorrent 2>/dev/null)" = true ] ;;
    *) return 1 ;;
  esac
}

cmd_preflight() {
  step "Preflight checks"
  local problems=0
  [ "$(uname -s)" = Linux ] || die "make install sets up a Linux home server. On other systems use: make quickstart"

  local arch; arch=$(uname -m)
  if [ "$arch" = x86_64 ]; then ok "CPU architecture $arch"
  else warn "CPU is $arch. Face recognition needs x86_64; set FACE_RECOGNITION=false in backend/.env."; fi

  local mem_mb; mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
  if [ "$mem_mb" -ge 3500 ]; then ok "Memory ${mem_mb} MB"
  elif [ "$mem_mb" -ge 1800 ]; then warn "Memory ${mem_mb} MB is low; consider FACE_RECOGNITION=false."
  else echo "${R}  ✖ Memory ${mem_mb} MB; at least 2 GB is needed.${N}"; problems=$((problems + 1)); fi

  # Free space where data and Docker images will live.
  local dir free_gb
  for dir in "$ALPHA_DATA" "$STORAGE_HOT" /var/lib/docker; do
    local probe="$dir"; while [ ! -d "$probe" ]; do probe=$(dirname "$probe"); done
    free_gb=$(df -Pk "$probe" | awk 'NR==2 {print int($4/1048576)}')
    if [ "$free_gb" -ge 10 ]; then ok "Free space for $dir: ${free_gb} GB"
    elif [ "$free_gb" -ge 5 ]; then warn "Only ${free_gb} GB free for $dir."
    else echo "${R}  ✖ Only ${free_gb} GB free for $dir (need 5+).${N}"; problems=$((problems + 1)); fi
  done

  # Storage: one path is fine; two paths only help on two filesystems.
  if [ "$STORAGE_COLD" = "$STORAGE_HOT" ]; then ok "One storage path ($STORAGE_HOT); tiering off"
  else info "Hot storage $STORAGE_HOT, cold storage $STORAGE_COLD"; fi

  # Ports must be free unless our own containers hold them.
  local port
  for port in 3000 8090; do
    if ss -ltnH "( sport = :$port )" 2>/dev/null | qgrep . && ! port_is_ours "$port"; then
      echo "${R}  ✖ Port $port is used by another program: $(ss -ltnpH "( sport = :$port )" 2>/dev/null | head -1)${N}"
      problems=$((problems + 1))
    fi
  done
  [ "$problems" -eq 0 ] && ok "Ports 3000 and 8090 available"

  if selinux_enforcing; then info "SELinux enforcing: volumes get :z labels"
  elif have getenforce; then info "SELinux $(getenforce 2>/dev/null): no labels needed"; fi
  info "Package manager: $PKG   Firewall: $(firewall_tool)"
  [ "$problems" -eq 0 ] || die "$problems preflight problem(s) above. Fix them and re-run."
}

cmd_deps() {
  step "Installing system packages"
  local want=() p
  for p in git curl sqlite3 python3 openssl; do have "$p" || want+=("$(pkg_name "$p")"); done
  if [ "${#want[@]}" -gt 0 ]; then
    retry 3 pkg_install "${want[@]}"; ok "Installed: ${want[*]}"
  else ok "git, curl, sqlite3, python3, openssl present"; fi
  # Optional host extras: disk health (SMART) and exFAT for plug-in disks.
  local extra=()
  for p in smartctl mkfs.exfat; do have "$p" || extra+=("$(pkg_name "$p")"); done
  if [ "${#extra[@]}" -gt 0 ]; then
    if retry 2 pkg_install "${extra[@]}"; then ok "Installed extras: ${extra[*]}"
    else warn "Could not install ${extra[*]}; SMART health / exFAT formatting will show as not available."; fi
  fi

  step "Docker"
  if ! have docker; then
    install_docker
    ok "Docker installed"
  else ok "Docker present ($(docker --version | cut -d, -f1))"; fi
  $SUDO systemctl enable --now docker >/dev/null 2>&1 || true

  if ! docker compose version >/dev/null 2>&1 && ! have docker-compose; then
    case "$PKG" in
      apt-get) retry 3 pkg_install docker-compose-v2 || retry 3 pkg_install docker-compose-plugin ;;
      dnf) retry 3 pkg_install docker-compose-plugin || retry 3 pkg_install docker-compose ;;
      *) retry 3 pkg_install docker-compose ;;
    esac || die "Could not install Docker Compose."
  fi
  ok "Docker Compose: $( (docker compose version --short 2>/dev/null || docker-compose version --short) | head -1)"

  if ! docker info >/dev/null 2>&1; then
    if [ -n "$SUDO" ] && ! id -nG | qgrep -w docker; then
      $SUDO usermod -aG docker "$USER"
      die "Added $USER to the docker group. Log out and back in, then run the same make command again."
    fi
    die "Cannot talk to Docker. Is the service running? Try: sudo systemctl start docker"
  fi
  ok "Docker daemon reachable"

  step "Tailscale"
  if ! have tailscale; then
    install_tailscale
    ok "Tailscale installed"
  else ok "Tailscale present"; fi
  $SUDO systemctl enable --now tailscaled >/dev/null 2>&1 || true
}

# Docker from the distro's own packages, or Docker's signed repo on RHEL-like
# systems (no distro package there). Never a downloaded install script.
install_docker() {
  case "$PKG" in
    apt-get) retry 3 pkg_install docker.io ;;
    pacman|zypper) retry 3 pkg_install docker ;;
    dnf)
      if [ "$(os_field ID)" = fedora ]; then retry 3 pkg_install moby-engine
      else
        $SUDO dnf -y install dnf-plugins-core >/dev/null 2>&1 || true
        $SUDO dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
        retry 3 pkg_install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
      fi ;;
    *) die "Install Docker for your system (https://docs.docker.com/engine/install/) and re-run." ;;
  esac
}

# Tailscale from its signed package repository (or the distro's own package).
# Never a downloaded install script.
install_tailscale() {
  local id like ver code repo
  id=$(os_field ID); like=$(os_field ID_LIKE); ver=$(os_field VERSION_ID)
  case "$PKG" in
    pacman|zypper) retry 3 pkg_install tailscale ;;
    apt-get)
      code=$(os_field UBUNTU_CODENAME); [ -n "$code" ] || code=$(os_field VERSION_CODENAME)
      case " $id $like " in *" ubuntu "*) repo=ubuntu ;; *) repo=debian ;; esac
      [ -n "$code" ] || die "Could not tell the release codename. Install Tailscale: https://tailscale.com/download/linux"
      $SUDO install -d -m 0755 /usr/share/keyrings
      curl -fsSL "https://pkgs.tailscale.com/stable/$repo/$code.noarmor.gpg" | $SUDO tee /usr/share/keyrings/tailscale-archive-keyring.gpg >/dev/null
      curl -fsSL "https://pkgs.tailscale.com/stable/$repo/$code.tailscale-keyring.list" | $SUDO tee /etc/apt/sources.list.d/tailscale.list >/dev/null
      retry 3 pkg_install tailscale ;;
    dnf)
      if [ "$id" = fedora ]; then repo=fedora; else repo="rhel/${ver%%.*}"; fi
      $SUDO dnf -y install dnf-plugins-core >/dev/null 2>&1 || true
      $SUDO dnf config-manager --add-repo "https://pkgs.tailscale.com/stable/$repo/tailscale.repo"
      retry 3 pkg_install tailscale ;;
    *) die "Install Tailscale for your system (https://tailscale.com/download/linux) and re-run." ;;
  esac
}

# The active firewall: firewalld, ufw or none.
firewall_tool() {
  if have firewall-cmd && $SUDO firewall-cmd --state >/dev/null 2>&1; then echo firewalld
  elif have ufw && $SUDO ufw status 2>/dev/null | qgrep "Status: active"; then echo ufw
  else echo none; fi
}

ts_json() { tailscale status --json 2>/dev/null || $SUDO tailscale status --json 2>/dev/null; }
ts_field() { ts_json | python3 -c "import json,sys; d=json.load(sys.stdin); print($1)" 2>/dev/null; }

cmd_tailscale() {
  step "Tailscale login"
  local state; state=$(ts_field "d.get('BackendState','')")
  if [ "$state" != "Running" ]; then
    warn "Not logged in. A login link will appear below; open it in a browser."
    $SUDO tailscale up
    state=$(ts_field "d.get('BackendState','')")
  fi
  [ "$state" = "Running" ] || die "Tailscale is not connected (state: ${state:-unknown})."
  ok "Connected as $(ts_field "d['Self']['DNSName'].rstrip('.')")"
}

# True when the nearest existing parent of $1 is writable without sudo.
writable_parent() { local d=$1; while [ ! -d "$d" ]; do d=$(dirname "$d"); done; [ -w "$d" ]; }

cmd_storage() {
  step "Storage folders"
  if [ "$STORAGE_COLD" = "$STORAGE_HOT" ]; then info "Storage: $STORAGE_HOT (one path)   Data: $ALPHA_DATA"
  else info "Hot: $STORAGE_HOT   Cold: $STORAGE_COLD   Data: $ALPHA_DATA"; fi
  if hot_on_small_root 2>/dev/null; then
    warn "Hot storage would be on the small system partition; after install run: make hot-space"
  fi
  save_paths
  if writable_parent "$ALPHA_DATA" && writable_parent "$STORAGE_HOT" && writable_parent "$STORAGE_COLD"; then
    STORAGE_HOT="$STORAGE_HOT" STORAGE_COLD="$STORAGE_COLD" ALPHA_DATA="$ALPHA_DATA" bash scripts/setup-storage.sh >/dev/null
  elif can_sudo; then
    $SUDO env STORAGE_HOT="$STORAGE_HOT" STORAGE_COLD="$STORAGE_COLD" ALPHA_DATA="$ALPHA_DATA" bash scripts/setup-storage.sh >/dev/null
  else
    die "Need root to create $ALPHA_DATA etc. Re-run from a terminal (sudo will ask for your password)."
  fi
  # The container runs as UID 1001 and must own its folders. Fallback when
  # sudo is unavailable: let Docker (root inside) change ownership.
  local d
  for d in "$STORAGE_HOT" "$STORAGE_COLD" "$ALPHA_DATA"; do
    if [ "$(stat -c %u "$d")" != 1001 ]; then
      docker run --rm -v "$d:/d$VOLUME_OPT" alpine:3 chown -R 1001:1001 /d >/dev/null 2>&1 || true
    fi
    [ "$(stat -c %u "$d")" = 1001 ] || die "$d is not owned by UID 1001. Run: sudo chown -R 1001:1001 $d"
  done
  ok "Folders ready and owned by the app user (1001)"
}

cmd_firewall() {
  step "Firewall"
  local fw; fw=$(firewall_tool)
  case "$fw" in
    firewalld|ufw) $SUDO bash scripts/setup-firewall.sh >/dev/null && ok "$fw: Tailscale trusted, port 6881 closed until qBittorrent is on" ;;
    *) warn "No active firewalld or ufw. The API listens on 127.0.0.1 only, so it is not exposed." ;;
  esac
}

cmd_env() {
  step "Secrets (backend/.env)"
  if [ ! -f "$APP_ENV" ]; then
    cp backend/.env.example "$APP_ENV"
    ok "Created backend/.env from the example"
  else
    cp "$APP_ENV" "$ALPHA_DATA/backups/env.$(date +%Y%m%d-%H%M%S).bak" 2>/dev/null || \
      cp "$APP_ENV" "$ROOT/logs/env.$(date +%Y%m%d-%H%M%S).bak"
    ok "Existing backend/.env kept (a backup copy was saved)"
  fi
  local key
  for key in PIN_SALT SHARE_SECRET SESSION_SECRET QB_PASSWORD; do
    if is_placeholder "$(env_get $key)"; then
      local val; [ "$key" = QB_PASSWORD ] && val=$(openssl rand -hex 16) || val=$(openssl rand -hex 32)
      if qgrepE "^$key=" "$APP_ENV"; then sed -i "s|^$key=.*|$key=$val|" "$APP_ENV"; else echo "$key=$val" >> "$APP_ENV"; fi
      ok "Generated $key"
    else ok "$key already set (not changed)"; fi
  done
  if [ -z "$(env_get ADMIN_EMAILS)" ]; then
    local owner; owner=$(ts_field "d['User'][str(d['Self']['UserID'])]['LoginName']" || true)
    if [[ "$owner" =~ ^[^\'\ ]+@[^\'\ ]+$ ]]; then
      if qgrepE "^ADMIN_EMAILS=" "$APP_ENV"; then sed -i "s|^ADMIN_EMAILS=.*|ADMIN_EMAILS=$owner|" "$APP_ENV"; else echo "ADMIN_EMAILS=$owner" >> "$APP_ENV"; fi
      ok "ADMIN_EMAILS=$owner (becomes admin on first app login; edit backend/.env to change)"
    else
      warn "Could not read the Tailscale owner login. Set ADMIN_EMAILS in backend/.env or run: make admin EMAIL=you@example.com"
    fi
  else ok "ADMIN_EMAILS already set (not changed)"; fi
  # 500 MB was the old default and is too small for phone videos.
  if [ "$(env_get MAX_UPLOAD_SIZE_MB)" = "500" ]; then
    sed -i "s|^MAX_UPLOAD_SIZE_MB=.*|MAX_UPLOAD_SIZE_MB=4096|" "$APP_ENV"; ok "Raised MAX_UPLOAD_SIZE_MB from the old default 500 to 4096"
  fi
  if [ "$(env_get DEV_AUTH_BYPASS)" = "true" ]; then
    sed -i "s|^DEV_AUTH_BYPASS=.*|DEV_AUTH_BYPASS=false|" "$APP_ENV"; warn "Turned off DEV_AUTH_BYPASS"
  fi
  chmod 600 "$APP_ENV"; ok "Permissions 600"
}

# True when we can run root commands: already root, passwordless sudo, or a
# terminal where sudo can ask for the password.
can_sudo() { [ -z "$SUDO" ] || sudo -n true 2>/dev/null || [ -t 0 ]; }

# Copy files from a temp dir into a folder owned by the app user (1001),
# using the first method that works: direct, sudo, or Docker.
install_into() { # install_into <src_dir> <dst_dir>
  local src=$1 dst=$2
  if [ -w "$dst" ]; then cp -f "$src"/* "$dst"/
  elif can_sudo; then $SUDO cp -f "$src"/* "$dst"/ && $SUDO chown -R 1001:1001 "$dst"
  else docker run --rm -v "$src:/src:ro" -v "$dst:/dst$VOLUME_OPT" alpine:3 \
         sh -c 'cp -f /src/* /dst/ && chown -R 1001:1001 /dst'
  fi
}

cmd_models() {
  step "Face recognition models"
  if [ "$(env_get FACE_RECOGNITION)" = "false" ]; then ok "Face recognition disabled; skipping"; return 0; fi
  local dir="$ALPHA_DATA/face-models" entry name size tmp fetched=0 failed=0
  [ -d "$dir" ] || die "$dir missing. Run: make storage"
  tmp=$(mktemp -d)
  for entry in $MODELS; do
    name=${entry%%:*}; size=${entry##*:}
    [ "$(stat -c %s "$dir/$name" 2>/dev/null || echo 0)" = "$size" ] && continue
    info "Downloading $name"
    if retry 3 curl -fsSL --max-time 300 -o "$tmp/$name" "$MODEL_BASE/$name" && \
       [ "$(stat -c %s "$tmp/$name")" = "$size" ]; then
      fetched=$((fetched + 1))
    else
      rm -f "$tmp/$name"; failed=$((failed + 1)); warn "Could not get a complete copy of $name"
    fi
  done
  if [ "$fetched" -gt 0 ]; then install_into "$tmp" "$dir"; fi
  rm -rf "$tmp"
  local missing=0
  for entry in $MODELS; do
    name=${entry%%:*}; size=${entry##*:}
    [ "$(stat -c %s "$dir/$name" 2>/dev/null || echo 0)" = "$size" ] || missing=$((missing + 1))
  done
  if [ "$missing" -eq 0 ]; then ok "All 6 model files present and verified ($fetched downloaded now)"
  else warn "$missing model file(s) missing. The server still runs; faces are skipped. Re-run: make models"; fi
}

cmd_validate() {
  step "Validating configuration"
  save_paths   # also upgrades .env files from older versions (ALPHA_SSD/ALPHA_HDD)
  [ -f "$APP_ENV" ] || die "backend/.env missing. Run: make env"
  local k; for k in PIN_SALT QB_PASSWORD; do
    is_placeholder "$(env_get $k)" && die "$k is still a placeholder in backend/.env. Run: make env"
  done
  ok "Secrets are set"
  compose config -q && ok "docker-compose.yml is valid"
  for d in "$STORAGE_HOT" "$STORAGE_COLD" "$ALPHA_DATA"; do
    [ -d "$d" ] || die "$d does not exist. Run: make storage"
  done
  ok "Data folders exist"
}

# Replace the backend container with one from the current :latest image.
# Remove-then-create avoids docker-compose v1's "KeyError: 'ContainerConfig'"
# crash on recreate with newer Docker engines.
start_backend() {
  compose stop alpha-cloud-backend >/dev/null 2>&1 || true
  compose rm -f alpha-cloud-backend >/dev/null 2>&1 || true
  # Leftovers from an interrupted recreate are named <id>_alpha-cloud-backend.
  docker ps -aq --filter "name=_${CONTAINER}\$" | xargs -r docker rm -f >/dev/null 2>&1 || true
  compose up -d --no-build
}

build_image() {
  info "Building the backend image (first time: 10-30 minutes)..."
  retry 3 compose build alpha-cloud-backend
}

cmd_deploy() {
  step "Build and start"
  local had_previous=0
  # Only a version that is running AND healthy becomes the rollback target, so
  # a failed deploy can never overwrite the last known-good image.
  if health_ok; then
    docker tag "$(docker inspect -f '{{.Image}}' "$CONTAINER")" "$IMAGE:previous"
    info "Saved the running, healthy version as $IMAGE:previous"
  fi
  docker image inspect "$IMAGE:previous" >/dev/null 2>&1 && had_previous=1
  build_image || die "Image build failed after 3 attempts (see log)."
  ok "Image built"
  if start_backend && wait_healthy; then return 0; fi

  if [ "$had_previous" = 1 ]; then
    warn "Rolling back to the previous image..."
    docker tag "$IMAGE:previous" "$IMAGE:latest"
    if start_backend && wait_healthy; then
      die "New version was unhealthy; rolled back to the previous version (running)."
    fi
    die "Rollback also failed. Check: make logs"
  fi
  die "Backend did not become healthy. Check: make logs"
}

cmd_serve() {
  step "Publishing on your tailnet (tailscale serve)"
  local domains; domains=$(ts_field "','.join(d.get('CertDomains') or [])")
  if [ -z "$domains" ]; then
    echo "${Y}  HTTPS certificates are not enabled for your tailnet yet.${N}"
    info "1. Open https://login.tailscale.com/admin/dns"
    info "2. Enable MagicDNS, then click 'Enable HTTPS' under HTTPS Certificates"
    info "3. Run: make serve"
    die "Waiting for HTTPS to be enabled (everything else is done)."
  fi
  $SUDO tailscale serve --bg --https=443 http://127.0.0.1:3000 >/dev/null
  # qBittorrent's Web UI (:8443) is published by alpha-ctl only while it is on.
  local host; host=$(ts_field "d['Self']['DNSName'].rstrip('.')")
  if retry 3 curl -fsS --max-time 15 "https://$host/health" >/dev/null; then ok "https://$host is reachable"
  else warn "Published, but https://$host did not answer yet (first certificate can take a minute)."; fi
  echo "$host" > "$ROOT/.server-address"
}

env_set() { # env_set KEY VALUE (replace or append in backend/.env)
  if qgrepE "^$1=" "$APP_ENV"; then sed -i "s|^$1=.*|$1=$2|" "$APP_ENV"; else echo "$1=$2" >> "$APP_ENV"; fi
}

# Public share links: Tailscale Funnel publishes ONLY the share listener
# (127.0.0.1:3001, which serves nothing but /s/... pages) on port 10000.
# The app API on 443 and qBittorrent on 8443 stay tailnet-only.
cmd_funnel() {
  step "Public share links (Tailscale Funnel on :10000)"
  local host; host=$(ts_field "d['Self']['DNSName'].rstrip('.')")
  [ -n "$host" ] || die "Tailscale is not connected (make tailscale)."
  [ -n "$(ts_field "','.join(d.get('CertDomains') or [])" || true)" ] || die "Enable HTTPS for the tailnet first (see make serve)."
  local err; err=$(mktemp)
  if ! $SUDO tailscale funnel --bg --https=10000 http://127.0.0.1:3001 >/dev/null 2>"$err"; then
    sed 's/^/    /' "$err"; rm -f "$err"
    echo "${Y}  Funnel is not allowed for this machine yet.${N}"
    info "1. Open https://login.tailscale.com/admin/acls/file"
    info "2. Add to the policy:  \"nodeAttrs\": [{\"target\": [\"autogroup:member\"], \"attr\": [\"funnel\"]}]"
    info "3. Run: make funnel"
    die "Funnel not enabled (nothing was published)."
  fi
  rm -f "$err"
  env_set PUBLIC_SHARE_URL "https://$host:10000"
  ok "PUBLIC_SHARE_URL=https://$host:10000"
  if docker image inspect "$IMAGE:latest" >/dev/null 2>&1; then
    start_backend >/dev/null && wait_healthy || warn "Backend did not restart cleanly (make logs)"
  fi
  if retry 3 curl -fsS --max-time 15 "https://$host:10000/robots.txt" >/dev/null; then ok "Share links reachable from the internet"
  else warn "Published, but https://$host:10000 did not answer yet (DNS for Funnel can take a few minutes)."; fi
  info "Only /s/<link> pages are public. Links need a 6-digit PIN and end after at most 2 hours."
}

cmd_funnel_off() {
  step "Turning public share links off"
  $SUDO tailscale funnel --https=10000 off >/dev/null 2>&1 || true
  env_set PUBLIC_SHARE_URL ""
  if docker image inspect "$IMAGE:latest" >/dev/null 2>&1; then start_backend >/dev/null && wait_healthy || true; fi
  ok "Funnel off. Existing links stop working; the app says sharing is not set up."
}

# alpha-ctl: the host helper that starts/stops qBittorrent for the app.
# Root service on a 0660 Unix socket, group alphactl; the backend container
# joins that group (ALPHA_CTL_GID). Re-run on every update to install new code.
cmd_ctl() {
  step "Host helpers (alpha-ctl, alpha-diskd)"
  if ! have systemctl || [ ! -d /run/systemd/system ]; then
    warn "No systemd: host extras (plug-in disks, SMART, qBittorrent switch) stay off. The core runs normally."
    return 0
  fi
  have python3 || { warn "python3 missing: host extras stay off (make deps installs it)."; return 0; }
  getent group alphactl >/dev/null || $SUDO groupadd --system alphactl
  ALPHA_CTL_GID=$(getent group alphactl | cut -d: -f3); export ALPHA_CTL_GID
  save_paths
  $SUDO install -d -m 0755 /usr/local/lib/alpha-cloud
  $SUDO install -m 0755 scripts/alpha-ctl.py /usr/local/lib/alpha-cloud/alpha-ctl.py
  $SUDO install -m 0755 scripts/alpha-diskd.py /usr/local/lib/alpha-cloud/alpha-diskd.py
  local unit; for unit in alpha-ctl alpha-diskd alpha-disk-scan; do
    sed "s|@ALPHA_ROOT@|$ROOT|" "config/systemd/$unit.service" | $SUDO tee "/etc/systemd/system/$unit.service" >/dev/null
  done
  if have udevadm; then
    $SUDO install -m 0644 config/udev/90-alpha-cloud-disks.rules /etc/udev/rules.d/90-alpha-cloud-disks.rules
    $SUDO udevadm control --reload >/dev/null 2>&1 || true
  else warn "No udev: plugged-in disks are found by alpha-diskd's 3-second rescan only."; fi
  $SUDO install -d -m 0700 /opt/alpha-cloud/secrets   # optional LUKS key file lives here (0600)
  $SUDO systemctl daemon-reload
  $SUDO systemctl enable alpha-ctl alpha-diskd >/dev/null 2>&1
  $SUDO systemctl restart alpha-ctl alpha-diskd
  local i=0; until $SUDO test -S /run/alpha-cloud/ctl/ctl.sock; do
    i=$((i + 1)); [ "$i" -ge 10 ] && die "alpha-ctl did not start. Check: journalctl -u alpha-ctl"
    sleep 1
  done
  i=0; until $SUDO test -S /run/alpha-cloud/disk/disk.sock; do
    i=$((i + 1)); [ "$i" -ge 10 ] && die "alpha-diskd did not start. Check: journalctl -u alpha-diskd"
    sleep 1
  done
  compose_files
  ok "alpha-ctl and alpha-diskd running (sockets 0660, group alphactl gid $ALPHA_CTL_GID)"
}

# SMART health of the disks behind hot/cold storage (smartmontools).
cmd_disk_health() {
  step "Disk health (SMART)"
  local out; out=$($SUDO /usr/bin/python3 -I /usr/local/lib/alpha-cloud/alpha-diskd.py --client smart) \
    || die "alpha-diskd is not answering (run: make ctl)"
  echo "$out" | python3 -I -c 'import json,sys; d=json.load(sys.stdin)
if not d.get("available"): print("  smartctl not installed (run: make deps)"); sys.exit(0)
if not d.get("disks"): print("  No SMART data (virtual disk, USB bridge without SMART, or network storage)"); sys.exit(0)
bad = 0
for x in d.get("disks", []):
    st = {True: "PASSED", False: "FAILING", None: "unknown"}[x.get("passed")]
    bad += x.get("passed") is False
    t = x.get("temperature"); h = x.get("powerOnHours")
    extra = (", %s C" % t if t is not None else "") + (", %s h powered on" % h if h is not None else "")
    print("  %s: %s %s - %s%s" % (x["name"], x["device"], x.get("model") or "", st, extra))
sys.exit(1 if bad else 0)' || warn "A disk reports a SMART failure: back up now and replace it."
}

ctl() { $SUDO /usr/bin/python3 -I /usr/local/lib/alpha-cloud/alpha-ctl.py --client "$1"; }

cmd_qb_on() {
  step "qBittorrent on"
  ctl qb_start >/dev/null || die "Could not start qBittorrent (see: journalctl -u alpha-ctl)"
  ok "qBittorrent on (peer port 6881 open, Web UI on https://$(cat "$ROOT/.server-address" 2>/dev/null || echo '<server>'):8443)"
  info "The app shows it as on within 5 minutes and turns it off after QB_AUTO_OFF_HOURS (default 6)."
  info "Only download content you have the right to. Peers can see your home IP while this is on."
}
cmd_qb_off() {
  step "qBittorrent off"
  ctl qb_stop >/dev/null || die "Could not stop qBittorrent (see: journalctl -u alpha-ctl)"
  ok "qBittorrent off (container stopped, port 6881 closed, Web UI off the tailnet)"
}
cmd_qb_status() {
  step "qBittorrent"
  local out; out=$(ctl qb_status) || die "alpha-ctl is not answering (run: make ctl)"
  echo "$out" | python3 -I -c 'import json,sys; d=json.load(sys.stdin)
print("  Running:      ", "yes" if d.get("running") else "no", ("(since " + d["startedAt"] + ")") if d.get("startedAt") else "")
print("  Firewall:     ", d.get("firewall") or "unknown")
print("  Port 6881:    ", {True: "open", False: "closed", None: "no firewall to open"}[d.get("portOpen")])
print("  Web UI :8443: ", {True: "on the tailnet", False: "off", None: "unknown"}[d.get("webUi")])'
}

cmd_cron() {
  step "Nightly database backup"
  local line="0 2 * * * root cd $ROOT && ALPHA_DATA=$ALPHA_DATA bash scripts/backup-database.sh >> $ALPHA_DATA/logs/backup.log 2>&1"
  if [ -d /etc/cron.d ]; then
    echo "$line" | $SUDO tee /etc/cron.d/alpha-cloud-backup >/dev/null
    ok "Scheduled daily at 02:00 (/etc/cron.d/alpha-cloud-backup)"
  else warn "No /etc/cron.d; schedule 'make backup' yourself."; fi
}

cmd_summary() {
  local host; host=$(cat "$ROOT/.server-address" 2>/dev/null || ts_field "d['Self']['DNSName'].rstrip('.')" || true)
  echo
  echo "${G}${B}Alpha Cloud is running.${N}"
  echo "  App server address:  ${B}${host:-<run make serve>}${N}"
  echo "  qBittorrent web UI:  https://${host:-<server>}:8443"
  echo "  Log of this run:     $LOG"
  echo
  echo "Next:"
  echo "  1. qBittorrent login:  make qb-password"
  echo "  2. Invite family at https://login.tailscale.com/admin/users"
  echo "  3. After your first login in the app:  make admin EMAIL=you@example.com"
  echo "  4. Optional, public share links (PIN-protected, max 2 h):  make funnel"
}

# ------------------------------------------------------- composite / ops --
cmd_install() {
  cmd_preflight; cmd_deps; cmd_tailscale; cmd_storage; cmd_firewall
  cmd_env; cmd_models; cmd_validate; cmd_ctl; cmd_deploy; cmd_qb_webui; cmd_serve; cmd_cron; cmd_summary
}

cmd_update() {
  step "Update"
  git diff --quiet && git diff --cached --quiet || die "You have local code changes. Commit or stash them first."
  local before; before=$(git rev-parse HEAD)
  cmd_backup
  retry 3 git pull --ff-only || die "git pull failed (network, or the branch diverged)."
  # This shell still holds the old script; continue with the version just pulled
  # so new settings (make env) and steps are applied.
  exec env ALPHA_UPDATE_FROM="$before" bash "$ROOT/scripts/alpha.sh" update-apply
}

cmd_update_apply() {
  local before="${ALPHA_UPDATE_FROM:-}"
  [ -n "$before" ] || die "Run: make update"
  local after; after=$(git rev-parse HEAD)
  if [ "$before" = "$after" ] && docker image inspect "$IMAGE:latest" >/dev/null 2>&1 && health_ok; then
    ok "Already up to date and healthy"; return 0
  fi
  info "Updating $before -> $after"
  cmd_env   # fills in new settings (e.g. SHARE_SECRET); never overwrites existing ones
  cmd_validate
  cmd_ctl   # host helper: new code, and ALPHA_CTL_GID for docker-compose
  if ! ( cmd_deploy ); then
    warn "Restoring previous code ($before)"
    git reset --hard "$before" >/dev/null
    die "Update failed; code and running version are back to the previous one."
  fi
  ok "Updated to $(git log -1 --format='%h %s')"
}

cmd_backup() {
  step "Database backup"
  if docker ps --format '{{.Names}}' 2>/dev/null | qgrep -x "$CONTAINER" || [ -z "$SUDO" ]; then
    ALPHA_DATA="$ALPHA_DATA" bash scripts/backup-database.sh
  else
    $SUDO env ALPHA_DATA="$ALPHA_DATA" bash scripts/backup-database.sh
  fi
}

# Puts a nightly backup back in place of the current database. Checks the
# backup first, asks for "yes", keeps the current database next to it, and
# puts it back if the server doesn't come up healthy.
cmd_restore() {
  step "Restore database"
  local dir="$ALPHA_DATA/backups" file="${FILE:-}"
  if [ -z "$file" ]; then
    info "Backups, newest first:"
    $SUDO find "$dir" -maxdepth 1 -name 'database_*.db.gz' -printf '%T@ %f\n' 2>/dev/null \
      | sort -rn | head -10 | awk '{print "      " $2}'
    die "Usage: make restore FILE=<one of the names above>"
  fi
  case "$file" in */*) ;; *) file="$dir/$file" ;; esac
  $SUDO test -f "$file" || die "No backup at $file"
  $SUDO gzip -t "$file" || die "$file is damaged (gzip check failed)."
  local tmp="$ALPHA_DATA/restore-$$.db"
  $SUDO sh -c "gunzip -c '$file' > '$tmp'"
  if [ "$($SUDO sqlite3 "$tmp" 'PRAGMA integrity_check;' 2>&1)" != ok ]; then
    $SUDO rm -f "$tmp"; die "$file fails the SQLite integrity check; not restored."
  fi
  info "This replaces the current database (users, PINs, file list, folders, faces, links)"
  info "with the one from $(basename "$file"). Files uploaded after that backup stay on disk"
  info "but are no longer listed in the app. The current database is kept next to it."
  local answer=""
  [ -t 0 ] && read -r -p "    Type yes to restore: " answer
  [ "$answer" = yes ] || { $SUDO rm -f "$tmp"; die "Not restored."; }

  local keep; keep="$ALPHA_DATA/database.before-restore-$(date +%Y%m%d-%H%M%S).db"
  compose stop alpha-cloud-backend >/dev/null 2>&1 || true
  $SUDO mv "$ALPHA_DATA/database.db" "$keep"
  for x in -wal -shm; do
    if $SUDO test -f "$ALPHA_DATA/database.db$x"; then $SUDO mv "$ALPHA_DATA/database.db$x" "$keep$x"; fi
  done
  $SUDO mv "$tmp" "$ALPHA_DATA/database.db"
  $SUDO chown 1001:1001 "$ALPHA_DATA/database.db"
  start_backend
  if wait_healthy; then
    ok "Restored $(basename "$file"). Previous database kept at $keep"
    info "Everyone enters their PIN once (sessions from before the restore may not match)."
  else
    warn "Not healthy with the restored database; putting the previous one back."
    compose stop alpha-cloud-backend >/dev/null 2>&1 || true
    $SUDO mv "$keep" "$ALPHA_DATA/database.db"
    for x in -wal -shm; do
      if $SUDO test -f "$keep$x"; then $SUDO mv "$keep$x" "$ALPHA_DATA/database.db$x"; fi
    done
    start_backend
    die "Restore failed; the previous database is back in use."
  fi
}

cmd_status() {
  step "Status"
  compose ps
  if health_ok; then ok "Health: $(curl -fsS --max-time 5 "$HEALTH_URL")"; else warn "Health check failing"; fi
  have tailscale && { $SUDO tailscale serve status 2>/dev/null || true; }
}

bytes_of() { df -B1 --output=size "$1" 2>/dev/null | tail -1 | tr -d ' '; }
disk_of() { lsblk -s -l -n -o NAME,TYPE "$(findmnt -n -o SOURCE -T "$1")" 2>/dev/null | awk '$2=="disk"{print $1; exit}'; }

# True when hot storage sits on the small system partition while a much
# bigger /home partition on the same disk goes unused. Some installers'
# automatic partitioning does exactly this (Rocky: / gets 70 GB, /home the rest).
hot_on_small_root() {
  have findmnt && have lsblk || return 1
  [ "$(findmnt -n -o TARGET -T "$STORAGE_HOT" 2>/dev/null)" = / ] || return 1
  [ "$(findmnt -n -o TARGET /home 2>/dev/null)" = /home ] || return 1
  [ "$(disk_of /)" = "$(disk_of /home)" ] || return 1
  [ "$(bytes_of /home)" -gt "$(( $(bytes_of /) * 2 ))" ]
}

# Moves hot storage onto the big /home partition with a bind mount:
# no repartitioning, nothing deleted, survives reboots. Safe to re-run.
cmd_hot_space() {
  step "Use the big /home partition for hot storage"
  local parent target=/home/alpha-hot
  parent=$(dirname "$STORAGE_HOT")
  if ! hot_on_small_root; then
    ok "$STORAGE_HOT already has $(df -h --output=size "$STORAGE_HOT" | tail -1 | tr -d ' ') ($(findmnt -n -o TARGET -T "$STORAGE_HOT" 2>/dev/null)); nothing to do"
    return 0
  fi
  [ "$parent" != / ] && [ "$parent" != /home ] || die "Unexpected hot storage folder $STORAGE_HOT; not touching it."
  can_sudo || die "Needs root. Run it from a terminal (sudo will ask for your password)."
  info "$STORAGE_HOT is on the $(df -h --output=size / | tail -1 | tr -d ' ') system partition; /home has $(df -h --output=avail /home | tail -1 | tr -d ' ') free."
  info "Stopping Alpha Cloud while files are copied..."
  compose stop >/dev/null 2>&1 || true
  $SUDO mkdir -p "$target"
  $SUDO cp -a "$parent/." "$target/" || { compose start >/dev/null 2>&1; die "Copy failed; nothing was changed."; }
  $SUDO mv "$parent" "$parent.old"
  $SUDO mkdir -p "$parent"
  if ! grep -qE "^[^#]*[[:space:]]${parent}[[:space:]]" /etc/fstab; then
    echo "$target  $parent  none  bind  0 0" | $SUDO tee -a /etc/fstab >/dev/null
  fi
  $SUDO systemctl daemon-reload 2>/dev/null || true
  if ! $SUDO mount "$parent"; then
    $SUDO rmdir "$parent"; $SUDO mv "$parent.old" "$parent"
    $SUDO sed -i "\|^$target  $parent  none  bind|d" /etc/fstab
    compose start >/dev/null 2>&1
    die "Mount failed; everything was put back as it was."
  fi
  [ "$(findmnt -n -o TARGET -T "$STORAGE_HOT")" != / ] || die "Mount didn't take effect; check /etc/fstab."
  ok "$STORAGE_HOT now has $(df -h --output=size "$STORAGE_HOT" | tail -1 | tr -d ' ') ($(df -h --output=avail "$STORAGE_HOT" | tail -1 | tr -d ' ') free)"
  compose up -d >/dev/null 2>&1 || compose start >/dev/null 2>&1
  wait_healthy >/dev/null && ok "Alpha Cloud is running again"
  info "The old copy is kept at $parent.old. Once your photos open in the app, remove it:"
  info "  sudo rm -rf $parent.old"
}

# Storage: one path, or two paths on two filesystems. Explains the usual
# cause when the app shows less space than expected.
check_storage() {
  local hot_dev cold_dev hot_mnt cold_mnt
  hot_dev=$(stat -c %d "$STORAGE_HOT" 2>/dev/null || true)
  cold_dev=$(stat -c %d "$STORAGE_COLD" 2>/dev/null || true)
  hot_mnt=$(findmnt -n -o TARGET -T "$STORAGE_HOT" 2>/dev/null || true)
  cold_mnt=$(findmnt -n -o TARGET -T "$STORAGE_COLD" 2>/dev/null || true)
  if [ -z "$hot_dev" ]; then
    warn "Hot storage $STORAGE_HOT doesn't exist (run: make storage)"
  elif [ "$STORAGE_COLD" = "$STORAGE_HOT" ]; then
    ok "One storage path: $STORAGE_HOT (tiering off)"
  elif [ -z "$cold_dev" ]; then
    warn "Cold storage $STORAGE_COLD doesn't exist (run: make storage)"
  elif [ "$hot_dev" = "$cold_dev" ]; then
    warn "Cold storage $STORAGE_COLD is on the same filesystem as hot storage (${cold_mnt:-?}): tiering is off."
    info "  Mount the second disk at $(dirname "$STORAGE_COLD"), or set STORAGE_COLD=$STORAGE_HOT in .env; then: make restart"
  else
    ok "Hot (${hot_mnt:-?}) and cold (${cold_mnt:-?}) storage are separate filesystems"
  fi
  if hot_on_small_root; then
    warn "Hot storage is on the small system partition ($(df -h --output=size / | tail -1 | tr -d ' ')); the big /home partition ($(df -h --output=size /home | tail -1 | tr -d ' ')) is unused."
    info "  Fix (safe, keeps everything): make hot-space"
  fi
  local df_hot; df_hot=$(df -h --output=size,avail "$STORAGE_HOT" 2>/dev/null | tail -1 | awk '{print $1" total, "$2" free"}' || true)
  [ -n "$df_hot" ] && info "  Hot storage: $df_hot"
  if [ -n "$cold_dev" ] && [ "$hot_dev" != "$cold_dev" ]; then
    info "  Cold storage: $(df -h --output=size,avail "$STORAGE_COLD" | tail -1 | awk '{print $1" total, "$2" free"}')"
  fi
  # Unused space in an LVM volume group (some installers leave some).
  if have vgs; then
    local vg_free; vg_free=$($SUDO vgs --noheadings --units g -o vg_name,vg_free 2>/dev/null | awk '$2+0 >= 5 {print $1" has "$2" unused"}' || true)
    if [ -n "$vg_free" ]; then
      warn "Unused disk space: $vg_free."
      info "  Give it to the volume holding ${hot_mnt:-hot storage}: sudo lvextend -r -l +100%FREE $(findmnt -n -o SOURCE -T "$STORAGE_HOT")"
    fi
  fi
}

# Host extras: each one available or not, and why. Same checks as the
# server's GET /api/v1/system/capabilities (the app hides what isn't there).
cap() { if [ "$2" = yes ]; then ok "$1: available ($3)"; else info "- $1: not available ($3)"; fi; }
check_capabilities() {
  step "Host extras (optional)"
  local caps="" diskd=no ctl=no fw x
  local helper=/usr/local/lib/alpha-cloud/alpha-diskd.py
  local why="alpha-diskd not running; run: make ctl (Linux with systemd)"
  if $SUDO test -S /run/alpha-cloud/disk/disk.sock 2>/dev/null; then
    diskd=yes
    caps=$($SUDO /usr/bin/python3 -I "$helper" --client caps 2>/dev/null || true)
  fi
  $SUDO test -S /run/alpha-cloud/ctl/ctl.sock 2>/dev/null && ctl=yes
  # capf <python expression on d>: yes/no from the helper's caps reply.
  capf() {
    [ -n "$caps" ] && printf '%s' "$caps" | python3 -I -c "import json,sys; d=json.load(sys.stdin); sys.exit(0 if ($1) else 1)" 2>/dev/null \
      && echo yes || echo no
  }

  if [ "$STORAGE_COLD" = "$STORAGE_HOT" ]; then cap "Tiering" no "one storage path"
  elif [ "$(env_get TIERING_ENABLED)" = false ]; then cap "Tiering" no "TIERING_ENABLED=false"
  elif [ "$(stat -c %d "$STORAGE_HOT" 2>/dev/null)" = "$(stat -c %d "$STORAGE_COLD" 2>/dev/null)" ]; then cap "Tiering" no "hot and cold storage are on the same filesystem"
  else cap "Tiering" yes "$STORAGE_HOT -> $STORAGE_COLD"; fi

  if [ "$diskd" = yes ]; then
    cap "Plug-in disks" yes "alpha-diskd running"
    if [ -z "$caps" ]; then
      info "  (alpha-diskd is older and can't report its tools; run: make ctl)"
    else
      cap "Disk format" "$(capf "d['mkfs']['ext4'] or d['mkfs']['exfat']")" "mkfs.ext4 / mkfs.exfat on the host"
      cap "Lock backed-up files (chattr)" "$(capf "d['chattr']")" "chattr from e2fsprogs; ext4 backup disks only"
      cap "SMART health" "$(capf "d['smartctl']")" "smartctl from smartmontools"
      cap "LUKS backup disks" "$(capf "d['luksEnabled'] and d['cryptsetup'] and d['luksKey']")" "needs BACKUP_DISK_LUKS=true, cryptsetup and a 0600 key file"
      cap "UPS shutdown (NUT)" "$(capf "d['nut']")" "upsmon/upsc; see docs/ups-nut.md"
    fi
  else
    for x in "Plug-in disks" "Disk format" "Lock backed-up files (chattr)" "SMART health" "LUKS backup disks" "UPS shutdown (NUT)"; do
      cap "$x" no "$why"
    done
  fi

  if [ "$ctl" = yes ]; then cap "qBittorrent switch" yes "alpha-ctl running"
  else cap "qBittorrent switch" no "alpha-ctl not running; run: make ctl (Linux with systemd)"; fi
  fw=$(firewall_tool)
  if [ "$fw" = none ]; then cap "Torrent port switch" no "no active firewalld or ufw (nothing to open)"
  elif [ "$ctl" = yes ]; then cap "Torrent port switch" yes "$fw"
  else cap "Torrent port switch" no "$fw found, but alpha-ctl is not running"; fi
  if selinux_enforcing; then info "SELinux enforcing: volumes and disk mounts get container labels"; fi
}

cmd_doctor() {
  # A preflight problem is reported, but the rest of the checks still run.
  ( cmd_preflight ) || warn "Preflight found problems (above); continuing with the other checks"
  step "Checks"
  have docker && docker info >/dev/null 2>&1 && ok "Docker running" || warn "Docker not reachable"
  [ -f "$APP_ENV" ] && { is_placeholder "$(env_get PIN_SALT)" && warn "PIN_SALT is a placeholder" || ok "PIN_SALT set"; } || warn "backend/.env missing"
  [ "$(stat -c %a "$APP_ENV" 2>/dev/null)" = 600 ] && ok "backend/.env permissions 600" || warn "backend/.env should be chmod 600"
  health_ok && ok "Backend healthy" || warn "Backend not healthy/running"
  check_storage
  local st; st=$(ts_field "d.get('BackendState','')" || true)
  [ "$st" = Running ] && ok "Tailscale connected" || warn "Tailscale not connected"
  [ -n "$(ts_field "','.join(d.get('CertDomains') or [])" || true)" ] && ok "Tailscale HTTPS enabled" || warn "Tailscale HTTPS not enabled"
  [ -f "$APP_ENV" ] && { is_placeholder "$(env_get SHARE_SECRET)" && warn "SHARE_SECRET missing (run: make env)" || ok "SHARE_SECRET set"; }
  # qBittorrent: on/off, and the peer port must not be open while it is off.
  local qb_running=no p6881=closed
  docker ps --format '{{.Names}}' 2>/dev/null | qgrep -x qbittorrent && qb_running=yes
  case "$(firewall_tool)" in
    firewalld)
      if $SUDO firewall-cmd --zone=public --query-port=6881/tcp >/dev/null 2>&1; then p6881=open; fi
      if $SUDO firewall-cmd --permanent --zone=public --query-port=6881/tcp >/dev/null 2>&1; then p6881="open (permanently)"; fi ;;
    ufw) if $SUDO ufw status 2>/dev/null | qgrepE "^6881(/tcp)? +ALLOW"; then p6881=open; fi ;;
  esac
  if [ "$qb_running" = yes ]; then ok "qBittorrent on (port 6881 $p6881)"
  else
    ok "qBittorrent off"
    case "$p6881" in open*) warn "Port 6881 is $p6881 while qBittorrent is off. Close it: make firewall";; esac
  fi
  if $SUDO test -S /run/alpha-cloud/disk/disk.sock 2>/dev/null && \
     $SUDO /usr/bin/python3 -I /usr/local/lib/alpha-cloud/alpha-diskd.py --client smart 2>/dev/null | qgrep '"passed": false'; then
    warn "A server disk reports a SMART failure. Run: make disk-health"
  fi
  # Ports published to the internet, from `tailscale serve status --json` (AllowFunnel).
  local public; public=$($SUDO tailscale serve status --json 2>/dev/null | python3 -c "import json,sys; d=json.load(sys.stdin); print(' '.join(k.rsplit(':',1)[-1] for k,v in (d.get('AllowFunnel') or {}).items() if v))" 2>/dev/null || true)
  case " $public " in *" 443 "*|*" 8443 "*) warn "Funnel is on for port 443 or 8443: the app API or qBittorrent is PUBLIC. Fix: tailscale funnel --https=443 off; tailscale funnel --https=8443 off";; esac
  if [ -n "$(env_get PUBLIC_SHARE_URL)" ]; then
    case " $public " in *" 10000 "*) ok "Public share links on $(env_get PUBLIC_SHARE_URL) (Funnel :10000, only /s/ pages)"
        # Funnel should pass each visitor's address; without it per-IP limits switch off.
        if docker logs --since 168h "$CONTAINER" 2>&1 | qgrep "no visitor address from Funnel"; then
          warn "Funnel did not pass visitor addresses: per-IP limits are off (per-link PIN lockout still on)"
        elif docker logs --since 168h "$CONTAINER" 2>&1 | grep '"forwarded":true' | qgrep 'public '; then
          ok "Funnel passes visitor addresses (per-visitor limits active)"
        fi;;
      *) warn "PUBLIC_SHARE_URL is set but Funnel :10000 is off (run: make funnel)";; esac
  else info "Public share links off (optional: make funnel)"; fi
  if health_ok; then
    local admins; admins=$(sql "SELECT COUNT(*) FROM users WHERE role='admin';" 2>/dev/null || echo "?")
    if [ "$admins" = 0 ]; then warn "No admin yet. Open the app once, then: make admin EMAIL=you@example.com"
    elif [ "$admins" != "?" ]; then ok "$admins admin(s)"; fi
    local jobs; jobs=$(sql "SELECT COALESCE(SUM(status='queued'),0)||' queued, '||COALESCE(SUM(status='running'),0)||' running, '||COALESCE(SUM(status='failed'),0)||' failed' FROM jobs;" 2>/dev/null || true)
    if [ -n "$jobs" ]; then
      case "$jobs" in *" 0 failed") ok "Background jobs: $jobs";; *) warn "Background jobs: $jobs (see: make logs)";; esac
    fi
  fi
  local n; n=$(ls "$ALPHA_DATA/backups"/database_*.db.gz 2>/dev/null | wc -l || true)
  [ "$n" -gt 0 ] && ok "$n database backup(s)" || warn "No database backups yet (make backup)"
  check_capabilities
}

sql() { docker exec "$CONTAINER" sqlite3 /app/data/database.db "$1"; }
cmd_admin() {
  local email="${EMAIL:-}"; [ -n "$email" ] || die "Usage: make admin EMAIL=you@example.com"
  [[ "$email" =~ ^[^\'\ ]+@[^\'\ ]+$ ]] || die "That doesn't look like an email."
  local n; n=$(sql "SELECT COUNT(*) FROM users WHERE tailscale_email='$email';")
  [ "$n" = 1 ] || die "No user $email yet. Log in once from the app first. Users: $(sql "SELECT group_concat(tailscale_email, ', ') FROM users;")"
  sql "UPDATE users SET role='admin' WHERE tailscale_email='$email';"
  ok "$email is now an admin. Restart the app to see the Admin Panel."
}
cmd_users() { sql "SELECT id, tailscale_email, role, CASE WHEN pin_hash IS NULL THEN 'no' ELSE 'yes' END AS has_pin FROM users;" | column -t -s '|'; }
cmd_reset_pin() {
  local email="${EMAIL:-}"; [ -n "$email" ] || die "Usage: make reset-pin EMAIL=person@example.com"
  [[ "$email" =~ ^[^\'\ ]+@[^\'\ ]+$ ]] || die "That doesn't look like an email."
  [ "$(sql "SELECT COUNT(*) FROM users WHERE tailscale_email='$email';")" = 1 ] || die "No user $email"
  sql "UPDATE users SET pin_hash=NULL WHERE tailscale_email='$email';"
  compose restart alpha-cloud-backend >/dev/null 2>&1 || docker restart "$CONTAINER" >/dev/null  # also clears PIN lockout
  wait_healthy >/dev/null
  ok "PIN cleared for $email. They create a new one when they open the app."
}
# qBittorrent setup, fully automatic:
#  - Turns off its Host-header and CSRF checks, which reject requests coming
#    through `tailscale serve` with a bare "Unauthorized" (the UI is only
#    reachable inside the tailnet anyway).
#  - Sets the Web UI login to QB_USERNAME / QB_PASSWORD from backend/.env, so
#    there is no temporary password to hunt for and the backend can log in.
# Idempotent: qBittorrent is only stopped and edited when something is wrong.
qb_login_ok() {
  local out code
  out=$(curl -s --max-time 10 -w '\n%{http_code}' --data-urlencode "username=$1" \
        --data-urlencode "password=$2" http://127.0.0.1:8090/api/v2/auth/login) || return 1
  code=${out##*$'\n'}
  # qBittorrent 5 answers 204 on success; older versions answer 200 "Ok.".
  [ "$code" = 204 ] || { [ "$code" = 200 ] && [ "${out%$'\n'*}" = "Ok." ]; }
}

cmd_qb_webui() {
  step "qBittorrent (login and tailscale serve access)"
  # qBittorrent is normally off: start it just for this, then stop it again.
  if ! docker ps --format '{{.Names}}' | qgrep -x qbittorrent; then
    compose --profile torrents up -d --no-build qbittorrent >/dev/null 2>&1 || { warn "Could not start qBittorrent to set its login; run: make qb-webui later"; return 0; }
    # shellcheck disable=SC2064
    trap "compose --profile torrents stop qbittorrent >/dev/null 2>&1 || true" RETURN
  fi
  local vol conf=/config/qBittorrent/qBittorrent.conf i=0 user pass hash need=0
  user=$(env_get QB_USERNAME); user=${user:-admin}
  pass=$(env_get QB_PASSWORD)
  is_placeholder "$pass" && die "QB_PASSWORD is not set in backend/.env. Run: make env"
  vol=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/config"}}{{.Name}}{{end}}{{end}}' qbittorrent)
  [ -n "$vol" ] || { warn "Could not find qBittorrent's config volume; skipped"; return 0; }
  until docker exec qbittorrent test -f "$conf" && curl -s -o /dev/null --max-time 5 http://127.0.0.1:8090; do
    i=$((i + 1)); [ "$i" -ge 30 ] && { warn "qBittorrent is not ready yet; run: make qb-webui"; return 0; }
    sleep 3
  done

  docker exec qbittorrent grep -q '^WebUI\\CSRFProtection=false' "$conf" || need=1
  docker exec qbittorrent grep -q '^WebUI\\HostHeaderValidation=false' "$conf" || need=1
  qb_login_ok "$user" "$pass" || need=1
  if [ "$need" = 0 ]; then ok "Login works and proxy access is allowed"; return 0; fi

  hash=$(PW="$pass" python3 -I -c 'import base64,hashlib,os
s=os.urandom(16); h=hashlib.pbkdf2_hmac("sha512", os.environ["PW"].encode(), s, 100000, 64)
print("@ByteArray(" + base64.b64encode(s).decode() + ":" + base64.b64encode(h).decode() + ")")')
  compose stop qbittorrent >/dev/null 2>&1 || docker stop qbittorrent >/dev/null
  docker run -i --rm -e HASH="$hash" -e QBUSER="$user" -v "$vol:/config" alpine:3 sh -s <<'QB'
f=/config/qBittorrent/qBittorrent.conf
grep -q '^\[Preferences\]' "$f" || printf '\n[Preferences]\n' >> "$f"
sed -i '/^WebUI\\Password_PBKDF2=/d; /^WebUI\\Password_ha1=/d; /^WebUI\\Username=/d' "$f"
sed -i "/^\[Preferences\]/a WebUI\\\\Password_PBKDF2=\"$HASH\"" "$f"
sed -i "/^\[Preferences\]/a WebUI\\\\Username=$QBUSER" "$f"
for key in CSRFProtection HostHeaderValidation; do
  sed -i "/^WebUI\\\\$key=/d" "$f"
  sed -i "/^\[Preferences\]/a WebUI\\\\$key=false" "$f"
done
QB
  compose start qbittorrent >/dev/null 2>&1 || docker start qbittorrent >/dev/null
  i=0; until qb_login_ok "$user" "$pass"; do
    i=$((i + 1)); [ "$i" -ge 20 ] && die "qBittorrent still rejects the login after setup. Check: docker logs qbittorrent"
    sleep 3
  done
  ok "Web UI login set to $user / QB_PASSWORD and proxy access allowed (verified)"
}

cmd_qb_password() {
  step "qBittorrent login"
  local user; user=$(env_get QB_USERNAME)
  echo "  Address:   https://$(cat "$ROOT/.server-address" 2>/dev/null || echo '<server>.ts.net'):8443"
  echo "  Username:  ${user:-admin}"
  echo "  Password:  $(env_get QB_PASSWORD)"
  echo "  (Set automatically. If it is rejected, run: make qb-webui)"
}
cmd_rollback() {
  step "Rollback"
  docker image inspect "$IMAGE:previous" >/dev/null 2>&1 || die "No previous image to roll back to."
  docker tag "$IMAGE:previous" "$IMAGE:latest"
  start_backend
  wait_healthy && ok "Rolled back to the previous image"
}

# Quick start on any machine with Docker (Linux, macOS, Windows/WSL): the
# core only, on 127.0.0.1, in loopback-only dev mode (no Tailscale: every
# request is one local admin user). Data lives in Docker volumes; one storage
# path, tiering off. Never use this for real family data on a network.
rand_hex() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

cmd_quickstart() {
  step "Quick start (loopback-only dev mode)"
  have docker || die "Install Docker first (Docker Desktop on macOS/Windows, your distro's docker package on Linux)."
  docker info >/dev/null 2>&1 || die "Docker is installed but not running (or this user can't use it)."
  if [ ! -f "$APP_ENV" ]; then
    awk -v salt="$(rand_hex 32)" -v share="$(rand_hex 32)" -v sess="$(rand_hex 32)" -v qb="$(rand_hex 16)" '
      /^NODE_ENV=/ { print "NODE_ENV=development"; next }
      /^DEV_AUTH_BYPASS=/ { print "DEV_AUTH_BYPASS=true"; next }
      /^PIN_SALT=/ { print "PIN_SALT=" salt; next }
      /^SHARE_SECRET=/ { print "SHARE_SECRET=" share; next }
      /^SESSION_SECRET=/ { print "SESSION_SECRET=" sess; next }
      /^QB_PASSWORD=/ { print "QB_PASSWORD=" qb; next }
      /^FACE_RECOGNITION=/ { print "FACE_RECOGNITION=false"; next }
      { print }' backend/.env.example > "$APP_ENV"
    chmod 600 "$APP_ENV"
    ok "Created backend/.env for local development (DEV_AUTH_BYPASS=true, random secrets)"
  elif [ "$(env_get NODE_ENV)" != development ] || [ "$(env_get DEV_AUTH_BYPASS)" != true ]; then
    die "backend/.env is not a dev config (needs NODE_ENV=development and DEV_AUTH_BYPASS=true). Move it away to let quickstart create one."
  else ok "Using existing dev backend/.env"; fi

  COMPOSE_FILES=(-f docker-compose.yml -f docker-compose.quickstart.yml)
  build_image || die "Image build failed (see log)."
  start_backend
  wait_healthy || die "Backend did not become healthy. Check: docker logs $CONTAINER"
  ok "Health: $(curl -fsS --max-time 5 "$HEALTH_URL")"
  echo
  echo "${G}${B}Alpha Cloud core is running on http://127.0.0.1:3000 (this machine only).${N}"
  echo "  Connect the app (debug build) from an emulator or USB phone:"
  echo "    adb reverse tcp:3000 tcp:3000"
  echo "    server address in the app:  http://localhost:3000"
  echo "  Capabilities:  curl -s http://127.0.0.1:3000/api/v1/system/capabilities"
  echo "  Stop:          docker compose -f docker-compose.yml -f docker-compose.quickstart.yml down"
}

usage() { sed -n 's/^## //p' "$ROOT/Makefile"; }

case "${1:-}" in
  install) cmd_install ;;  preflight) cmd_preflight ;;  deps) cmd_deps ;;
  tailscale) cmd_tailscale ;;  storage) cmd_storage ;;  firewall) cmd_firewall ;;
  env) cmd_env ;;  models) cmd_models ;;  validate) cmd_validate ;;
  deploy) cmd_validate; cmd_deploy; cmd_qb_webui ;;  serve) cmd_serve ;;  cron) cmd_cron ;;
  update) cmd_update ;;  update-apply) cmd_update_apply ;;  rollback) cmd_rollback ;;  backup) cmd_backup ;;  restore) cmd_restore ;;
  status) cmd_status ;;  doctor) cmd_doctor ;;  admin) cmd_admin ;;  users) cmd_users ;;
  reset-pin) cmd_reset_pin ;;  qb-password) cmd_qb_password ;;  qb-webui) cmd_qb_webui ;;
  ctl) cmd_ctl ;;  disk-health) cmd_disk_health ;;  qb-on) cmd_qb_on ;;  qb-off) cmd_qb_off ;;  qb-status) cmd_qb_status ;;
  hot-space) cmd_hot_space ;;  quickstart) cmd_quickstart ;;  funnel) cmd_funnel ;;  funnel-off) cmd_funnel_off ;;
  *) usage; exit 1 ;;
esac
