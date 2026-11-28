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

log "post-fs-data done"
