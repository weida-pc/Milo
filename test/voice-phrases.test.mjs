import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import model from '../alexa/en-US.json' with { type: 'json' };
import { createSkill } from '../alexa.mjs';
import { videoQuery } from '../voice.mjs';
import { parseRequest } from '../catalog.mjs';

const { languageModel, dialog, prompts } = model.interactionModel;
const play = languageModel.intents.find((i) => i.name === 'PlayIntent');
const intent = (name, slots = {}) => ({ type: 'IntentRequest', intent: { name, slots } });
const title = (value, dialogState = 'STARTED') => ({
  ...intent('PlayIntent', { title: { name: 'title', value } }),
  dialogState,
});

// Simulate what Alexa sends to Milo. No microphone, network, or TV is involved.
function fixture(overrides = {}) {
  const commands = [];
  const skill = createSkill(
    {
      submit(command) {
        commands.push(command);
        return { status: 'queued', command };
      },
      ...overrides,
    },
    { alexaUserId: 'owner', power: { mode: 'cec' } },
  );
  async function invoke(request, userId = 'owner') {
    const result = await skill.invoke({
      version: '1.0',
      session: { user: { userId } },
      request: { requestId: 'example', locale: 'en-US', ...request },
    });
    return result.response;
  }
  return { commands, invoke };
}

test('every model phrase accepts a new title without a title-specific intent', () => {
  const slot = play.slots[0];
  assert.equal(slot.type, 'AMAZON.SearchQuery');
  assert.equal(dialog.delegationStrategy, 'SKILL_RESPONSE');
  const definition = dialog.intents.find((i) => i.name === play.name).slots[0];
  assert.equal(definition.name, slot.name);
  assert.equal(definition.type, slot.type);
  assert.ok(prompts.some((p) => p.id === definition.prompts.elicitation));
  assert.ok(slot.samples.includes('{title}'));
  assert.ok(!play.samples.includes('{title}'));
  assert.equal(new Set(play.samples).size, play.samples.length);
  for (const sample of [...play.samples, ...slot.samples]) {
    const phrase = sample.replace('{title}', 'Sun Set');
    assert.equal(videoQuery('Alexa, use Milo to ' + phrase), 'Sun Set', sample);
  }
});

test('different invocation styles submit one request and acknowledge just the title', async () => {
  for (const query of [
    'Sun Set',
    'Alexa, ask Milo for Sun Set',
    'Alexa, ask Milo to play Sun Set.',
    'Alexa, use Milo to play Sun Set',
    'Tell Milo to put Sun Set on',
    'open the Milo skill and keep watching Sun Set',
    'play Sun Set on my TV using Milo',
    'watch Sun Set with Milo on the TV, please',
    'Alexa, use Milo to play season two, episode three of Sun Set 2019 with Italian subtitles',
  ]) {
    const { invoke, commands } = fixture();
    const reply = await invoke(title(query));
    assert.equal(commands.length, 1, query);
    assert.equal(commands[0].action, 'play');
    assert.equal(parseRequest(commands[0].query).title, 'Sun Set', query);
    assert.equal(reply.outputSpeech.ssml, '<speak>Playing Sun Set.</speak>', query);
    assert.equal(reply.shouldEndSession, true);
    assert.equal(reply.directives, undefined);
  }
});

test('only the paired account gets a quiet launch and can reply with a bare title', async () => {
  const { invoke, commands } = fixture();
  const launch = { type: 'LaunchRequest' };
  assert.equal((await invoke(launch, 'other')).directives, undefined);
  const reply = await invoke(launch);
  assert.equal(reply.outputSpeech.ssml, '<speak><break time="100ms"/></speak>');
  assert.equal(reply.shouldEndSession, false);
  const [directive] = reply.directives;
  assert.equal(directive.type, 'Dialog.ElicitSlot');
  assert.equal(directive.slotToElicit, 'title');
  assert.equal(directive.updatedIntent.name, play.name);
  assert.equal(directive.updatedIntent.slots.title.name, 'title');
  assert.deepEqual(commands, []);
  await invoke(title('Sun Set', 'IN_PROGRESS'));
  assert.deepEqual(commands, [{ action: 'play', query: 'Sun Set' }]);
});

test('title words, punctuation and non-English text survive a bare reply', () => {
  for (const name of ['Get Out', 'For All Mankind', 'Start Up', 'Milo and Otis', 'Bring It On', 'Amélie', '東京物語']) {
    assert.equal(videoQuery(name, true), name);
    assert.equal(videoQuery('Alexa, ask Milo to play ' + name), name);
  }
  assert.equal(videoQuery('please play Get Out', true), 'Get Out');
  assert.equal(videoQuery('start playing Sun Set', true), 'Sun Set');
});

test('missing titles, control words and music never queue a video', async () => {
  const { invoke, commands } = fixture();
  for (const request of [intent('AMAZON.FallbackIntent'), title(undefined), title('play'), title('  ')]) {
    const reply = await invoke(request);
    assert.equal(reply.outputSpeech.ssml, '<speak>Title?</speak>');
    assert.equal(reply.directives[0].slotToElicit, 'title');
  }
  for (const text of ['cancel', 'stop', 'pause', 'status', 'help', 'play my playlist', 'stream music']) {
    await invoke(title(text, 'IN_PROGRESS'));
  }
  for (const name of ['PowerOnIntent', 'PowerOffIntent']) {
    for (const phrase of languageModel.intents.find((i) => i.name === name).samples)
      assert.equal(videoQuery(phrase, true), '', phrase);
  }
  assert.deepEqual(commands, []);
  await invoke(intent('PowerOnIntent'));
  await invoke(intent('PowerOffIntent'));
  assert.deepEqual(commands, [{ action: 'power_on' }, { action: 'power_off' }]);
});

test('episode-first requests preserve year, number words and the requested subtitle language', () => {
  assert.deepEqual(
    parseRequest('season two, episode twenty one of Sun Set 2019 with Portuguese subtitles'),
    parseRequest('Sun Set 2019 season two episode twenty one with Portuguese subtitles'),
  );
  assert.deepEqual(parseRequest('episode 3 from Sun Set'), parseRequest('Sun Set episode 3'));
  assert.equal(parseRequest('Episode of the Year').title, 'Episode of the Year');
  assert.equal(parseRequest('movie Episode One of Summer').title, 'Episode One of Summer');
  assert.throws(() => parseRequest('season zero episode two of Sun Set'), /out of range/);
});

test('the offline demo parses a full request without network access or a paired device', () => {
  const demo = (phrase) =>
    execFileSync(
      process.execPath,
      [
        '--import=data:text/javascript,delete%20globalThis.fetch',
        fileURLToPath(new URL('../tools/demo.mjs', import.meta.url)),
        '--offline',
        phrase,
      ],
      { encoding: 'utf8', windowsHide: true },
    );
  const request = JSON.parse(demo('Alexa, please ask Milo to play episode five of Sun Set'));
  assert.equal(request.title, 'Sun Set');
  assert.equal(request.episode, 5);
  assert.match(demo('Alexa, use Milo to play my playlist'), /Audio request/);
  assert.match(demo('Alexa, tell Milo to turn on my TV'), /No video title/);
});

test('choices and errors take priority over the short playback acknowledgement', async () => {
  const job = { status: 'failed', error: 'No match.' };
  const { invoke } = fixture({
    submit: () => job,
    choose: (index) => ({ status: 'running', command: { selected: job.choices[index - 1] } }),
  });
  assert.equal((await invoke(title('Unknown'))).outputSpeech.ssml, '<speak>No match.</speak>');
  job.status = 'needs_choice';
  job.choices = [1999, 2019].map((year) => ({ name: 'Wind & Rain', type: 'movie', year }));
  const choice = await invoke(title('Wind and Rain'));
  assert.match(choice.outputSpeech.ssml, /1999.*2019/);
  assert.equal(choice.shouldEndSession, false);
  const reply = await invoke(intent('ChooseIntent', { number: { value: 'two' } }));
  assert.equal(reply.outputSpeech.ssml, '<speak>Playing Wind &amp; Rain.</speak>');
});
