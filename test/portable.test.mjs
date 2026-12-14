import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createSubtitleAddon } from '../subtitle-addon.mjs';
import { sampleManifest, validate } from '../config.mjs';
import { DirectPlayback, playerLink } from '../direct-playback.mjs';
import { inspectHardware } from '../tools/compatibility.mjs';
import { setup } from '../tools/setup.mjs';

const settings = {
  skillId: 'amzn1.ask.skill.00000000-0000-0000-0000-000000000000',
  streamManifestUrl: sampleManifest,
};
function shell(type, abi = 'armeabi-v7a', enabled = '1') {
  return (...args) =>
    ({
      'ro.product.cpu.abilist': abi,
      'ro.build.version.sdk': '31',
      'com.stremio.one': 'package:com.stremio.one',
      'ro.hdmi.device_type': type,
      hdmi_control: 'Service hdmi_control: found',
      hdmi_control_enabled: enabled,
    })[args.at(-1)] || '';
}
test('the external player report distinguishes CEC service presence from proven wake', () => {
  const r = inspectHardware(shell('4'));
  assert.equal(r.role, 'player');
  assert.match(r.power, /Test wake/);
  assert.match(inspectHardware(shell('4', 'armeabi-v7a', '0')).power, /disabled/);
});
test('ARM64-only and unidentified devices are not certified from the presence of HDMI', () => {
  assert.match(inspectHardware(shell('4', 'arm64-v8a')).host, /unmet/);
  assert.equal(inspectHardware(shell('')).role, 'unknown');
  assert.equal(inspectHardware(shell('4,0')).role, 'display');
});
test('a built-in display never gets external HDMI controller defaults', async (t) => {
  t.mock.method(console, 'log', () => {});
  const answers = ['10.0.0.2', 'y', settings.skillId, '', '', 'n'];
  let config;
  const device = {
    shell: shell('0'),
    install() {},
    connect() {},
    check() {},
    health() {},
    network: () => ({ running: true, dns: 'demo.tail.ts.net.' }),
    call: (method) => ({ configured: 'no', adb: 'device' })[method],
    configure: (v) => {
      config = v;
      return 'configured';
    },
  };
  await setup(
    async (prompt) => {
      assert.doesNotMatch(prompt, /CEC|Matter/);
      return answers.shift();
    },
    [],
    { factory: () => device, exists: () => true },
  );
  assert.equal(config.cec, false);
  assert.equal(config.matter, false);
  assert.equal(config.subtitlePreference, 'player');
});
test('normal playback leaves language and subtitles to the player without touching the menu', async () => {
  const config = { ...validate(settings), maxSourceAttempts: 1 };
  const requests = [];
  const direct = new DirectPlayback(config, {
    get: async (u) => {
      requests.push(u);
      return { streams: [{ url: 'https://example.org/sample.mp4' }] };
    },
  });
  const job = {
    id: 'sample',
    title: { id: 'tt0017925', videoId: 'tt0017925', type: 'movie' },
    createdAt: new Date().toISOString(),
  };
  let menu = false;
  await direct.play(
    job,
    {
      launchDirect: async () => ({}),
      waitDirectPlaying: async () => ({ audioWritesAdvanced: true }),
      display: async () => null,
      subtitles: async () => {
        menu = true;
      },
    },
    [],
    () => {},
    () => {},
  );
  assert.equal(menu, false);
  assert.equal(job.subtitles.selected, 'player');
  assert.deepEqual(requests, ['http://127.0.0.1:18753/demo/stream/movie/tt0017925.json']);
});
test('sample manifest and metadata are bundled. No external subtitle request occurs on a fresh install', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'milo-sample-'));
  let upstream = false;
  const app = createSubtitleAddon(
    {
      ...validate(settings),
      stateDir: dir,
      lanAddress: '127.0.0.1',
      device: '127.0.0.1:5555',
      subtitlePort: 0,
    },
    {
      fetchJson: () => {
        upstream = true;
      },
    },
  );
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => {
    server.close();
    fs.rmSync(dir, { force: true, recursive: true });
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = async (path) => (await fetch(origin + path)).json();
  assert.deepEqual((await get('/subtitles/movie/tt0017925.json')).subtitles, []);
  assert.equal(upstream, false);
  const [id] = (await get('/demo/manifest.json')).idPrefixes;
  const data = await get('/demo/stream/movie/' + id + '.json');
  const link = playerLink({ id, type: 'movie', videoId: id }, data.streams[0], sampleManifest);
  assert.ok(link.endsWith('/movie/' + id + '/' + id));
  assert.equal((await fetch(origin + '/demo/config.local.json')).status, 404);
});
test('custom tracks require explicit settings and a trusted provider', () => {
  assert.throws(() => validate({ ...settings, subtitlePreference: 'custom' }));
  assert.throws(() =>
    validate({
      ...settings,
      subtitlePreference: 'custom',
      subtitleManifestUrl: 'http://example.org/manifest.json',
      subtitleTrack: 'example',
      subtitleCode: 'spa',
    }),
  );
  const cfg = validate({
    ...settings,
    subtitlePreference: 'custom',
    subtitleManifestUrl: 'https://example.org/manifest.json',
    subtitleTrack: 'example',
    subtitleCode: 'spa',
  });
  assert.equal(cfg.subtitleTrack, 'example');
});
