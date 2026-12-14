import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveTitle, audioRequest, NeedsChoice } from '../catalog.mjs';
import { createSkill } from '../alexa.mjs';
import { Controller } from '../controller.mjs';
import { planPlayback, cacheEpisodes, sampleShow } from '../continue-show.mjs';
const series = {
  id: 'tt200',
  type: 'series',
  name: 'A Sample Show',
  year: '2019',
  season: 1,
  episode: 1,
  videoId: 'tt200:1:1',
  videoName: 'First',
};
const movie = { id: 'tt201', type: 'movie', name: 'Example: Part Two', year: '2024', videoId: 'tt201' };
const vids = [
  [1, 1, 'First'],
  [1, 2, 'Second'],
  [2, 1, 'Third'],
].map(([season, episode, title]) => ({ season, episode, title, id: ['tt200', season, episode].join(':') }));
const episode = { title: series.name, episode: 'Second', state: 2, position: 400000, duration: 2500000 };
function setup(t) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'milo-general-'));
  t.after(() => fs.rmSync(stateDir, { force: true, recursive: true }));
  const cfg = { stateDir, power: { mode: 'cec' }, directPlayback: true, localSubtitleService: true };
  const controller = new Controller(cfg);
  controller.jobs = [series, movie].map((title) => ({
    status: 'playing',
    title,
    createdAt: new Date(0).toISOString(),
  }));
  controller.jobs.push({ status: 'failed', title: { ...series, name: 'Ignored', id: 'tt203' } });
  cacheEpisodes(cfg, series, vids);
  let live = episode;
  const device = { positionReady: true, adb: async () => JSON.stringify(live) };
  return {
    controller,
    device,
    set: (v) => {
      live = v;
    },
    run: (query) => planPlayback(controller, device, { query }),
  };
}
test('my show uses the currently paused episode even after automatic episode changes', async (t) => {
  const { run, set } = setup(t);
  const p = await run('my show');
  assert.equal(p.title.videoId, 'tt200:1:2');
  assert.equal(p.active, true);
  set({});
  const later = await run('A Sample Show');
  assert.equal(later.title.videoId, p.title.videoId);
  assert.equal(later.position, episode.position);
  assert.equal(later.active, false);
  assert.equal((await run('the next episode of my show')).title.videoId, 'tt200:2:1');
});
test('explicit next episode never skips twice at credits or wraps after the finale', async (t) => {
  const { run, set } = setup(t);
  set({ ...episode, position: 2499999 });
  assert.equal((await run('the next episode of my show')).title.videoId, 'tt200:2:1');
  assert.equal((await run('my last show')).title.videoId, 'tt200:2:1');
  set({ ...episode, episode: 'Third', position: 2499999 });
  await assert.rejects(run('the next episode of my show'), /no later/);
});
test('spoken sequel digits and the movie shortcut use the most recent movie, separate from TV', async (t) => {
  const { run, set } = setup(t);
  set({ title: movie.name, episode: '', state: 3, position: 112000, duration: 7000000 });
  const p = await run('example part 2');
  assert.equal(p.active, true);
  assert.equal(p.title.videoId, movie.id);
  set({});
  assert.equal((await run('my movie')).position, 112000);
  assert.equal((await run('my show')).title.videoId, series.videoId);
});
test('identical episode names from another show or duplicate episode names never match', () => {
  const m = { ...series, videoName: 'Second' };
  assert.equal(sampleShow({ ...episode, title: 'Another Show' }, [m]), null);
  assert.equal(sampleShow(episode, [m, m]), null);
});
test('an explicitly specified episode wins over the paused and saved episode', async (t) => {
  const { run, controller } = setup(t);
  await run('my show');
  controller.video = async (m) => ({ ...m, videoId: [m.id, m.season, m.episode].join(':') });
  const p = await run('A Sample Show season one episode one');
  assert.equal(p.title.videoId, series.videoId);
  assert.ok(!p.active);
});
test('audio requests never submit commands, even if Alexa forwards them to the video skill', async () => {
  let calls = 0;
  const s = createSkill(
    {
      submit: () => {
        calls++;
      },
    },
    {},
  );
  for (const q of [
    'Sun Set music',
    'some pop music',
    'jazz music',
    'Taylor Swift songs',
    'the Example soundtrack',
    'music by Beyoncé',
    'queen on Spotify',
    'my playlist',
    'a podcast',
    'BBC radio',
    'audiobooks',
  ]) {
    assert.ok(audioRequest(q), q);
    const reply = await s.invoke({
      version: '1.0',
      request: {
        type: 'IntentRequest',
        requestId: 'audio-test',
        locale: 'en-US',
        intent: { name: 'PlayIntent', slots: { title: { value: q } } },
      },
    });
    assert.equal(reply.response.shouldEndSession, true);
  }
  assert.equal(calls, 0);
  for (const q of [
    'the movie The Sound of Music',
    'The Sound of Music',
    'High School Musical',
    'Radioactive',
    'the show Song Exploder',
  ])
    assert.equal(audioRequest(q), false, q);
});
test('controller also rejects music before scheduling power or interrupting another action', (t) => {
  const { controller } = setup(t);
  const initial = controller.jobs.length;
  assert.throws(() => controller.submit({ action: 'play', query: 'play Example music' }), /Echo/);
  assert.equal(controller.jobs.length, initial);
});
test('movie and TV search interleaves identical matches before ranking by available context', async () => {
  const name = 'Severance';
  let popularity = 1.8;
  const get = async (url) => {
    if (url.includes('/catalog/'))
      return {
        metas: url.includes('/series/')
          ? [{ name, id: 'tt765', year: 2022 }]
          : Array.from({ length: 10 }, (_, i) => ({ name, id: 'tt' + i, year: 1980 + i })),
      };
    const id = url.split('/').at(-1).split('.')[0];
    return { meta: { id, popularity: id === 'tt765' ? popularity : 0.4 } };
  };
  assert.equal((await resolveTitle(name, get)).id, 'tt765');
  popularity = 0.5;
  await assert.rejects(resolveTitle(name, get), NeedsChoice);
  assert.equal((await resolveTitle('movie Severance 1981', get)).id, 'tt1');
  assert.equal(
    (await resolveTitle(name, get, { recentTitles: [{ ...series, name, id: 'tt765' }] })).id,
    'tt765',
  );
});
