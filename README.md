# Milo

**“Alexa, ask Milo to play The Office season two episode three.”**

Milo lets an Echo control Stremio on an Android TV device. The device runs the controller, so the setup computer can shut down. You can ask for a new title without creating a routine for it.

[TV and box compatibility](docs/compatibility.md) · [Installation guide](docs/setup.md) · [How it works](docs/architecture.md) · [Troubleshooting](docs/setup.md#troubleshooting)

> **Early release for home use.** The reference device is a TiVo Stream 4K. The standalone installer has been built and tested in simulation. A second household has yet to verify the full Echo-to-screen path. Expect variation in HDMI power, subtitles and Android firmware.

## Which device should I use?

- **[Sticks and boxes](docs/compatibility.md#sticks-and-boxes)** — TiVo Stream 4K is the only player with playback, wake and standby observed on reference hardware. Google TV Streamer, Chromecast with Google TV, SHIELD TV, Xiaomi, onn. and others need device testing.
- **[Fire TV Stick and Cube by generation](docs/compatibility.md#amazon-fire-tv)** — Fire OS 7 and 8 are experimental where on-device ADB works. Fire OS 5 and 6 are too old. Vega OS cannot run this APK. No Fire TV has verified playback and power through Milo.
- **[Built-in TVs](docs/compatibility.md#built-in-tvs)** — Sony, TCL, Hisense, Philips and other Google TV or Android TV editions can be checked for playback while awake. No TV has verified hands-free self-wake through Milo.
- **[TV power settings](docs/compatibility.md#tv-power-settings)** — Samsung Tizen, LG webOS, Roku, Xumo, VIZIO and Fire TV sets need an external player for Milo’s HDMI power controls. Check the separate wake and standby options for your brand.

Run `npm run compatibility` with [Android Platform Tools](docs/compatibility.md#check-your-device) to inspect an Android device before installing. Setup then checks on-device control before you create an Alexa skill.

## Try a title in 30 seconds

With [Node.js 24](https://nodejs.org/) installed, extract the ZIP, open a terminal in the Milo folder and try a sentence offline. No installation, TV, account or API key is needed beyond Node.

```sh
npm run demo -- --offline "Alexa, use Milo to play season two episode three of The Office 2005 with Spanish subtitles"
```

Check the output for *The Office*, 2005, season 2, episode 3 and Spanish subtitles. This tests text parsing. Only a real Echo can show whether Alexa sends your spoken request to Milo.

To look up an episode in the online Cinemeta catalog, omit `--offline`.

```sh
npm run demo -- "the show The Office 2005 season one episode two"
```

You should see **The Office (2005) S1 E2 Diversity Day**. Neither demo starts playback.

## Set up your living room

Use **Code → Download ZIP** on the project page, or extract a standalone source ZIP. [Check your model and TV power options](docs/compatibility.md) before you start.

| Your setup | Where Milo runs | Power control |
| --- | --- | --- |
| Compatible Google TV or Android TV with no stick | On the TV while awake, experimental | Use the TV remote or its own integration |
| TV with HDMI-CEC | On a supported external player | Can request wake, input selection and standby |
| TV with HDMI only | On a supported external player | Separate remote or external power integration |

1. Open Stremio on the Android TV device. For an external player, use wall power and enable HDMI-CEC on both devices.
2. On Windows 11, install Node.js 24, extract the ZIP and double-click **Setup.cmd**. Or run `npm run setup`. The wizard builds a locally signed app, checks the device and walks you through installation.
3. Follow the [account and pairing steps](docs/setup.md). You create a private Alexa skill on the Echo's account, paste [one JSON file](alexa/en-US.json), connect a dedicated Tailscale node and enter the code spoken by the Echo.
4. Press Enter at the stream prompt to try **[The General (1926)](https://archive.org/details/TheGeneral1926)**. Say “Alexa, ask Milo to play The General nineteen twenty six.” Use `npm run source` to switch to your own compatible add-on later.

The sample has one film. Milo supplies no subscription, media library or paid provider credentials. Use sources you are authorized to play.

## What to say

| Goal | One request |
| --- | --- |
| Pick a film | “Alexa, ask Milo to play Arrival twenty sixteen.” |
| Name an episode first | “Alexa, use Milo to play season two episode three of The Office.” |
| Start a show | “Alexa, tell Milo to put on The Office.” |
| Continue watching | “Alexa, ask Milo to keep watching my show.” |
| Skip ahead | “Alexa, ask Milo to play the next episode.” |
| Choose subtitles | “Alexa, ask Milo to play The Office with Spanish subtitles.” |
| Check playback | “Alexa, ask Milo for status.” |
| Control power | “Alexa, ask Milo to turn off the TV.” |

**Say Milo first** if Alexa asks you to connect a video device. Amazon can send “play … using Milo” to its own TV service. Leave Milo out for music. [Amazon’s invocation guide](https://developer.amazon.com/en-US/docs/alexa/custom-skills/understanding-how-users-invoke-custom-skills.html)

**For a two-step request**, say “Alexa, open the Milo skill.” After pairing, wait for the listening light and say just “The Office.” Milo skips its greeting. Alexa+ may still announce the switch to a skill.

**“Playing The Office”** means Milo accepted the request. If the screen stays blank, say “Alexa, ask Milo for status.” For multiple matches, say “choose two” while Alexa is listening or add a release year.

Already using Milo? [Update the TV app and Alexa model together](docs/setup.md#update-or-remove) to enable the new phrasing and quiet launch.

## Check compatibility first

| Component | Requirement |
| --- | --- |
| Milo host | Android TV 8+ with 32-bit ARM app support, Stremio for Android TV and authorized ADB on port 5555, including loopback. ARM64-only devices and changing wireless debugging ports are unsupported. |
| Voice | Echo using US English, an Amazon developer account on the same login and access to Tailscale Funnel. |
| Setup computer | Windows 11 x64 is the primary target. [Other build hosts](docs/build.md) need their own JDK and Android SDK. |
| Power | HDMI-CEC support on the TV and stick. Optional experimental Matter switch for direct power commands. |
| Media | A compatible HTTPS Stremio add-on manifest. Source availability, device codecs and subtitle coverage vary. |

**Before installing**, review [what runs on your network](SECURITY.md). Setup requires trusted local debugging and opens a public HTTPS listener for the private skill. The APK is built on your computer, with a new signing key. Keep the hidden `.local` folder private and backed up for updates.

## For developers

```sh
npm ci --ignore-scripts
npm test
```

The automated suite uses simulated devices and temporary state. It does not turn on a TV. See the [build notes](docs/build.md) for dependencies and the [project comparison](docs/alternatives.md) for other approaches.

Anyone may download, build, install and run Milo for their own setup. Third-party components and media retain their own terms. Milo is independent of Amazon, TiVo, Stremio and Tailscale.
