import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Device, delay, sourceKey, waitPlaybackState } from './device.mjs';
import { resolveTitle, videoFor, NeedsChoice, audioRequest } from './catalog.mjs';
import { DirectPlayback } from './direct-playback.mjs';
import { setTvPower } from './tv-power.mjs';
import { planPlayback, keepPlayer, restoreBookmark } from './continue-show.mjs';
export class Controller {
  constructor(config, options = {}) {
    this.config = config;
    this.device = options.device || new Device(config);
    this.resolve = options.resolve || resolveTitle;
    this.video = options.video || videoFor;
    this.direct = options.direct || (config.directPlayback ? new DirectPlayback(config) : null);
    this.file = path.join(config.stateDir, 'jobs.json');
    fs.mkdirSync(config.stateDir, { recursive: true });
    this.jobs = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : [];
    for (const j of this.jobs)
      if (['queued', 'running'].includes(j.status)) {
        j.status = 'interrupted';
        j.error = 'Controller restarted; request was not replayed.';
      }
    this.busy = false;
    this.save();
  }
  save() {
    const temp = this.file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(this.jobs.slice(-100), null, 2));
    for (let i = 0; i < 10; i++)
      try {
        fs.renameSync(temp, this.file);
        return;
      } catch (e) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || i === 9) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
      }
  }
  latest() {
    return this.jobs.at(-1) || null;
  }
  get(id) {
    return this.jobs.find((j) => j.id === id);
  }
  recentTitles() {
    // Failed searches and unchosen suggestions must never become viewing context.
    return [...this.jobs]
      .reverse()
      .filter((j) => ['playing', 'playing_with_warning'].includes(j.status) && j.title)
      .map((j) => j.title)
      .filter((m, i, a) => a.findIndex((x) => x.id === m.id && x.type === m.type) === i)
      .slice(0, 12);
  }
  submit(command, requestId = randomUUID()) {
    const duplicate = this.jobs.find((j) => j.requestId === requestId);
    if (duplicate) return duplicate;
    if (!['play', 'subtitles', 'pause', 'resume', 'stop', 'power_on', 'power_off'].includes(command.action))
      throw new Error('Unknown command.');
    if (
      command.action === 'play' &&
      !command.selected &&
      (typeof command.query !== 'string' || !command.query.trim() || command.query.length > 240)
    )
      throw new Error('A movie or show title is required.');
    if (command.action === 'play' && !command.selected && audioRequest(command.query))
      throw Error('Music and audio requests belong on the Echo.');
    if (
      command.action === 'subtitles' &&
      !(typeof command.preference === 'string' && /^[a-z][a-z -]{0,39}$/.test(command.preference))
    )
      throw new Error('Specify a subtitle language.');
    const active = this.jobs.findLast((j) => !j.cancelRequested && ['queued', 'running'].includes(j.status));
    const powerRequest = ['power_on', 'power_off'].includes(command.action);
    const replacingPower =
      active?.command.action.startsWith('power_') && (powerRequest || command.action === 'play');
    if (active && !replacingPower && !['pause', 'stop', 'power_off'].includes(command.action))
      throw new Error('A TV command is still running. Ask for status or stop first.');
    if (active) active.cancelRequested = true;
    const job = {
      id: randomUUID(),
      requestId,
      command,
      status: 'queued',
      createdAt: new Date().toISOString(),
      events: [],
    };
    this.jobs.push(job);
    this.save();
    // Complete any in-flight HDMI operation before reversing it. In particular,
    // let Android restore automatic wake before another request touches CEC.
    const device = ['pause', 'stop', 'power_off'].includes(command.action)
      ? new Device(this.config)
      : this.device;
    const run = () => this.execute(job, device);
    if (powerRequest) {
      const next = this.powerQueue ? this.powerQueue.then(run, run) : run();
      this.powerQueue = next;
      const clear = () => {
        if (this.powerQueue === next) this.powerQueue = undefined;
      };
      next.then(clear, clear);
    } else if (this.powerQueue) {
      this.powerQueue.then(run, run);
    } else run();
    return job;
  }
  log(job, event, data = {}) {
    job.events.push({ at: new Date().toISOString(), event, ...data });
    this.save();
  }
  check(job) {
    if (job.cancelRequested) throw new Error('Cancelled by a newer TV request.');
  }
  async execute(job, device) {
    job.status = 'running';
    this.save();
    const originalAdb = device.adb.bind(device);
    job.uiNavigationCommands = 0;
    // Power commands check cancellation at HDMI boundaries so that cleanup
    // inside prepareHdmi can still run when an operation is superseded.
    if (!job.command.action.startsWith('power_')) {
      device.adb = async (...args) => {
        this.check(job);
        if (
          args.includes('uiautomator') ||
          args.includes('tap') ||
          (args.includes('keyevent') && ['19', '20', '21', '22', '23'].includes(String(args.at(-1))))
        )
          job.uiNavigationCommands++;
        return originalAdb(...args);
      };
    }
    try {
      this.check(job);
      const c = job.command;
      if (c.action === 'play') {
        this.log(job, 'resolving_title');
        const plan =
          this.direct && this.config.localSubtitleService ? await planPlayback(this, device, c) : null;
        const meta =
          plan?.title ||
          (await this.video(
            c.selected || (await this.resolve(c.query, undefined, { recentTitles: this.recentTitles() })),
          ));
        job.title = meta;
        this.check(job);
        if (plan?.position !== undefined)
          this.log(job, meta.type === 'series' ? 'continue_series' : 'continue_movie', {
            next: plan.next,
            active: plan.active,
            position: plan.position,
          });
        this.log(job, 'title_resolved', { title: meta.name, year: meta.year, videoId: meta.videoId });
        if (['webhook', 'cec'].includes(this.config.power.mode)) {
          this.log(job, 'waking_tv');
          try {
            job.power = await this.power('on', device, () => this.check(job));
          } catch (error) {
            job.power = { method: this.config.power.mode, confirmed: false, warning: error.message };
          }
          this.check(job);
          this.log(job, 'tv_power_result', job.power);
        }
        if (plan?.active) {
          let playing;
          try {
            playing = await keepPlayer(plan, device, () => this.check(job));
          } catch {
            this.check(job);
          }
          if (playing) {
            job.controlMethod = 'existing-player';
            job.playback = playing;
            job.audioWritesAdvanced = playing.audioWritesAdvanced;
            job.status = 'playing';
            this.log(job, 'existing_player_continued', { videoId: meta.videoId });
            return;
          }
        }
        if (this.direct) {
          await this.direct.play(
            job,
            device,
            this.jobs,
            (event, data) => this.log(job, event, data),
            () => this.check(job),
          );
          if (plan) {
            let resumed;
            try {
              resumed = await restoreBookmark(plan, this.config, device, () => this.check(job));
            } catch {
              this.check(job);
              resumed = false;
            }
            if (resumed !== undefined) this.log(job, 'bookmark_restore', { confirmed: resumed });
            if (resumed === false) {
              job.status = 'playing_with_warning';
              job.warning = [job.warning, 'The previous position could not be verified.']
                .filter(Boolean)
                .join(' ');
            }
          }
          if (job.power?.warning) job.warning = [job.warning, job.power.warning].filter(Boolean).join(' ');
          return;
        }
        const sources = await device.collectSources(meta);
        this.check(job);
        if (!sources.length) throw new Error('No suitable stream is listed.');
        const prior = [...this.jobs]
          .reverse()
          .find(
            (j) =>
              j.id !== job.id &&
              ['playing', 'playing_with_warning'].includes(j.status) &&
              j.title?.videoId === meta.videoId &&
              j.source,
          );
        if (prior)
          sources.sort(
            (a, b) =>
              Number(sourceKey(b.text) === sourceKey(prior.source)) -
              Number(sourceKey(a.text) === sourceKey(prior.source)),
          );
        this.log(job, 'sources_found', { count: sources.length });
        let played = false;
        for (const source of sources.slice(0, this.config.maxSourceAttempts)) {
          this.check(job);
          try {
            this.log(job, 'trying_source', { source: source.text });
            await device.chooseSource(await device.findSource(meta, source.text));
            const playback = await device.waitPlaying();
            this.log(job, 'video_advancing', playback);
            job.source = source.text;
            played = true;
            break;
          } catch (error) {
            this.check(job);
            this.log(job, 'source_failed', { reason: error.message });
          }
        }
        if (!played)
          throw new Error(
            'None of the attempted sources maintained playback. Please try another title or source later.',
          );
        try {
          job.subtitles = await device.subtitles(meta.subtitlePreference || this.config.subtitlePreference);
          this.log(job, 'subtitles_selected', job.subtitles);
        } catch (error) {
          this.check(job);
          job.subtitles = { selected: 'unverified', warning: error.message };
          this.log(job, 'subtitle_warning', { reason: error.message });
          await device.key(126);
        }
        const beforeAudio = await device.audio();
        await delay(3000);
        const afterAudio = await device.audio();
        job.audioWritesAdvanced = afterAudio.some(
          (a) => !a.standby && a.writes > (beforeAudio.find((b) => b.name === a.name)?.writes ?? a.writes),
        );
        job.display = await device.display();
        job.playback = await device.waitPlaying(20);
        job.status =
          job.audioWritesAdvanced && job.subtitles?.selected !== 'unverified' && !job.subtitles?.warning
            ? 'playing'
            : 'playing_with_warning';
        if (!job.audioWritesAdvanced)
          job.warning = 'Video advances, but movie audio output could not be confirmed.';
      } else if (c.action === 'subtitles') {
        await device.connect();
        job.subtitles = await device.subtitles(c.preference);
        job.status = 'completed';
      } else if (c.action === 'power_on' || c.action === 'power_off') {
        if (!['webhook', 'cec'].includes(this.config.power.mode))
          throw new Error('TV power is not connected.');
        // Any injected key can wake a sleeping TiVo and its TV through CEC.
        // CEC standby must therefore run without a preceding media-key command.
        if (c.action === 'power_off' && this.config.power.mode === 'webhook') {
          await device.connect();
          await device.key(127);
        }
        job.power = await this.power(c.action === 'power_on' ? 'on' : 'off', device, () => this.check(job));
        this.check(job);
        this.log(job, 'tv_power_result', job.power);
        job.status = 'completed';
      } else {
        await device.connect();
        await device.key(c.action === 'resume' ? 126 : 127);
        job.playback = await waitPlaybackState(() => {
          this.check(job);
          return device.session();
        }, c.action === 'resume');
        job.status = 'completed';
      }
    } catch (error) {
      if (error instanceof NeedsChoice) {
        job.status = 'needs_choice';
        job.choices = error.choices;
        job.error = error.message;
      } else {
        job.status = job.cancelRequested ? 'cancelled' : 'failed';
        job.error = error.message;
      }
    } finally {
      device.adb = originalAdb;
      job.finishedAt = new Date().toISOString();
      this.save();
    }
  }
  choose(index, requestId) {
    const duplicate = requestId && this.jobs.find((j) => j.requestId === requestId);
    if (duplicate) return duplicate;
    const pending = this.latest();
    if (pending?.status !== 'needs_choice' || !Number.isInteger(index) || !pending.choices[index - 1])
      throw new Error('There is no matching numbered choice. Ask for the title again.');
    return this.submit({ action: 'play', selected: pending.choices[index - 1] }, requestId);
  }
  async power(direction, device = this.device, check) {
    if (this.config.power.mode === 'cec') return setTvPower(device, direction, { check });
    const url = this.config.power[direction === 'on' ? 'onWebhook' : 'offWebhook'];
    if (this.config.power.mode !== 'webhook' || !url) throw new Error('TV power is not connected.');
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`IR power command failed: HTTP ${response.status}`);
    return { method: 'webhook', state: direction, confirmed: false };
  }
}
