import { inspectHardware } from './compatibility.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import timers from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { validate, sampleManifest } from '../config.mjs';
import { build, findAdb, apk } from './build.mjs';
import { win } from './download.mjs';

export function target(input) {
  const match = /^(\d{1,3}(?:\.\d{1,3}){3})(?::5555)?$/.exec(input);
  if (
    !match ||
    match[1].split('.').some((part) => Number(part) > 255 || String(Number(part)) !== part) ||
    !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(match[1])
  )
    throw Error(
      'Enter the private IPv4 address of your own TV. This build needs authorized ADB on port 5555.',
    );
  return match[1] + ':5555';
}

export function unpack(response) {
  const payload = response.match(/\bdata=([A-Za-z0-9+/]*={0,2})/);
  if (!payload)
    throw Error(
      'Milo setup did not respond. Check the TV and retry. ' + (response.match(/error=(\w+)/)?.[1] || ''),
    );
  return Buffer.from(payload[1], 'base64').toString('utf8');
}

export function endpoint(network) {
  const name = network.dns?.replace(/\.$/, '');
  if (!network.running || !name || !/^[a-z0-9-]+\.[a-z0-9.-]+\.ts\.net$/i.test(name))
    throw Error('Finish connecting this TV to Tailscale first.');
  return 'https://' + name;
}

export async function checkEndpoint(base, get = fetch) {
  const health = await get(base + '/health', { signal: AbortSignal.timeout(7000), redirect: 'error' });
  const json = await health.json();
  if (!health.ok || json.service !== 'milo') throw Error('The endpoint did not reach Milo.');
  const denied = await get(base + '/alexa', {
    method: 'POST',
    body: '{}',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(7000),
    redirect: 'error',
  });
  if (denied.status !== 400) throw Error('Expected an unsigned request to be rejected.');
  return json.ready;
}

export function bridge(
  serial,
  invoke = (args) => {
    try {
      return execFileSync(findAdb(), args, { encoding: 'utf8', timeout: 120000, windowsHide: true }).trim();
    } catch (e) {
      throw Error(
        e.code === 'ENOENT'
          ? 'ADB missing. Run npm run setup first.'
          : 'ADB failed. Check the TV address and authorization.',
      );
    }
  },
) {
  const device = (...args) => invoke(['-s', serial, ...args]);
  const shell = (...args) => device('shell', ...args);
  const call = (method, value) =>
    unpack(
      shell(
        'content',
        'call',
        '--uri',
        'content://local.milo.host.setup',
        '--method',
        method,
        ...(value === undefined ? [] : ['--arg', value]),
      ),
    );
  return {
    call,
    shell,
    connect() {
      invoke(['connect', serial]);
    },
    check() {
      if (device('get-state') !== 'device') throw Error('Approve this computer on the TV.');
      const abi = shell('getprop', 'ro.product.cpu.abilist');
      if (!abi.split(',').includes('armeabi-v7a'))
        throw Error('This TV needs a different build. ARMv7 app support is required.');
      const api = Number(shell('getprop', 'ro.build.version.sdk'));
      if (!Number.isInteger(api) || api < 26) throw Error('Android 8 or newer required.');
      if (
        !shell('pm', 'list', 'packages', 'com.stremio.one').split(/\r?\n/).includes('package:com.stremio.one')
      )
        throw Error('Install and open Stremio for Android TV first.');
      if (shell('pm', 'list', 'packages', 'local.moviecaptain.host').includes('package:'))
        throw Error(
          'An older private controller is already installed. Leave it in place. Use a separate test TV.',
        );
    },
    install() {
      const message = device('install', '-r', apk);
      if (!message.includes('Success')) throw Error('Install failed. Use the same signing key for updates.');
      shell('am', 'start', '-W', '-n', 'local.milo.host/.MainActivity');
    },
    configure(config) {
      return call('configure', Buffer.from(JSON.stringify(validate(config))).toString('base64'));
    },
    health() {
      return JSON.parse(call('health'));
    },
    network() {
      return JSON.parse(call('network'));
    },
  };
}
async function retry(task, count = 12) {
  for (let i = 0; ; i++)
    try {
      return await task();
    } catch (e) {
      if (i + 1 >= count) throw e;
      await timers.setTimeout(2000);
    }
}

async function checkLocalControl(tv, attempts) {
  try {
    return await retry(() => {
      const state = tv.call('adb');
      if (state !== 'device') throw Error('Local ADB unavailable.');
      return state;
    }, attempts);
  } catch (error) {
    throw Error(
      'Milo could not verify on-device ADB. Check the second authorization prompt on the TV. ' +
        'Some Fire OS builds block local ADB even when a computer can install apps. ' +
        'See docs/compatibility.md#amazon-fire-tv. Last check: ' +
        error.message,
    );
  }
}

export async function setup(
  ask,
  args = process.argv.slice(2),
  { factory = bridge, probe = checkEndpoint, exists = existsSync } = {},
) {
  const doctor = args.includes('--doctor'),
    close = args.includes('--close');
  const yes = async (q) => /^y(es)?$/i.test(await ask(q + ' [y/N] '));
  console.log('\nMilo • Alexa and Stremio for Android TV\n');
  if (
    !doctor &&
    !close &&
    !args.includes('--compatibility') &&
    !args.includes('--source') &&
    (!exists(apk) || args.includes('--rebuild'))
  ) {
    if (win && !process.env.ANDROID_HOME && !process.env.ANDROID_SDK_ROOT) {
      console.log(
        'Windows will download the Android SDK tools and a local JDK. Read https://developer.android.com/studio/terms',
      );
      if (!(await yes('Do you agree to the Android SDK terms and want to download the tools?'))) return;
      process.env.MILO_ACCEPT_ANDROID_SDK = 'yes';
    }
    await build();
  }
  const serial = target(await ask('TV IP address (Settings > Network)  '));
  const tv = factory(serial);
  console.log('Approve this computer on the TV if prompted.');
  tv.connect();
  if (args.includes('--compatibility')) {
    const result = await retry(() => {
      const report = inspectHardware(tv.shell);
      if (!report.api)
        throw Error('Authorize this computer first. This check requires Android Platform Tools.');
      return report;
    }, 4);
    console.log(result);
    return;
  }
  if (close) {
    tv.call('close');
    console.log('Funnel shutdown requested. Check the Tailscale console before retiring the device.');
    return;
  }
  await retry(() => tv.check(), 5);
  if (args.includes('--source')) {
    const url = await ask('Public HTTPS add-on URL without secrets, or type demo  ');
    if (!url) return;
    const data = Buffer.from(url === 'demo' ? sampleManifest : url).toString('base64');
    if (!JSON.parse(tv.call('source', data)).ok)
      throw Error('Check the manifest URL and wait for active commands to finish.');
    console.log('Updated the stream source. Pairing and bookmarks kept.');
    return;
  }
  if (doctor) {
    const health = tv.health();
    const localState = await checkLocalControl(tv, 1);
    const base = endpoint(tv.network());
    const ready = await probe(base);
    console.log({
      localController: health.service === 'milo',
      stremioInstalled: true,
      tvControl: localState === 'device',
      publicEndpoint: true,
      unsignedRejected: true,
      paired: ready,
    });
    if (!ready) throw Error('Rerun npm run setup to finish pairing.');
    return;
  }
  const hardware = inspectHardware(tv.shell);
  if (hardware.fireTV) console.log(hardware.host);
  const installed = tv.shell('pm', 'list', 'packages', 'local.milo.host').includes('package:');
  if (!installed || args.includes('--rebuild')) {
    if (!(await yes('Install the locally signed Milo app on ' + serial + '?'))) return;
    tv.install();
  } else tv.shell('am', 'start', '-W', '-n', 'local.milo.host/.MainActivity');
  const configured = await retry(() => tv.call('configured'));
  if (!['yes', 'no'].includes(configured)) throw Error('Unexpected configuration state.');
  console.log('Approve the second debugging prompt on the TV for its own local controller.');
  await checkLocalControl(tv, 12);
  console.log('On-device ADB verified. Test playback and HDMI power separately.');
  if (configured === 'no') {
    console.log(
      '\nCreate a custom en-US skill at https://developer.amazon.com/alexa/console/ask using your Echo account.',
    );
    console.log(
      'Choose Provision your own, Start from scratch. Paste alexa/en-US.json into JSON Editor. Save and build.',
    );
    const skillId = await ask('Skill ID (amzn1.ask.skill.… from the skills list)  ');
    console.log(
      'Use a trusted add-on for content you have rights to play. Its URL goes into player links. Use a public URL without secrets.',
    );
    const streamManifestUrl =
      (await ask('HTTPS stream add-on URL [Enter for The General, 1926 demo only]  ')) || sampleManifest;
    const subtitlePreference =
      (
        await ask(
          'Subtitle language as shown in Stremio, custom for an add-on, or Enter to keep player settings  ',
        )
      ).toLowerCase() || 'player';
    const custom =
      subtitlePreference === 'custom'
        ? {
            subtitleManifestUrl: await ask('Public HTTPS subtitle add-on manifest URL  '),
            subtitleTrack: await ask('Exact language label returned by that add-on  '),
            subtitleCode: (await ask('Three-letter language code to present to Stremio  ')).toLowerCase(),
          }
        : {};
    console.log('HDMI check — ' + hardware.power);
    const external =
      hardware.role === 'player' ||
      (hardware.role === 'unknown' && (await yes('Is Milo running on a separate stick or HDMI box?')));
    const cec =
      external &&
      hardware.cec !== 'absent' &&
      !/^n(o)?$/i.test(await ask('Enable HDMI-CEC to wake the TV before playing? [Y/n] '));
    if (!external) console.log('Playback only. Use the TV’s own power controls.');
    const matter =
      cec && (await yes('Also start the experimental Matter TV switch for plain on/off commands?'));
    if (
      tv.configure({ skillId, streamManifestUrl, subtitlePreference, cec, matter, ...custom }) !==
      'configured'
    )
      throw Error('Configuration failed.');
  } else if (args.includes('--rebuild')) {
    console.log(
      'Keep your existing skill. Replace the entire interaction model with alexa/en-US.json, save and build it.',
    );
  }
  await retry(() => tv.health());
  if (!(await retry(() => tv.network())).running) {
    console.log('Connect the Milo app as its own Tailscale device. Use a network you administer.');
    const login = tv.call('login');
    const url = login.match(/https:\/\/login\.tailscale\.com\/[^\s]+/)?.[0];
    if (url) console.log('Sign in at ' + url);
    if (!url && !tv.network().running)
      throw Error('No Tailscale sign-in link. Check the network and rerun setup.');
    if (url) await ask('Press Enter once connected. ');
  }
  const base = await retry(() => endpoint(tv.network()));
  console.log('Tailscale Funnel makes the Alexa listener and health check public at ' + base + '.');
  console.log(
    'Only verified Alexa requests for your skill can pair. Account approval also requires this terminal.',
  );
  if (!(await yes('Enable HTTPS Funnel on this Milo node on port 443?'))) return;
  const activate = () => tv.call('funnel');
  const result = activate();
  const approval = result.match(/https:\/\/login\.tailscale\.com\/[^\s]+/)?.[0];
  if (approval) {
    console.log('Enable Funnel at ' + approval);
    await ask('Press Enter once enabled. ');
    activate();
  }
  const ready = await retry(() => probe(base), 18);
  console.log('HTTPS ready. Unsigned requests rejected.');
  if (!ready) {
    console.log('In Alexa Developer Console choose Endpoint > HTTPS. Default Region = ' + base + '/alexa');
    console.log('Select the trusted certificate authority option, save, and enable Development under Test.');
    console.log('On your Echo say “Alexa, open Milo.” Enter the six digits here within five minutes.');
    for (;;) {
      const code = await ask('Pairing code (Enter to exit)  ');
      if (!code) return;
      if (/^\d{6}$/.test(code) && JSON.parse(tv.call('pair', code)).ok) break;
      console.log('Incorrect or expired. Open Milo on the Echo again.');
    }
    if (!(await probe(base))) throw Error('Pairing has not been confirmed.');
  }
  const matter = tv.call('matter');
  if (/^\d+$/.test(matter))
    console.log('Optional Matter pairing code for the Alexa app (keep private)  ' + matter);
  console.log(
    'Paired. The computer can shut down. For the demo say “Alexa, ask Milo to play The General nineteen twenty six.”',
  );
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const io = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await setup(async (q) => (await io.question(q)).trim());
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    io.close();
  }
}
