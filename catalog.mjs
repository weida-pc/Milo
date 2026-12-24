export class NeedsChoice extends Error {
  constructor(choices) {
    super('More than one title matches. Include the year or choose a result.');
    this.choices = choices;
  }
}
// Alexa usually omits accents. Strip Latin diacritics only, preserving non-Latin scripts.
export const foldLatin = (s) =>
  String(s)
    .normalize('NFKD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .toLowerCase();
export const normalized = (s) =>
  foldLatin(s)
    .replace(/^the\s+/u, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
// Compare number words and digits in multiword titles without conflating a
// standalone title like "Seven" with a film named "7".
export function titleKey(s) {
  const text = foldLatin(s);
  if (!/\s/.test(text)) return normalized(text);
  return normalized(
    text.replace(
      /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/g,
      (n) => String(episodeNumber(n)),
    ),
  );
}
export function audioRequest(text) {
  const q = String(text || '')
    .toLowerCase()
    .replace(/^(?:play|watch|find|put on)\s+/, '')
    .replace(/[.!?,]+$/, '')
    .trim();
  const explicitVideo = /^(?:(?:the|a)\s+)?(?:movie|film|show|tv show|television show|tv series|series)\s+/;
  if (
    explicitVideo.test(q) &&
    !/\b(?:soundtrack|theme song|playlist|music from|music by|music$)\b/.test(
      q.replace(/sound of music$/, 'film'),
    )
  )
    return false;
  if (
    [
      'the sound of music',
      'music and lyrics',
      'the last song',
      'a song is born',
      'the music man',
      'the music of silence',
      'song of the sea',
    ].includes(q)
  )
    return false;
  return (
    /\b(?:music|songs?|albums?|playlist[s]?|sound\s?tracks?|radio|podcasts?|audiobooks?|spotify|pandora|iheart(?:radio)?|audible|apple music|amazon music|music station|siriusxm|tunein|white noise|brown noise)\b/.test(
      q,
    ) ||
    /^(?:some |more |my )?(?:jazz|rock|hip hop|hip-hop|country|pop|rap|lofi|lo-fi|classical|blues|r&b)(?: please)?$/.test(
      q,
    )
  );
}
function titleDistance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) rows[i][0] = i;
  for (let j = 0; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  return rows[a.length][b.length];
}
function similarTitle(name, query) {
  const a = titleKey(name),
    b = titleKey(query);
  if (a === b) return 100;
  if (Math.min(a.length, b.length) < 5) return 0;
  const distance = titleDistance(a, b),
    length = Math.max(a.length, b.length);
  return distance <= Math.min(3, Math.floor(length * 0.25)) ? 92 - distance * 4 : 0;
}
const units = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const teens = [
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function episodeNumber(value) {
  const text = String(value)
    .trim()
    .toLowerCase()
    .replace(/[,.]+$/, '')
    .replace(/-/g, ' ')
    .replace(/\s+and\s+/g, ' ');
  if (/^\d+$/.test(text)) return Number(text);
  const under100 = (part) => {
    if (units.includes(part)) return units.indexOf(part);
    if (teens.includes(part)) return 10 + teens.indexOf(part);
    const p = part.split(' '),
      t = tens.indexOf(p[0]);
    return t >= 2 && (p.length === 1 || (p.length === 2 && units.indexOf(p[1]) > 0))
      ? t * 10 + (p[1] ? units.indexOf(p[1]) : 0)
      : null;
  };
  const direct = under100(text);
  if (direct !== null) return direct;
  const hundreds = /^(one|two|three|four|five|six|seven|eight|nine) hundred(?: (.+))?$/.exec(text);
  if (hundreds) {
    const rest = hundreds[2] ? under100(hundreds[2]) : 0;
    return rest === null ? null : units.indexOf(hundreds[1]) * 100 + rest;
  }
  return null;
}

// SearchQuery can return the year as spoken words. Keep a standalone numeric movie title intact.
function releaseYearSuffix(text) {
  const numeric = /^(.*\S)\s*[(]((?:19|20)\d{2})[)]$|^(.*\S)\s+((?:19|20)\d{2})$/u.exec(text);
  if (numeric) return { title: numeric[1] || numeric[3], year: numeric[2] || numeric[4] };
  const spoken = /^(.+?)\s+(nineteen|twenty|two thousand)(?:[ -]+(.+))?$/i.exec(text);
  if (!spoken) return { title: text };
  const century = spoken[2].toLowerCase(),
    suffix = (spoken[3] || '').toLowerCase().replace(/-/g, ' ').replace(/^and /, '');
  const words = suffix.split(/\s+/);
  let value;
  if (!suffix && century === 'two thousand') value = 0;
  else if (words.length === 1 && teens.includes(suffix)) value = 10 + teens.indexOf(suffix);
  else if (words.length === 1 && units.includes(suffix) && century === 'two thousand')
    value = units.indexOf(suffix);
  else if (words.length === 2 && ['oh', 'zero'].includes(words[0]) && units.includes(words[1]))
    value = units.indexOf(words[1]);
  else if (
    tens.indexOf(words[0]) >= 2 &&
    (words.length === 1 || (words.length === 2 && units.indexOf(words[1]) > 0))
  ) {
    value = tens.indexOf(words[0]) * 10 + (words.length === 2 ? units.indexOf(words[1]) : 0);
  }
  if (value === undefined) return { title: text };
  return { title: spoken[1], year: String((century === 'nineteen' ? 1900 : 2000) + value) };
}
export function parseRequest(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 240)
    throw new Error('Please give a title of 1 to 240 characters.');
  let title = input
    .trim()
    .replace(
      /^(?:please\s+)?(?:alexa[, ]+)?(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:(?:i (?:(?:want|would like) to|wanna) (?:watch|see)|i['’]d like to (?:watch|see)|play|watch|find|search for|put on)\s+)/i,
      '',
    )
    .replace(/,?\s+please[.!?]?$/i, '')
    .replace(/[!?.]+$/u, '');
  let subtitlePreference;
  title = title.replace(/,?\s+(?:with|using|and)\s+([a-z][a-z -]{0,39}?)\s+subtitles$/i, (_, language) => {
    subtitlePreference = language.trim().toLowerCase();
    return '';
  });
  let type;
  title = title.replace(/^(?:the\s+)?(?:(?:tv|television)\s+)?(movie|film|show|series)\s+/i, (_, x) => {
    type = /movie|film/i.test(x) ? 'movie' : 'series';
    return '';
  });
  let season, episode, seasonSpecified, reference;
  if (type !== 'movie') {
    const next = /^(?:the\s+)?next (?:episode|one)(?: (?:of|for) (.+))?$/i.exec(title);
    if (next) {
      reference = 'next';
      type = 'series';
      title = next[1] || '';
    }
    // "Episode three of …" and "… episode three" share number, year and range checks.
    const readEpisode = (match, s, e, show) => {
      const sn = s ? episodeNumber(s) : 1,
        en = episodeNumber(e);
      if (sn === null || en === null) return match;
      type = 'series';
      season = sn;
      episode = en;
      seasonSpecified = Boolean(s);
      return show;
    };
    title = title.replace(
      /^(?:season\s+(.+?)[\s,]+)?episode\s+(.+?)\s+(?:of|from)\s+(.+)$/i,
      readEpisode,
    );
    if (episode === undefined)
      title = title.replace(/(?:^|[\s,]+)(?:season\s+(.+?)[\s,]+)?episode\s+(.+)$/i, (match, s, e) =>
        readEpisode(match, s, e, ''),
      );
  }
  const release = releaseYearSuffix(title.trim().replace(/,+$/, ''));
  title = release.title.trim();
  const year = release.year;
  if (!year && type !== 'movie' && /^(?:it|that|this)(?: (?:show|series|one))?$/i.test(title)) {
    title = '';
    reference = 'current';
  }
  if (!title && episode !== undefined) reference = reference || 'current';
  if (!title && !reference) throw new Error('A title is required.');
  if (
    season !== undefined &&
    (!Number.isInteger(season) ||
      !Number.isInteger(episode) ||
      season < 1 ||
      episode < 1 ||
      season > 200 ||
      episode > 2000)
  )
    throw new Error('Episode number is out of range.');
  return {
    title,
    type,
    year,
    season,
    episode,
    ...(seasonSpecified !== undefined && { seasonSpecified }),
    ...(reference && { reference }),
    ...(subtitlePreference && { subtitlePreference }),
  };
}
export async function fetchJson(url, timeout = 9000) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: { 'User-Agent': 'Milo-TV/0.1' },
  });
  if (!response.ok) throw new Error(`Catalog returned HTTP ${response.status}`);
  return response.json();
}
export async function searchTitles(request, get = fetchJson) {
  const q = typeof request === 'string' ? parseRequest(request) : request;
  const types = q.type ? [q.type] : ['movie', 'series'];
  const query = q.title.replace(/\bpart\s+([1-9])\b/gi, (_, n) => 'part ' + units[Number(n)]);
  const replies = await Promise.allSettled(
    types.map(async (type) => ({
      type,
      data: await get(
        `https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(query)}.json`,
      ),
    })),
  );
  if (replies.every((r) => r.status === 'rejected'))
    throw new Error('Title catalog is unavailable. Please try again.');
  const results = [];
  const ranks = new Map();
  for (const r of replies)
    if (r.status === 'fulfilled') {
      for (const [rank, m] of (r.value.data.metas || []).entries()) {
        if (!/^tt\d+$/.test(m.id)) continue;
        const year = String(m.releaseInfo || m.year || '').slice(0, 4);
        if (q.year && year !== q.year) continue;
        const exact = titleKey(m.name) === titleKey(q.title);
        const score = exact
          ? 100
          : Math.max(
              similarTitle(m.name, q.title) - Math.min(rank, 3),
              normalized(m.name).startsWith(normalized(q.title)) ? 75 - rank : 30 - rank,
            );
        if (!ranks.has(m.id)) ranks.set(m.id, rank);
        results.push({
          id: m.id,
          type: r.value.type,
          name: m.name,
          year,
          score,
          season: q.season,
          episode: q.episode,
          ...(q.subtitlePreference && { subtitlePreference: q.subtitlePreference }),
        });
      }
    }
  return results
    .sort((a, b) => b.score - a.score || ranks.get(a.id) - ranks.get(b.id))
    .filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i)
    .slice(0, 8);
}
function applyContext(meta, q) {
  const { reference: previousReference, videoId: previousVideoId, ...title } = meta;
  return {
    ...title,
    score: titleKey(meta.name) === titleKey(q.title) ? 110 : 92,
    season: q.seasonSpecified === false ? meta.season || q.season : (q.season ?? meta.season),
    episode: q.episode ?? meta.episode,
    ...(q.subtitlePreference && { subtitlePreference: q.subtitlePreference }),
    ...(q.reference && { reference: q.reference }),
    matchedBy: 'recently-played-title',
  };
}
export async function resolveTitle(input, get = fetchJson, { recentTitles = [] } = {}) {
  const q = typeof input === 'string' ? parseRequest(input) : input;
  const shorthand =
    /^(?:(?:my|the) (?:last |current |recent )?|last )(?:tv )?(show|series|movie|film)$/i.exec(q.title);
  if (shorthand && !q.year) {
    const type = /film|movie/i.test(shorthand[1]) ? 'movie' : 'series';
    const recent = recentTitles.find((m) => m.type === type);
    if (!recent)
      throw Error('I need a title the first time. Which ' + (type === 'movie' ? 'movie' : 'show') + '?');
    return applyContext(recent, q);
  }
  if (q.reference && !q.title) {
    const current = recentTitles.find((m) => m.type === 'series');
    if (!current || current.type !== 'series')
      throw new Error('Which show should I use? Say its name with the episode.');
    return applyContext(current, q);
  }
  const context = recentTitles
    .filter(
      (m) =>
        (!q.type || q.type === m.type) &&
        (!q.year || q.year === m.year) &&
        similarTitle(m.name, q.title) >= 80,
    )
    .map((m) => applyContext(m, q));
  const exact = context.filter((m) => m.score === 110);
  if (exact.length === 1) return exact[0];
  let searched;
  try {
    searched = await searchTitles(q, get);
  } catch (error) {
    if (!context.length) throw error;
    searched = [];
  }
  // A bare four-digit ending may be part of the title. If the requested
  // release does not match, accept only a literal full-title match. Never
  // silently drop a requested year or reinterpret an explicit "(year)".
  if (
    q.year &&
    !searched.some((m) => m.score === 100) &&
    typeof input === 'string' &&
    !/[(]\d{4}[)]/.test(input)
  ) {
    const full = { ...q, title: q.title + ' ' + q.year, year: undefined };
    const literal = (await searchTitles(full, get)).filter(
      (m) => normalized(m.name) === normalized(full.title),
    );
    if (literal.length) searched = literal;
  }
  const results = [...context, ...searched]
    .sort((a, b) => b.score - a.score)
    .filter((x, i, a) => a.findIndex((y) => y.id === x.id && y.type === x.type) === i);
  if (!results.length || results[0].score < 60)
    throw new Error('No confident title match. Try the full title and release year.');
  if (results[1] && results[0].score - results[1].score < 8) {
    const choices = results.filter((x) => results[0].score - x.score < 8).slice(0, 4);
    if (!q.reference && choices.every((x) => x.score === 100)) {
      const ranked = await Promise.all(
        choices.map(async (title) => {
          try {
            const data = await get(
              'https://v3-cinemeta.strem.io/meta/' + title.type + '/' + title.id + '.json',
              2300,
            );
            if (!data.meta) return { title, popularity: 0 };
            if (data.meta.id !== title.id) return null;
            if (data.meta.director) title.director = [].concat(data.meta.director).join(', ');
            const videos = data.meta.videos;
            const episodeMatch =
              q.episode && title.type === 'series' && Array.isArray(videos) && videos.length
                ? videos.some(
                    (v) =>
                      v.season === (title.season || 1) &&
                      v.episode === q.episode &&
                      (!v.released || Date.parse(v.released) <= Date.now()),
                  )
                : undefined;
            return { title, popularity: Number(data.meta.popularity) || 0, episodeMatch };
          } catch {
            return null;
          }
        }),
      );
      if (ranked.every(Boolean)) {
        if (q.episode && ranked.every((x) => x.episodeMatch !== undefined)) {
          const possible = ranked.filter((x) => x.episodeMatch);
          if (!possible.length) throw Error('That episode is not available in the catalog.');
          if (possible.length === 1) return { ...possible[0].title, matchedBy: 'episode-availability' };
          ranked.splice(0, ranked.length, ...possible);
        }
        ranked.sort((a, b) => b.popularity - a.popularity);
        if (ranked[0].popularity >= 0.5 && ranked[0].popularity >= ranked[1].popularity * 3)
          return { ...ranked[0].title, matchedBy: 'catalog-popularity' };
        throw new NeedsChoice(ranked.map((x) => x.title));
      }
    }
    if (new Set(choices.map((x) => x.name + x.year)).size < choices.length)
      await Promise.all(
        choices.map(async (x) => {
          try {
            const data = await get(`https://v3-cinemeta.strem.io/meta/${x.type}/${x.id}.json`);
            x.director = [].concat(data.meta?.director || []).join(', ');
          } catch {}
        }),
      );
    throw new NeedsChoice(choices);
  }
  if (q.reference === 'next' && !context.some((m) => m.id === results[0].id))
    throw new Error('Which episode are you on? Say the season and episode number.');
  return results[0];
}
export async function videoFor(meta, get = fetchJson, onEpisodes) {
  if (meta.type === 'movie') return { ...meta, videoId: meta.id };
  const data = await get(`https://v3-cinemeta.strem.io/meta/series/${meta.id}.json`);
  const videos = (data.meta?.videos || [])
    .filter((v) => v.season > 0 && v.episode > 0 && (!v.released || Date.parse(v.released) <= Date.now()))
    .sort((a, b) => a.season - b.season || a.episode - b.episode);
  const currentIndex =
    meta.reference === 'next'
      ? videos.findIndex((v) => v.season === (meta.season || 1) && v.episode === meta.episode)
      : -1;
  const video =
    meta.reference === 'next'
      ? currentIndex >= 0
        ? videos[currentIndex + 1]
        : null
      : meta.episode
        ? videos.find((v) => v.season === (meta.season || 1) && v.episode === meta.episode)
        : videos[0];
  if (!video) throw new Error('That episode is not available in the catalog.');
  onEpisodes?.(meta, videos);
  const { reference, ...resolved } = meta;
  return {
    ...resolved,
    season: video.season,
    episode: video.episode,
    videoId: video.id,
    videoName: video.title || video.name,
  };
}
