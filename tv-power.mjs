import { setTimeout as delay } from 'node:timers/promises';

// CEC reports the television's state, not the TiVo's Android wakefulness.
export async function setTvPower(
  device,
  direction,
  {
    timeoutMs = direction === 'off' ? 45000 : 14000,
    pollMs = direction === 'off' ? 2000 : 500,
    stableOffMs = 15000,
    check = () => {},
  } = {},
) {
  if (!['on', 'off'].includes(direction)) throw Error('Invalid TV power direction');
  await device.connect();
  check();
  let before = -1;
  try {
    before = (await device.hdmi('status', { wakeSource: direction === 'on' })).tvPowerStatus;
  } catch (error) {
    if (direction === 'on') throw error;
  }
  check();
  const target = direction === 'on' ? 0 : 1;
  // Explicit standby and one-touch-play never toggle an already-off TV on.
  // One-touch-play also requests the player’s own input when the TV was already on another input.
  let sent;
  try {
    sent = await device.hdmi(direction);
  } catch (error) {
    // Some TVs finish waking after Android's one-touch-play callback times out.
    // A fresh power report can still confirm a transition from standby.
    if (direction !== 'on' || before === target) throw error;
    sent = { wakeCallbackUnavailable: true };
  }
  const deadline = Date.now() + timeoutMs;
  let standbySince = null,
    lastSent = Date.now(),
    standbyCommands = 1;
  let status = -1;
  do {
    check();
    try {
      status = (await device.hdmi('status', { wakeSource: false })).tvPowerStatus;
    } catch (error) {
      if (direction !== 'on') throw error;
      status = -1;
    }
    check();
    const now = Date.now();
    if (status === target) {
      if (direction === 'on')
        return { method: 'hdmi-cec', state: direction, before, confirmed: true, ...sent };
      standbySince ??= now;
      if (now - standbySince >= stableOffMs)
        return {
          method: 'hdmi-cec',
          state: 'off',
          before,
          confirmed: true,
          ...sent,
          alreadyInState: before === 1 && standbyCommands === 1,
          standbyCommands,
          standbyObservedMs: now - standbySince,
        };
    } else if (direction === 'off') {
      // On some TVs a standby reply can be followed seconds later by One Touch Play.
      // Resend discrete standby on a rebound or a missed command. Never toggle power.
      const waking = status === 0 || status === 2;
      if (waking && standbyCommands < 3 && (standbySince !== null || now - lastSent >= 7000)) {
        await device.hdmi('off');
        lastSent = Date.now();
        standbyCommands++;
      }
      standbySince = null;
    }
    if (Date.now() < deadline) await delay(pollMs);
  } while (Date.now() < deadline);
  throw Error(`TV did not confirm power ${direction}; last HDMI power status was ${status}.`);
}
