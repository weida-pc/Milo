import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseRequest, resolveTitle, videoFor } from '../catalog.mjs';
import { createSubtitleAddon, normalizeSrt } from '../subtitle-addon.mjs';

test('subtitle formatting preserves multi-line track order', () => {
  const result = normalizeSrt('3\n00:00:01,000 --> 00:00:03,000\nHello<br>Hola\n');
  assert.equal(result, '1\n00:00:01,000 --> 00:00:03,000\nHello\nHola\n');
});
test('spoken episode requests preserve title and exact episode', () => {
  const cases = [
    ['show Friends 1994 season two episode three', 'Friends', 2, 3, '1994'],
    ['play show Friends season twenty one episode one hundred and two', 'Friends', 21, 102],
  ];
  for (const [text, title, season, episode, year] of cases) {
    const q = parseRequest(text);
    assert.equal(q.title, title);
    assert.equal(q.season, season);
    assert.equal(q.episode, episode);
    assert.equal(q.type, 'series');
    assert.equal(q.year, year);
  }
  assert.throws(() => parseRequest('Friends season zero episode three'), /out of range/);
  assert.equal(parseRequest('movie Star Wars Episode One').title, 'Star Wars Episode One');
});

test('a subtitle preference in the request survives title resolution and episode selection', async () => {
  const q = parseRequest('I want to watch show Friends 1994 season two episode three with French subtitles');
  assert.equal(q.subtitlePreference, 'french');
  assert.equal(q.title, 'Friends');
  const get = async (url) =>
    url.includes('/catalog/')
      ? { metas: [{ id: 'tt0108778', name: 'Friends', releaseInfo: '1994' }] }
      : { meta: { videos: [{ id: 'tt0108778:2:3', season: 2, episode: 3 }] } };
  const result = await videoFor(await resolveTitle(q, get), get);
  assert.equal(result.videoId, 'tt0108778:2:3');
  assert.equal(result.subtitlePreference, 'french');
  assert.equal(parseRequest('Example 2021 with English subtitles').subtitlePreference, 'english');
});

test('one failed custom subtitle download leaves the working track available', async () => {
  const cfg = {
    stateDir: fs.mkdtempSync(path.join(os.tmpdir(), 'movie-subtitle-test-')),
    device: '127.0.0.1:5555',
    lanAddress: '127.0.0.1',
    subtitlePort: 0,
    subtitleTrack: 'demo',
    subtitleCode: 'spa',
    subtitleManifestUrl: 'https://captions.example.org/manifest.json',
  };
  const host = 'https://captions.example.org/tracks/';
  const server = createSubtitleAddon(cfg, {
    fetchJson: async () => ({
      subtitles: [
        { lang: 'demo', label: 'one', url: host + 'bad' },
        { lang: 'demo', label: 'two', url: host + 'good' },
      ],
    }),
    fetchSubtitle: async (url) => {
      if (url.endsWith('bad')) throw Error('upstream unavailable');
      return new Response('1\n00:00:01,000 --> 00:00:03,000\nHola\nHello there\n');
    },
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const result = await fetch(base + '/subtitles/movie/tt8000002.json').then((r) => r.json());
    assert.equal(result.subtitles.length, 1);
    const content = await fetch(base + new URL(result.subtitles[0].url).pathname).then((r) => r.text());
    assert.match(content, /Hola\nHello there/);
  } finally {
    server.close();
  }
});
