ui_print "- Maintainer: $(sed -n 's/^maintainer=//p' $MODPATH/module.prop)"

AIDL_CFG_LIB='<library name="v4a_aidl" path="libv4a_aidl.so"\/>'
AIDL_CFG_EFFECT='<effect name="v4a_standard_aidl" library="v4a_aidl" uuid="90380da3-8536-4744-a6a3-5731970e640f" type="7261676f-6d75-7369-6364-28e2fd3ac39e"\/>'

# AIDL audio effect HAL (Android 15+): the bundled libv4a_aidl library is used
# instead of the classic libv4a_re one. The AIDL library and its binder service
# "viper.control" are shipped as prebuilt binaries (see common/aidl/NOTICE.md).
aidl_patch_device_effects() {
  local DEST="$1"
  grep -q "AUDIO_DEVICE_OUT_REMOTE_SUBMIX" "$DEST" && return 0
  local BLOCK='        <devicePort type="AUDIO_DEVICE_OUT_REMOTE_SUBMIX" address="">\n            <apply effect="v4a_standard_aidl"\/>\n        <\/devicePort>\n        <devicePort type="AUDIO_DEVICE_OUT_USB_DEVICE" address="">\n            <apply effect="v4a_standard_aidl"\/>\n        <\/devicePort>'
  if grep -q "<deviceEffects>" "$DEST"; then
    sed -i "/<deviceEffects>/ a\\$BLOCK" "$DEST"
  else
    sed -i "s|<\/audio_effects_conf>|    <deviceEffects>\n$BLOCK\n    <\/deviceEffects>\n<\/audio_effects_conf>|" "$DEST"
  fi
}

aidl_install() {
  ui_print "! AIDL audio effect HAL detected"
  ui_print "    Copying AIDL lib files..."

  cp_ch -n $MODPATH/common/aidl/libv4a_aidl_$ABI32.so $MODPATH$LIBDIR/lib/soundfx/libv4a_aidl.so
  if [ "$IS64BIT" ]; then
    cp_ch -n $MODPATH/common/aidl/libv4a_aidl_$ABI.so $MODPATH$LIBDIR/lib64/soundfx/libv4a_aidl.so
  fi

  ui_print "    Patching audio_effects config files (AIDL)"
  CFGS="$(find /odm /system /vendor -type f -name "*audio_effects*.xml")"
  for OFILE in ${CFGS}; do
    FILE="$MODPATH$(echo $OFILE | sed "s|^/vendor|/system/vendor|g")"
    cp_ch -n $OFILE $FILE
    sed -i "/v4a_standard_aidl/d" $FILE
    sed -i "/v4a_aidl/d" $FILE
    sed -i "/<libraries>/ a\        $AIDL_CFG_LIB" $FILE
    sed -i "/<effects>/ a\        $AIDL_CFG_EFFECT" $FILE
    aidl_patch_device_effects $FILE
  done

  # The control service must be typed so the HAL can register it.
  VENDOR_SC=/vendor/etc/selinux/vendor_service_contexts
  if [ -f "$VENDOR_SC" ]; then
    SC_DEST=$MODPATH/system/vendor/etc/selinux/vendor_service_contexts
    mkdir -p "$(dirname "$SC_DEST")"
    cp -f "$VENDOR_SC" "$SC_DEST"
    sed -i "\|^viper\.control[[:space:]]|d" "$SC_DEST"
    printf '%s\n' "viper.control    u:object_r:viper_control_service:s0" >>"$SC_DEST"
    chcon u:object_r:vendor_service_contexts_file:s0 "$SC_DEST" 2>/dev/null
  fi
}

if service list 2>/dev/null | grep -qi 'android.hardware.audio.effect.IFactory'; then
  ui_print "! Device audio effect HAL: AIDL"
  aidl_install
  return 0 2>/dev/null || exit 0
fi

ui_print "! Device audio effect HAL: Non-AIDL (HIDL)"

ui_print "    Copying lib files..."

echo -n $LIBPATCH >$MODPATH/libpatch.txt

cp_ch -n $MODPATH/common/files/libv4a_re_$ABI32.so $MODPATH$LIBDIR/lib/soundfx/libv4a_re.so
if [ "$IS64BIT" ]; then
  cp_ch -n $MODPATH/common/files/libv4a_re_$ABI.so $MODPATH$LIBDIR/lib64/soundfx/libv4a_re.so
fi

ui_print "    Patching audio_effects config files"
CFGS="$(find /odm /system /vendor -type f -name "*audio_effects*.conf" -o -name "*audio_effects*.xml")"
for OFILE in ${CFGS}; do
  FILE="$MODPATH$(echo $OFILE | sed "s|^/vendor|/system/vendor|g")"
  cp_ch -n $OFILE $FILE
  case $FILE in
  *.conf)
    sed -i "/v4a_standard_re {/,/}/d" $FILE
    sed -i "/v4a_re {/,/}/d" $FILE
    sed -i "s/^effects {/effects {\n  v4a_standard_re {\n    library v4a_re\n    uuid 90380da3-8536-4744-a6a3-5731970e640f\n  }/g" $FILE
    sed -i "s/^libraries {/libraries {\n  v4a_re {\n    path $LIBPATCH\/lib\/soundfx\/libv4a_re.so\n  }/g" $FILE
    ;;
  *.xml)
    sed -i "/v4a_standard_re/d" $FILE
    sed -i "/v4a_re/d" $FILE
    sed -i "/<libraries>/ a\        <library name=\"v4a_re\" path=\"libv4a_re.so\"\/>" $FILE
    sed -i "/<effects>/ a\        <effect name=\"v4a_standard_re\" library=\"v4a_re\" uuid=\"90380da3-8536-4744-a6a3-5731970e640f\"\/>" $FILE
    ;;
  esac
done
