import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest, resolveTitle, titleKey, NeedsChoice } from '../catalog.mjs';

const recentTitles = [{ type: 'series', id: 'tt800', name: 'Sun Set', year: '2007', season: 1, episode: 6 }];
function catalog(movies, shows = []) {
  return async (url) => {
    if (url.includes('/meta/'))
      return { meta: [...movies, ...shows].find((x) => url.endsWith('/' + x.id + '.json')) };
    const query = decodeURIComponent(url.split('search=').at(-1).slice(0, -5));
    const items = url.includes('/series/') ? shows : movies;
    return { metas: items.filter((m) => titleKey(m.name).startsWith(titleKey(query))) };
  };
}

test('a year forces a literal title lookup even when the word is also a pronoun', async () => {
  const get = catalog([{ name: 'It', id: 'tt101', year: '2017' }]);
  for (const input of ['it 2017', 'It twenty seventeen', 'the movie It 2017']) {
    assert.equal((await resolveTitle(input, get, { recentTitles })).id, 'tt101');
  }
  assert.equal((await resolveTitle('it', get, { recentTitles })).id, 'tt800');
  assert.equal(parseRequest('that show episode four').reference, 'current');
});
test('a number at the end may belong to the title, but a mismatched year must not be ignored', async () => {
  const get = catalog([
    { name: 'Original', id: 'tt11', year: '1982' },
    { name: 'Original 2049', id: 'tt22', year: '2017' },
    { name: 'Original 2049 Again', id: 'tt33', year: '2024' },
    { name: 'Original 2022 Remastered', id: 'tt44', year: '2024' },
  ]);
  for (const q of ['Original 2049', 'Original twenty forty nine', 'Original 2049 2017'])
    assert.equal((await resolveTitle(q, get)).id, 'tt22');
  assert.equal((await resolveTitle('Original 1982', get)).id, 'tt11');
  await assert.rejects(resolveTitle('Original (2049)', get), /No confident/);
  await assert.rejects(resolveTitle('Original 2022', get), /No confident/);
  await assert.rejects(resolveTitle('Original 1989', get), /No confident/);
});
test('spoken numbers and dropped accents do not force an older edition', async () => {
  assert.equal(titleKey('Three Body Problem'), titleKey('3 Body Problem'));
  assert.equal(titleKey('Amélie'), titleKey('Amelie'));
  assert.notEqual(titleKey('Seven'), titleKey('7'));
  const get = catalog(
    [],
    [
      { name: 'Shogun', id: 'tt111', year: '1980', popularity: 0.1 },
      { name: 'Shōgun', id: 'tt222', year: '2024', popularity: 1.5 },
    ],
  );
  assert.equal((await resolveTitle('the show Shogun', get)).id, 'tt222');
  assert.equal((await resolveTitle('the show Shogun 1980', get)).id, 'tt111');
});
test('an episode that exists only in one edition beats relative popularity', async () => {
  const shows = [
    { name: 'An Example', id: 'tt123', year: '1990', popularity: 10, videos: [{ season: 1, episode: 1 }] },
    {
      name: 'An Example',
      id: 'tt456',
      year: '2015',
      popularity: 0.1,
      videos: [
        { season: 1, episode: 1 },
        { season: 3, episode: 5 },
      ],
    },
  ];
  const get = catalog([], shows);
  assert.equal((await resolveTitle('An Example season 3 episode five', get)).id, 'tt456');
  await assert.rejects(resolveTitle('An Example season 99 episode one', get), /not available/);
  shows[0].popularity = 0.1;
  await assert.rejects(resolveTitle('An Example season one episode one', get), NeedsChoice);
});
