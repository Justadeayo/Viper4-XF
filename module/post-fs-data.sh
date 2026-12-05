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

is_aidl_rom() {
  grep -qs 'IFactory' /vendor/etc/vintf/manifest*.xml /odm/etc/vintf/manifest*.xml /system/etc/vintf/manifest*.xml
}

regen_aidl_configs() {
  if ! is_aidl_rom; then
    log "AIDL HAL not declared by this ROM; audio configs not rebuilt"
    return 0
  fi
  local live rel dest tmp rewritten=0
  for live in $(find /odm /system /vendor -type f -name 'audio_effects*.xml' 2>/dev/null); do
    case "$live" in
      /vendor/*) rel="/system$live" ;;
      *) rel="$live" ;;
    esac
    dest="$MODDIR$rel"
    tmp="$dest.tmp"
    mkdir -p "$(dirname "$dest")"
    cp -f "$live" "$tmp" || continue
    sed -i "/v4a_standard_aidl/d;/v4a_aidl/d" "$tmp"
    sed -i "/<libraries>/ a\        $AIDL_CFG_LIB" "$tmp"
    sed -i "/<effects>/ a\        $AIDL_CFG_EFFECT" "$tmp"
    patch_device_effects "$tmp"
    if cmp -s "$tmp" "$dest"; then
      rm -f "$tmp"
    else
      mv -f "$tmp" "$dest"
      rewritten=$((rewritten + 1))
      log "rebuilt ${dest#$MODDIR}"
    fi
  done
  log "AIDL audio configs: $rewritten file(s) rewritten"
}

regen_aidl_configs

log "post-fs-data done"
