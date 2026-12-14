import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fork } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import { ExpressAdapter } from 'ask-sdk-express-adapter';
import { Controller } from './controller.mjs';
import { createSkill } from './alexa.mjs';
import { createSubtitleAddon } from './subtitle-addon.mjs';
import { Device } from './device.mjs';
import { monitorShow } from './continue-show.mjs';
import { loadConfig, changeSource } from './config.mjs';
import { pairing } from './pairing.mjs';
export { loadConfig };
const root = path.dirname(fileURLToPath(import.meta.url));
export function createApps(config, controller = new Controller(config)) {
  const local = express(),
    publicApp = express();
  local.disable('x-powered-by');
  publicApp.disable('x-powered-by');
  const status = () => ({
    service: 'milo',
    alexaConfigured: Boolean(config.skillId && config.alexaUserId),
    powerConfigured: config.power.mode !== 'unconfigured',
    device: config.device,
  });
  local.get('/health', (_, res) => res.json(status()));
  local.use((req, res, next) => {
    const supplied = Buffer.from((req.headers.authorization || '').replace(/^Bearer /, '')),
      expected = Buffer.from(config.apiToken);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      return res.status(401).json({ error: 'Authentication required' });
    next();
  });
  local.use(express.json({ limit: '12kb' }));
  const pair = pairing(config);
  local.post('/pair', (req, res) => res.json({ ok: pair.confirm(req.body?.code) }));
  local.post('/source', (req, res) => {
    if (['running', 'queued'].includes(controller.latest()?.status)) return res.json({ ok: false });
    try {
      changeSource(config, req.body?.streamManifestUrl);
      controller.direct?.cache?.clear();
      res.json({ ok: true });
    } catch {
      res.json({ ok: false });
    }
  });
  local.get('/jobs/latest', (_, res) => res.json(controller.latest()));
  local.get('/jobs/:id', (req, res) => {
    const j = controller.get(req.params.id);
    res.status(j ? 200 : 404).json(j || { error: 'Unknown job' });
  });
  local.post('/command', (req, res) => {
    try {
      // Arbitrary media IDs are deliberately not accepted through the control endpoint.
      const body = req.body || {};
      const job =
        body.action === 'choose'
          ? controller.choose(Number(body.number), req.headers['idempotency-key'])
          : controller.submit(
              { action: body.action, query: body.query, preference: body.preference },
              req.headers['idempotency-key'],
            );
      res.status(202).json(job);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });
  publicApp.get('/health', (_, res) =>
    res.json({ service: 'milo', ready: Boolean(config.skillId && config.alexaUserId) }),
  );
  const skill = createSkill(controller, config, { pairing: pair });
  publicApp.post(
    '/alexa',
    (req, res, next) => {
      if (!config.skillId) return res.sendStatus(503);
      if (!req.get('Signature-256') || !req.get('SignatureCertChainUrl')) return res.sendStatus(400);
      next();
    },
    new ExpressAdapter(skill, true, true).getRequestHandlers(),
  );
  publicApp.use((err, req, res, next) => res.sendStatus(400));
  publicApp.use((_, res) => res.sendStatus(404));
  return { local, publicApp, controller };
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const config = loadConfig();
  const { local, publicApp } = createApps(config);
  local.listen(config.port, '127.0.0.1', () => console.log(`Local controller: 127.0.0.1:${config.port}`));
  publicApp.listen(config.alexaPort, '127.0.0.1', () =>
    console.log(
      `Alexa listener: 127.0.0.1:${config.alexaPort}; paired=${Boolean(config.skillId && config.alexaUserId)}`,
    ),
  );
  createSubtitleAddon(config).listen(config.subtitlePort, config.lanAddress, () =>
    console.log('Local subtitle adapter ready'),
  );
  const connectionDevice = new Device(config);
  const reconnect = () => connectionDevice.connect().catch(() => {});
  reconnect();
  setInterval(reconnect, 30000).unref();
  const matterApp = path.join(root, 'matter-tv.mjs');
  if (process.env.MILO_ADB && fs.existsSync(matterApp)) {
    monitorShow(config);
    if (config.matter) {
      let retryMs = 5000;
      function startMatter() {
        const child = fork(matterApp, [], {
          cwd: root,
          execArgv: ['--max-old-space-size=80'],
          stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        });
        child.on('message', (message) => {
          if (message === 'ready') retryMs = 5000;
        });
        child.on('error', (error) => console.error('Matter process:', error.message));
        child.once('close', () => {
          setTimeout(startMatter, retryMs).unref();
          retryMs = Math.min(60000, retryMs * 2);
        });
      }
      startMatter();
    }
  }
}
