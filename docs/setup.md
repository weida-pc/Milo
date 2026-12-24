# Set up Milo

Allow time for a first build and two account sign-ins. Use a trusted home network. See the [device list and power guide](compatibility.md). For a built-in TV, use the TV itself in place of the stick and leave it awake. Keep the TV on and the remote handy for the two Android authorization prompts.

## 1. Prepare the device

**Fire TV owners** should check the [Fire TV Stick and Cube table](compatibility.md#amazon-fire-tv) first. Use [Amazon’s debugging menu](https://developer.amazon.com/docs/fire-tv/connecting-adb-to-device) in place of the standard Android TV menus in steps 3 and 4.

1. Install and open **Stremio for Android TV**. Complete its own setup. Check that it plays a video with the internal player. English menus are recommended for subtitle recovery.
2. For an external player, connect it to a wall adapter so it stays reachable in TV standby. For automatic power, turn on HDMI-CEC on both devices. Enable one-touch play if the stick offers it.
3. Under Android TV **Settings → Device Preferences → About**, press **Build** seven times. Return to **Developer options** and enable the debugging option your firmware provides. The TiVo reference uses USB debugging. Some versions expose network debugging separately. Milo requires authorized TCP debugging on fixed port 5555. Stop here if the only option is a random pairing port.
4. Find the stick's IPv4 address under **Settings → Network & Internet**. The computer must reach it over your private network. Never forward the debugging port through a router.

## 2. Start on the computer

1. Install [Node.js 24](https://nodejs.org/) with npm. Extract the project ZIP into a short, writable path. On Windows, open **Setup.cmd**. A terminal alternative is `npm run setup`.
2. Review the Android SDK terms if prompted. The Windows wizard downloads the build tools, verifies the files and signs the app locally. Allow about 3 GB of free working space on the computer.
3. Enter the **stick's** IP address. Approve the debugging request on the TV after verifying that you initiated it. Confirm installation of Milo. Keep the window open. If an approval times out, run setup again.
4. The app starts a background service. Approve the second debugging prompt on the TV if it appears. That key belongs to Milo on the device. Wait for **On-device ADB verified** before creating the Alexa skill. The app checks its own access by reading the local Android API level. Playback and power still need separate tests.

## 3. Create your private skill

1. In the [Alexa Developer Console](https://developer.amazon.com/alexa/console/ask), sign in with the Amazon account registered to the Echo. Complete developer enrollment if needed.
2. Choose **Create Skill**. Name it **Milo**, select **English (US)**, choose **Custom** and **Provision your own**, then **Start from scratch**. If asked for a category, choose a suitable general custom skill. Keep the skill in development.
3. Open **Build → Interaction Model → JSON Editor**. Replace the editor contents with the entire [en-US.json](../alexa/en-US.json) file. **Save Model**, then **Build Model**. Check that the invocation name is `milo`.
4. From the skill list, use **Copy Skill ID** or **View Skill ID**. Paste the full identifier beginning with `amzn1.ask.skill.` into the wizard.
5. At the manifest prompt, press Enter for the single-film demo, or paste a trusted public HTTPS stream add-on URL ending in `/manifest.json`. Do not paste account keys or private URLs. Press Enter to keep Stremio’s subtitle settings, or type a language as it appears in Stremio. For a preconfigured single or combined subtitle track, type **custom** and supply a public HTTPS subtitle manifest, its exact track label and a three-letter language code. No provider is selected by default.
6. Enable CEC only for a separate HDMI player. Setup skips these power options for an identified built-in display. Leave Matter off for the first setup unless you want a separate power switch in Alexa.

## 4. Connect Alexa to the TV

1. Open the Tailscale login link shown in the terminal. Approve the **milo-tv** device on a network you administer. Return to the terminal and continue.
2. Read the [network details](../SECURITY.md), then enable Funnel if you agree. Open any Tailscale approval link shown. The wizard checks the public endpoint and verifies that it rejects an unsigned command.
3. Copy the exact HTTPS address ending in `/alexa` printed by the wizard. In the developer console, open **Build → Endpoint → HTTPS**. Paste it in **Default Region**. Select the option for a domain with a certificate from a trusted certificate authority. Save endpoints.
4. Go to **Test**, switch testing to **Development** and wait for the model build to succeed. Use the physical Echo on this account. Say **“Alexa, open Milo.”** Enter its six digits into the setup window within five minutes. Use the physical Echo for pairing even if the console simulator is available.
5. If you enabled Matter, open **Devices → + → Add Device → Matter** in the Alexa app and enter the manual code printed by setup. A compatible Matter controller is required. Name the switch **TV**, avoiding duplicate names. Then try “Alexa, turn on the TV.” The named skill also has its own on/off commands.

## 5. Verify the whole path

- Run `npm run doctor` in the same project folder. It checks local control, the Stremio package, endpoint, rejection of unsigned commands and pairing. It never launches a video.
- In sample mode, say **“Alexa, ask Milo to play The General nineteen twenty six.”** The video comes from the [Internet Archive](https://archive.org/details/TheGeneral1926). The film is silent. It is a poor test for dialogue or subtitle timing.
- On the paired Echo, try **“Alexa, use Milo to play The General nineteen twenty six.”** Expect a short “Playing The General.” Then try **“Alexa, open the Milo skill.”** Wait for the listening light and say **“The General nineteen twenty six.”** Check the TV in both cases. These exercise separate paths for a single command and a follow-up title.
- For other titles, run `npm run source` and enter your add-on manifest. Type `demo` to switch back. This preserves pairing and bookmarks.
- Check a familiar episode, pause, then ask to play your show again. Finally, turn off the computer and repeat the request. For a separate HDMI player with CEC enabled, test from TV standby too. Verify actual picture, sound and subtitles. A successful catalog match alone does not establish playback.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| “Milo could not verify on-device ADB” | Check the TV for a second authorization prompt. Some [Fire OS builds](compatibility.md#amazon-fire-tv) block local ADB even if installation succeeds. Stop here if the app cannot verify local access. |
| “Skill not supported” | Verify the Echo's registered account, English (US), development testing and the completed model build. Say “Alexa, open the Milo skill.” |
| Alexa asks to connect a video device or opens a different service | Start with “Alexa, ask Milo to play …” or “Alexa, use Milo to play …”. If an Alexa routine intercepts the phrase, test an unused phrase. A routine that only opens Milo gives it no title. |
| Milo gives a long greeting or ignores a bare title | Check that the TV app and the complete skill model were both updated. The first launch during pairing must still give a code. Alexa controls its own announcements. |
| Milo says “Playing …” but the screen stays blank | Ask Milo for status. The short reply can precede catalog results, source selection and the TV waking up. Check the result on screen. |
| Wrong account or expired digits | Wait five minutes for a pending code to expire. Open Milo from the intended Echo. Five wrong codes invalidate the attempt. |
| Endpoint unreachable | Rerun setup and check that the Tailscale node is online and authorized for Funnel. If the node name changed, update the skill endpoint. |
| Every other title fails | Run `npm run source`. The built-in demo supplies only one title. Confirm that the add-on supports IMDb IDs and direct streams. |
| Playback starts and stops | Check the Stremio internal player, display compatibility and the source. Frame verification depends on Android reporting Stremio's video surface. Try another source. |
| Subtitles missing | The chosen source may lack the track. Try “Alexa, ask Milo to use English subtitles.” Embedded tracks and menu layouts vary with the app version. |
| Power works only with the remote | Check wall power, CEC and the active HDMI input. A TV that ignores CEC standby or wake needs a different power-control method. |
| Build fails or a download changed | See [build notes](build.md). Keep the signing key when upgrading. |

## Update or remove

1. Back up `.local` privately and keep it in the updated project folder so the APK uses your original signing key. Keep your skill ID, endpoint and pairing.
2. In the **existing** skill, open **Build → Interaction Model → JSON Editor** for English (US). Back up any custom phrases. Replace the entire model with [en-US.json](../alexa/en-US.json), including `dialog` and `prompts`. Select **Save Model** and **Build Model**. Wait for success.
3. Run `npm run setup -- --rebuild` and install the updated app. Run `npm run doctor`, then repeat the [voice tests](#5-verify-the-whole-path) with a title available from your configured source.

### Disconnect or remove Milo
- Run `npm run disconnect` to request Funnel shutdown for the Milo node. Verify the endpoint is unreachable. The Matter switch and local control are separate.
- For removal, delete the Milo switch in Alexa, disable the development skill, remove the Milo device from Tailscale and uninstall Milo from Android TV. Revoke debugging permissions you no longer need. Removing the app also removes its local pairing and bookmarks.
- For a different Amazon account or Skill ID, remove the existing pairing by clearing the Milo app's data and remove the old Tailscale node. Repeat setup. This resets local history.
