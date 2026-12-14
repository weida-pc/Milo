import test from 'node:test';
import timers from 'node:timers/promises';
import assert from 'node:assert/strict';
import { inspectHardware } from '../tools/compatibility.mjs';
import { bridge, setup } from '../tools/setup.mjs';

const feature = 'feature:amazon.hardware.fire_tv';
function fireShell({
  api = 28,
  features = feature,
  abi = 'armeabi-v7a',
  stremio = 'com.stremio.one',
  role = '4',
} = {}) {
  return (...args) =>
    ({
      'ro.build.version.sdk': String(api),
      'ro.product.cpu.abilist': abi,
      'com.stremio.one': 'package:' + stremio,
      features,
      'ro.hdmi.device_type': role,
      hdmi_control: 'Service hdmi_control: found',
      hdmi_control_enabled: '1',
    })[args.at(-1)] ?? '';
}

test('Android-based Fire TV can meet the APK prerequisites without proving local ADB or CEC', () => {
  for (const api of [28, 30]) {
    const report = inspectHardware(
      fireShell({ api, features: 'feature:example.private\r\n' + feature + '=1\r\n' }),
    );
    assert.equal(report.fireTV, true);
    assert.equal(report.localAdb, 'untested');
    assert.match(report.host, /Experimental Fire TV.*block local ADB/);
    assert.match(report.power, /Test wake and standby separately/);
    assert.doesNotMatch(JSON.stringify(report), /example.private/);
  }
  assert.equal(inspectHardware(fireShell({ role: '0' })).role, 'display');
});

test('unknown features and similarly named features never identify a Fire TV', () => {
  for (const features of ['', 'Permission denied'])
    assert.equal(inspectHardware(fireShell({ features })).fireTV, null);
  for (const features of [feature + '.other', 'feature:android.software.leanback']) {
    const report = inspectHardware(fireShell({ features }));
    assert.equal(report.fireTV, false);
    assert.doesNotMatch(report.host, /Fire TV/);
  }
});

test('Fire OS 5 and 6, missing API levels, ARM64-only builds and lookalike apps fail preflight', () => {
  for (const params of [
    { api: 22 },
    { api: 25 },
    { api: 'invalid' },
    { abi: 'arm64-v8a' },
    { stremio: 'com.stremio.one.beta' },
  ]) {
    const shell = fireShell(params);
    const report = inspectHardware(shell);
    assert.doesNotMatch(report.host, /Experimental|Candidate/);
    const tv = bridge('tv', (args) => (args.includes('get-state') ? 'device' : shell(...args)));
    assert.throws(() => tv.check(), /Android 8|ARMv7|Stremio/);
  }
});

test('compatibility report reads metadata only and never installs or attempts local authorization', async (t) => {
  const logs = [];
  const calls = [];
  t.mock.method(console, 'log', (x) => logs.push(x));
  const device = {
    connect() {},
    shell(...args) {
      calls.push(args.join(' '));
      return fireShell()(...args);
    },
  };
  await setup(async () => '10.0.0.2', ['--compatibility'], { factory: () => device, exists: () => false });
  assert.equal(logs.at(-1).fireTV, true);
  assert.equal(logs.at(-1).localAdb, 'untested');
  assert.ok(calls.every((cmd) => /^(getprop |pm list |service check |settings get )/.test(cmd)));
});

test('blocked local ADB stops setup before any Alexa questions, configuration or network enrollment', async (t) => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(timers, 'setTimeout', async () => {});
  const actions = [];
  const prompts = [];
  const tv = {
    connect() {},
    check() {},
    shell: fireShell(),
    install() {
      actions.push('install');
    },
    call(method) {
      actions.push(method);
      return method === 'configured' ? 'no' : 'unavailable';
    },
  };
  const task = setup(
    async (q) => {
      prompts.push(q);
      return prompts.length === 1 ? '10.0.0.2' : 'y';
    },
    [],
    { factory: () => tv, exists: () => true },
  );
  await assert.rejects(task, /could not verify on-device ADB.*Fire OS/);
  assert.equal(prompts.length, 2);
  assert.deepEqual(actions.slice(0, 2), ['install', 'configured']);
  assert.ok(actions.length > 3 && actions.slice(2).every((m) => m === 'adb'));
});

test('doctor does not attempt a public endpoint if the app cannot issue a local command', async (t) => {
  t.mock.method(console, 'log', () => {});
  const tv = {
    connect() {},
    check() {},
    health: () => ({ service: 'milo' }),
    call() {
      throw Error('ADB authorization failed');
    },
    network() {
      assert.fail('network lookup should not run');
    },
  };
  await assert.rejects(
    setup(async () => '10.0.0.2', ['--doctor'], { factory: () => tv }),
    /on-device ADB.*authorization failed/,
  );
});

test('a working Fire TV simulation passes the local check before the first skill prompt', async (t) => {
  const messages = [];
  t.mock.method(console, 'log', (line) => messages.push(line));
  const calls = [];
  const tv = {
    connect() {},
    check() {},
    shell: fireShell({ api: 30 }),
    install() {
      calls.push('installed');
    },
    call(method) {
      calls.push(method);
      return method === 'configured' ? 'no' : 'device';
    },
  };
  const ask = async (q) => {
    if (q.startsWith('TV IP')) return '10.0.0.2';
    if (q.startsWith('Install')) {
      assert.ok(messages.some((m) => m.includes('Experimental Fire TV')));
      return 'y';
    }
    assert.match(q, /^Skill ID/);
    assert.deepEqual(calls, ['installed', 'configured', 'adb']);
    throw Error('Reached skill prompt');
  };
  await assert.rejects(setup(ask, [], { factory: () => tv, exists: () => true }), /Reached skill prompt/);
});
