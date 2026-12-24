import { resolveTitle, videoFor, NeedsChoice, audioRequest, parseRequest } from '../catalog.mjs';
import { isControlWord, videoQuery } from '../voice.mjs';

const offline = process.argv[2] === '--offline';
const text = process.argv.slice(offline ? 3 : 2).join(' ') || 'the show The Office 2005 season one episode two';
const query = videoQuery(text, true);
if (!query || isControlWord(query)) {
  console.log('No video title. Try “Alexa, ask Milo to play The General 1926”.');
} else if (audioRequest(query)) {
  console.log('Audio request. Milo would leave the TV alone.');
} else
  try {
    if (offline) {
      console.log(JSON.stringify(parseRequest(query), null, 2));
    } else {
      const result = await videoFor(await resolveTitle(query));
      console.log(
        [
          result.name,
          '(' + result.year + ')',
          result.episode ? 'S' + result.season + ' E' + result.episode : '',
          result.videoName || '',
        ]
          .filter(Boolean)
          .join(' '),
      );
      console.log('Matched ' + result.videoId + ' • catalog lookup only. No playback requested.');
    }
  } catch (error) {
    if (error instanceof NeedsChoice)
      console.table(error.choices.map(({ name, year, type }) => ({ name, year, type })));
    else {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
