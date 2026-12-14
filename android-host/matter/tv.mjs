import { randomBytes, randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DeviceTypeId, Endpoint, Environment, Logger, LogLevel, ServerNode } from '@matter/main';
import { OnOffPlugInUnitDevice, OnOffPlugInUnitRequirements } from '@matter/main/devices/on-off-plug-in-unit';

if (process.connected) process.once('disconnect', () => process.exit(0));
// The Android service launches this process in the installed controller directory.
const moduleUrl = (name) => pathToFileURL(path.resolve(name)).href;
const { loadConfig } = await import(moduleUrl('server.mjs'));
const { Device } = await import(moduleUrl('device.mjs'));
const config = loadConfig();
const tv = new Device(config);
const directory = path.join(config.stateDir, 'matter-tv');
fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
const identityFile = path.join(directory, 'identity.json');
if (!fs.existsSync(identityFile)) {
  let passcode;
  do {
    passcode = randomInt(1, 99999999);
  } while (/^(\d)\1{7}$|^12345678$|^87654321$/.test(String(passcode).padStart(8, '0')));
  const identity = { passcode, discriminator: randomInt(4096), uniqueId: randomBytes(16).toString('hex') };
  fs.writeFileSync(identityFile + '.tmp', JSON.stringify(identity), { mode: 0o600 });
  fs.renameSync(identityFile + '.tmp', identityFile);
}
const { passcode, discriminator, uniqueId } = JSON.parse(fs.readFileSync(identityFile));
Logger.level = LogLevel.ERROR;
const env = Environment.default;
env.vars.set('storage.path', directory);
env.vars.set('mdns.networkInterface', 'wlan0');
const server = await ServerNode.create({
  id: 'tv',
  environment: env,
  commissioning: { passcode, discriminator },
  productDescription: { name: 'TV', deviceType: DeviceTypeId(OnOffPlugInUnitDevice.deviceType) },
  basicInformation: {
    productName: 'TV',
    nodeLabel: 'TV',
    vendorName: 'Household',
    productLabel: 'Milo TV power',
    serialNumber: uniqueId,
    uniqueId,
  },
});

async function submitPower(action, query) {
  const result = await fetch('http://127.0.0.1:' + config.port + '/command', {
    method: 'POST',
    signal: AbortSignal.timeout(4000),
    headers: { Authorization: 'Bearer ' + config.apiToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, query }),
  });
  if (result.status !== 202) throw new Error('TV controller rejected the power command: ' + result.status);
}

class TvPower extends OnOffPlugInUnitRequirements.OnOffServer {
  async on() {
    await submitPower('power_on');
    await super.on();
  }
  async off() {
    await submitPower('power_off');
    await super.off();
  }
}
const endpoint = new Endpoint(OnOffPlugInUnitDevice.with(TvPower), { id: 'television' });
await server.add(endpoint);
let reading = false;
async function refresh() {
  if (reading) return;
  reading = true;
  try {
    const { tvPowerStatus } = await tv.hdmi('status', { wakeSource: false });
    if (tvPowerStatus === 0 || tvPowerStatus === 1) {
      await endpoint.set({ onOff: { onOff: tvPowerStatus === 0 } });
    }
  } catch {
    /* The TV can temporarily stop answering while entering standby. */
  } finally {
    reading = false;
  }
}
await refresh();
await server.start();
const { manualPairingCode, qrPairingCode } = server.state.commissioning.pairingCodes;
fs.writeFileSync(path.join(directory, 'setup.json'), JSON.stringify({ manualPairingCode, qrPairingCode }), {
  mode: 0o600,
});
process.send?.('ready');
setInterval(() => {
  if (server.lifecycle.isCommissioned) void refresh();
}, 60000).unref();
