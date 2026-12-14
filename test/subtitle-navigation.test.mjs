import test from 'node:test';
import assert from 'node:assert/strict';
import { Device, nodeText, parseUi } from '../device.mjs';
const row = (text, y, focused = false) =>
  `<node focusable="true" focused="${focused}" text="${text}" bounds="[717,${y}][1203,${y + 84}]"/>`;

test('subtitle selection follows its label when scrolling changes row coordinates', async () => {
  const first = parseUi(
    '<hierarchy>' + row('OpenSubtitles v3', 250, true) + row('Milo Subtitles', 334) + '</hierarchy>',
  );
  const shifted = parseUi(
    '<hierarchy>' + row('Milo Subtitles', 250, true) + row('Different provider', 334) + '</hierarchy>',
  );
  const keys = [];
  const fake = { key: async (key) => keys.push(key), ui: async () => shifted };
  const result = await Device.prototype.focusSubtitleRow.call(fake, first, 717, first[1]);
  assert.equal(nodeText(result.find((n) => n.focused === 'true')), 'Milo Subtitles');
  assert.deepEqual(keys, [20]);
});

test('identical subtitle provider pages do not end the search before the custom provider', async () => {
  let moves = 0;
  const nodes = () =>
    parseUi(
      '<hierarchy>' +
        row(moves < 15 ? 'OpenSubtitles v3' : 'Milo Subtitles', 250, true) +
        row('OpenSubtitles v3', 334) +
        '</hierarchy>',
    );
  const fake = {
    key: async (key) => {
      assert.equal(key, 20);
      moves++;
    },
    ui: async () => nodes(),
  };
  fake.focusSubtitleColumn = Device.prototype.focusSubtitleColumn.bind(fake);
  const result = await Device.prototype.findSubtitleProvider.call(fake, nodes(), 'Milo Subtitles');
  assert.equal(moves, 15);
  assert.ok(result.some((n) => nodeText(n) === 'Milo Subtitles'));
});

test('provider search re-reads the list after moving from language to provider column', async () => {
  const initial = parseUi(
    '<hierarchy><node focusable="true" focused="true" text="English" bounds="[332,317][697,401]"/>' +
      row('Milo Subtitles', 838) +
      '</hierarchy>',
  );
  let moves = 0;
  const changed = () =>
    parseUi(
      '<hierarchy>' + row(moves < 2 ? 'OpenSubtitles v3' : 'Milo Subtitles', 250, true) + '</hierarchy>',
    );
  const keys = [];
  const fake = {
    key: async (key) => {
      keys.push(key);
      moves++;
    },
    ui: async () => changed(),
  };
  fake.focusSubtitleColumn = Device.prototype.focusSubtitleColumn.bind(fake);
  const result = await Device.prototype.findSubtitleProvider.call(fake, initial, 'Milo Subtitles');
  assert.equal(keys[0], 22);
  assert.ok(keys.includes(20));
  assert.equal(nodeText(result.find((n) => n.focused === 'true')), 'Milo Subtitles');
});
