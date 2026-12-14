# Before installing Milo

Use a stick and network you control. Keep debugging limited to a trusted home network. [ADB](https://developer.android.com/tools/adb) grants substantial control over the Android device. Only approve keys you recognize. Never forward port 5555 to the internet. Revoke unused computer keys after setup. The app needs its own local authorization for playback.

## Network exposure

- The app joins Tailscale as a separate device using its own userspace daemon. Review the device's access in your tailnet policy. Restrict its access to other machines and monitor key expiry. [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) publishes an internet-reachable HTTPS address. Its DNS name may appear in public certificate logs.
- The public listener proxies to loopback port 18752. It accepts Amazon-signed skill requests on `POST /alexa` and reports the service name and pairing readiness on `GET /health`. These are the only public routes. Amazon request verification is enabled. Do not expose other ports.
- The administration API binds to loopback port 18751 with a per-install bearer token. It uses the authorized Android debugging shell for setup. A six-digit pairing code expires after five minutes or five failed attempts. Anyone able to speak to the paired account can issue voice commands. This is a shared household controller.
- The optional Matter switch is a separate control path on the local network. Keep commissioning codes private. The subtitle service on loopback port 18753 serves the sample catalog and optional subtitle files to Stremio. Other local apps may be able to reach loopback services.
- `npm run disconnect` requests Funnel shutdown. Confirm it in Tailscale. For a lost device, remove the node from Tailscale and disable the skill on the Amazon account.

## Data and third parties

Amazon processes spoken requests. Catalog searches go to Cinemeta and media IDs go to the selected stream add-on. The optional subtitle adapter sends title IDs and available file matching data to a provider you select. The default makes no requests to a separate subtitle service through Milo. Sample mode bundles its own metadata and retrieves video from the Internet Archive. Direct peer-to-peer playback can reveal your IP address to peers.

Use only a trusted **public** add-on URL. The manifest goes into a player link and can be visible to apps or debugging tools on the device. Never paste provider tokens, passwords or account-specific keys. The app stores the configured manifest, account identifier, private keys, recent commands, subtitle files and playback progress locally. Uninstalling the app removes its private storage. Stremio and external services retain their own data separately.

The build computer keeps the signing key and password in `.local`. Use a private user folder. Never publish that folder, `.cache`, Android logs, screenshots of pairing requests, API tokens, account identifiers or customized APKs containing credentials. If reporting a bug, include the firmware and Stremio version, anonymized symptoms and the failed stage. Do not post raw logs or secrets in public issues.
