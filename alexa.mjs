import Alexa from 'ask-sdk-core';
import { audioRequest, parseRequest } from './catalog.mjs';
import { isControlWord, videoQuery } from './voice.mjs';

function listenForTitle(response, prompt = 'Title?') {
  return response
    .speak(prompt)
    .addElicitSlotDirective('title', {
      name: 'PlayIntent',
      confirmationStatus: 'NONE',
      slots: { title: { name: 'title', confirmationStatus: 'NONE' } },
    })
    .withShouldEndSession(false)
    .getResponse();
}

function acknowledgement(job, query) {
  let name = job?.title?.name || job?.command?.selected?.name;
  if (!name && query) {
    const parsed = parseRequest(query);
    name = parsed.title || (parsed.reference === 'next' ? 'the next episode' : '');
  }
  if (!name || name.length > 100) return 'Starting playback.';
  return 'Playing ' + name + (/[.!?]$/.test(name) ? '' : '.');
}

const words = { one: 1, first: 1, two: 2, second: 2, three: 3, third: 3, four: 4, fourth: 4 };
const escapeXml = (text) =>
  String(text).replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c],
  );
export function statusSpeech(job) {
  if (!job) return 'No movie request has been made yet.';
  if (job.status === 'needs_choice')
    return (
      'I found several matches. ' +
      job.choices
        .map((x, i) => `${i + 1}, ${x.name}, ${x.year}, ${x.director ? 'directed by ' + x.director : x.type}`)
        .join('. ') +
      '. Say choose one, choose two, or give a more specific title.'
    );
  if (['queued', 'running'].includes(job.status))
    return `I am still ${job.command?.action?.startsWith('power_') ? 'checking the TV power' : job.events.at(-1)?.event === 'resolving_title' ? 'looking up the title' : 'starting playback'}. Ask Milo for status in a moment.`;
  if (job.status === 'playing' || job.status === 'playing_with_warning')
    return `${job.title.name} is playing. ${job.subtitles?.warning || (job.subtitles?.selected && job.subtitles.selected !== 'player' ? job.subtitles.selected + ' subtitles selected.' : '')} ${job.warning || ''}`.trim();
  if (job.status === 'completed')
    return job.power
      ? job.power.confirmed
        ? `The TV confirmed it is ${job.power.state}.`
        : 'The TV power command was sent, but its power state is not confirmed.'
      : job.command.action === 'subtitles'
        ? `${job.subtitles.selected} subtitles selected.`
        : 'Done.';
  return job.error || 'The request did not finish.';
}
export function createSkill(controller, config, options = {}) {
  let builder = Alexa.SkillBuilders.custom();
  if (config.skillId) builder = builder.withSkillId(config.skillId);
  return builder
    .addRequestHandlers({
      canHandle: () => true,
      async handle(input) {
        const envelope = input.requestEnvelope,
          request = envelope.request;
        const account = envelope.context?.System?.user?.userId || envelope.session?.user?.userId;
        if (options.pairing && !config.alexaUserId)
          return options.pairing.launch(envelope, input.responseBuilder);
        if (config.alexaUserId && account !== config.alexaUserId)
          throw new Error('This account is not paired with the TV.');
        options.onAuthorized?.(envelope);
        const response = input.responseBuilder;
        const say = (text) => response.speak(escapeXml(text)).getResponse();
        const report = (job) =>
          job?.status === 'needs_choice'
            ? response
                .speak(escapeXml(statusSpeech(job)))
                .reprompt('Which number would you like to watch?')
                .getResponse()
            : say(statusSpeech(job));
        if (request.type === 'SessionEndedRequest') return response.getResponse();
        if (request.type === 'LaunchRequest') return listenForTitle(response, '<break time="100ms"/>');
        if (request.type !== 'IntentRequest') return say('Please ask me to play a title.');
        const confirmPlay = async (job, query) => {
          // Catch fast matches, choices and errors without waiting for the whole stream to start.
          const deadline = Date.now() + 1600;
          while (job?.status === 'running' && !job.title && !job.command?.selected && Date.now() < deadline)
            await new Promise((resolve) => setTimeout(resolve, 80));
          if (['needs_choice', 'failed', 'cancelled', 'interrupted'].includes(job?.status)) return report(job);
          return response
            .speak(escapeXml(acknowledgement(job, query)))
            .withShouldEndSession(true)
            .getResponse();
        };
        const name = request.intent.name,
          slots = request.intent.slots || {},
          id = request.requestId;
        if (name === 'AMAZON.HelpIntent')
          return response
            .speak(
              'Say play The General nineteen twenty six. You can also say pause, resume, status, or ask for a subtitle language.',
            )
            .reprompt('What would you like to watch?')
            .getResponse();
        if (name === 'StatusIntent') {
          const latest = controller.latest();
          if (latest && !['playing', 'playing_with_warning', 'completed'].includes(latest.status))
            return report(latest);
          if (latest?.command?.action?.startsWith('power_') && config.power.mode === 'cec') {
            try {
              const state = (await controller.device.hdmi('status', { wakeSource: false })).tvPowerStatus;
              return say(
                state === 0
                  ? 'The TV reports it is on.'
                  : state === 1
                    ? 'The TV reports standby.'
                    : state === 2
                      ? 'The TV is turning on.'
                      : state === 3
                        ? 'The TV is turning off.'
                        : 'The TV did not report its current power state.',
              );
            } catch {
              return say('I could not confirm the TV power state just now.');
            }
          }
          let timer;
          try {
            const session = await Promise.race([
              controller.device.session(),
              new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('Device timed out')), 2000);
              }),
            ]);
            const title = /description=(.+?)(?:, null|$)/.exec(session.metadata || '')?.[1] || 'the video';
            if (session.state === 3) return say(`Your TV is playing ${title} in Stremio.`);
            if (session.state === 2) return say(`Your TV has paused ${title} in Stremio.`);
            if (session.state === 6) return say(`Your TV is buffering ${title} in Stremio.`);
            return say('Stremio has no active playback on your TV.');
          } catch {
            return say('I could not check playback on your TV just now.');
          } finally {
            clearTimeout(timer);
          }
        }
        if (name === 'ChooseIntent') {
          const value = slots.number?.value;
          return confirmPlay(controller.choose(Number(value) || words[value?.toLowerCase()], id));
        }
        const map = {
          PlayIntent: 'play',
          'AMAZON.PauseIntent': 'pause',
          'AMAZON.ResumeIntent': 'resume',
          'AMAZON.StopIntent': 'stop',
          'AMAZON.CancelIntent': 'stop',
          PowerOnIntent: 'power_on',
          PowerOffIntent: 'power_off',
          SubtitlesIntent: 'subtitles',
        };
        const action = map[name];
        if (!action) return listenForTitle(response);
        if (action.startsWith('power_') && !['webhook', 'cec'].includes(config.power.mode))
          return say('TV power is not connected yet. I can control playback, but TV power is not ready.');
        const command = { action };
        if (action === 'play') {
          command.query = videoQuery(slots.title?.value, request.dialogState === 'IN_PROGRESS');
          if (!command.query) return listenForTitle(response);
          if (isControlWord(command.query)) return response.withShouldEndSession(true).getResponse();
          if (audioRequest(command.query))
            return response
              .speak('For music or audio, ask Alexa directly.')
              .withShouldEndSession(true)
              .getResponse();
        }
        if (action === 'subtitles') {
          const language = (slots.language?.value || '').toLowerCase();
          command.preference = language.trim();
        }
        const job = controller.submit(command, id);
        if (action === 'play') return confirmPlay(job, command.query);
        return say(
          action === 'subtitles'
            ? 'Selecting the subtitles.'
            : action === 'resume'
              ? 'Resuming.'
              : action.startsWith('power_')
                ? 'Sending the TV power command.'
                : 'Pausing.',
        );
      },
    })
    .addErrorHandlers({
      canHandle: () => true,
      handle(input, error) {
        return input.responseBuilder
          .speak(escapeXml(error.message || 'The TV controller encountered a problem.'))
          .getResponse();
      },
    })
    .create();
}
