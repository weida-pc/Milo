import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { XMLParser } from 'fast-xml-parser';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { foldLatin } from './catalog.mjs';
const exec = promisify(execFile);
const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
});
export const delay = (ms) => new Promise((r) => setTimeout(r, ms));
export function parseUi(xml) {
  const tree = xmlParser.parse(xml),
    flat = [];
  function visit(raw, parent) {
    for (const data of [].concat(raw || [])) {
      const n = { ...data, parent, children: [] };
      delete n.node;
      for (const attr of ['text', 'content-desc'])
        if (typeof n[attr] === 'string')
          n[attr] = n[attr].replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, code) =>
            String.fromCodePoint(code.startsWith('x') ? parseInt(code.slice(1), 16) : Number(code)),
          );
      flat.push(n);
      if (parent) parent.children.push(n);
      visit(data.node, n);
    }
  }
  visit(tree.hierarchy?.node, null);
  return flat;
}
export function nodeText(node) {
  return [node.text || '', node['content-desc'] || '', ...node.children.map(nodeText)]
    .filter(Boolean)
    .join('\n');
}
export function bounds(node) {
  const m = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(node.bounds || '');
  if (!m) throw new Error('Missing control bounds');
  return m.slice(1).map(Number);
}
export function sourceCards(nodes) {
  return nodes
    .filter((n) => n.focusable === 'true' && !n['resource-id'] && /👤/.test(nodeText(n)))
    .map((n) => ({ node: n, text: nodeText(n) }));
}
export const sourceKey = (text) => text.replace(/^Torrentio\n[^\n]*\n/, '').trim();
export function rankSource(text) {
  if (/\b(CAM|TS|TELESYNC|SCR|REMUX|3D)\b/i.test(text)) return -Infinity;
  const seeds = Number(/👤\s*(\d+)/u.exec(text)?.[1] || 0);
  const size = /💾\s*([\d.]+)\s*(GB|MB)/u.exec(text);
  const gb = size ? Number(size[1]) * (size[2] === 'MB' ? 0.001 : 1) : 0;
  if (gb > 15 || seeds < 5) return -Infinity;
  return (
    Math.log2(seeds + 1) * 12 +
    (/2160|4k/i.test(text) ? 25 : /1080/i.test(text) ? 15 : 0) -
    gb -
    (/\b(DV|DoVi|Dolby.Vision)\b/i.test(text) ? 15 : 0)
  );
}
export function parseSession(text) {
  const start = text.search(/^\s{4}PlayerMediaSession com\.stremio\.one\//m);
  if (start < 0) return { state: 0, position: 0 };
  const block = text.slice(start, start + 6500);
  const m = /state=PlaybackState\s*\{state=(\d+),\s*position=(\d+),\s*buffered position=(\d+)/.exec(block);
  return m
    ? {
        state: Number(m[1]),
        position: Number(m[2]),
        buffered: Number(m[3]),
        metadata: /metadata:\s*([^\r\n]+)/.exec(block)?.[1] || '',
      }
    : { state: 0, position: 0 };
}
// Android processes media keys asynchronously. A successful key injection is
// not evidence that MediaSession has already published the requested state.
export async function waitPlaybackState(readSession, playing, { timeoutMs = 5000, pollMs = 150 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const session = await readSession();
    if (playing ? session.state === 3 : [0, 1, 2].includes(session.state)) return session;
    if (Date.now() >= deadline)
      throw new Error(playing ? 'No active movie resumed.' : 'Movie did not pause.');
    await delay(Math.min(pollMs, Math.max(0, deadline - Date.now())));
  }
}
export class Device {
  constructor(config) {
    this.config = config;
  }
  async adb(...args) {
    const { stdout } = await exec(this.config.adb, ['-s', this.config.device, ...args], {
      timeout: 16000,
      maxBuffer: 3 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout;
  }
  async connect() {
    try {
      if ((await this.adb('get-state')).trim() === 'device') {
        await this.subtitleForward();
        return;
      }
    } catch {}
    await exec(this.config.adb, ['connect', this.config.device], { timeout: 10000, windowsHide: true });
    if ((await this.adb('get-state')).trim() !== 'device') throw new Error('Android TV device is offline.');
    await this.subtitleForward();
  }
  async subtitleForward() {
    if (this.config.localSubtitleService) return;
    if (!this.config.subtitlePort) return;
    const port = 'tcp:' + this.config.subtitlePort;
    if (!(await this.adb('reverse', '--list')).includes(port + ' ' + port))
      await this.adb('reverse', port, port);
  }
  async key(key) {
    await this.adb('shell', 'input', 'keyevent', String(key));
  }
  async prepareHdmi(action) {
    const power = await this.adb('shell', 'dumpsys', 'power');
    if (!/mWakefulness=(Asleep|Dozing)\b/.test(power)) return;
    if (action === 'on') {
      await this.key(224);
      await delay(500);
      return;
    }
    // TiVo's CEC service cannot query the TV while Android is asleep. Wake
    // Android with automatic TV wake temporarily disabled, then restore it.
    // This is TiVo's existing setting; HDMI-CEC itself remains enabled.
    const setting = 'hdmi_control_one_touch_play_enabled';
    const previous = (await this.adb('shell', 'settings', 'get', 'global', setting)).trim();
    if (!['0', '1', 'null'].includes(previous)) throw Error('Unexpected HDMI one-touch-play setting');
    try {
      await this.adb('shell', 'settings', 'put', 'global', setting, '0');
      await delay(200);
      await this.key(224);
      // Address allocation finishes asynchronously, and its completion triggers
      // automatic one-touch-play. Keep suppression until a real query callback
      // proves initialization finished; a fixed sleep can restore too early.
      return await this.runHdmi('status');
    } finally {
      if (previous === 'null') await this.adb('shell', 'settings', 'delete', 'global', setting);
      else await this.adb('shell', 'settings', 'put', 'global', setting, previous);
    }
  }
  async hdmi(action, { wakeSource = true } = {}) {
    if (!['on', 'off', 'status'].includes(action)) throw Error('Invalid HDMI command');
    if (!this.hdmiFile) {
      const file = fileURLToPath(new URL('./android/hdmi-power.dex', import.meta.url));
      const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
      const remote = `/data/local/tmp/milo-hdmi-power-${hash}.dex`;
      try {
        await this.adb('shell', 'test', '-s', remote);
      } catch {
        await this.adb('push', file, remote);
      }
      this.hdmiFile = remote;
    }
    const prepared = wakeSource ? await this.prepareHdmi(action) : null;
    if (action === 'status' && prepared) return prepared;
    return this.runHdmi(action);
  }
  async runHdmi(action) {
    let output;
    try {
      output = await this.adb(
        'shell',
        `CLASSPATH=${this.hdmiFile} app_process /system/bin HdmiPower ${action}`,
      );
    } catch {
      throw Error(
        action === 'on'
          ? 'The TV did not confirm HDMI wake. Use its remote; reliable voice power-on may require an IR blaster.'
          : 'The TV did not answer the HDMI power request.',
      );
    }
    const line = output.split(/\r?\n/).find((x) => x.startsWith('{'));
    if (!line) throw Error('HDMI helper returned no status');
    return JSON.parse(line);
  }
  async ui() {
    for (let i = 0; i < 3; i++) {
      const output = await this.adb('exec-out', 'uiautomator', 'dump', '/dev/tty');
      const xml = output.match(/<hierarchy\b[\s\S]*?<\/hierarchy>/)?.[0];
      if (xml) return parseUi(xml);
      await delay(600);
    }
    throw new Error('TV interface is busy; could not inspect it.');
  }
  async tap(node) {
    const [x, y, r, b] = bounds(node);
    await this.adb('shell', 'input', 'tap', String(Math.round((x + r) / 2)), String(Math.round((y + b) / 2)));
  }
  async session() {
    return parseSession(await this.adb('shell', 'dumpsys', 'media_session'));
  }
  async frames() {
    // Android varies the SurfaceView suffix by OS and activity instance.
    if (!this.surface) {
      const list = await this.adb('shell', 'dumpsys', 'SurfaceFlinger', '--list').catch(() => '');
      this.surface =
        list
          .split(/\r?\n/)
          .map((x) => x.trim())
          .find(
            (x) =>
              x.includes('SurfaceView') &&
              x.includes('com.stremio.one/') &&
              /^[a-zA-Z0-9_./ ()\[\]#:-]+$/.test(x) &&
              x.length < 230,
          ) || 'SurfaceView[com.stremio.one/com.stremio.tv.MainActivity](BLAST)#0';
    }
    const raw = await this.adb('shell', 'dumpsys', 'SurfaceFlinger', '--latency', '"' + this.surface + '"');
    if (!raw.includes('\t') && !/\d+\s+\d+\s+\d+/.test(raw)) this.surface = null;
    return raw
      .split(/\r?\n/)
      .map((l) => l.trim().split(/\s+/))
      .filter((p) => p.length === 3 && p[1] !== '0' && p[1] !== '9223372036854775807')
      .map((p) => Number(p[1]))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
  }
  async audio() {
    const raw = await this.adb('shell', 'dumpsys', 'media.audio_flinger');
    const threads = raw
      .split(/^Output thread /m)
      .slice(1)
      .map((b) => b.split(/^- Output thread /m)[0]);
    return threads.map((b) => ({
      name: b.split('\n')[0],
      standby: /Standby: yes/.test(b),
      channels: Number(/Channel count:\s*(\d+)/.exec(b)?.[1] || 0),
      writes: Number(/Total writes:\s*(\d+)/.exec(b)?.[1] || 0),
    }));
  }
  async display() {
    const d = await this.adb('shell', 'dumpsys', 'display');
    const m =
      /mActiveSfDisplayMode=DisplayMode\{[^\n]*width=(\d+), height=(\d+)[^\n]*refreshRate=([\d.]+)/.exec(d);
    return m ? { width: +m[1], height: +m[2], hz: +m[3] } : null;
  }
  async open(meta, autoPlay = false) {
    if (
      !/^(movie|series)$/.test(meta.type) ||
      !/^tt\d+$/.test(meta.id) ||
      !/^tt\d+(?::\d+:\d+)?$/.test(meta.videoId)
    )
      throw new Error('Invalid media identifier');
    await this.connect();
    await this.key(224);
    await this.adb(
      'shell',
      'am',
      'start',
      '-a',
      'android.intent.action.VIEW',
      '-d',
      `stremio:///detail/${meta.type}/${meta.id}/${meta.videoId}?autoPlay=${autoPlay}`,
      'com.stremio.one',
    );
  }
  async launchDirect(link) {
    if (!/^stremio:\/\/\/player\/[A-Za-z0-9%/._~-]+$/.test(link)) throw Error('Invalid player link');
    this.surface = null;
    await this.connect();
    await this.key(224);
    // Stremio 1.13.1 can dispose a newly opened player while the previous
    // activity is being replaced, leaving a spinner and no playback state.
    // A fresh activity/process avoids that race. -S preserves app data,
    // account, add-ons and viewing history; it does not clear storage.
    try {
      await this.adb(
        'shell',
        'am',
        'start',
        '-S',
        '-W',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        link,
        'com.stremio.one',
      );
    } catch {
      throw Error('Stremio could not start this player link.');
    }
    return { coldStart: true };
  }
  async waitDirectPlaying(meta, seconds = 22, onFirstFrame = () => {}) {
    let deadline = Date.now() + seconds * 1000;
    let baseline = null,
      announced = false;
    const normalized = (s) => foldLatin(s || '').replace(/[^\p{L}\p{N}]+/gu, '');
    while (Date.now() < deadline) {
      const state = await this.session();
      if (
        state.state === 3 &&
        normalized(state.metadata).includes(normalized(meta.name)) &&
        (!meta.videoName || normalized(state.metadata).includes(normalized(meta.videoName)))
      ) {
        const frames = await this.frames(),
          audio = await this.audio(),
          latest = frames.at(-1) || 0;
        if (latest && !announced) {
          announced = true;
          onFirstFrame(Date.now());
          deadline = Math.max(deadline, Date.now() + 2500);
        }
        if (
          baseline &&
          latest - baseline.frame >= 1.2e9 &&
          frames.filter((f) => f > baseline.frame).length >= 20
        ) {
          const advanced = audio.some(
            (a) =>
              !a.standby && a.writes > (baseline.audio.find((b) => b.name === a.name)?.writes ?? a.writes),
          );
          return {
            ...state,
            newVideoFrames: frames.filter((f) => f > baseline.frame).length,
            audioWritesAdvanced: advanced,
          };
        }
        if (!baseline && latest) baseline = { frame: latest, audio };
      } else baseline = null;
      await delay(250);
    }
    throw Error('Direct source did not produce the requested video within the startup limit.');
  }
  async detail(meta) {
    await this.open(meta);
    const deadline = Date.now() + 35000;
    let filtered = false;
    while (Date.now() < deadline) {
      const nodes = await this.ui();
      const title = nodes.find((n) => n['resource-id'] === 'com.stremio.one:id/meta_details_label');
      if (title) {
        if (!title.text.toLowerCase().includes(meta.name.toLowerCase()))
          throw new Error(`Wrong title screen: ${title.text}`);
        if (sourceCards(nodes).length) return nodes;
        if (!filtered && nodes.some((n) => n.text === 'Torrentio')) {
          await this.filterTorrentio(nodes);
          filtered = true;
          continue;
        }
        if (nodes.some((n) => /no streams|no addons|no sources/i.test(n.text || '')))
          throw new Error('No playable source is available.');
      }
      await delay(500);
    }
    throw new Error('Timed out waiting for sources.');
  }
  async filterTorrentio(nodes) {
    // Fresh launches start on paid WatchHub cards; our torrent cards may be off-screen.
    for (let i = 0; i < 7; i++) {
      const focus = nodes.find((n) => n.focused === 'true');
      const text = focus ? nodeText(focus).trim() : '';
      if (text === 'Torrentio') {
        await this.key(23);
        await this.key(20);
        return;
      }
      if (text === 'All' || text === 'WatchHub') await this.key(22);
      else await this.key(19);
      nodes = await this.ui();
    }
    throw new Error('Could not select the Torrentio source filter.');
  }
  async chooseSource(card) {
    await this.tap(card.node);
    const nodes = await this.ui();
    // Touch on Android TV can focus/scroll a card rather than activate it.
    if (!nodes.some((n) => n['resource-id'] === 'com.stremio.one:id/meta_details_label')) return;
    const focused = sourceCards(nodes).find((c) => c.node.focused === 'true');
    if (!focused || !focused.text.includes(card.text.split('\n').find((s) => s.includes('👤'))))
      throw new Error('Source focus changed unexpectedly.');
    await this.key(23);
  }
  async waitPlaying(seconds = this.config.sourceStartupSeconds) {
    const deadline = Date.now() + seconds * 1000;
    let baseline = null;
    while (Date.now() < deadline) {
      const state = await this.session();
      if (state.state === 3) {
        const frames = await this.frames();
        const latest = frames.at(-1) || 0;
        if (baseline && frames.filter((f) => f > baseline).length >= 40 && latest - baseline >= 3e9)
          return { ...state, newVideoFrames: frames.filter((f) => f > baseline).length };
        if (!baseline && latest) baseline = latest;
      } else baseline = null;
      const nodes = await this.ui();
      const error = nodes.find((n) =>
        /failed to play|Source error:|no streams|playback error|player error/i.test(n.text || ''),
      );
      if (error) throw new Error(error.text);
      await delay(1000);
    }
    throw new Error('Source did not maintain advancing playback within the time limit.');
  }
  async sourceRowStart(nodes) {
    // Never keep sending Left after focus leaves a movie source.
    for (let i = 0; i < 12; i++) {
      const before = sourceCards(nodes).find((c) => c.node.focused === 'true');
      if (!before) {
        const first = sourceCards(nodes)[0];
        if (!first) throw new Error('Source row unavailable');
        await this.tap(first.node);
        nodes = await this.ui();
      }
      const prior = sourceCards(nodes).find((c) => c.node.focused === 'true')?.text;
      await this.key(21);
      const next = await this.ui();
      const focused = sourceCards(next).find((c) => c.node.focused === 'true');
      if (!focused) {
        await this.key(22);
        return this.ui();
      }
      if (focused.text === prior) return next;
      nodes = next;
    }
    return nodes;
  }
  async collectSources(meta) {
    let nodes = await this.detail(meta);
    nodes = await this.sourceRowStart(nodes);
    const map = new Map();
    for (let i = 0; i < 8; i++) {
      for (const card of sourceCards(nodes))
        map.set(sourceKey(card.text), { text: card.text, score: rankSource(card.text) });
      const before = sourceCards(nodes).find((c) => c.node.focused === 'true')?.text;
      await this.key(22);
      nodes = await this.ui();
      if (sourceCards(nodes).find((c) => c.node.focused === 'true')?.text === before) break;
    }
    return [...map.values()].filter((c) => Number.isFinite(c.score)).sort((a, b) => b.score - a.score);
  }
  async findSource(meta, text) {
    let nodes = await this.detail(meta);
    nodes = await this.sourceRowStart(nodes);
    for (let i = 0; i < 12; i++) {
      nodes = await this.ui();
      const card = sourceCards(nodes).find((c) => sourceKey(c.text) === sourceKey(text));
      if (card) return card;
      await this.key(22);
    }
    throw new Error('Chosen source is no longer listed.');
  }
  async openSubtitles() {
    const existing = await this.ui();
    if (existing.some((n) => n.text === 'Subtitles')) return existing;
    if ((await this.session()).state === 0) throw new Error('Nothing is playing.');
    await this.key(127); // explicit pause while selecting; resume explicitly after
    await this.key(19); // show controls without toggling paused playback
    let nodes = await this.ui();
    if (nodes.some((n) => n.text === 'Subtitles')) return nodes;
    if (!nodes.some((n) => /^\d{1,2}:\d{2}(?::\d{2})?$/.test(n.text || '')))
      throw new Error('Player controls unavailable.');
    const buttons = nodes
      .filter((n) => n.focusable === 'true' && bounds(n)[1] === 940)
      .sort((a, b) => bounds(a)[0] - bounds(b)[0]);
    const subtitleButton = buttons.find((n, i) => i > 0 && bounds(n)[0] - bounds(buttons[i - 1])[0] === 148);
    if (!subtitleButton) throw new Error('Unrecognized player controls layout.');
    const subtitleX = bounds(subtitleButton)[0];
    let focused = nodes.find((n) => n.focused === 'true');
    if (focused && bounds(focused)[1] < 930) {
      await this.key(20);
      nodes = await this.ui();
    }
    // Movie and episode rows differ by an extra Next Episode button. In both
    // observed layouts subtitles follow the first separator (148px icon gap).
    for (let i = 0; i < 8; i++) {
      focused = nodes.find((n) => n.focused === 'true');
      if (!focused) throw new Error('Player focus unavailable.');
      const [x, y] = bounds(focused);
      if (x === subtitleX && y === 940) {
        await this.key(23);
        nodes = await this.ui();
        if (nodes.some((n) => n.text === 'Subtitles')) return nodes;
        throw new Error('Subtitle menu did not open.');
      }
      if (y < 930) await this.key(20);
      else await this.key(x < subtitleX ? 22 : 21);
      nodes = await this.ui();
    }
    throw new Error('Subtitle button not found.');
  }
  async subtitles(preference = 'player') {
    if (preference === 'player') return { selected: 'player', warning: null };
    let nodes = await this.openSubtitles();
    nodes = await this.focusSubtitleColumn(nodes, 332);
    const leftRows = () =>
      nodes.filter((n) => n.focusable === 'true' && bounds(n)[0] === 332 && bounds(n)[1] >= 230);
    let rows = leftRows();
    const custom = preference === 'custom';
    if (custom && !this.config.subtitleCode) throw Error('Set up a subtitle add-on first.');
    const label = custom
      ? new Intl.DisplayNames(['en'], { type: 'language' }).of(this.config.subtitleCode)
      : preference;
    let language = label.replace(/\b\w/g, (x) => x.toUpperCase());
    let target = rows.find((n) => nodeText(n).trim() === language);

    // Returning from a scrolled provider column can also scroll the language
    // column. Find the desired language after the column transfer has settled.
    let previousFocus = '';
    for (let i = 0; i < 30 && !target; i++) {
      const focus = nodes.find((n) => n.focused === 'true');
      const identity = focus ? nodeText(focus) + focus.bounds : '';
      if (identity && identity === previousFocus) break;
      previousFocus = identity;
      await this.key(19);
      nodes = await this.ui();
      rows = leftRows();
      target = rows.find((n) => nodeText(n).trim() === language);
    }
    if (!target) {
      await this.key(4);
      await this.key(126);
      return { selected: 'unchanged', warning: `${language} subtitles are not listed.` };
    }
    nodes = await this.focusSubtitleRow(nodes, 332, target);
    await this.key(23);
    nodes = await this.ui();
    let tracks = nodes.filter((n) => n.focusable === 'true' && bounds(n)[0] === 717 && nodeText(n).trim());
    if (!tracks.length) {
      const focus = nodes.find((n) => n.focused === 'true');
      if (focus && bounds(focus)[0] === 332 && nodeText(focus).trim() === language) {
        await this.key(23);
        nodes = await this.ui();
        tracks = nodes.filter((n) => n.focusable === 'true' && bounds(n)[0] === 717 && nodeText(n).trim());
      }
    }
    if (custom) {
      nodes = await this.findSubtitleProvider(nodes, 'Milo Subtitles');
      tracks = nodes.filter((n) => n.focusable === 'true' && bounds(n)[0] === 717 && nodeText(n).trim());
      if (tracks.some((n) => nodeText(n).includes('Milo Subtitles'))) language = 'custom';
    }
    const track = tracks.find((n) => (language === 'custom' ? nodeText(n).includes('Milo Subtitles') : true));
    if (!track) throw new Error('Subtitle source list is empty.');
    nodes = await this.focusSubtitleRow(nodes, 717, track);
    await this.key(23);
    await this.key(4);
    await this.key(126);
    await this.waitPlaying(20);
    return {
      selected: language,
      provider: language === 'custom' ? 'Milo Subtitles' : nodeText(track).split('\n')[0],
      warning:
        custom && language !== 'custom' ? 'Custom track unavailable. Using the selected language.' : null,
      verification:
        'Track selection sent; video advancing. On-TV subtitle timing still needs visual confirmation.',
    };
  }
  async focusSubtitleRow(nodes, column, target) {
    const label = nodeText(target).trim();
    if (!label) throw new Error('Subtitle row has no visible label.');
    for (let i = 0; i < 24; i++) {
      let focus = nodes.find((n) => n.focused === 'true');
      if (!focus) {
        await this.key(19);
        nodes = await this.ui();
        continue;
      }
      const [x, y] = bounds(focus);
      if (x !== column) {
        await this.key(x < column ? 22 : 21);
        nodes = await this.ui();
        continue;
      }
      if (nodeText(focus).trim() === label) return nodes;
      const rows = nodes
        .filter((n) => n.focusable === 'true' && bounds(n)[0] === column)
        .sort((a, b) => bounds(a)[1] - bounds(b)[1]);
      const currentIndex = rows.findIndex((n) => n.focused === 'true'),
        targetIndex = rows.findIndex((n) => nodeText(n).trim() === label);
      if (currentIndex < 0 || targetIndex < 0) throw new Error('Subtitle row moved unexpectedly.');
      // Re-read after each step: scrolling can move every row's coordinates.
      await this.key(currentIndex < targetIndex ? 20 : 19);
      nodes = await this.ui();
    }
    throw new Error('Could not focus the requested subtitle row.');
  }
  async findSubtitleProvider(nodes, label) {
    nodes = await this.focusSubtitleColumn(nodes, 717);
    for (let page = 0; page < 20; page++) {
      if (nodes.some((n) => n.focusable === 'true' && bounds(n)[0] === 717 && nodeText(n).includes(label)))
        return nodes;
      const focus = nodes.find((n) => n.focused === 'true');
      if (!focus) throw new Error('Subtitle source focus unavailable.');
      const [x] = bounds(focus);
      if (x !== 717) {
        await this.key(x < 717 ? 22 : 21);
        nodes = await this.ui();
        continue;
      }
      for (let i = 0; i < 5; i++) await this.key(20);
      nodes = await this.ui();
      // Many consecutive pages have identical OpenSubtitles/SRT labels.
      // Identical visible text is not proof that scrolling reached the end.
    }
    return nodes;
  }
  async focusSubtitleColumn(nodes, column) {
    for (let i = 0; i < 8; i++) {
      const focus = nodes.find((n) => n.focused === 'true');
      if (!focus) {
        await this.key(19);
        nodes = await this.ui();
        continue;
      }
      const [x] = bounds(focus);
      if (x === column) return nodes;
      await this.key(x < column ? 22 : 21);
      nodes = await this.ui();
    }
    throw new Error('Could not focus the subtitle column.');
  }
}
