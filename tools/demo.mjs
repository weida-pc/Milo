import { resolveTitle, videoFor, NeedsChoice, audioRequest } from '../catalog.mjs';

const query = process.argv.slice(2).join(' ') || 'the show The Office 2005 season one episode two';
if (audioRequest(query)) {
  console.log('Audio request. Milo would leave the TV alone.');
} else
  try {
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
  } catch (error) {
    if (error instanceof NeedsChoice)
      console.table(error.choices.map(({ name, year, type }) => ({ name, year, type })));
    else {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
