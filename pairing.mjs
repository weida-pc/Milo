import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';

// Only called by the signature- and timestamp-verified skill handler.
// The speaker must also prove physical access to the authorized setup terminal.
export function pairing(config, now = Date.now) {
  let pending;
  return {
    launch(event, response) {
      const system = event.context?.System;
      const user = system?.user?.userId;
      const say = (text) => response.speak(text).withShouldEndSession(true).getResponse();
      if (
        config.alexaUserId ||
        !config.skillId ||
        system?.application?.applicationId !== config.skillId ||
        !user ||
        event.request?.type !== 'LaunchRequest'
      )
        return say('Open Milo to pair your TV first.');
      if (!pending || now() >= pending.until) {
        pending = { user, code: String(randomInt(100000, 1000000)), until: now() + 300000, tries: 0 };
      }
      if (pending.user !== user) return say('Another setup is in progress.');
      return say(
        'Enter this code in the Milo setup window. <say-as interpret-as="digits">' +
          pending.code +
          '</say-as>.',
      );
    },
    confirm(code) {
      if (config.alexaUserId || !pending || now() >= pending.until) return false;
      if (pending.code !== code) {
        if (++pending.tries >= 5) pending = undefined;
        return false;
      }
      const identity = JSON.stringify({ skillId: config.skillId, alexaUserId: pending.user });
      fs.writeFileSync(path.join(config.stateDir, 'owner.json'), identity, { mode: 0o600, flag: 'wx' });
      config.alexaUserId = pending.user;
      pending = undefined;
      return true;
    },
  };
}
