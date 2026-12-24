import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Controller } from '../controller.mjs';
import { parseRequest, resolveTitle, NeedsChoice, videoFor } from '../catalog.mjs';
import { Device, parseSession, rankSource, parseUi, sourceCards, sourceKey } from '../device.mjs';
import { createSkill, statusSpeech } from '../alexa.mjs';
import { createApps } from '../server.mjs';
import { normalizeSrt, createSubtitleAddon } from '../subtitle-addon.mjs';
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'milo-test-'));
const config = () => ({
  stateDir: temp(),
  apiToken: 'test-only-secret',
  skillId: 'amzn1.ask.skill.test',
  alexaUserId: 'amzn1.ask.account.test',
  power: { mode: 'unconfigured' },
  maxSourceAttempts: 3,
  subtitlePreference: 'french',
});
const envelope = (intent, slots = {}) => ({
  version: '1.0',
  session: {
    new: true,
    sessionId: 's',
    application: { applicationId: 'amzn1.ask.skill.test' },
    user: { userId: 'amzn1.ask.account.test' },
  },
  context: {
    System: {
      application: { applicationId: 'amzn1.ask.skill.test' },
      user: { userId: 'amzn1.ask.account.test' },
      device: { supportedInterfaces: {} },
    },
  },
  request: {
    type: 'IntentRequest',
    requestId: 'request-1',
    timestamp: new Date().toISOString(),
    locale: 'en-US',
    intent: { name: intent, slots },
  },
});
test('subtitle adapter preserves timestamps and the provider line order', () => {
  const output = normalizeSrt('0\n00:00:01,000 --> 00:00:03,000\nFirst line\nHello there\n');
  assert.equal(output, '1\n00:00:01,000 --> 00:00:03,000\nFirst line\nHello there\n');
});
test('previously issued subtitle URLs survive a process restart', async () => {
  const cfg = { ...config(), device: '127.0.0.1:5555', lanAddress: '127.0.0.1', subtitlePort: 0 };
  const key = 'a'.repeat(64),
    dir = path.join(cfg.stateDir, 'subtitles');
  fs.mkdirSync(dir);
  fs.writeFileSync(
    path.join(dir, key + '.json'),
    JSON.stringify({
      text: '1\n00:00:01,000 --> 00:00:03,000\nHello\nFirst line\n',
      videoId: 'tt1',
      track: 'Demo',
      cues: 1,
    }),
  );
  const server = createSubtitleAddon(cfg).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/files/${key}.srt`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Hello\nFirst line/);
  } finally {
    server.close();
  }
});
test('Stremio URL-encoded episode identifiers reach the subtitle provider', async () => {
  const cfg = { ...config(), device: '127.0.0.1:5555', lanAddress: '127.0.0.1', subtitlePort: 0 };
  cfg.subtitleManifestUrl = 'https://sub.example.org/manifest.json';
  cfg.subtitleTrack = 'Demo';
  let requested;
  const server = createSubtitleAddon(cfg, {
    fetchJson: async (url) => {
      requested = url;
      return { subtitles: [] };
    },
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/subtitles/series/tt5141800%3A1%3A1.json`,
    );
    assert.equal(response.status, 200);
    assert.match(requested, /tt5141800:1:1\.json$/);
  } finally {
    server.close();
  }
});
test('natural phrasing and explicit episodes', () => {
  assert.equal(parseRequest('I wanna watch The Journey').title, 'The Journey');
  for (const [text, year] of [
    ['Example twenty twenty one', '2021'],
    ['Example nineteen eighty-four', '1984'],
    ['Example (2021)', '2021'],
    ['Example two thousand and twenty one', '2021'],
  ]) {
    const parsed = parseRequest(text);
    assert.equal(parsed.title, 'Example');
    assert.equal(parsed.year, year);
  }
  assert.equal(parseRequest('1917').title, '1917');
  assert.deepEqual(parseRequest('I want to watch Example 2021'), {
    title: 'Example',
    type: undefined,
    year: '2021',
    season: undefined,
    episode: undefined,
  });
  assert.equal(parseRequest('play show Friends season 2 episode 3').episode, 3);
  assert.throws(() => parseRequest(''));
  assert.throws(() => parseRequest('a'.repeat(241)));
});
test('catalog ambiguity is not silently resolved to a different film', async () => {
  const get = async () => ({
    metas: [
      { id: 'tt1', name: 'Example', releaseInfo: '2021' },
      { id: 'tt2', name: 'Example', releaseInfo: '1984' },
    ],
  });
  await assert.rejects(resolveTitle({ title: 'Example', type: 'movie' }, get), NeedsChoice);
  assert.equal((await resolveTitle({ title: 'Example', type: 'movie', year: '2021' }, get)).id, 'tt1');
});
test('catalog failure and unmatched requests do not start a random title', async () => {
  await assert.rejects(
    resolveTitle('unknown', async () => ({ metas: [] })),
    /No confident/,
  );
  await assert.rejects(
    resolveTitle('Example', async () => {
      throw Error('offline');
    }),
    /unavailable/,
  );
});
test('series selects requested episode and refuses absent episode', async () => {
  const get = async () => ({
    meta: {
      videos: [
        { id: 'tt1:1:1', season: 1, episode: 1 },
        { id: 'tt1:2:3', season: 2, episode: 3 },
      ],
    },
  });
  assert.equal(
    (await videoFor({ id: 'tt1', type: 'series', season: 2, episode: 3 }, get)).videoId,
    'tt1:2:3',
  );
  await assert.rejects(videoFor({ id: 'tt1', type: 'series', episode: 99 }, get), /not available/);
});
test('player state ignores misleading Bluetooth session and banner', () => {
  const raw =
    'Media button session is com.stremio.one/PlayerMediaSession\n Bluetooth\nstate=PlaybackState {state=7, position=0, buffered position=0}\n    PlayerMediaSession com.stremio.one/PlayerMediaSession\nstate=PlaybackState {state=3, position=4094954, buffered position=0}\nmetadata: Example';
  assert.equal(parseSession(raw).state, 3);
  assert.equal(parseSession(raw).position, 4094954);
});
test('source filters reject CAM, oversized and dead sources', () => {
  assert.equal(rankSource('4K REMUX 👤 200 💾 60 GB'), -Infinity);
  assert.equal(rankSource('1080p 👤 0 💾 2 GB'), -Infinity);
  assert.ok(rankSource('1080p 👤 1389 💾 2.75 GB') > rankSource('4k HDR 👤 499 💾 6.93 GB'));
});
test('UI parsing reads source identity from its actual focusable card', () => {
  const nodes = parseUi(
    '<hierarchy><node focusable="true" focused="true" bounds="[10,20][400,500]"><node text="Torrentio"/><node text="Example 👤 100 💾 2 GB"/></node></hierarchy>',
  );
  assert.equal(sourceCards(nodes).length, 1);
  assert.match(sourceCards(nodes)[0].text, /Example/);
});
test('real Android numeric entities decode and list containers are not mistaken for source cards', () => {
  const n = parseUi(
    '<hierarchy><node focusable="true" resource-id="list"><node focusable="true" resource-id="" bounds="[0,0][300,300]"><node text="Torrentio&#10;1080p"/><node text="Example&#10;&#128100; 1389 &#128190; 2.75 GB"/></node></node></hierarchy>',
  );
  const cards = sourceCards(n);
  assert.equal(cards.length, 1);
  assert.match(cards[0].text, /👤 1389/);
  assert.ok(Number.isFinite(rankSource(cards[0].text)));
});
test('partially clipped source cards do not cause duplicate retries', () => {
  assert.equal(
    sourceKey('Torrentio\n1080p\nExample 1080p\n👤 500 💾 2 GB'),
    sourceKey('Example 1080p\n👤 500 💾 2 GB'),
  );
});
test('fresh launch on paid store cards selects Torrentio rather than a purchase option', async () => {
  let focus = 'Amazon Video',
    selected = false;
  const nodes = () =>
    parseUi(
      `<hierarchy><node focused="true" focusable="true" text="${focus}" bounds="[200,400][500,500]"/></hierarchy>`,
    );
  const fake = {
    ui: async () => nodes(),
    key: async (key) => {
      if (key === 19) focus = 'All';
      else if (key === 22) focus = focus === 'All' ? 'WatchHub' : 'Torrentio';
      else if (key === 23) {
        assert.equal(focus, 'Torrentio');
        selected = true;
      } else if (key === 20) assert.equal(selected, true);
    },
  };
  await Device.prototype.filterTorrentio.call(fake, nodes());
  assert.equal(selected, true);
});
test('request idempotency survives controller restart', () => {
  const cfg = config();
  const c = new Controller(cfg, { device: {} });
  c.execute = () => {};
  const first = c.submit({ action: 'play', query: 'Example 2021' }, 'unique');
  assert.equal(c.submit({ action: 'play', query: 'Example 2021' }, 'unique').id, first.id);
  const restored = new Controller(cfg, { device: {} });
  assert.equal(restored.latest().status, 'interrupted');
  assert.equal(restored.submit({ action: 'play', query: 'Example 2021' }, 'unique').id, first.id);
});
test('overlapping playback is rejected; a stop cancels earlier work', () => {
  const c = new Controller(config(), { device: {} });
  c.execute = () => {};
  const job = c.submit({ action: 'play', query: 'Example 2021' });
  assert.throws(() => c.submit({ action: 'play', query: 'Other' }), /still running/);
  c.submit({ action: 'stop' });
  assert.equal(job.cancelRequested, true);
});

test('a numbered answer cannot resurrect an older movie choice after a newer request', () => {
  const c = new Controller(config(), { device: {} });
  c.execute = () => {};
  const choice = {
    id: 'choice',
    status: 'needs_choice',
    choices: [{ id: 'tt1', type: 'movie', name: 'Example', subtitlePreference: 'french' }],
  };
  c.jobs.push(choice);
  const selected = c.choose(1, 'choose-once');
  assert.equal(selected.command.selected.subtitlePreference, 'french');
  assert.equal(c.choose(1, 'choose-once').id, selected.id);
  selected.status = 'completed';
  assert.throws(() => c.choose(1, 'new-request'), /Ask for the title again/);
  assert.equal(c.jobs.length, 2);
});
test('power is explicitly unavailable until a power method is configured', async () => {
  const c = new Controller(config(), { device: {} });
  await assert.rejects(c.power('on'), /not connected/);
});
test('a failed source falls back to another and verifies video and audio before success', async () => {
  let attempt = 0,
    audio = 0;
  const choices = [];
  const device = {
    adb: async () => '',
    collectSources: async () => [{ text: 'first' }, { text: 'second' }],
    findSource: async (_, s) => s,
    chooseSource: async (s) => {
      choices.push(s);
      attempt++;
    },
    waitPlaying: async () => {
      if (attempt === 1) throw Error('Source error');
      return { state: 3, newVideoFrames: 100 };
    },
    subtitles: async () => ({ selected: 'French' }),
    audio: async () => [{ name: 'movie', standby: false, writes: ++audio * 100 }],
    display: async () => ({ hz: 59.94 }),
  };
  const c = new Controller(config(), {
    device,
    resolve: async () => ({ id: 'tt1', type: 'movie', name: 'Example' }),
    video: async (m) => ({ ...m, videoId: m.id }),
  });
  const job = c.submit({ action: 'play', query: 'Example' });
  while (job.status === 'running') await new Promise((r) => setTimeout(r, 20));
  assert.equal(job.status, 'playing');
  assert.deepEqual(choices, ['first', 'second']);
  assert.equal(job.audioWritesAdvanced, true);
  assert.ok(job.events.some((e) => e.event === 'source_failed'));
});
test('Alexa acknowledges the requested title without reading the year while lookup is pending', async () => {
  const calls = [];
  const skill = createSkill(
    {
      submit: (...args) => {
        calls.push(args);
        return { status: 'queued' };
      },
    },
    config(),
  );
  const result = await skill.invoke(
    envelope('PlayIntent', { title: { name: 'title', value: 'Example 2021' } }),
  );
  assert.equal(calls[0][0].query, 'Example 2021');
  assert.equal(result.response.outputSpeech.ssml, '<speak>Playing Example.</speak>');
});
test('Alexa rejects a different account before any TV command', async () => {
  let called = false;
  const skill = createSkill(
    {
      submit: () => {
        called = true;
      },
    },
    config(),
  );
  const request = envelope('PlayIntent', { title: { value: 'Example' } });
  request.context.System.user.userId = 'another-account';
  const result = await skill.invoke(request);
  assert.equal(called, false);
  assert.match(result.response.outputSpeech.ssml, /not paired/);
});
test('an ambiguous movie prompts for a choice in the same conversation', async () => {
  const job = { id: 'job', status: 'running' };
  const skill = createSkill(
    {
      submit: () => {
        setTimeout(
          () =>
            Object.assign(job, {
              status: 'needs_choice',
              choices: [
                { name: 'The Journey', year: '2026', type: 'movie', director: 'Sample Director' },
                { name: 'The Journey', year: '2016', type: 'movie' },
              ],
            }),
          10,
        );
        return job;
      },
    },
    config(),
  );
  const result = await skill.invoke(envelope('PlayIntent', { title: { value: 'The Journey' } }));
  assert.match(result.response.outputSpeech.ssml, /Sample Director/);
  assert.match(result.response.reprompt.outputSpeech.ssml, /Which number/);
  assert.equal(result.response.shouldEndSession, false);
});
test('Alexa can request different subtitle languages without a preferred pair', async () => {
  const calls = [];
  const skill = createSkill({ submit: (x) => calls.push(x) }, config());
  for (const language of ['English', 'Spanish', 'French'])
    await skill.invoke(envelope('SubtitlesIntent', { language: { value: language } }));
  assert.deepEqual(
    calls.map((x) => x.preference),
    ['english', 'spanish', 'french'],
  );
});
test('Alexa power request does not falsely report IR success', async () => {
  const skill = createSkill({ submit: () => assert.fail('Must not send unavailable IR') }, config());
  const result = await skill.invoke(envelope('PowerOffIntent'));
  assert.match(result.response.outputSpeech.ssml, /not connected/);
});
test('status distinguishes failed, ambiguous, in-progress and playing jobs', () => {
  assert.match(statusSpeech({ status: 'running', events: [] }), /still/);
  assert.match(statusSpeech({ status: 'failed', error: 'No sources' }), /No sources/);
  assert.match(
    statusSpeech({ status: 'needs_choice', choices: [{ name: 'Example', year: '1984', type: 'movie' }] }),
    /choose/,
  );
  assert.match(
    statusSpeech({
      status: 'playing',
      title: { name: 'Example' },
      subtitles: { selected: 'French' },
    }),
    /French subtitles/,
  );
});
test('private API requires a secret; public Alexa endpoint rejects unsigned requests', async () => {
  const cfg = config(),
    dummy = { latest: () => null, get: () => null };
  const { local, publicApp } = createApps(cfg, dummy);
  const a = local.listen(0, '127.0.0.1'),
    b = publicApp.listen(0, '127.0.0.1');
  await Promise.all([new Promise((r) => a.once('listening', r)), new Promise((r) => b.once('listening', r))]);
  try {
    assert.equal((await fetch(`http://127.0.0.1:${a.address().port}/jobs/latest`)).status, 401);
    assert.equal(
      (await fetch(`http://127.0.0.1:${b.address().port}/command`, { method: 'POST' })).status,
      404,
    );
    assert.equal(
      (
        await fetch(`http://127.0.0.1:${b.address().port}/alexa`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(envelope('PlayIntent')),
        })
      ).status,
      400,
    );
  } finally {
    a.close();
    b.close();
  }
});
