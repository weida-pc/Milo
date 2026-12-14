import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { sampleManifest } from './config.mjs';
import { rankSource, delay } from './device.mjs';

const component = (s) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
export const releaseKey = (text) =>
  String(text || '')
    .replace(/^Torrentio\n[^\n]*\n/, '')
    .split('\n')[0]
    .trim();
function httpsStream(source) {
  try {
    const u = new URL(source.url);
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !source.behaviorHints?.proxyHeaders &&
      u.href.length <= 3200
    );
  } catch {
    return false;
  }
}
export function playerLink(meta, source, manifest, subtitles = []) {
  if (
    !['movie', 'series'].includes(meta.type) ||
    !/^tt\d+$/.test(meta.id) ||
    (meta.type === 'movie'
      ? meta.videoId !== meta.id
      : !new RegExp('^' + meta.id + ':\\d+:\\d+$').test(meta.videoId))
  )
    throw Error('Invalid media identifier');
  const addon = new URL(manifest);
  if (
    (addon.protocol !== 'https:' && addon.href !== sampleManifest) ||
    !addon.pathname.endsWith('/manifest.json')
  )
    throw Error('Invalid stream addon');
  const direct = httpsStream(source);
  if (
    !direct &&
    (!/^[a-f0-9]{40}$/i.test(source.infoHash) || !Number.isInteger(source.fileIdx) || source.fileIdx < 0)
  )
    throw Error('Invalid stream');
  const stream = {
    ...(direct ? { url: source.url } : { infoHash: source.infoHash, fileIdx: source.fileIdx }),
    name: source.name,
    description: source.title || source.description,
    behaviorHints: source.behaviorHints || {},
    subtitles,
  };
  if (!direct && Array.isArray(source.sources)) stream.sources = source.sources;
  // Stremio core Stream::encode: zlib-compressed JSON, standard Base64, URI component.
  const encoded = deflateSync(Buffer.from(JSON.stringify(stream))).toString('base64');
  return (
    'stremio:///player/' +
    [encoded, manifest, 'https://v3-cinemeta.strem.io/manifest.json', meta.type, meta.id, meta.videoId]
      .map(component)
      .join('/')
  );
}

export function orderStreams(streams, jobs, meta, now = Date.now()) {
  const successful = jobs.filter(
    (j) => j.status === 'playing' && !j.subtitles?.warning && j.title?.id === meta.id && j.source,
  );
  const preferred = new Set(successful.map((j) => releaseKey(j.source)));
  const exact = new Set(
    successful.filter((j) => j.title.videoId === meta.videoId).map((j) => releaseKey(j.source)),
  );
  const failed = new Set();
  for (const job of jobs.filter(
    (j) => j.title?.id === meta.id && now - Date.parse(j.createdAt) < 30 * 60 * 1000,
  )) {
    let source;
    for (const e of job.events || []) {
      if (e.event === 'trying_source') source = e.source;
      if (e.event === 'source_failed' && source) failed.add(releaseKey(source));
      if (e.event === 'video_advancing' && source) failed.delete(releaseKey(source));
    }
  }
  return streams
    .filter(
      (s) =>
        httpsStream(s) ||
        (/^[a-f0-9]{40}$/i.test(s.infoHash) && Number.isInteger(s.fileIdx) && s.fileIdx >= 0),
    )
    .map((s) => ({
      ...s,
      text: s.title || s.description || s.name || 'Stream',
      score: httpsStream(s) ? 100 : rankSource([s.name, s.title || s.description].join('\n')),
    }))
    .filter((s) => Number.isFinite(s.score))
    .sort(
      (a, b) =>
        (exact.has(releaseKey(b.text)) ? 20000 : 0) +
        (preferred.has(releaseKey(b.text)) ? 10000 : 0) -
        (failed.has(releaseKey(b.text)) ? 50000 : 0) +
        b.score -
        ((exact.has(releaseKey(a.text)) ? 20000 : 0) +
          (preferred.has(releaseKey(a.text)) ? 10000 : 0) -
          (failed.has(releaseKey(a.text)) ? 50000 : 0) +
          a.score),
    );
}

export class DirectPlayback {
  constructor(
    config,
    {
      get = async (url) => {
        const r = await fetch(url, {
          signal: AbortSignal.timeout(url.startsWith('http://127.0.0.1:') ? 35000 : 12000),
        });
        if (!r.ok) throw Error(`Stream service returned HTTP ${r.status}`);
        return r.json();
      },
    } = {},
  ) {
    this.config = config;
    this.get = get;
    this.cache = new Map();
  }
  async sources(meta, jobs) {
    if (this.config.streamManifestUrl === sampleManifest && meta.videoId !== 'tt0017925')
      throw Error(
        'Milo is in demo mode. Ask for The General, nineteen twenty six, or add your own stream provider.',
      );
    const key = meta.videoId,
      entry = this.cache.get(key);
    let streams = entry && Date.now() - entry.at < 120000 ? entry.streams : null;
    if (!streams) {
      const url =
        this.config.streamManifestUrl.replace(/\/manifest\.json$/, '') +
        `/stream/${meta.type}/${component(meta.videoId)}.json`;
      streams = (await this.get(url)).streams || [];
      if (this.cache.size >= 20) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(key, { at: Date.now(), streams });
    }
    return orderStreams(streams, jobs, meta);
  }
  async subtitles(meta) {
    const dir = path.join(this.config.stateDir, 'subtitles');
    const cached = [];
    if (fs.existsSync(dir))
      for (const file of fs.readdirSync(dir).filter((n) => /^[a-f0-9]{64}\.json$/.test(n)))
        try {
          const entry = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
          if (entry.videoId === meta.videoId && entry.cues > 0 && entry.track === this.config.subtitleTrack)
            cached.push({ file, entry });
        } catch {}
    if (cached.length) {
      const key = cached[0].file.slice(0, -5);
      return [
        {
          id: 'milo-' + key,
          lang: this.config.subtitleCode,
          url: `http://127.0.0.1:${this.config.subtitlePort}/files/${key}.srt`,
        },
      ];
    }
    const data = await this.get(
      `http://127.0.0.1:${this.config.subtitlePort}/subtitles/${meta.type}/${component(meta.videoId)}.json`,
    );
    return (data.subtitles || [])
      .filter((s) =>
        new RegExp(`^http://127\\.0\\.0\\.1:${this.config.subtitlePort}/files/[a-f0-9]{64}\\.srt$`).test(
          s.url,
        ),
      )
      .slice(0, 1);
  }
  async play(job, device, jobs, log, check) {
    job.controlMethod = 'native-player-link';
    const preference = job.title.subtitlePreference || this.config.subtitlePreference || 'player';
    const subtitlePreparation =
      preference === 'custom' ? this.subtitles(job.title).catch(() => []) : Promise.resolve([]);
    const [sources, subtitles] = await Promise.all([this.sources(job.title, jobs), subtitlePreparation]);
    check();
    log('sources_found', { count: sources.length, method: 'addon-api' });
    if (!sources.length) throw Error('No suitable stream is listed.');
    let played = false;
    const attempts = sources.slice(0, this.config.maxSourceAttempts);
    for (const [attempt, source] of attempts.entries()) {
      check();
      log('trying_source', { source: source.text });
      try {
        // A fresh URL prevents Stremio's subtitle cache from hiding whether
        // this playback actually loaded the requested custom file.
        const attached = subtitles.map((s) => ({
          ...s,
          url: s.url + '?playback=' + encodeURIComponent(job.id) + '-' + attempt,
        }));
        const link = playerLink(job.title, source, this.config.streamManifestUrl, attached);
        const started = Date.now();
        const launch = await device.launchDirect(link);
        const timeout = launch?.coldStart
          ? Math.max(45, this.config.directStartupSeconds || 22)
          : this.config.directStartupSeconds || 22;
        job.playback = await device.waitDirectPlaying(job.title, timeout, (when) => {
          job.firstFrameAt = new Date(when).toISOString();
          job.firstFrameMs = when - Date.parse(job.createdAt);
          log('first_video_frame', { milliseconds: job.firstFrameMs });
        });
        job.source = source.text;
        job.sourceIdentity = httpsStream(source)
          ? { kind: 'https' }
          : {
              infoHash: source.infoHash,
              fileIdx: source.fileIdx,
              bingeGroup: source.behaviorHints?.bingeGroup,
            };
        job.audioWritesAdvanced = job.playback.audioWritesAdvanced;
        log('video_advancing', job.playback);
        if (preference === 'custom') {
          let served;
          const until = Date.now() + 1500;
          do {
            try {
              served = JSON.parse(
                fs.readFileSync(path.join(this.config.stateDir, 'last-subtitle-served.json'), 'utf8'),
              );
            } catch {}
            if (
              served?.videoId === job.title.videoId &&
              Date.parse(served.at) >= started &&
              served.cues > 0 &&
              served.track === this.config.subtitleTrack
            )
              break;
            await delay(150);
          } while (Date.now() < until);
          let verified =
            served?.videoId === job.title.videoId &&
            Date.parse(served.at) >= started &&
            served.cues > 0 &&
            served.track === this.config.subtitleTrack;
          let recovered = false;
          // Some MKVs give an embedded track priority. Keep the
          // working video and correct only its subtitle track; restarting
          // multiple torrents does not fix that player preference.
          if (!verified && subtitles.length && typeof device.subtitles === 'function') {
            log('recovering_custom_track');
            try {
              const selected = await device.subtitles('custom');
              check();
              try {
                served = JSON.parse(
                  fs.readFileSync(path.join(this.config.stateDir, 'last-subtitle-served.json'), 'utf8'),
                );
              } catch {}
              verified =
                selected.selected === 'custom' &&
                !selected.warning &&
                served?.videoId === job.title.videoId &&
                Date.parse(served.at) >= started &&
                served.cues > 0 &&
                served.track === this.config.subtitleTrack;
              recovered = verified;
            } catch (error) {
              check();
              log('subtitle_recovery_failed', { reason: error.message });
              try {
                await device.key(4);
                await device.key(126);
              } catch {}
            }
          }
          job.subtitles = verified
            ? {
                selected: 'custom',
                provider: 'Milo Subtitles',
                method: 'stream-attached',
                warning: null,
              }
            : {
                selected: 'unverified',
                warning: 'Custom subtitles were requested but their delivery was not confirmed.',
              };
          if (recovered) job.subtitles.method = 'player-track-recovery';
        } else if (preference === 'player') {
          job.subtitles = { selected: 'player', warning: null };
        } else {
          try {
            job.subtitles = await device.subtitles(preference);
          } catch {
            check();
            job.subtitles = {
              selected: 'unverified',
              warning: 'Playback started. Check the subtitle track in Stremio.',
            };
          }
        }
        log(job.subtitles.warning ? 'subtitle_warning' : 'subtitles_selected', job.subtitles);
        // A missing subtitle never warrants replacing a working stream.
        played = true;
        break;
      } catch (error) {
        check();
        log('source_failed', { reason: error.message });
      }
    }
    if (!played)
      throw Error('The available sources did not start. Please try another title or source later.');
    job.display = await device.display();
    job.status = job.audioWritesAdvanced && !job.subtitles.warning ? 'playing' : 'playing_with_warning';
    if (!job.audioWritesAdvanced) job.warning = 'Video advances, but audio output could not be confirmed.';
  }
}
