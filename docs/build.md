# Building and verifying Milo

## Windows 11 x64

Install [Node.js 24 with npm](https://nodejs.org/). Extract the full project to a short local path. Run `Setup.cmd` or `npm run setup`. No global npm packages are required. The wizard prepares the native build first, then asks for the TV address. You can close it there for a build-only check.

If you have an existing SDK, set `ANDROID_HOME` and `JAVA_HOME` before starting. A developer with the SDK already installed can run `npm run build` independently. The installer uses Windows tar and curl. The signing key is created once per working folder, under `.local`. Keep this directory for upgrades.

## Existing SDK or other build hosts

The Windows build is the tested path. Linux and macOS builds with local tools are experimental.

- Use Node 24, npm, curl, JDK 17, Android SDK Platform 31, Platform Tools, and Build Tools 33.0.2. Set `JAVA_HOME` and `ANDROID_HOME`.
- Install libarchive's `bsdtar` on Linux. On macOS the build uses the system tar.
- Run `npm run build`. The build verifies the APK signature before reporting the SHA-256 digest. Expect a different file digest with your own key and build timestamps.
- Run `npm run setup` with the same tools to install the built APK. For updates, run `npm run setup -- --rebuild`.

## What gets packaged

The build stages an explicit list of application modules and installs locked dependencies in an isolated folder. It compiles the HDMI and media-session helpers, bundles the optional Matter process, packages the ARMv7 runtime and signs `dist/Milo.apk`. A clean project does not contain accounts, a Tailscale identity, a signing key, an episode library or a custom Alexa endpoint.

The Windows tool downloads and Tailscale archive are pinned in [download.mjs](../tools/download.mjs). The app uses [Termux](https://github.com/termux/termux-packages) Node.js LTS, Android tools, CA roots and libraries from [runtime.json](../tools/runtime.json). It also embeds [Tailscale](https://github.com/tailscale/tailscale) and [Matter.js](https://github.com/matter-js/matter.js). The SDK and third-party components retain their respective terms. The repository distributes source and build instructions. The installer fetches binaries locally.

### If a pinned download changes

Upstream package repositories sometimes retire old files. Keep a successful build's `.cache/debs` and downloaded archives for rebuilding. If a download returns 404 or a digest mismatch, check for a newer Milo release. Do not disable hash checks. For maintainers, compare the [Termux ARM package index](https://packages.termux.dev/apt/termux-main/dists/stable/main/binary-arm/Packages) with the dependency set, validate the repository metadata and inspect all changed packages before updating pins. Verify SDK packages against [Google's SDK tools](https://developer.android.com/tools) and Tailscale downloads against [the official package site](https://pkgs.tailscale.com/stable/).

## Checks

| Command | Scope |
| --- | --- |
| `npm ci --ignore-scripts` then `npm test` | Offline tests for requests, account pairing, network boundaries, command routing, media selection, resume, power and subtitles |
| `npm run demo -- "The General nineteen twenty six"` | Real Cinemeta lookup, no device control |
| `npm run build` | Existing SDK build, runtime hashes, compilation and APK signature |
| `npm run doctor` | Checks an installed device without sending a play or power command |

The installer requires a physical Echo for the final pairing code. Simulator tests do not establish microphone recognition, CEC behavior, audiovisual quality or subtitle timing.
