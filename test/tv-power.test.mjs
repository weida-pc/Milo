import test from 'node:test';
import assert from 'node:assert/strict';
import { setTvPower } from '../tv-power.mjs';
import { statusSpeech, createSkill } from '../alexa.mjs';
import { Controller } from '../controller.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Device } from '../device.mjs';

function fake(states) {
  const calls = [];
  return {
    calls,
    connect: async () => {},
    hdmi: async (action) => {
      calls.push(action);
      return action === 'status'
        ? { tvPowerStatus: states.length > 1 ? states.shift() : states[0] }
        : action === 'off'
          ? { standbySent: true }
          : { oneTouchPlayResult: 0 };
    },
  };
}
test('standby command waits for the TV itself to report standby', async () => {
  const device = fake([0, 3, 1]);
  const result = await setTvPower(device, 'off', { pollMs: 1, stableOffMs: 0 });
  assert.equal(result.confirmed, true);
  assert.equal(result.state, 'off');
  assert.deepEqual(device.calls, ['status', 'off', 'status', 'status']);
});
test('off still sends discrete standby when the initial TV reading says standby', async () => {
  const device = fake([1]);
  const result = await setTvPower(device, 'off', { stableOffMs: 0 });
  assert.equal(result.alreadyInState, true);
  assert.deepEqual(device.calls, ['status', 'off', 'status']);
});
test('a standby-to-on rebound resends standby and starts a new confirmation window', async () => {
  const device = fake([0, 1, 0, 1]);
  const result = await setTvPower(device, 'off', { pollMs: 1, stableOffMs: 8 });
  assert.equal(result.standbyCommands, 2);
  assert.ok(result.standbyObservedMs >= 8);
  assert.deepEqual(
    device.calls.filter((x) => x === 'off'),
    ['off', 'off'],
  );
});
test('a TV that keeps waking up never passes standby verification', async () => {
  const device = fake([0, 1, 0, 1, 0, 1, 0]);
  await assert.rejects(
    setTvPower(device, 'off', { pollMs: 1, stableOffMs: 20, timeoutMs: 40 }),
    /did not confirm/,
  );
  assert.ok(device.calls.filter((x) => x === 'off').length <= 3);
});
test('a new command cancels standby monitoring before a stale standby retry can run', async () => {
  const device = fake([0, 1, 0]);
  const check = () => {
    if (device.calls.length === 4) throw new Error('Superseded');
  };
  await assert.rejects(setTvPower(device, 'off', { pollMs: 1, check }), /Superseded/);
  assert.deepEqual(device.calls, ['status', 'off', 'status', 'status']);
});
for (const [first, second] of [
  ['power_off', 'power_on'],
  ['power_on', 'power_off'],
]) {
  test(`rapid ${first} then ${second} delivers the latest command after cleanup`, async () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-cec-reverse-'));
    try {
      const controller = new Controller({ stateDir, power: { mode: 'cec' } });
      const started = [];
      let release;
      const pending = new Promise((resolve) => {
        release = resolve;
      });
      controller.power = async (direction, device, check) => {
        started.push(direction);
        if (started.length === 1) await pending;
        check();
        return { confirmed: true, state: direction };
      };
      const previous = controller.submit({ action: first }, 'earlier');
      const current = controller.submit({ action: second }, 'later');
      assert.equal(controller.submit({ action: first }, 'earlier'), previous);
      assert.deepEqual(started, [first.slice(6)]);
      release();
      await controller.powerQueue;
      assert.equal(previous.status, 'cancelled');
      assert.equal(current.status, 'completed');
      assert.equal(current.power.state, second.slice(6));
      assert.deepEqual(started, [first.slice(6), second.slice(6)]);
    } finally {
      fs.rmSync(stateDir, { recursive: true });
    }
  });
}
test('a passive TV power query cannot wake the TiVo', async () => {
  const device = new Device({});
  device.hdmiFile = '/already-installed.dex';
  device.prepareHdmi = async () => assert.fail('A status observation must never wake Android');
  device.runHdmi = async (action) => {
    assert.equal(action, 'status');
    return { tvPowerStatus: 1 };
  };
  assert.equal((await device.hdmi('status', { wakeSource: false })).tvPowerStatus, 1);
});
test('wake from remote-off standby uses one-touch-play and confirms on', async () => {
  const device = fake([1, 2, 0]);
  assert.equal((await setTvPower(device, 'on', { pollMs: 1 })).state, 'on');
  assert.deepEqual(device.calls, ['status', 'on', 'status', 'status']);
});
test('on reselects the TiVo input even when the TV is already on', async () => {
  const device = fake([0]);
  await setTvPower(device, 'on');
  assert.deepEqual(device.calls, ['status', 'on', 'status']);
});
test('late TV reply confirms wake after the one-touch-play callback times out', async () => {
  const replies = [1, new Error('query timed out'), 2, 0];
  const device = {
    connect: async () => {},
    hdmi: async (action) => {
      if (action === 'on') throw Error('wake callback timed out');
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return { tvPowerStatus: reply };
    },
  };
  const result = await setTvPower(device, 'on', { pollMs: 1 });
  assert.equal(result.before, 1);
  assert.equal(result.confirmed, true);
  assert.equal(result.wakeCallbackUnavailable, true);
  assert.equal(replies.length, 0);
});
test('a missing wake callback and a TV still in standby cannot confirm wake', async () => {
  const device = {
    connect: async () => {},
    hdmi: async (action) => {
      if (action === 'on') throw Error('wake callback timed out');
      return { tvPowerStatus: 1 };
    },
  };
  await assert.rejects(setTvPower(device, 'on', { timeoutMs: 0 }), /did not confirm power on/);
});
test('unknown or unchanged TV status is a failure, never success', async () => {
  for (const status of [-1, 0, 2, 3])
    await assert.rejects(setTvPower(fake([status]), 'off', { timeoutMs: 0 }), /did not confirm/);
});
test('invalid power commands do not touch the device', async () => {
  const device = fake([0]);
  await assert.rejects(setTvPower(device, 'toggle'), /Invalid/);
  assert.deepEqual(device.calls, []);
});
test('Alexa accepts power intents for CEC and distinguishes confirmed from merely sent', async () => {
  const commands = [];
  const skill = createSkill(
    {
      submit: (x) => {
        commands.push(x);
        return { id: 'job', status: 'queued' };
      },
    },
    { power: { mode: 'cec' } },
  );
  for (const [name, action] of [
    ['PowerOnIntent', 'power_on'],
    ['PowerOffIntent', 'power_off'],
  ]) {
    const response = await skill.invoke({
      version: '1.0',
      request: { type: 'IntentRequest', requestId: name, intent: { name, slots: {} } },
    });
    assert.equal(commands.at(-1).action, action);
    assert.match(response.response.outputSpeech.ssml, /Sending the TV power command/);
  }
  assert.match(
    statusSpeech({ status: 'completed', power: { state: 'off', confirmed: true } }),
    /confirmed it is off/,
  );
  assert.match(
    statusSpeech({ status: 'completed', power: { state: 'off', confirmed: false } }),
    /not confirmed/,
  );
});
test('controller never injects a wake-causing pause key before repeated CEC off', async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-cec-test-'));
  try {
    const device = {
      ...fake([1]),
      adb: async () => '',
      key: async () => assert.fail('A media key could wake the sleeping TV'),
    };
    const controller = new Controller({ stateDir, power: { mode: 'cec' } }, { device });
    const job = { id: 'off', command: { action: 'power_off' }, status: 'queued', events: [] };
    controller.jobs.push(job);
    await controller.execute(job, device);
    assert.equal(job.status, 'completed');
    assert.equal(job.power.alreadyInState, true);
    assert.deepEqual(
      device.calls.filter((x) => x !== 'status'),
      ['off'],
    );
  } finally {
    fs.rmSync(stateDir, { recursive: true });
  }
});
test('play command wakes the TV before launching the native player', async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-cec-test-'));
  try {
    const device = { ...fake([1, 0]), adb: async () => '' };
    const direct = {
      play: async (job) => {
        assert.deepEqual(device.calls, ['status', 'on', 'status']);
        assert.equal(job.power.confirmed, true);
        job.status = 'playing';
      },
    };
    const controller = new Controller(
      { stateDir, power: { mode: 'cec' } },
      { device, direct, resolve: async () => ({ name: 'Example' }), video: async (meta) => meta },
    );
    const job = { id: 'play', command: { action: 'play', query: 'Example' }, status: 'queued', events: [] };
    controller.jobs.push(job);
    await controller.execute(job, device);
    assert.equal(job.status, 'playing');
  } finally {
    fs.rmSync(stateDir, { recursive: true });
  }
});
test('sleeping TiVo can be inspected without automatically switching TV on, and setting is restored on failure', async () => {
  const device = new Device({}),
    calls = [];
  device.adb = async (...args) => {
    calls.push(args);
    if (args.includes('dumpsys')) return 'mWakefulness=Asleep';
    if (args.includes('get')) return '1';
    if (args.includes('keyevent')) throw Error('Simulated wake failure');
    return '';
  };
  await assert.rejects(device.prepareHdmi('status'), /Simulated wake failure/);
  assert.deepEqual(calls[2], [
    'shell',
    'settings',
    'put',
    'global',
    'hdmi_control_one_touch_play_enabled',
    '0',
  ]);
  assert.deepEqual(calls.at(-1), [
    'shell',
    'settings',
    'put',
    'global',
    'hdmi_control_one_touch_play_enabled',
    '1',
  ]);
});
test('automatic wake is not restored until HDMI initialization and TV query complete', async () => {
  const device = new Device({}),
    steps = [];
  device.adb = async (...args) => {
    if (args.includes('dumpsys')) return 'mWakefulness=Asleep';
    if (args.includes('get')) return '1';
    steps.push(args.join(' '));
    return '';
  };
  device.runHdmi = async (action) => {
    steps.push('confirmed query');
    assert.equal(action, 'status');
    return { tvPowerStatus: 1 };
  };
  assert.equal((await device.prepareHdmi('status')).tvPowerStatus, 1);
  assert.deepEqual(steps, [
    'shell settings put global hdmi_control_one_touch_play_enabled 0',
    'shell input keyevent 224',
    'confirmed query',
    'shell settings put global hdmi_control_one_touch_play_enabled 1',
  ]);
});
test('failed optional TV wake does not block the previously working native playback path', async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'movie-cec-test-'));
  try {
    let played = false;
    const device = {
      adb: async () => '',
      connect: async () => {},
      hdmi: async () => {
        throw Error('TV wake unavailable');
      },
    };
    const direct = {
      play: async (job) => {
        played = true;
        job.status = 'playing';
      },
    };
    const controller = new Controller(
      { stateDir, power: { mode: 'cec' } },
      { device, direct, resolve: async () => ({ name: 'Example' }), video: async (meta) => meta },
    );
    const job = { id: 'play', command: { action: 'play', query: 'Example' }, status: 'queued', events: [] };
    controller.jobs.push(job);
    await controller.execute(job, device);
    assert.equal(played, true);
    assert.equal(job.status, 'playing');
    assert.equal(job.power.confirmed, false);
    assert.match(job.warning, /TV wake unavailable/);
  } finally {
    fs.rmSync(stateDir, { recursive: true });
  }
});
