# Which TVs, sticks and boxes work with Milo?

**For hands-free wake, playback and standby, the TiVo Stream 4K is the only player with all three observed on reference hardware.** It needs a compatible TV. No TV running Milo by itself has passed that full sequence. An Android TV or Google TV television may be able to run Milo while the screen is on.

| What you have | Where to install Milo and Stremio | How to turn the TV on and off |
| --- | --- | --- |
| [Built-in Android TV or Google TV](#built-in-tvs) that passes the checks | On the TV itself, experimental | Use the TV remote or a separately supported TV integration. Standby can suspend Milo. |
| [TV with HDMI-CEC](#tv-power-settings) and a compatible [HDMI player](#sticks-and-boxes) | On the stick or box | Enable CEC on both ends. Test wake, input selection and standby individually. |
| [Amazon Fire TV Stick or Cube](#amazon-fire-tv) | Some Fire OS 7 and 8 models qualify for a trial if local ADB works | Wake and standby unverified on every Fire TV model |
| HDMI display without working CEC | On the stick or box | Select the input and use separate power controls. An external IR controller would need its own setup. |
| Display without HDMI | No direct HDMI connection | Outside this release's power-control path. |

**How to read the lists.** Reference means the controller has run on that hardware. Documented means the manufacturer describes the indicated HDMI feature. Candidate means the device family may meet the requirements. Only the reference row has Milo hardware evidence. The public installer has build and automated test coverage. The hardware observations came from the original installation. No other combination is certified.

This is the full support list for this release, with additional candidates grouped by product family. Models sold under the same name can use different operating systems, processors and firmware. Use the actual OS under **Settings → About** and the [device check](#check-your-device) for any other model or regional variant. Treat unlisted models as unverified.

## Sticks and boxes

Install Milo on **one** player. The player stays online while the TV sleeps. The HDMI port carries both the picture and CEC commands. A remote with an infrared power button alone gives Milo no way to send those commands.

### Reference and documented HDMI candidates

| HDMI player | Evidence for TV power | Milo status |
| --- | --- | --- |
| **TiVo Stream 4K** | Playback, wake from standby, input selection and standby observed with a CEC display | **Reference**. Applies to the Stream 4K only. Verify each TV pairing. |
| **Google TV Streamer (4K)** | [Google documents CEC power control](https://support.google.com/chromecast/answer/7498991?hl=en) | Candidate. Check the firmware's debugging and app support. |
| **Chromecast with Google TV** HD or 4K, with the Android TV app interface | [CEC power control](https://support.google.com/chromecast/answer/7498991?hl=en) | Candidate. Older cast-only Chromecast devices are excluded. |
| **NVIDIA SHIELD TV** 2015, 2017, 2019 cylinder and **SHIELD TV Pro** variants | [Display & Sound → Power control](https://www.nvidia.com/en-us/shield/support/shield-tv/). Check the separate CEC settings for wake and sleep. | Candidate. Confirm the installed OS and 32-bit app compatibility. |
| **Xiaomi Mi TV Stick** (Full HD), **Xiaomi TV Stick HD** (2nd Gen), **Mi Box 4K** | CEC controls documented for the [stick](https://www.mi.com/in/mi-tv-stick/faq/), [HD 2nd Gen](https://www.mi.com/global/support/faq/details/KA-686090/) and [box](https://www.mi.com/in/mi-box-4k/faq/). Both power directions need testing. | Candidate |
| **STRONG LEAP-S3** | [HDMI-CEC settings](https://eu.strong-eu.com/app/uploads/LEAPS3_UM_11-04-23_EN.pdf#page=13). Both power directions need testing. | Candidate |

### Other Android TV and Google TV candidates

For every row below, verify installation, local debugging and playback first. **Wake and standby are both unverified.** A model page establishes the product family only. Check the operating system and CEC menu on the actual unit before buying for this purpose.

| Family | Models to check |
| --- | --- |
| [onn.](https://www.walmart.com/c/kp/onn-android-box) | Android TV FHD Stick and UHD box, Google TV HD streaming stick, 4K box, 4K Plus and 4K Pro, including later revisions |
| Xiaomi | Mi Box 3, Mi Box S, [TV Box S](https://www.mi.com/global/product/xiaomi-tv-box-s-3rd-gen/specs/) 2nd and 3rd Gen, [TV Stick 4K](https://www.mi.com/uk/product/xiaomi-tv-stick-4k-2nd-gen/specs/) 1st and 2nd Gen |
| [Homatics](https://www.homatics.com/pages/homatics-boxr4kplus-specification) and related designs | Dongle Q, Box Q, Box R 4K Lite, Box R 4K and Box R 4K Plus, Dune HD Homatics Box R 4K Plus, RockTek G2 and GX1 |
| [Nokia / StreamView](https://www.nokia.com/support/licensed-products/streaming-devices/) | Streaming Stick 800, Streaming Box 8000 and 8010 |
| [MECOOL](https://www.mecool.com/pages/android-tv-box-download) | KD1, KD2, KD3 and KD5 sticks, KM1, KM2, KM2 Plus, KM2 Plus Deluxe, KM6 and KM7 families |
| STRONG and [Thomson](https://www.thomson.tv/collections/streaming-devices) | LEAP-S1, S3+, S4, Thomson 140 stick, 240 and 270 Plus boxes |
| Other retail players | Dynalink Android TV Box, realme 4K Smart Google TV Stick, Android TV editions of other [Google TV partners](https://tv.google/partners/) |
| Operator-supplied boxes | Verizon Stream TV, T-Mobile TVision HUB, DIRECTV Gemini and regional Android TV boxes **only** if the operator allows installing Milo, local debugging and a persistent background service. Treat locked firmware as unsupported. |

## Amazon Fire TV

**No Fire TV model has verified end-to-end Milo playback or HDMI power control.** Some Fire OS 7 and 8 devices are worth testing if you already own one. For a new purchase, the TiVo Stream 4K remains the only reference player.

There are three separate checks.

1. **Can the device run the APK?** Amazon [documents APK sideloading on Fire OS](https://developer.amazon.com/docs/fire-tv/installing-and-running-your-app). Milo requires [Android API 26 or higher](../android-host/AndroidManifest.xml) and 32-bit ARM app support. Fire OS 5 and 6 fall below that minimum. [Vega OS uses VPKG packages](https://developer.amazon.com/docs/cloud-app-program/amazon-cap-migrate-vega-os) and cannot run this Android APK.
2. **Can the device control itself?** After the computer disconnects, [Milo runs ADB on the player](../android-host/src/local/milo/host/SetupProvider.java) and contacts the same device at `127.0.0.1:5555`. A computer may still be able to install an APK when [Fire OS blocks local ADB](https://arstechnica.com/gadgets/2024/02/amazon-bricks-long-standing-fire-tv-apps-with-latest-update/). [AFTVnews observed the block](https://www.aftvnews.com/amazon-blocks-long-running-fire-tv-capability-breaking-popular-apps-with-no-warning-and-giving-developers-the-runaround/) on **7.6.6.9** and **8.1.0.3**. Those are observed versions. An earlier build number alone cannot establish compatibility. If local ADB is blocked, this release cannot run independently on that device.
3. **Do playback and power work?** A working local command still leaves Stremio startup, background operation, wake, input selection and standby to test. A Fire TV remote or Alexa's built-in TV controls may use another route, such as infrared.

### Fire TV Stick and Cube models

Find your edition under **Settings → My Fire TV → About**. Check the year and OS, especially for **HD** and **4K**. Model codes below are product identifiers shared by many devices. Amazon reuses some codes across editions. See [Amazon's device and OS table](https://developer.amazon.com/docs/device-specs/identify-fire-tv-devices) and [player specifications](https://developer.amazon.com/docs/fire-tv/device-specifications-fire-tv-streaming-media-player).

| Fire TV model | Amazon model code | OS and Android API | Milo as a standalone host |
| --- | --- | --- | --- |
| Stick 1st gen (2014) | `AFTM` | Fire OS 5 · API 22 | Incompatible with Milo's minimum API |
| Stick 2nd gen (2016–2019) | `AFTT` | Fire OS 5 · API 22 | Incompatible with Milo's minimum API |
| Stick Basic Edition (2017) | `AFTT` | Fire OS 5 · API 22 | Incompatible with Milo's minimum API |
| Stick 4K 1st gen (2018) | `AFTMM` | Fire OS 6 · API 25 | Incompatible with Milo's minimum API |
| Stick Lite (2020) | `AFTSS` | Fire OS 7 · API 28 | Experimental if local ADB works |
| Stick 3rd gen (2020) | `AFTSSS` | Fire OS 7 · API 28 | Experimental if local ADB works |
| Stick 4K Max 1st gen (2021) | `AFTKA` | Fire OS 7 · API 28 | Experimental if local ADB works |
| Stick 4K 2nd gen (2023) | `AFTKM` | Fire OS 8 · API 30 | Experimental if local ADB works |
| Stick 4K Max 2nd gen (2023) | `AFTKRT` | Fire OS 8 · API 30 | Experimental if local ADB works |
| Stick HD (2024) | `AFTSS` | Fire OS 7 · API 28 | Experimental if local ADB works |
| Stick 4K Plus (2025) | `AFTMA08C15` | Fire OS 8 · API 30 | Experimental if local ADB works |
| Stick 4K Select (2025) | `AFTCA002` | Vega OS | Incompatible APK format |
| Stick HD (2026) | `AFTCL001` | Vega OS | Incompatible APK format |
| Stick 4K 3rd gen (2026) | `AFTCR001` | Vega OS | Incompatible APK format |
| Cube 1st gen (2018) | `AFTA` | Fire OS 6 · API 25 | Incompatible with Milo's minimum API |
| Cube 2nd gen (2019) | `AFTR` | Fire OS 7 · API 28 | Experimental if local ADB works |
| Cube 3rd gen (2022) | `AFTGAZL` | Fire OS 7 · API 28 | Experimental if local ADB works |

**Fire TV televisions** can serve as HDMI displays for a separate player. A built-in Fire OS edition that meets the Android requirements would face the same local ADB check plus the [built-in TV standby limitation](#built-in-tvs). For hands-free power, use the [external HDMI route](#tv-power-settings).

### Check a Fire OS device you already own

1. Check the OS in the table before building. On an eligible Fire OS device, follow [Amazon's debugging instructions](https://developer.amazon.com/docs/fire-tv/connecting-adb-to-device) on your trusted home network. Milo requires port 5555. Keep your serial number and IP address private.
2. Run [the read-only check](#check-your-device). The report detects Amazon's `amazon.hardware.fire_tv` feature when available. **`localAdb: 'untested'`** means the command checked the device from the computer. It cannot prove what an app on the player can do.
3. If the prerequisites pass, follow [setup](setup.md#2-start-on-the-computer). For an existing installation, [rebuild the APK](setup.md#update-or-remove) first. Since 0.1.2, the installed app tries to read the Android API level through its own local ADB connection before asking for Alexa configuration. Approve the device's own debugging prompt if it appears. If the check fails, verify authorization. A timeout alone cannot identify the cause. Stop if it still fails. Creating a skill or enabling a public endpoint cannot fix a blocked local connection.
4. Once the check passes, finish setup and run `npm run doctor`. Test a video with the setup computer off, then test [both power directions](#check-your-device) and repeat after a restart. Recheck after firmware updates. Only count the behaviors actually observed on that player and TV.

## Built-in TVs

**No stick needed for a playback trial** on a TV that passes the host checks. Install both apps on the TV and leave it awake. Setup skips the external player's CEC and Matter controls when Android identifies the device as a display. For an unknown role, answer **No** to the separate HDMI player question when installing on a television.

The following are **candidates for playback while awake**. No row has verified self-wake or self-standby through Milo. Check the exact regional model in [Google's product directory](https://tv.google/intl/en_us/products/) or the manufacturer's specifications.

| TV brand | Android TV or Google TV variants to check |
| --- | --- |
| [Sony BRAVIA](https://electronics.sony.com/tv-video/televisions/all-tvs/p/k65xr90) | X80J, X85K, X90L, A80L, A95L, BRAVIA 3, 5, 7, 8, 9, 3 II and 7 II, plus earlier Android TV models updated to Android 8 or later |
| [TCL](https://support.tcl.com/en_US/tcl-google-tv) | Q6, Q7, QM6K, QM7K, QM8K, QM8L, Q51K and other Google TV or Android TV editions |
| [Hisense](https://www.hisense-usa.com/televisions) | U6, U7, U8, UR8 and A-series editions running Google TV or Android TV |
| [Xiaomi / Mi](https://www.mi.com/global/product/xiaomi-tv-a-pro-75-2025/specs/) | P1, Q2, TV A and A Pro versions running Android TV or Google TV |
| [Philips](https://www.usa.philips.com/c-p/75PUL7552_F7/7000-series-4k-ultra-hd-led-google-tv) | Google TV models such as 7000 series 75PUL7552/F7 and Android TV editions |
| [Other TV makers](https://tv.google/partners/) | Check Android TV or Google TV variants of Sharp AQUOS, Panasonic, Toshiba, Skyworth, JVC, Haier, iFFALCON, Motorola, realme, Grundig, Blaupunkt, Nokia, Thomson, RCA, Element and Pioneer |

A TV with Google Cast or Alexa built in may use another operating system. Even if its own Stremio app works, Milo requires an Android host. For any of the above with a different OS or a failed device check, use the HDMI route below.

## TV power settings

Every row can use an external player if the TV has a compatible HDMI input. **Automatic power also requires working CEC in both directions.** In the middle column, “external” means the listed TV software cannot host this Milo Android build. “Trial” means playback while awake on Android TV or Google TV.

| TV family or operating system | Milo host | Where to look for power controls |
| --- | --- | --- |
| Westinghouse, Element, Pioneer, Hisense and other **Xumo TVs** | External | [Settings → Antenna and inputs](https://www.xumo.com/-/media/xumo/supportv2/xumo-tv-user-manual---may2024.ashx#page=20) → **HDMI-CEC** and **HDMI-CEC standby**. Keep the player's input active for standby. Select that HDMI port as the default input if available. |
| Samsung **Tizen** including The Frame, QLED, Neo QLED and OLED | External | [Anynet+ (HDMI-CEC)](https://www.samsung.com/ca/support/tv-audio-video/anynet-hdmi-cec-on-your-samsung-tv/) in External Device Manager |
| LG **webOS** including OLED, QNED and NanoCell | External | [SIMPLINK (HDMI-CEC) and Auto Power Sync](https://www.lg.com/us/support/help-library/how-to-turn-your-tv-and-hdmi-devices-on-and-off-together--20155440742723) where available |
| **Roku TV** including Roku, TCL, Hisense, onn., Sharp, Philips, RCA and Westinghouse models | External | System → Control other devices (CEC). Check 1-touch play and System standby where offered. Verify that the TV follows the player in both directions. |
| **Fire TV** sets including Amazon, Insignia, Toshiba, Panasonic and Hisense editions | [Check Fire OS](#amazon-fire-tv). Use an external player for power. | [Display & Sound → HDMI-CEC Devices](https://support.roku.com/article/configure-hdmi-settings-on-your-tv). Check 1-Touch Play and Power Control. |
| VIZIO **SmartCast / VIZIO OS** | External | [System → CEC](https://support.roku.com/article/configure-hdmi-settings-on-your-tv). Enable full CEC if available. |
| Hisense, Toshiba or other **VIDAA** sets | External | HDMI & CEC or HDMI Control. Look for TV auto power on and device standby. |
| Sony BRAVIA | Trial on Android variants | [BRAVIA Sync](https://www.sony.com/electronics/support/articles/00032613) and TV Auto Power On |
| TCL | Trial on Android variants | [CEC or T-Link](https://support.tcl.com/common-questions-TVs/what-is-cec-and-what-does-it-do). Roku and Fire TV editions use the rows above. |
| Philips and Sharp | Trial on Android variants. TITAN OS requires an external player. | Philips EasyLink or Sharp AQUOS Link |
| Panasonic and Toshiba | Trial on Android variants | Panasonic VIERA Link / HDAVI Control or Toshiba REGZA-LINK / CE-Link |
| Other Android TV and Google TV models | Trial | Inputs or External Devices → HDMI control / CEC, auto power and standby |
| Other TVs, monitors and projectors, including older non-smart models | External unless the Android checks pass | Check the manual for CEC, One Touch Play and standby. With no CEC, use separate power controls. |

### Why power varies

The player sends **One Touch Play** to wake the display and select its own HDMI port. For off it sends **Standby**. Milo then queries the TV's power state. A TV can accept a command without replying, or it can support only one direction. Milo waits for 15 seconds of stable standby before confirming off. Some TVs stop responding when another input is selected. The [Android HDMI service](https://source.android.com/docs/devices/tv/hdmi-cec) distinguishes a playback device from the TV itself. A built-in display cannot use Milo's external-player code to wake itself.

- Use a wall adapter for the player. [Google's CEC guidance](https://support.google.com/chromecast/answer/7498991?hl=en) explains why a TV-powered USB port may leave the player unreachable in standby. Mains power must remain connected to both devices.
- For the first test, connect directly to the TV. Add any soundbar, switch, splitter or receiver only after passing the test. ARC and eARC are audio features. Their presence alone cannot confirm power control.
- Enable CEC and any separate auto-wake and standby options on both ends. Choosing a default HDMI input only controls what the TV displays after it wakes.
- Milo's optional Matter switch gives Alexa another route to the same CEC commands. It cannot add a missing HDMI feature. Start with the skill commands.

## Unsupported hosts

| Device | Reason and alternative |
| --- | --- |
| Apple TV HD and 4K, Roku Express, Premiere, Stick, Ultra and Streambar, Xumo Stream Box, traditional TiVo DVRs and Mini, game consoles | These operating systems cannot install the current Android host. Keep the TV and use a compatible Android HDMI player. |
| Chromecast 1st, 2nd, 3rd Gen, Ultra and Cast-only receivers | May support CEC through their own ecosystem. They lack the Android TV app environment required by Milo. |
| Linux media players, Raspberry Pi OS, CoreELEC, LibreELEC, Windows, macOS, phones and tablets | Outside this Android TV installer. A device with HDMI output or its own CEC tools still needs a compatible Milo runtime. |
| Android below 8, ARM64-only or x86 devices, locked boxes, devices offering only a changing debugging port | Fail one or more host requirements. A 64-bit processor can qualify if its Android build also runs 32-bit ARM apps. See the [Fire TV table](#amazon-fire-tv) for Fire OS and Vega OS. |

## Check your device

1. Confirm that [Stremio for Android TV](https://www.stremio.com/downloads) plays a video using its internal player. Use a device you control. Review [debugging and network access](../SECURITY.md).
2. On your setup computer, use Node.js 24 and [Android Platform Tools](https://developer.android.com/tools/adb) with `adb` on PATH, or use the Windows wizard's downloaded tools after the build. Follow [device preparation](setup.md#1-prepare-the-device). Run `npm run compatibility` in the Milo folder. Enter the device's private IPv4 address and authorize your computer if prompted. This command reads device properties without installing Milo or sending power commands.
3. Check for **api ≥ 26**, **armv7 true** and **stremio true**. For an HDMI player, look for **role player** and **cec present**. A display role means built-in TV. Unknown means the firmware didn't expose enough information. Service presence cannot prove that the display responds.
4. Complete [setup](setup.md). The installer needs an authorized connection to port 5555 from the computer and from the Android device itself. The app must be allowed to stay online and start after reboot. Leave debugging on a trusted local network. Never forward it to the internet.
5. With the TV on, try “Alexa, ask Milo to play The General nineteen twenty six” using the bundled demo. Check for moving video. This film is silent, so use a familiar source with speech to check sound. For built-in playback, stop here and use the TV's own power controls.
6. For an external player, put the TV in standby with its remote. After a minute, say “Alexa, ask Milo to turn on the TV.” Check that the picture returns on the player's input. Switch to another input while on and repeat the command to verify input selection.
7. With the player's input active, say “Alexa, ask Milo to turn off the TV.” Wait up to 45 seconds. Check the screen, then ask Milo for status. Repeat from extended standby with the setup computer off. If the screen changes but confirmation fails, record that direction as unconfirmed.

For a compatibility report, include the retail model, OS version, test results for playback, wake, input selection and standby, and whether a receiver was in the path. Keep account details, addresses, serial numbers, device codes, keys and raw logs private.
