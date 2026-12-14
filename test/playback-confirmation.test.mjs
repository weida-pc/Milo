import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Controller } from '../controller.mjs';
import { waitPlaybackState } from '../device.mjs';

for (const [action, initial, expected, key] of [
  ['resume', 2, 3, 126],
  ['pause', 3, 2, 127],
]) {
  test(`${action} completes after Android publishes its delayed state, without sending duplicate keys`, async () => {
    const config = { stateDir: fs.mkdtempSync(path.join(os.tmpdir(), 'movie-control-test-')) };
    let state = initial,
      keys = [],
      reads = 0;
    const fake = {
      adb: async () => '',
      connect: async () => {},
      key: async (value) => {
        keys.push(value);
        setTimeout(() => {
          state = expected;
        }, 75);
      },
      session: async () => {
        reads++;
        return { state, position: 1000 };
      },
    };
    const controller = new Controller(config, { device: fake });
    const job = { id: 'control-test', requestId: 'test', command: { action }, status: 'queued', events: [] };
    controller.jobs.push(job);
    await controller.execute(job, fake);
    assert.equal(job.status, 'completed');
    assert.equal(job.playback.state, expected);
    assert.deepEqual(keys, [key]);
    assert.ok(reads >= 2);
  });
}

test('buffering is not mistaken for a completed pause or resume', async () => {
  for (const playing of [false, true])
    await assert.rejects(
      waitPlaybackState(async () => ({ state: 6 }), playing, { timeoutMs: 35, pollMs: 5 }),
      playing ? /No active movie resumed/ : /Movie did not pause/,
    );
});

test('cancellation interrupts pending playback verification', async () => {
  let reads = 0;
  await assert.rejects(
    waitPlaybackState(
      async () => {
        if (++reads === 2) throw new Error('Cancelled by a newer stop or pause request.');
        return { state: 2 };
      },
      true,
      { pollMs: 5 },
    ),
    /Cancelled/,
  );
  assert.equal(reads, 2);
});
