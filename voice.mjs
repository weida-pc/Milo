import model from './alexa/en-US.json' with { type: 'json' };

const { intents, invocationName } = model.interactionModel.languageModel;
const play = intents.find((i) => i.name === 'PlayIntent');
// Alexa usually supplies just the title. When a whole command survives in the slot,
// use the same phrases as the model, most specific first ("play me" before "play").
const phrases = [...new Set([...play.samples, ...play.slots[0].samples])]
  .filter((sample) => sample !== '{title}')
  .sort((a, b) => b.length - a.length)
  .map((sample) => {
    const [before, after] = sample.split('{title}');
    return new RegExp('^' + RegExp.escape(before) + '(.+)' + RegExp.escape(after) + '$', 'iu');
  });
const skill = '(?:the )?' + RegExp.escape(invocationName) + '(?: skill)?';
const opener = new RegExp(
  '^(?:please )?(?:(?:ask|tell|use) ' + skill + '(?: to| and| that)?|(?:open|launch|start) ' + skill + ' and) +',
  'i',
);
const destination = new RegExp(
  ',? +(?:(?:with|using|on|from|by|in) ' + skill + '|on (?:my|the) (?:tv|television))$',
  'i',
);
const powerPhrases = new Set(
  intents
    .filter((i) => ['PowerOnIntent', 'PowerOffIntent'].includes(i.name))
    .flatMap((i) => i.samples.map((sample) => sample.toLowerCase())),
);

export function videoQuery(slot, elicited = false) {
  if (typeof slot !== 'string' || slot.length > 512) return '';
  const raw = slot.trim().replace(/\s+/gu, ' ');
  const spoken = raw
    .replace(/^alexa,? +/i, '')
    .replace(/[.!?]+$/, '')
    .replace(/,? please$/i, '');
  const command = spoken.replace(opener, '');
  // A device and a skill may both follow the title, in either order.
  let title = command;
  for (let i = 0; i <= 2; i++) {
    if (powerPhrases.has(title.toLowerCase())) return '';
    if (i === 2 || !destination.test(title)) break;
    title = title.replace(destination, '');
  }
  const routed = command !== spoken || command !== title || /^alexa,? /i.test(raw);
  // An elicited reply can itself be a title such as "Get Out" or "For All Mankind".
  const ambiguous = /^(?:get (?!back to )|for |start (?!playing |watching ))/i.test(title);
  if (routed || (elicited && !ambiguous)) {
    for (const phrase of phrases) {
      const match = phrase.exec(title);
      if (match) {
        title = match[1];
        break;
      }
    }
  }
  if (/^(?:play|watch|stream|put on|please play|(?:(?:my|the) )?(?:tv|television))$/i.test(title)) return '';
  return title;
}

// A free-form answer can swallow a dialog command. Never search for it or
// infer permission to control the player from an ambiguous title slot.
export const isControlWord = (text) =>
  /^(?:cancel|exit|quit|never mind|stop|pause|resume|status|help)$/i.test(text);
