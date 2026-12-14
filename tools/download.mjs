import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const invoke = promisify(execFile);

export const root = fileURLToPath(new URL('../', import.meta.url));
export const cache = path.join(root, '.cache');
export const win = process.platform === 'win32';
export const archives = [
  [
    'jdk.zip',
    'https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/OpenJDK17U-jdk_x64_windows_hotspot_17.0.21.1_2.zip',
    'eafba0944f777abdc74d5aad16049c9b5a1275b6ce99e2939ba9f7f3e6f08c87',
  ],
  [
    'platform.zip',
    'https://dl.google.com/android/repository/platform-31_r01.zip',
    '1d69fe1d7f9788d82ff3a374faf4f6ccc9d1d372aa84a86b5bcfb517523b0b3f',
  ],
  [
    'build-tools.zip',
    'https://dl.google.com/android/repository/build-tools_r33.0.2-windows.zip',
    'a6e4251410755e64e4668461190ae30bc2d076dfa68ba703353476088bec8c00',
  ],
  [
    'platform-tools.zip',
    'https://dl.google.com/android/repository/platform-tools-latest-windows.zip',
    '89d108360a3bf2924d3bea837239edaccc22fd6ff5befd3787c4348a9fe4f09d',
  ],
];
export const runtime = [
  [
    'tailscale.tgz',
    'https://pkgs.tailscale.com/stable/tailscale_1.106.4_arm.tgz',
    '6ecc5b5f00c904fb2d43c4cde328093e7fce112f3b4a844012d455dc4671550a',
  ],
  ...JSON.parse(fs.readFileSync(path.join(root, 'tools/runtime.json'), 'utf8')).map((p) => [
    'debs/' + p.Package + '.deb',
    'https://packages.termux.dev/apt/termux-main/' + p.Filename,
    p.SHA256,
  ]),
];
async function hash(file) {
  const h = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
async function get([name, url, sha]) {
  const file = path.join(cache, name);
  if (fs.existsSync(file) && (await hash(file)) === sha) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.partial';
  console.log('Fetching ' + name);
  for (let i = 0; i < 3; i++)
    try {
      await invoke(
        win ? 'curl.exe' : 'curl',
        [
          '--proto',
          '=https',
          '--proto-redir',
          '=https',
          '--fail',
          '--silent',
          '--show-error',
          '--location',
          '--max-time',
          '180',
          '-o',
          temp,
          url,
        ],
        { windowsHide: true },
      );
      if ((await hash(temp)) !== sha) throw Error('SHA-256 mismatch');
      fs.renameSync(temp, file);
      return;
    } catch (error) {
      if (i === 2)
        throw Error(name + ' unavailable. ' + error.message + '. See docs/build.md for pinned downloads.');
      await new Promise((r) => setTimeout(r, 1000));
    }
}
export async function download(items) {
  const queue = items.slice();
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length) await get(queue.shift());
    }),
  );
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await download(runtime);
