import express from 'express';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fetchJson } from './catalog.mjs';
export function normalizeSrt(srt) {
  const cues = srt
    .replace(/^\uFEFF/, '')
    .split(/\r?\n\s*\r?\n/)
    .flatMap((block) => {
      const lines = block.split(/\r?\n/),
        i = lines.findIndex((l) => l.includes(' --> '));
      if (
        i < 0 ||
        !lines
          .slice(i + 1)
          .join('')
          .trim()
      )
        return [];
      return [
        lines
          .slice(i)
          .join('\n')
          .trimEnd()
          .replace(/<br\s*\/?\s*>|\\N/gi, '\n'),
      ];
    });
  return cues.map((cue, i) => [i + 1, cue].join('\n')).join('\n\n') + '\n';
}
export function createSubtitleAddon(config, options = {}) {
  const app = express(),
    cache = new Map(),
    base = `http://${config.lanAddress}:${config.subtitlePort}`;
  const subtitleDir = path.join(config.stateDir, 'subtitles');
  fs.mkdirSync(subtitleDir, { recursive: true });
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const ip = req.socket.remoteAddress?.replace(/^::ffff:/, '');
    if (![config.device.split(':')[0], config.lanAddress, '127.0.0.1'].includes(ip))
      return res.sendStatus(403);
    res.set('Access-Control-Allow-Origin', '*');
    next();
  });
  // Serve the bundled sample locally. No repository or account URL goes in a player link.
  for (const name of ['manifest.json', 'stream/movie/tt0017925.json']) {
    app.get('/demo/' + name, (_, res) =>
      res.type('application/json').send(fs.readFileSync(new URL('./demo/' + name, import.meta.url))),
    );
  }
  app.get('/manifest.json', (_, res) =>
    res.json({
      id: 'local.milo.subtitles',
      version: '1.0.1',
      name: 'Milo Subtitles',
      description: 'Optional local subtitle adapter. Track order follows your provider.',
      resources: ['subtitles'],
      types: ['movie', 'series'],
      idPrefixes: ['tt'],
      catalogs: [],
    }),
  );
  app.get(
    /^\/subtitles\/(movie|series)\/(tt\d+(?:(?::|%3[aA])\d+(?::|%3[aA])\d+)?)(?:\/([^/]+))?\.json$/,
    async (req, res) => {
      try {
        const [type, id, extra] = [req.params[0], req.params[1], req.params[2]];
        const params = new URLSearchParams(extra || ''),
          safe = new URLSearchParams();
        for (const key of ['videoHash', 'videoSize', 'filename'])
          if (params.has(key) && params.get(key).length < 350) safe.set(key, params.get(key));
        if (!config.subtitleManifestUrl || !config.subtitleTrack) return res.json({ subtitles: [] });
        const provider = new URL(config.subtitleManifestUrl);
        const upstream =
          config.subtitleManifestUrl.slice(0, -14) +
          '/subtitles/' +
          type +
          '/' +
          id +
          (safe.size ? '/' + safe.toString() : '') +
          '.json';
        const result = await (options.fetchJson || fetchJson)(upstream, 18000);
        const tracks = (result.subtitles || [])
          .filter((s) => {
            try {
              const u = new URL(s.url);
              return (
                s.lang === config.subtitleTrack && u.origin === provider.origin && !u.username && !u.password
              );
            } catch {
              return false;
            }
          })
          .slice(0, 3);
        const downloaded = await Promise.allSettled(
          tracks.map(async (s) => {
            const key = createHash('sha256')
              .update(JSON.stringify([id, config.subtitleTrack, s.url]))
              .digest('hex');
            if (!cache.has(key)) {
              const response = await (options.fetchSubtitle || fetch)(s.url, {
                signal: AbortSignal.timeout(12000),
                redirect: 'error',
              });
              if (!response.ok) throw Error('Subtitle download unavailable');
              const raw = await response.text();
              if (raw.length > 2_000_000) throw Error('Subtitle file exceeds limit');
              const text = normalizeSrt(raw);
              if (!text.includes(' --> ')) throw Error('No subtitle cues found');
              if (cache.size >= 30) cache.delete(cache.keys().next().value);
              cache.set(key, {
                text,
                videoId: id,
                label: s.label,
                track: config.subtitleTrack,
                cues: (text.match(/ --> /g) || []).length,
              });
              fs.writeFileSync(path.join(subtitleDir, key + '.json'), JSON.stringify(cache.get(key)));
            }
            return { id: 'milo-' + key, lang: config.subtitleCode, url: base + '/files/' + key + '.srt' };
          }),
        );
        // One unavailable translation must not hide the other valid tracks.
        const subtitles = downloaded.filter((r) => r.status === 'fulfilled').map((r) => r.value);
        res.json({
          subtitles,
          ...(!subtitles.length && tracks.length ? { error: 'Subtitle downloads are unavailable.' } : {}),
        });
      } catch (error) {
        res.json({ subtitles: [], error: error.message });
      }
    },
  );
  app.get(/^\/files\/([a-f0-9]{64})\.srt$/, (req, res) => {
    const key = req.params[0];
    let entry = cache.get(key);
    if (!entry)
      try {
        entry = JSON.parse(fs.readFileSync(path.join(subtitleDir, key + '.json'), 'utf8'));
        cache.set(key, entry);
      } catch {}
    if (!entry) return res.sendStatus(404);
    fs.writeFileSync(
      path.join(config.stateDir, 'last-subtitle-served.json'),
      JSON.stringify({ at: new Date().toISOString(), ...entry, text: undefined }, null, 2),
    );
    res.set('Cache-Control', 'no-store');
    res.type('application/x-subrip').send(entry.text);
  });
  return app;
}
