# What happens after “Alexa, ask Milo to play …”

```mermaid
flowchart LR
    E[Echo] --> A[Alexa custom skill]
    A -->|Signed HTTPS| F[Tailscale Funnel]
    subgraph TV[Android TV stick]
        F --> V[Verify skill and owner]
        V --> M[Milo controller]
        H[(Local bookmarks)] <--> M
        M -->|Player link| S[Stremio]
        M -->|HDMI-CEC| P[TV power]
    end
    M <--> C[Cinemeta]
    M <--> D[Your stream add-on]
    M <--> B[Optional subtitle provider]
```

## Request handling

Amazon recognizes speech and maps it to one of the intents in [the US English model](../alexa/en-US.json). A play request carries free-form title text. Amazon handles invocation, including any confusion with names of other services. The TV receives a structured request. It does not need a microphone or an LLM.

The Java service launches Node and a dedicated userspace Tailscale daemon. The Alexa SDK verifies Amazon's signature, request time and skill ID. Until the first local confirmation, the only useful voice request is to open Milo for pairing. The owner ID represents an Amazon account. Household members share bookmarks.

## Two ways to ask for a title

- **One sentence.** Amazon handles “ask Milo to” or “use Milo to” and sends a `PlayIntent` with a free-form `AMAZON.SearchQuery` slot. [The voice parser](../voice.mjs) also recognizes complete commands left in that slot. If Alexa routes the command to its own TV service, the skill gets no request to correct.
- **Open, then name the title.** On a paired launch, Milo returns [`Dialog.ElicitSlot`](https://developer.amazon.com/en-US/docs/alexa/custom-skills/dialog-interface-reference.html) with a short silent break and a new `PlayIntent`. The bare `{title}` sample belongs only in the [slot samples](https://developer.amazon.com/en-US/docs/alexa/custom-skills/slot-type-reference.html#searchquery). A missing title gets the short prompt “Title?”.

The skill waits up to 1.6 seconds for a fast title match, a choice or an error. When a lookup takes longer, Milo acknowledges the requested title while the job continues. A status request checks the job or Stremio session separately.

To add a phrase, edit the English model and include one `{title}` in each playback sample. Keep Alexa's wake word and skill name out of the sample. The TV reads that same file, matching longer phrases first. Run `node --test test/voice-phrases.test.mjs` after installing dependencies, then [rebuild both sides](setup.md#update-or-remove). The tests simulate requests after Amazon's speech recognition and routing.

## Matching and playback

1. [The parser](../catalog.mjs) separates media type, release year, season, episode and subtitle preference. It normalizes accents and number words. The Alexa model uses US English. Catalog titles can include Unicode text.
2. A recent successful match may resolve a request immediately. Otherwise Milo asks [Cinemeta](https://v3-cinemeta.strem.io/manifest.json) for candidates, compares title spelling, checks episode availability and uses popularity to break clear ties. If more than one match remains, ask for status and choose a number. A fuzzy match can still be wrong.
3. [Resume logic](../continue-show.mjs) compares the active Stremio session with locally stored progress. A completed episode can advance to the next available one at 97% watched. An explicit season and episode take priority.
4. If enabled, Milo requests HDMI-CEC one-touch play. [Power control](../tv-power.mjs) checks TV status. An unsuccessful wake can still leave playback running on the stick.
5. [The player](../direct-playback.mjs) looks up the stream add-on directly. It ranks supported results, prefers previously successful releases, and opens a native Stremio player link. A cold launch can restart the Stremio process. The internal player handles decoding. Milo checks Android playback metadata, video frames and audio writes. These signals cannot prove what is visible or audible on the TV.
6. By default Stremio controls subtitles. For explicit language requests Milo can select a player track. The optional [subtitle adapter](../subtitle-addon.mjs) uses only the provider configured during setup and preserves the line order of an existing multi-language track. Menu recovery depends on Stremio’s English interface.

## App layout

| Location | Responsibility |
| --- | --- |
| `android-host/src` | Startup, Android foreground service, local provisioning |
| `android-host/matter` | Optional Matter on/off switch |
| `android/` | Small Java helpers for CEC and Stremio media position |
| `alexa.mjs`, `pairing.mjs`, `server.mjs` | Intent handling, account confirmation, separate public and local HTTP listeners |
| `controller.mjs`, `device.mjs` | Command queue, retries, Android TV control and playback checks |
| `tools/` | Build, guided setup and diagnostics |

Milo controls one stick per installation. This public build uses a [direct HTTPS skill endpoint](https://developer.amazon.com/en-US/docs/alexa/custom-skills/host-a-custom-skill-as-a-web-service.html) instead of requiring a separate Lambda deployment. The TV still needs internet access for Alexa, remote catalogs, streams and subtitles.
