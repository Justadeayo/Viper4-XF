## 2.3.1

### Added

- Presets can be exported. Export copies a saved preset to `/sdcard/Download/Viper4-XF/<name>.conf`.
- Presets saved as `.conf` files can be imported with the Import preset button. Every line is checked before the preset is saved.

## 2.3.0

### Added

- **Import preset**: ViPER4Android app presets (`.json`) can be imported from the Presets card. Settings that have a matching control are applied and saved as a named preset. Sections with no mapping yet (fetCompressor, multibandCompressor, ddc, equalizer, dynamicEq, convolver) are skipped and reported.
- Speaker card with volume (0 to 200 percent), mute, and Left, Centre and Right balance buttons
- Response graph. It is estimated from the bass, clarity and spectrum settings, not measured.
- Collapsible cards. They fold by default, one stays open at a time, and they close after 30 seconds. This can be turned off in Settings.
- Motion speed setting (Off, 1x, 1.5x, 2x, 3x) with tap and open/close animations
- Accent colour picker in Settings, with the accent applied across the UI

### Changed

- WebUI is Material-only. The classic, iOS and Miuix themes were removed.
- Solid tiles and background, without blur, grain or card shadows, so animations stay light on phones

## 2.2.2

### Fixed

- Devices with the HIDL audio effect HAL were detected as AIDL, because the check matched an unrelated `IFactory` HAL. They now use the legacy path, and audio is no longer restarted on every boot.
- Audio configs are rebuilt on every boot from the ROM's current files, and all `v4a` entries are removed first, so an old AIDL config no longer conflicts with a legacy one.

## 2.2.1

### Fixed

- Audio configs are rebuilt from the ROM's current files on every boot, for AIDL and non-AIDL devices. A ROM flash no longer keeps an old effect config, which caused some crashes after flashing a different ROM.

## 2.2.0

### Added

- **AIDL device support**: devices with the AIDL audio effect HAL (Android 15+) use the bundled `libv4a_aidl` library and the `viper.control` service. The installer detects the HAL and reports "Device audio effect HAL: AIDL" or "Non-AIDL (HIDL)".
- Boot checks for AIDL devices, logged to `/data/local/tmp/viper_re/service.log`
- Early-boot SELinux policy apply (`post-fs-data.sh`), so `viper.control` can be registered

### Changed

- WebUI: power button, switch, and chip sizes are now the same in all four themes
- Classic theme: header gradient follows the accent colour
- Default accent swatch shows the theme's real colour on first load
- Install log shows the module maintainer

### Fixed

- AIDL devices report "driver patched" in `viperctl.sh status`
- The module zip includes `sepolicy.rule`
- `vendor_service_contexts` is bind-mounted for the `viper.control` label on AIDL devices

## 2.1.2

### Added

- WebUI themes: Material, iOS liquid glass, ViPER app (classic) and Miuix, with an accent colour picker
- Accent and Monet: the Material, iOS, Miuix and ViPER app themes follow KernelSU's Monet colours when Monet is on
- Dynamic system device presets, including High-End Headphone (v1 and v2)
- Per-app attach: the effect is attached to each app as it plays

### Changed

- Settings are pushed straight to the effect, the same way the app does
- Dropdowns use themed pickers instead of native menus

## 2.1.1

### Improved

- Quadric tube simulator
- Handle file mounting for KSU (metamodule is not required since this version)

### Fixed

- Send correct dynamic system strength value to DSP
- **AIDL**: Pin AIDL lib against vendor factory `dlclose` (#32)

### App Requirements:

2.1.1+

## 2.1.0

### Added

- HAL type detection
- Add update.json for update checking (#21)

### Changed

- **AIDL**: Replace shared memory with control service for AIDL driver
- Dispatch raw semantic values via typed param value

### App Requirements:

2.1.0+

## 1.0.0 (Viper4-XF)

Fork of ViPERFX_RE for non-AIDL devices.

### Added

- KernelSU WebUI: control the DSP without the ViPER4Android app
- Live config: the driver applies `/data/local/tmp/viper_re/params.conf` changes within about a second
- Presets saved on the device, restored at boot
- Output, playback gain, bass, clarity and tube controls

### Removed

- AIDL module, its issue template and update feed
- Dependency on the ViPER4Android companion app
