import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const host = path.dirname(fileURLToPath(import.meta.url)),
  root = path.dirname(host),
  download = path.join(root, '.cache'),
  tar = process.platform === 'win32' ? 'tar.exe' : process.platform === 'darwin' ? '/usr/bin/tar' : 'bsdtar';
const build = process.env.MILO_BUILD;
const stage = path.join(build, 'stage'),
  libs = path.join(build, 'package/lib/armeabi-v7a'),
  assets = path.join(build, 'assets');
for (const p of [stage, libs, assets]) fs.mkdirSync(p, { recursive: true });
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, 'tools/runtime.json'), 'utf8').replace(/^\uFEFF/, ''),
);
const links = [];
for (const p of manifest) {
  const deb = path.join(download, 'debs', p.Package + '.deb');
  if (createHash('sha256').update(fs.readFileSync(deb)).digest('hex') !== p.SHA256)
    throw Error('Invalid package: ' + p.Package);
  const unpack = path.join(build, 'unpack', p.Package);
  fs.mkdirSync(unpack, { recursive: true });
  execFileSync(tar, ['-xf', deb, '-C', unpack, 'data.tar.xz'], { windowsHide: true });
  const archive = path.join(unpack, 'data.tar.xz');
  const list = execFileSync(tar, ['-tvf', archive], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 5e6,
  }).split(/\r?\n/);
  const files = [];
  for (const line of list) {
    const found = line.match(
      / (\.\/data\/data\/com\.termux\/files\/usr\/(?:bin\/(?:node|adb)|lib\/[^/\s]+\.so[^/\s]*|etc\/tls\/cert\.pem))(?: -> (.+))?$/,
    );
    if (!found) continue;
    if (line.startsWith('-')) files.push(found[1]);
    else if (line.startsWith('l') && found[2])
      links.push({ name: path.posix.basename(found[1]), target: path.posix.basename(found[2]) });
  }
  if (files.length)
    execFileSync(tar, ['-xf', archive, '-C', stage, '--no-same-owner', ...files], { windowsHide: true });
}
const prefix = path.join(stage, 'data/data/com.termux/files/usr'),
  map = {};
let i = 0;
for (const name of fs.readdirSync(path.join(prefix, 'lib'))) {
  if (!name.includes('.so')) continue;
  const local = 'libdependency_' + i++ + '.so';
  fs.copyFileSync(path.join(prefix, 'lib', name), path.join(libs, local));
  map[name] = local;
}
for (let pass = 0; pass < 4; pass++)
  for (const link of links) if (map[link.target]) map[link.name] = map[link.target];
for (const name of ['node', 'adb'])
  fs.copyFileSync(path.join(prefix, 'bin', name), path.join(libs, 'lib' + name + '_exec.so'));
const expected = '6ecc5b5f00c904fb2d43c4cde328093e7fce112f3b4a844012d455dc4671550a';
if (
  createHash('sha256')
    .update(fs.readFileSync(path.join(download, 'tailscale.tgz')))
    .digest('hex') !== expected
)
  throw Error('Invalid Tailscale archive');
execFileSync(tar, ['-xf', path.join(download, 'tailscale.tgz'), '-C', stage], { windowsHide: true });
const tail = path.join(stage, 'tailscale_1.106.4_arm');
for (const name of ['tailscale', 'tailscaled'])
  fs.copyFileSync(path.join(tail, name), path.join(libs, 'lib' + name + '_exec.so'));
fs.copyFileSync(path.join(prefix, 'etc/tls/cert.pem'), path.join(assets, 'cert.pem'));
fs.writeFileSync(path.join(assets, 'libraries.json'), JSON.stringify(map));
console.log(
  JSON.stringify({
    libraries: Object.keys(map).length,
    nativeFiles: fs.readdirSync(libs).length,
    nativeBytes: fs.readdirSync(libs).reduce((n, f) => n + fs.statSync(path.join(libs, f)).size, 0),
  }),
);
