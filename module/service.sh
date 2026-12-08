#!/system/bin/sh
MODDIR=${0%/*}
SELF_MOUNT=false
[ -f "$MODDIR/skip_mount" ] && SELF_MOUNT=true

ns_mount() {
  if nsenter -t 1 -m -- mount -o bind "$1" "$2" 2>/dev/null; then
    return 0
  fi
  mount -o bind "$1" "$2"
}

mount_effect_lib() {
  local target_dir="$1"
  local source_dir="$2"
  local work_dir="$MODDIR/work_mount$target_dir"

  [ -d "$target_dir" ] || return 0

  # Bundled effect libraries (libv4a_re.so for legacy, libv4a_aidl.so for AIDL).
  local needed=0 lib name
  for lib in "$source_dir"/libv4a_*.so; do
    [ -f "$lib" ] || continue
    name=${lib##*/}
    [ -f "$target_dir/$name" ] && continue
    needed=$((needed + 1))
  done
  [ "$needed" -eq 0 ] && return 0

  [ -d "$work_dir" ] && rm -rf "$work_dir"
  mkdir -p "$work_dir"
  cp -af "$target_dir"/* "$work_dir/" 2>/dev/null
  for lib in "$source_dir"/libv4a_*.so; do
    [ -f "$lib" ] || continue
    name=${lib##*/}
    [ -f "$target_dir/$name" ] && continue
    cp -f "$lib" "$work_dir/$name"
  done
  chcon -R --reference="$target_dir" "$work_dir" 2>/dev/null
  ns_mount "$work_dir" "$target_dir"
}

mount_config() {
  local original="$1"
  local module_path="$2"

  [ -f "$original" ] || return 0
  [ -f "$module_path" ] || return 0
  cmp -s "$original" "$module_path" && return 0
  ns_mount "$module_path" "$original"
}

kill_audio_procs() {
  for proc in audioserver audiohalservice; do
    local pids
    pids=$(ps -A 2>/dev/null | grep "$proc" | grep -v grep | awk '{ if ($1 ~ /^[0-9]+$/) print $1; else if ($2 ~ /^[0-9]+$/) print $2 }')
    for pid in $pids; do
      kill "$pid" 2>/dev/null
    done
  done
}

if [ "$SELF_MOUNT" = true ]; then
  for arch in lib lib64; do
    mount_effect_lib "/vendor/$arch/soundfx" "$MODDIR/system/vendor/$arch/soundfx"
    mount_effect_lib "/system/$arch/soundfx" "$MODDIR/system/$arch/soundfx"
  done

  for original in $(find /odm /system /vendor -type f \( -name 'audio_effects*.conf' -o -name 'audio_effects*.xml' \) 2>/dev/null); do
    case "$original" in
      /vendor/*) module_path="$MODDIR/system$original" ;;
      *) module_path="$MODDIR$original" ;;
    esac
    mount_config "$original" "$module_path"
  done

  # AIDL devices: the typed viper.control label must be visible to the system.
  mount_config /vendor/etc/selinux/vendor_service_contexts "$MODDIR/system/vendor/etc/selinux/vendor_service_contexts"

  kill_audio_procs
fi

# Boot checks for the AIDL effect. Everything is logged to service.log.
# AIDL effect HAL: the audio.effect HAL block declares an IFactory interface.
# (Plain 'IFactory' also matches unrelated HALs, e.g. vendor.qti...factoryservice.)
is_aidl_rom() {
  local f
  for f in /vendor/etc/vintf/manifest*.xml /odm/etc/vintf/manifest*.xml /system/etc/vintf/manifest*.xml; do
    [ -f "$f" ] || continue
    grep -A4 '<name>android.hardware.audio.effect</name>' "$f" 2>/dev/null | grep -q '<name>IFactory</name>' && return 0
  done
  return 1
}

SVC_LOG=/data/local/tmp/viper_re/service.log
mkdir -p /data/local/tmp/viper_re 2>/dev/null
slog() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" >>"$SVC_LOG"; }

wait_for_viper_control() {
  local n=0
  while [ "$n" -lt 10 ]; do
    service list 2>/dev/null | grep -q 'viper.control' && return 0
    sleep 1
    n=$((n + 1))
  done
  return 1
}

# Some builds set ro.audio.ignore_effects=true, which stops the audio HAL loading effects.
IGN=$(getprop ro.audio.ignore_effects)
slog "ro.audio.ignore_effects=$IGN"
if [ "$IGN" = "true" ]; then
  resetprop ro.audio.ignore_effects false 2>/dev/null
  slog "reset ro.audio.ignore_effects to false"
fi

if is_aidl_rom; then
  # viper.control is registered by the audio HAL when it loads the effect.
  # If it is missing after boot, restart the audio processes once and check again.
  if wait_for_viper_control; then
    slog "viper.control registered"
  else
    slog "viper.control missing; restarting audio processes"
    kill_audio_procs
    if wait_for_viper_control; then
      slog "viper.control registered after audio restart"
    else
      slog "viper.control still missing after audio restart"
    fi
  fi

else
  slog "legacy audio HAL; viper.control check skipped"
fi

# Restore the saved DSP state so the driver starts with the last settings.
VIPER_STATE=/data/adb/viper_re
VIPER_LIVE=/data/local/tmp/viper_re
mkdir -p "$VIPER_STATE/presets" "$VIPER_LIVE"
[ -f "$VIPER_STATE/current.conf" ] || : > "$VIPER_STATE/current.conf"
cp -f "$VIPER_STATE/current.conf" "$VIPER_LIVE/params.conf"
chmod 0644 "$VIPER_LIVE/params.conf"

# Keep the global ViPER effect alive (creates it on audio session 0).
for pid in $(ps -A 2>/dev/null | grep ViperDaemon | grep -v grep | awk '{print $2}'); do
  kill "$pid" 2>/dev/null
done
if [ -f "$MODDIR/viperd.dex" ]; then
  nohup app_process -cp "$MODDIR/viperd.dex" / ViperDaemon >> "$VIPER_LIVE/daemon.log" 2>&1 &
fi
