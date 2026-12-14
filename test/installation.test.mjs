import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { pairing } from '../pairing.mjs';
import { changeSource, sampleManifest, loadConfig, validate } from '../config.mjs';
import { createApps } from '../server.mjs';
import { createSkill } from '../alexa.mjs';
import { orderStreams, playerLink } from '../direct-playback.mjs';
import { setup, target, unpack, endpoint, bridge, checkEndpoint } from '../tools/setup.mjs';

const settings = {
  skillId: 'amzn1.ask.skill.00000000-0000-0000-0000-000000000000',
  streamManifestUrl: 'https://streams.example.org/manifest.json',
};
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'milo-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'config.local.json'), JSON.stringify(settings));
  return { config: loadConfig(root), root };
}
function envelope(user = 'owner', type = 'LaunchRequest', skill = settings.skillId) {
  const common = { application: { applicationId: skill }, user: { userId: user } };
  return {
    version: '1.0',
    session: { ...common, new: true, sessionId: 'test' },
    context: { System: { ...common, device: { supportedInterfaces: {} } } },
    request: {
      type,
      requestId: 'test',
      timestamp: new Date().toISOString(),
      locale: 'en-US',
      intent: { name: 'PlayIntent', slots: { title: { value: 'a movie' } } },
    },
  };
}
test('new installs have distinct keys and no paired owner or shared network listener', (t) => {
  const a = fixture(t),
    b = fixture(t);
  assert.notEqual(a.config.apiToken, b.config.apiToken);
  assert.equal(a.config.apiToken, loadConfig(a.root).apiToken);
  assert.equal(a.config.alexaUserId, undefined);
  assert.equal(a.config.lanAddress, '127.0.0.1');
  assert.equal(a.config.matter, false);
});
test('sample source changes persist and preserve account isolation', (t) => {
  const { root, config } = fixture(t);
  changeSource(config, sampleManifest);
  assert.equal(loadConfig(root).streamManifestUrl, sampleManifest);
  assert.throws(() => changeSource(config, 'bad URL'));
  assert.equal(loadConfig(root).apiToken, config.apiToken);
  const data = JSON.parse(fs.readFileSync(path.join(root, 'config.local.json')));
  assert.equal(data.apiToken, undefined);
  assert.equal(data.alexaUserId, undefined);
});
test('only a launch for this skill followed by local code confirmation can enable commands', async (t) => {
  const { root, config } = fixture(t);
  const pair = pairing(config);
  const actions = [];
  const skill = createSkill({ submit: (x) => actions.push(x) }, config, { pairing: pair });
  const launch = async (...args) => (await skill.invoke(envelope(...args))).response.outputSpeech.ssml;
  await assert.rejects(launch('owner', 'LaunchRequest', 'wrong-skill'));
  await launch('owner', 'IntentRequest');
  assert.deepEqual(actions, []);
  const code = (await launch()).match(/\d{6}/)[0];
  assert.doesNotMatch(await launch('someone'), /\d{6}/);
  assert.equal(pair.confirm('000000'), false);
  assert.equal(pair.confirm(code), true);
  assert.equal(pair.confirm(code), false);
  await launch('someone', 'IntentRequest');
  assert.deepEqual(actions, []);
  await launch('owner', 'IntentRequest');
  assert.equal(actions.length, 1);
  assert.equal(loadConfig(root).alexaUserId, 'owner');
  fs.writeFileSync(
    path.join(root, 'config.local.json'),
    JSON.stringify({ ...settings, skillId: settings.skillId.replace(/0$/, '1') }),
  );
  assert.throws(() => loadConfig(root), /differs/);
});
test('pairing expires and repeated failures invalidate the code', async (t) => {
  const { config } = fixture(t);
  let time = 0;
  const pair = pairing(config, () => time);
  const skill = createSkill({}, config, { pairing: pair });
  const code = async () => (await skill.invoke(envelope())).response.outputSpeech.ssml.match(/\d{6}/)[0];
  const first = await code();
  time = 300001;
  assert.equal(pair.confirm(first), false);
  const next = await code();
  for (let i = 0; i < 5; i++) assert.equal(pair.confirm('000000'), false);
  assert.equal(pair.confirm(next), false);
});
test('public listener rejects unsigned and invalid requests and has no pairing, playback or file API', async (t) => {
  const { config } = fixture(t);
  const { local, publicApp } = createApps(config, {});
  const listen = async (app) => {
    const http = app.listen(0, '127.0.0.1');
    await new Promise((r) => http.once('listening', r));
    t.after(() => http.close());
    return 'http://127.0.0.1:' + http.address().port;
  };
  const base = await listen(publicApp),
    privateURL = await listen(local);
  assert.equal(await checkEndpoint(base), false);
  const post = { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } };
  for (const path of [
    '/pair',
    '/source',
    '/command',
    '/alexa-relay',
    '/config.local.json',
    '/state/owner.json',
    '/jobs/latest',
  ]) {
    for (const method of ['GET', 'POST']) assert.equal((await fetch(base + path, { method })).status, 404);
  }
  assert.equal((await fetch(privateURL + '/pair', post)).status, 401);
  const malformed = {
    ...post,
    headers: {
      ...post.headers,
      'Signature-256': 'bad',
      SignatureCertChainUrl: 'https://invalid.example.org/test',
    },
  };
  assert.equal((await fetch(base + '/alexa', malformed)).status, 400);
  assert.equal(config.alexaUserId, undefined);
});
test('setup refuses unsafe destinations, bad IDs and malformed configuration', () => {
  assert.equal(target('192.168.0.8'), '192.168.0.8:5555');
  for (const t of ['127.0.0.1', '8.8.8.8', '10.0.0.265', '10.0.2.3:0', '172.32.0.1'])
    assert.throws(() => target(t));
  for (const u of [
    'http://example.org/manifest.json',
    'https://user:pass@example.org/manifest.json',
    'https://example.org/manifest.json?key=test',
    '',
  ])
    assert.throws(() => validate({ ...settings, streamManifestUrl: u }));
  assert.throws(() => validate({ ...settings, skillId: '' }));
  assert.throws(() => validate({ ...settings, cec: false, matter: true }));
  assert.throws(() => endpoint({ running: true, dns: 'example.org' }));
  assert.equal(endpoint({ running: true, dns: 'tv.tail.ts.net.' }), 'https://tv.tail.ts.net');
  assert.equal(unpack('Result: Bundle[{data=eWVz}]'), 'yes');
  assert.throws(() => unpack('Bundle[{error=IOException}]'));
});
test('setup enforces the supported TV architecture before installing', () => {
  const fake = bridge('tv', (args) => (args.includes('get-state') ? 'device' : 'arm64-v8a'));
  assert.throws(() => fake.check(), /ARMv7/);
});
test('wizard configures a new household and checks pairing without sending a playback command', async (t) => {
  const answers = [
    '192.168.0.8',
    'y',
    settings.skillId,
    settings.streamManifestUrl,
    '',
    'y',
    'n',
    'y',
    '123456',
  ];
  const actions = [];
  let paired = false;
  const tv = {
    check() {},
    connect() {},
    shell(...args) {
      return args.at(-1) === 'ro.hdmi.device_type' ? '4' : '';
    },
    install() {
      actions.push('install');
    },
    health: () => ({ service: 'milo' }),
    network: () => ({ running: true, dns: 'tv.tail.ts.net.' }),
    configure(c) {
      assert.deepEqual(validate(c), validate(settings));
      return 'configured';
    },
    call(m, arg) {
      actions.push(m);
      if (m === 'pair') {
        paired = arg === '123456';
        return JSON.stringify({ ok: paired });
      }
      return { configured: 'no', adb: 'device', funnel: 'ready', matter: 'unavailable' }[m];
    },
  };
  t.mock.method(console, 'log', () => {});
  await setup(
    async () => {
      assert.ok(answers.length);
      return answers.shift();
    },
    [],
    { factory: () => tv, probe: async () => paired, exists: () => true },
  );
  assert.deepEqual(actions, ['install', 'configured', 'adb', 'funnel', 'pair', 'matter']);
  assert.equal(answers.length, 0);
});
test('a public HTTPS video plays through a native link, unsupported streams stay out', () => {
  const title = { id: 'tt123', type: 'movie', videoId: 'tt123' };
  const movie = { name: 'My video', url: 'https://media.example.org/sample.mp4' };
  const choices = orderStreams(
    [
      movie,
      { url: 'file:///etc/passwd' },
      { url: 'http://example.org/video' },
      { ...movie, behaviorHints: { proxyHeaders: {} } },
    ],
    [],
    title,
  );
  assert.equal(choices.length, 1);
  const part = playerLink(title, choices[0], settings.streamManifestUrl).split('/player/')[1].split('/')[0];
  assert.equal(JSON.parse(inflateSync(Buffer.from(decodeURIComponent(part), 'base64'))).url, movie.url);
});

test('demo manifest, catalog and player identifiers agree', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../demo/manifest.json', import.meta.url)));
  const [id] = manifest.idPrefixes;
  const source = JSON.parse(
    fs.readFileSync(new URL('../demo/stream/movie/' + id + '.json', import.meta.url)),
  );
  const link = playerLink({ type: 'movie', id, videoId: id }, source.streams[0], sampleManifest);
  assert.ok(link.endsWith('/movie/' + id + '/' + id));
});

test('the wizard stops before installation on unsupported devices and existing private setups', () => {
  const tv = bridge('tv', (args) => {
    if (args.includes('get-state')) return 'device';
    if (args.includes('ro.product.cpu.abilist')) return 'arm64-v8a,armeabi-v7a';
    if (args.includes('ro.build.version.sdk')) return '31';
    if (args.includes('packages')) return 'package:' + args.at(-1);
    assert.fail('Unexpected device command');
  });
  assert.throws(() => tv.check(), /already installed/);
});
