import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseRequest, resolveTitle, videoFor, NeedsChoice } from '../catalog.mjs';
import { Controller } from '../controller.mjs';
import { createSkill } from '../alexa.mjs';

const recent = {
  id: 'tt8000001',
  type: 'series',
  name: 'Sun Set',
  year: '2007',
  season: 1,
  episode: 2,
  subtitlePreference: 'spanish',
};
const options = { recentTitles: [recent] };
const get = async (url) =>
  url.includes('/meta/')
    ? {
        meta: {
          videos: [
            { id: 'tt8000001:1:2', season: 1, episode: 2 },
            { id: 'tt8000001:1:3', season: 1, episode: 3 },
            { id: 'tt8000001:1:4', season: 1, episode: 4 },
            { id: 'tt8000001:2:1', season: 2, episode: 1 },
          ],
        },
      }
    : {
        metas: decodeURIComponent(url).includes('sun set')
          ? [{ id: 'tt8000001', name: 'Sun Set', releaseInfo: '2007' }]
          : [
              { id: 'tt8000003', name: 'Sunsat of the People', releaseInfo: '1994' },
              { id: 'tt8000004', name: 'Sunsat of the Sea', releaseInfo: '2010' },
            ],
      };

test('synthetic transcription errors resolve to the recently watched show and exact episode', async () => {
  for (const [query, episode] of [
    ['sun set season 1 episode 3 with Spanish subtitles', 3],
    ['sunsat season 1 episode 4', 4],
    ['the TV show sunsat season 1 episode 4', 4],
    ['Play Sunsat Season 1, Episode 3.', 3],
    [
      'Can you put on the television series Sunsat season one episode three with Spanish subtitles please?',
      3,
    ],
  ]) {
    const resolved = await videoFor(await resolveTitle(query, get, options), get);
    assert.equal(resolved.id, recent.id, query);
    assert.equal(resolved.videoId, `tt8000001:1:${episode}`, query);
    assert.equal(resolved.subtitlePreference, 'spanish');
  }
});

test('episode-only and next-episode requests use the last successfully played series', async () => {
  for (const query of [
    'episode three',
    'season one episode three',
    'the next episode',
    'the next one',
    'that show episode three',
  ]) {
    const resolved = await videoFor(await resolveTitle(query, get, options), get);
    assert.equal(resolved.videoId, 'tt8000001:1:3', query);
  }
  const nextSeason = await videoFor(
    await resolveTitle('next episode', get, { recentTitles: [{ ...recent, episode: 4 }] }),
    get,
  );
  assert.equal(nextSeason.videoId, 'tt8000001:2:1');
  await assert.rejects(resolveTitle('episode three', get), /which show/i);
});

test('a spoken episode without season uses that show’s recent season, while an explicit season wins', async () => {
  const context = { recentTitles: [{ ...recent, season: 2, episode: 4 }] };
  assert.equal((await resolveTitle('sunsat episode three', get, context)).season, 2);
  assert.equal((await resolveTitle('sunsat season one episode three', get, context)).season, 1);
});

test('a previous next-episode command cannot advance a later explicitly requested episode', async () => {
  const next = await videoFor(await resolveTitle('next episode', get, options), get);
  assert.equal(next.reference, undefined);
  const explicit = await videoFor(
    await resolveTitle('Sunsat season one episode three', get, {
      recentTitles: [{ ...next, reference: 'next' }],
    }),
    get,
  );
  assert.equal(explicit.videoId, 'tt8000001:1:3');
});

test('viewing context survives a controller restart and excludes failed searches and unchosen suggestions', async () => {
  const config = {
    stateDir: fs.mkdtempSync(path.join(os.tmpdir(), 'movie-context-')),
    power: { mode: 'unconfigured' },
  };
  fs.writeFileSync(
    path.join(config.stateDir, 'jobs.json'),
    JSON.stringify([
      { id: 'watched', status: 'playing', title: recent },
      { id: 'failed', status: 'failed', title: { id: 'tt1', name: 'Wrong show', type: 'series' } },
      {
        id: 'choice',
        status: 'needs_choice',
        choices: [{ id: 'tt2', name: 'Another show', type: 'series' }],
      },
    ]),
  );
  let received;
  const device = {
    adb: async () => '',
    collectSources: async () => {
      throw Error('Test stops before playback');
    },
  };
  const controller = new Controller(config, {
    device,
    resolve: async (query, get, context) => {
      received = { query, context };
      return resolveTitle(query, undefined, context);
    },
    video: async (title) => title,
  });
  const job = controller.submit({ action: 'play', query: 'episode three' });
  while (job.status === 'running') await new Promise((r) => setTimeout(r, 5));
  assert.equal(received.query, 'episode three');
  assert.deepEqual(received.context.recentTitles, [recent]);
  assert.equal(job.title.id, recent.id);
  assert.equal(job.title.episode, 3);
  assert.match(job.error, /Test stops/);
});

test('Alexa acknowledges the resolved show and exact episode after correcting the transcription', async () => {
  const skill = createSkill(
    { submit: () => ({ id: 'job', status: 'running', title: { ...recent, episode: 3 } }) },
    {},
  );
  const result = await skill.invoke({
    version: '1.0',
    request: {
      type: 'IntentRequest',
      requestId: 'test',
      locale: 'en-US',
      intent: { name: 'PlayIntent', slots: { title: { value: 'sunsat season one episode three' } } },
    },
  });
  assert.match(result.response.outputSpeech.ssml, /starting Sun Set, season 1, episode 3/);
  assert.doesNotMatch(result.response.outputSpeech.ssml, /is playing|starting sunsat/);
});

test('a single request from a new Alexa session starts playback without a launch prompt or a second turn', async () => {
  const calls = [];
  const skill = createSkill(
    {
      submit: (command) => {
        calls.push(command);
        return { id: 'one-request', status: 'running', title: { ...recent, episode: 3 } };
      },
    },
    {},
  );
  const reply = await skill.invoke({
    version: '1.0',
    session: { new: true, sessionId: 'fresh' },
    request: {
      type: 'IntentRequest',
      requestId: 'one-sentence',
      locale: 'en-US',
      intent: { name: 'PlayIntent', slots: { title: { value: 'Sun Set season one episode three' } } },
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, 'play');
  assert.match(reply.response.outputSpeech.ssml, /starting Sun Set, season 1, episode 3/);
  assert.doesNotMatch(reply.response.outputSpeech.ssml, /What would|Ask Milo|status if/);
  assert.equal(reply.response.shouldEndSession, true);
  assert.equal(reply.response.reprompt, undefined);
});

test('context never overrides an explicit movie, release year or exact competing title', async () => {
  const movieGet = async () => ({ metas: [{ id: 'tt8000005', name: 'Sunsat', releaseInfo: '1981' }] });
  assert.equal((await resolveTitle('movie Sunsat 1981', movieGet, options)).id, 'tt8000005');
  await assert.rejects(
    resolveTitle('Sun Set 1994 season one episode three', async () => ({ metas: [] }), options),
    /No confident/,
  );
  const exactGet = async () => ({ metas: [{ id: 'tt999', name: 'Sunsat', releaseInfo: '2020' }] });
  assert.equal((await resolveTitle('Sunsat season one episode three', exactGet, options)).id, 'tt999');
  await assert.rejects(
    resolveTitle('unrelated mystery show season one episode three', async () => ({ metas: [] }), options),
    /No confident/,
  );
});

test('general title typos are ranked by similarity, and equally plausible matches still ask for a choice', async () => {
  assert.equal(
    (
      await resolveTitle('Breaking Bed season one episode three', async () => ({
        metas: [{ id: 'tt0903747', name: 'Breaking Bad', releaseInfo: '2008' }],
      }))
    ).id,
    'tt0903747',
  );
  await assert.rejects(
    resolveTitle('the show Sunsot episode three', async () => ({
      metas: [
        { id: 'tt1', name: 'Sunsat', year: '2000' },
        { id: 'tt2', name: 'Sunset', year: '2001' },
      ],
    })),
    NeedsChoice,
  );
  assert.equal(parseRequest('movie With Honors').title, 'With Honors');
  assert.equal(parseRequest('movie Star Wars Episode One').title, 'Star Wars Episode One');
});
