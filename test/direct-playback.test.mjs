import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { playerLink, orderStreams, DirectPlayback } from '../direct-playback.mjs';
import { Controller } from '../controller.mjs';
import { Device } from '../device.mjs';

const meta = {
  id: 'tt8000001',
  type: 'series',
  name: 'Sun Set',
  videoId: 'tt8000001:1:3',
  videoName: 'The First Train',
};
const source = {
  infoHash: 'a'.repeat(40),
  fileIdx: 3,
  name: 'Torrentio\n1080p',
  title: 'Working Season Pack\nEpisode 3\n👤 50 💾 720 MB',
  behaviorHints: { bingeGroup: 'pack-a' },
};
const manifest = 'https://streams.example.org/manifest.json';
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'movie-direct-'));

test('native player link carries the exact stream, episode, metadata and subtitles', () => {
  const subs = [{ id: 'dual', lang: 'eng', url: 'http://127.0.0.1:18743/files/' + 'f'.repeat(64) + '.srt' }];
  const link = playerLink(meta, source, manifest, subs),
    parts = link.slice('stremio:///player/'.length).split('/').map(decodeURIComponent);
  const decoded = JSON.parse(inflateSync(Buffer.from(parts[0], 'base64')));
  assert.equal(decoded.infoHash, source.infoHash);
  assert.equal(decoded.fileIdx, 3);
  assert.deepEqual(decoded.subtitles, subs);
  assert.deepEqual(parts.slice(1), [
    manifest,
    'https://v3-cinemeta.strem.io/manifest.json',
    'series',
    'tt8000001',
    'tt8000001:1:3',
  ]);
  assert.throws(() => playerLink({ ...meta, videoId: 'tt123:1:3' }, source, manifest), /identifier/);
  assert.throws(() => playerLink(meta, { ...source, infoHash: 'bad;command' }, manifest), /stream/);
  assert.throws(() => playerLink(meta, source, 'http://wrong/manifest.json'), /addon/);
});

test('successful series releases outrank seed counts and recent failed releases are avoided', () => {
  const popular = {
    ...source,
    infoHash: 'b'.repeat(40),
    title: 'Unreliable Season Pack\nEpisode 3\n👤 500 💾 1 GB',
  };
  const jobs = [
    { status: 'playing', title: meta, source: source.title, createdAt: new Date().toISOString() },
    {
      title: meta,
      createdAt: new Date().toISOString(),
      events: [{ event: 'trying_source', source: popular.title }, { event: 'source_failed' }],
    },
  ];
  assert.equal(orderStreams([popular, source], jobs, meta)[0].infoHash, source.infoHash);
  assert.equal(orderStreams([{ ...popular, infoHash: 'invalid' }, source], jobs, meta).length, 1);
});

test('subtitle cache survives restart and never substitutes another episode', async () => {
  const stateDir = temp();
  fs.mkdirSync(path.join(stateDir, 'subtitles'));
  fs.writeFileSync(
    path.join(stateDir, 'subtitles', 'f'.repeat(64) + '.json'),
    JSON.stringify({
      videoId: meta.videoId,
      cues: 10,
      track: 'demo',
    }),
  );
  let fetches = 0;
  const direct = new DirectPlayback(
    { stateDir, subtitlePort: 18743, subtitleTrack: 'demo', subtitleCode: 'spa' },
    {
      get: async () => {
        fetches++;
        return { subtitles: [] };
      },
    },
  );
  assert.equal((await direct.subtitles(meta)).length, 1);
  assert.equal(fetches, 0);
  assert.equal((await direct.subtitles({ ...meta, videoId: 'tt8000001:1:4' })).length, 0);
  assert.equal(fetches, 1);
});

test('a release with missing custom subtitles is never promoted over a fully verified release', () => {
  const popular = {
    ...source,
    infoHash: 'b'.repeat(40),
    title: 'Unreliable Season Pack\nEpisode 3\n👤 500 💾 1 GB',
  };
  const jobs = [
    { status: 'playing', title: meta, source: source.title },
    {
      status: 'playing_with_warning',
      title: meta,
      source: popular.title,
      subtitles: { warning: 'Custom subtitles missing' },
    },
  ];
  assert.equal(orderStreams([popular, source], jobs, meta)[0].infoHash, source.infoHash);
});

test('direct command retries a failed stream without screen inspection and verifies audio and subtitle delivery', async () => {
  const stateDir = temp(),
    config = {
      stateDir,
      streamManifestUrl: manifest,
      subtitlePort: 18743,
      subtitleTrack: 'demo',
      subtitleCode: 'spa',
      subtitlePreference: 'custom',
      maxSourceAttempts: 2,
      power: { mode: 'unconfigured' },
      directPlayback: true,
    };
  const direct = new DirectPlayback(config, {
    get: async (url) =>
      url.includes('/stream/')
        ? { streams: [{ ...source, infoHash: 'b'.repeat(40), title: 'First Pack\n👤 100 💾 1 GB' }, source] }
        : {
            subtitles: [
              { id: 'dual', lang: 'eng', url: 'http://127.0.0.1:18743/files/' + 'f'.repeat(64) + '.srt' },
            ],
          },
  });
  let launches = 0;
  const device = {
    adb: async () => '',
    ui: () => {
      throw Error('UI navigation is forbidden');
    },
    launchDirect: async () => {
      launches++;
    },
    waitDirectPlaying: async (_meta, _seconds, first) => {
      if (launches === 1) throw Error('Source unavailable');
      first(Date.now());
      fs.writeFileSync(
        path.join(stateDir, 'last-subtitle-served.json'),
        JSON.stringify({
          at: new Date().toISOString(),
          videoId: meta.videoId,
          cues: 1,
          track: 'demo',
        }),
      );
      return { state: 3, newVideoFrames: 40, audioWritesAdvanced: true };
    },
    display: async () => ({ hz: 59.94 }),
  };
  const c = new Controller(config, { direct, device, resolve: async () => meta, video: async (m) => m });
  const job = c.submit({ action: 'play', query: 'Sunsat season one episode three' });
  while (job.status === 'running') await new Promise((r) => setTimeout(r, 5));
  assert.equal(job.status, 'playing', job.error);
  assert.equal(launches, 2);
  assert.equal(job.uiNavigationCommands, 0);
  assert.equal(job.subtitles.selected, 'custom');
  assert.equal(job.sourceIdentity.infoHash, source.infoHash);
  assert.equal(job.events.filter((e) => e.event === 'source_failed').length, 1);
});

test('native playback verification rejects the wrong episode even if that video is playing', async () => {
  const d = new Device({});
  d.session = async () => ({ state: 3, metadata: 'Sun Set, The Second Train' });
  d.frames = async () => [1, 2, 3];
  d.audio = async () => [];
  await assert.rejects(d.waitDirectPlaying(meta, 0.02), /requested video/);
});

test('replacing playback starts a fresh Stremio session without clearing its account or sending navigation keys', async () => {
  const commands = [],
    keys = [],
    d = new Device({});
  d.connect = async () => {};
  d.key = async (key) => keys.push(key);
  d.adb = async (...args) => {
    commands.push(args);
    return '';
  };
  const link = playerLink(meta, source, manifest, []);
  assert.deepEqual(await d.launchDirect(link), { coldStart: true });
  assert.deepEqual(keys, [224]);
  assert.deepEqual(commands, [
    ['shell', 'am', 'start', '-S', '-W', '-a', 'android.intent.action.VIEW', '-d', link, 'com.stremio.one'],
  ]);
  await assert.rejects(d.launchDirect('stremio:///player/bad;command'), /Invalid player link/);
  assert.equal(commands.length, 1);
});

test('a cold player gets time to start and a wrong embedded track is corrected without replacing its working source', async () => {
  const stateDir = temp(),
    events = [],
    config = {
      stateDir,
      streamManifestUrl: manifest,
      subtitlePort: 18743,
      subtitleTrack: 'demo',
      subtitleCode: 'spa',
      subtitlePreference: 'custom',
      maxSourceAttempts: 2,
      directStartupSeconds: 22,
    };
  const direct = new DirectPlayback(config, {
    get: async (url) =>
      url.includes('/stream/')
        ? { streams: [source] }
        : {
            subtitles: [
              { id: 'dual', lang: 'eng', url: 'http://127.0.0.1:18743/files/' + 'f'.repeat(64) + '.srt' },
            ],
          },
  });
  let launches = 0,
    recoveries = 0;
  const device = {
    launchDirect: async (link) => {
      launches++;
      const s = JSON.parse(
        inflateSync(Buffer.from(decodeURIComponent(link.split('/player/')[1].split('/')[0]), 'base64')),
      );
      assert.match(s.subtitles[0].url, /\?playback=cold-test-0$/);
      return { coldStart: true };
    },
    waitDirectPlaying: async (_meta, seconds) => {
      assert.equal(seconds, 45);
      return { state: 3, audioWritesAdvanced: true };
    },
    subtitles: async (preference) => {
      recoveries++;
      assert.equal(preference, 'custom');
      fs.writeFileSync(
        path.join(stateDir, 'last-subtitle-served.json'),
        JSON.stringify({
          at: new Date().toISOString(),
          videoId: meta.videoId,
          cues: 1,
          track: 'demo',
        }),
      );
      return { selected: 'custom', warning: null };
    },
    display: async () => ({ hz: 59.94 }),
  };
  const job = { id: 'cold-test', title: meta, createdAt: new Date().toISOString() };
  await direct.play(
    job,
    device,
    [],
    (event) => events.push(event),
    () => {},
  );
  assert.equal(job.status, 'playing');
  assert.equal(launches, 1);
  assert.equal(recoveries, 1);
  assert.equal(job.subtitles.method, 'player-track-recovery');
  assert.ok(!events.includes('source_failed'));
});
