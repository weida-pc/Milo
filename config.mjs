import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

export function validate(input) {
  const { skillId, streamManifestUrl, subtitlePreference = 'player', cec = true, matter = false } = input;
  if (!/^amzn1\.ask\.skill\.[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(skillId))
    throw Error('Use the Skill ID from the Alexa developer console.');
  if (typeof subtitlePreference !== 'string' || !/^[a-z][a-z -]{0,39}$/.test(subtitlePreference))
    throw Error('Use the language name shown in Stremio.');
  const custom = {};
  if (subtitlePreference === 'custom') {
    const { subtitleManifestUrl, subtitleTrack, subtitleCode } = input;
    const provider = new URL(subtitleManifestUrl);
    if (
      provider.protocol !== 'https:' ||
      provider.username ||
      provider.password ||
      provider.search ||
      provider.hash ||
      !provider.pathname.endsWith('/manifest.json') ||
      !subtitleTrack?.trim() ||
      !/^[a-z]{3}$/.test(subtitleCode || '')
    )
      throw Error('Check the subtitle manifest, track label and 3-letter language code.');
    Object.assign(custom, {
      subtitleManifestUrl: provider.href,
      subtitleTrack: subtitleTrack.trim(),
      subtitleCode,
    });
  }
  if (typeof cec !== 'boolean' || typeof matter !== 'boolean' || (matter && !cec))
    throw Error('Invalid power settings.');
  let url;
  try {
    url = new URL(streamManifestUrl);
  } catch {}
  if (
    !url ||
    (url.protocol !== 'https:' && url.href !== sampleManifest) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.endsWith('/manifest.json') ||
    url.href.length > 1800
  )
    throw Error('Enter a trusted HTTPS add-on URL ending in /manifest.json without a query or fragment.');
  return { skillId, streamManifestUrl: url.href, subtitlePreference, cec, matter, ...custom };
}

export const sampleManifest = 'http://127.0.0.1:18753/demo/manifest.json';
export function changeSource(config, streamManifestUrl) {
  const input = validate({ ...config, streamManifestUrl });
  const file = path.join(config.stateDir, '..', 'config.local.json');
  fs.writeFileSync(file + '.new', JSON.stringify(input), { mode: 0o600 });
  fs.renameSync(file + '.new', file);
  config.streamManifestUrl = input.streamManifestUrl;
}

export function loadConfig(root = fileURLToPath(new URL('./', import.meta.url))) {
  const local = path.join(root, 'config.local.json');
  const saved = JSON.parse(fs.readFileSync(local, 'utf8'));
  // Use the bundled sample and player settings when upgrading the preview.
  if (
    /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/Milo\/main\/demo\/manifest\.json$/.test(
      saved.streamManifestUrl,
    )
  )
    saved.streamManifestUrl = sampleManifest;
  if (saved.subtitlePreference === 'bilingual') saved.subtitlePreference = 'player';
  const input = validate(saved);
  const stateDir = path.join(root, 'state');
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const ownerFile = path.join(stateDir, 'owner.json');
  const owner = fs.existsSync(ownerFile) ? JSON.parse(fs.readFileSync(ownerFile, 'utf8')) : {};
  if (owner.skillId && owner.skillId !== input.skillId)
    throw Error('Skill ID differs from the paired skill.');
  const token = path.join(stateDir, 'api-token.txt');
  if (!fs.existsSync(token))
    fs.writeFileSync(token, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  return {
    ...input,
    stateDir,
    alexaUserId: owner.alexaUserId,
    apiToken: fs.readFileSync(token, 'utf8').trim(),
    adb: process.env.MILO_ADB || 'adb',
    device: '127.0.0.1:5555',
    port: 18751,
    alexaPort: 18752,
    subtitlePort: 18753,
    lanAddress: '127.0.0.1',
    localSubtitleService: true,
    directPlayback: true,
    sourceStartupSeconds: 45,
    directStartupSeconds: 22,
    maxSourceAttempts: 3,
    power: { mode: input.cec ? 'cec' : 'unconfigured' },
  };
}
