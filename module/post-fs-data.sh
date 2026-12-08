#!/system/bin/sh
# Early boot (before servicemanager starts): apply the ViPER SELinux rules live,
# so viper.control can be registered and looked up without waiting for a reboot cycle.
MODDIR=${0%/*}
LOG=/data/local/tmp/viper_re/post-fs-data.log
mkdir -p /data/local/tmp/viper_re 2>/dev/null
log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" >>"$LOG"; }

log "post-fs-data start (SELinux: $(getenforce 2>/dev/null || echo unknown))"

V4A_SEPOLICY="type viper_control_service service_manager_type
allow hal_audio_default viper_control_service service_manager add
allow mtk_hal_audio viper_control_service service_manager add
allow hal_audio_default default_android_service service_manager add
allow mtk_hal_audio default_android_service service_manager add
allow untrusted_app viper_control_service service_manager find
allow untrusted_app default_android_service service_manager find
allow hal_audio_default servicemanager binder { call transfer }
allow mtk_hal_audio servicemanager binder { call transfer }
allow untrusted_app hal_audio_default binder { call transfer }
allow untrusted_app mtk_hal_audio binder { call transfer }"

POLICY_TOOL=""
POLICY_TYPE=""
if command -v ksud >/dev/null 2>&1; then
  POLICY_TOOL="ksud"; POLICY_TYPE="ksu"
elif [ -x /data/adb/ksu/bin/ksud ]; then
  POLICY_TOOL="/data/adb/ksu/bin/ksud"; POLICY_TYPE="ksu"
elif command -v magiskpolicy >/dev/null 2>&1; then
  POLICY_TOOL="magiskpolicy"; POLICY_TYPE="magisk"
elif [ -x /data/adb/magisk/magiskpolicy ]; then
  POLICY_TOOL="/data/adb/magisk/magiskpolicy"; POLICY_TYPE="magisk"
elif [ -x /data/adb/ap/bin/apd ]; then
  POLICY_TOOL="/data/adb/ap/bin/apd"; POLICY_TYPE="apatch"
fi

if [ -z "$POLICY_TOOL" ]; then
  log "no policy tool found; relying on sepolicy.rule"
else
  RULE_FILE="$MODDIR/v4a_sepolicy.tmp"
  echo "$V4A_SEPOLICY" >"$RULE_FILE"
  case "$POLICY_TYPE" in
  ksu)    ERR=$($POLICY_TOOL sepolicy apply "$RULE_FILE" 2>&1) ;;
  apatch) ERR=$($POLICY_TOOL sepolicy --live --apply "$RULE_FILE" 2>&1) ;;
  magisk) ERR=$($POLICY_TOOL --live --apply "$RULE_FILE" 2>&1) ;;
  esac
  RC=$?
  rm -f "$RULE_FILE"
  if [ "$RC" -ne 0 ]; then
    log "policy apply failed (rc=$RC, tool=$POLICY_TYPE): $ERR"
  else
    log "policy applied (tool=$POLICY_TYPE)"
  fi
fi

# Rebuild the AIDL effect configs from the ROM's current audio_effects files on every boot, so a new ROM's effect config is never overridden by a copy kept from an older flash.
AIDL_CFG_LIB='<library name="v4a_aidl" path="libv4a_aidl.so"/>'
AIDL_CFG_EFFECT='<effect name="v4a_standard_aidl" library="v4a_aidl" uuid="90380da3-8536-4744-a6a3-5731970e640f" type="7261676f-6d75-7369-6364-28e2fd3ac39e"/>'
DEVICE_BLOCK='        <devicePort type="AUDIO_DEVICE_OUT_REMOTE_SUBMIX" address="">\n            <apply effect="v4a_standard_aidl"/>\n        </devicePort>\n        <devicePort type="AUDIO_DEVICE_OUT_USB_DEVICE" address="">\n            <apply effect="v4a_standard_aidl"/>\n        </devicePort>'

patch_device_effects() {
  local DEST="$1"
  grep -q "AUDIO_DEVICE_OUT_REMOTE_SUBMIX" "$DEST" && return 0
  if grep -q "<deviceEffects>" "$DEST"; then
    sed -i "/<deviceEffects>/ a\\$DEVICE_BLOCK" "$DEST"
  else
    sed -i "s|</audio_effects_conf>|    <deviceEffects>\n$DEVICE_BLOCK\n    </deviceEffects>\n</audio_effects_conf>|" "$DEST"
  fi
}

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

# Write $tmp for the live file $1 using the same edits as the installer.
# Remove every v4a entry (AIDL and legacy) from an xml config, so an old
# config left on the partition never mixes with the one we build.
strip_v4a_xml() {
  local tmp="$1"
  awk '
    /<devicePort type="AUDIO_DEVICE_OUT_(REMOTE_SUBMIX|USB_DEVICE)"/ { inb=1; buf=$0 "\n"; next }
    inb { buf = buf $0 "\n"; if ($0 ~ /<\/devicePort>/) { if (buf !~ /v4a/) printf "%s", buf; inb=0; buf="" } next }
    { print }
  ' "$tmp" >"$tmp.2" && mv -f "$tmp.2" "$tmp"
  sed -i "/v4a_standard_aidl/d;/v4a_aidl/d;/v4a_standard_re/d;/v4a_re/d" "$tmp"
}

build_aidl_config() {
  local live="$1" tmp="$2"
  strip_v4a_xml "$tmp"
  sed -i "/<libraries>/ a\        $AIDL_CFG_LIB" "$tmp"
  sed -i "/<effects>/ a\        $AIDL_CFG_EFFECT" "$tmp"
  patch_device_effects "$tmp"
}

build_legacy_config() {
  local live="$1" tmp="$2" LIBPATCH_V
  LIBPATCH_V=$(cat "$MODDIR/libpatch.txt" 2>/dev/null)
  case "$live" in
  *.conf)
    sed -i "/v4a_standard_re {/,/}/d" "$tmp"
    sed -i "/v4a_re {/,/}/d" "$tmp"
    sed -i "s/^effects {/effects {\n  v4a_standard_re {\n    library v4a_re\n    uuid 90380da3-8536-4744-a6a3-5731970e640f\n  }/g" "$tmp"
    sed -i "s/^libraries {/libraries {\n  v4a_re {\n    path $LIBPATCH_V\/lib\/soundfx\/libv4a_re.so\n  }/g" "$tmp"
    ;;
  *.xml)
    strip_v4a_xml "$tmp"
    sed -i "/<libraries>/ a\        <library name=\"v4a_re\" path=\"libv4a_re.so\"\/>" "$tmp"
    sed -i "/<effects>/ a\        <effect name=\"v4a_standard_re\" library=\"v4a_re\" uuid=\"90380da3-8536-4744-a6a3-5731970e640f\"\/>" "$tmp"
    ;;
  esac
}

regen_configs() {
  local mode files live rel dest tmp rewritten=0
  if is_aidl_rom; then
    mode=aidl
    files=$(find /odm /system /vendor -type f -name 'audio_effects*.xml' 2>/dev/null)
  else
    mode=legacy
    files=$(find /odm /system /vendor -type f \( -name 'audio_effects*.conf' -o -name 'audio_effects*.xml' \) 2>/dev/null)
  fi
  for live in $files; do
    case "$live" in
      /vendor/*) rel="/system$live" ;;
      *) rel="$live" ;;
    esac
    dest="$MODDIR$rel"
    tmp="$dest.tmp"
    mkdir -p "$(dirname "$dest")"
    cp -f "$live" "$tmp" || continue
    if [ "$mode" = aidl ]; then
      build_aidl_config "$live" "$tmp"
    else
      build_legacy_config "$live" "$tmp"
    fi
    if cmp -s "$tmp" "$dest"; then
      rm -f "$tmp"
    else
      mv -f "$tmp" "$dest"
      rewritten=$((rewritten + 1))
      log "rebuilt ${dest#$MODDIR} ($mode)"
    fi
  done
  log "$mode audio configs: $rewritten file(s) rewritten"
}

regen_configs

log "post-fs-data done"
