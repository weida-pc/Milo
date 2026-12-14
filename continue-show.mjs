import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { normalized, titleKey, parseRequest, foldLatin } from './catalog.mjs';
import { Device } from './device.mjs';

const file = fileURLToPath(new URL('./android/show-position.dex', import.meta.url));
function remotePath() {
  return (
    '/data/local/tmp/milo-show-' +
    createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16) +
    '.dex'
  );
}
function libraryFile(c, id, kind) {
  if (!/^tt\d+$/.test(id)) throw Error('Invalid catalog title.');
  return path.join(c.stateDir, id + '-' + kind + '.json');
}
function load(c, id, kind) {
  try {
    return JSON.parse(fs.readFileSync(libraryFile(c, id, kind), 'utf8'));
  } catch {
    return null;
  }
}
function store(c, id, kind, data) {
  const dest = libraryFile(c, id, kind);
  fs.writeFileSync(dest + '.new', JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(dest + '.new', dest);
}
export function cacheEpisodes(config, meta, videos) {
  if (meta.type !== 'series') return;
  const entries = videos
    .filter((v) => v.id === meta.id + ':' + v.season + ':' + v.episode)
    .map((v) => [v.season, v.episode, v.title || v.name || '']);
  if (entries.length) store(config, meta.id, 'episodes', entries);
}
function catalog(config, meta) {
  if (meta.type === 'movie') return [{ ...meta, videoId: meta.id }];
  const entries = load(config, meta.id, 'episodes') || [];
  if (!entries.length) return [meta];
  return entries.map(([season, episode, videoName]) => ({
    ...meta,
    season,
    episode,
    videoName,
    videoId: [meta.id, season, episode].join(':'),
  }));
}
const successful = (j) => j.title?.id && ['playing', 'playing_with_warning'].includes(j.status);
export function enrichRecent(config, titles) {
  return titles.map((item) => {
    if (item.type !== 'series') return item;
    const saved = load(config, item.id, 'position');
    if (!saved || saved.at < item.watchedAt) return item;
    const current = catalog(config, item).find((x) => x.videoId === saved.videoId);
    return current
      ? {
          ...item,
          videoId: current.videoId,
          episode: current.episode,
          season: current.season,
          videoName: current.videoName,
        }
      : item;
  });
}
export function sampleShow(raw, list) {
  if (![2, 3].includes(raw?.state) || !(raw.duration > 0) || !(raw.position >= 0)) return null;
  const matches = list.filter(
    (v) =>
      titleKey(v.name) === titleKey(raw.title ?? '') &&
      (v.type === 'movie'
        ? !raw.episode || String(raw.episode) === String(v.year)
        : raw.episode && v.videoName && normalized(v.videoName) === normalized(raw.episode)),
  );
  if (matches.length !== 1) return null;
  const title = matches[0];
  return {
    videoId: title.videoId,
    position: Math.min(raw.position, raw.duration),
    duration: raw.duration,
    state: raw.state,
    at: Date.now(),
    label: raw.title || title.name,
    episodeLabel: raw.episode || '',
  };
}
export function selectShow(live, saved, jobs, list, requested = list[0]) {
  const last = jobs.findLast((j) => successful(j) && j.title.id === requested.id);
  const current =
    live ||
    (saved && (!last || saved.at >= Date.parse(last.createdAt) || last.title.videoId === saved.videoId)
      ? saved
      : null);
  const id = current?.videoId || last?.title.videoId || requested.videoId;
  const i = list.findIndex((e) => e.videoId === id);
  if (i < 0) return { title: requested, next: false, active: false, position: 0 };
  const credits = current?.duration > 0 && current.position >= 0.97 * current.duration;
  const next = Boolean(credits && list[i + 1]);
  return {
    title: { ...list[i + Number(next)] },
    next,
    active: !!live && !next,
    position: credits ? 0 : current?.position || 0,
  };
}
export async function readShow(device, list) {
  const remote = (device.miloPositionPath ||= device.positionReady ? 'ShowPosition' : remotePath());
  if (!device.positionReady) {
    try {
      await device.adb('shell', 'test', '-s', remote);
    } catch {
      await device.adb('push', file, remote);
    }
    device.positionReady = true;
  }
  const output = await device.adb('shell', 'CLASSPATH=' + remote + ' app_process /system/bin ShowPosition');
  return sampleShow(JSON.parse(output.trim()), list);
}
export async function observeShow(config, device, list) {
  const measured = await readShow(device, list);
  if (measured) {
    store(config, measured.videoId.split(':')[0], 'position', measured);
  }
  return measured;
}
export async function planShow(config, device, jobs, requested) {
  const list = catalog(config, requested);
  const saved = load(config, requested.id, 'position');
  const live = await observeShow(config, device, list).catch(() => null);
  const plan = selectShow(live, saved, jobs, list, requested);
  if (requested.subtitlePreference) plan.title.subtitlePreference = requested.subtitlePreference;
  return plan;
}
export async function planPlayback(controller, device, command) {
  const { jobs, config } = controller;
  if (command.selected)
    return {
      title: await controller.video(command.selected, undefined, (m, v) => cacheEpisodes(config, m, v)),
    };
  const q = parseRequest(command.query);
  const recent = controller.recentTitles().map((m) => ({
    ...m,
    watchedAt: Date.parse(jobs.findLast((j) => successful(j) && j.title.id === m.id)?.createdAt),
  }));
  const recentTitles = enrichRecent(config, recent).map(({ watchedAt, ...m }) => m);
  const match = await controller.resolve(command.query, undefined, { recentTitles });
  const history = recentTitles.find((m) => m.id === match.id);
  if (history && match.type === 'series' && q.episode === undefined) {
    const list = catalog(config, history);
    const fresh =
      list.length > 1 &&
      Date.now() - fs.statSync(libraryFile(config, history.id, 'episodes')).mtimeMs < 12 * 3600000;
    if (fresh) {
      const plan = await planShow(config, device, jobs, {
        ...history,
        subtitlePreference: match.subtitlePreference,
      });
      if (q.reference === 'next') {
        if (plan.next) return plan;
        const i = list.findIndex((v) => v.videoId === plan.title.videoId);
        if (i >= 0 && list[i + 1])
          return {
            title: {
              ...list[i + 1],
              subtitlePreference: match.subtitlePreference || list[i + 1].subtitlePreference,
            },
            active: false,
            next: true,
            position: 0,
          };
        throw Error('There is no later released episode in the catalog.');
      }
      if (q.subtitlePreference) plan.active = false;
      return plan;
    }
  }
  const title = await controller.video(match, undefined, (m, v) => cacheEpisodes(config, m, v));
  if (q.episode !== undefined || q.reference === 'next' || !history) return { title };
  const plan = await planShow(config, device, jobs, title);
  if (q.subtitlePreference) plan.active = false;
  return plan;
}
export function monitorShow(config) {
  const device = new Device(config);
  const update = async () => {
    let active = false;
    try {
      const s = await device.session();
      if ([2, 3].includes(s.state) && s.metadata) {
        const history = JSON.parse(fs.readFileSync(path.join(config.stateDir, 'jobs.json'), 'utf8'));
        const known = history
          .filter(successful)
          .reverse()
          .map((j) => j.title);
        const meta = foldLatin(s.metadata);
        const title = known.find((m) => meta.includes('description=' + foldLatin(m.name) + ','));
        if (title) active = !!(await observeShow(config, device, catalog(config, title)));
      }
    } catch {}
    setTimeout(update, active ? 30000 : 60000).unref();
  };
  void update();
}
export async function keepPlayer(plan, device, check) {
  let state = await readShow(device, [plan.title]);
  if (!state || state.videoId !== plan.title.videoId) return false;
  let focused = await device.adb('shell', 'dumpsys', 'activity', 'activities');
  check();
  const foreground = /mResumedActivity:[^\n]*com\.stremio\.one\//;
  if (
    /mResumedActivity:[^\n]*android\.service\.dreams\.DreamActivity/.test(focused) &&
    /mLastPausedActivity:[^\n]*com\.stremio\.one\//.test(focused)
  ) {
    // Dismiss the Android screensaver without opening a second player.
    await device.key(224);
    for (let i = 0; i < 5; i++) {
      check();
      focused = await device.adb('shell', 'dumpsys', 'activity', 'activities');
      if (foreground.test(focused)) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    state = await readShow(device, [plan.title]);
    if (!state || state.videoId !== plan.title.videoId) return false;
  }
  check();
  if (!foreground.test(focused)) return false;
  if (state.state === 2) await device.key(126);
  const verified = await device.waitDirectPlaying(plan.title, 10);
  check();
  return verified;
}
export async function restoreBookmark(plan, config, device, check) {
  if (!plan || plan.next || !Number.isSafeInteger(plan.position) || plan.position <= 15000) return;
  const actual = await readShow(device, [plan.title]);
  check();
  if (
    actual?.videoId !== plan.title.videoId ||
    actual.state !== 3 ||
    actual.position >= 30000 ||
    plan.position <= actual.position + 15000 ||
    plan.position >= actual.duration * 0.97
  )
    return;
  const encoded =
    Buffer.from(actual.label, 'utf8').toString('base64url') +
    ' ' +
    (Buffer.from(actual.episodeLabel, 'utf8').toString('base64url') || '-');
  await device.adb(
    'shell',
    'CLASSPATH=' +
      device.miloPositionPath +
      ' app_process /system/bin ShowPosition restore ' +
      encoded +
      ' ' +
      plan.position,
  );
  for (let i = 0; i < 5; i++) {
    check();
    const s = await observeShow(config, device, [plan.title]);
    if (s?.videoId === plan.title.videoId && s.position >= plan.position - 5000) return true;
    if (s && s.videoId !== plan.title.videoId) break;
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  return false;
}
