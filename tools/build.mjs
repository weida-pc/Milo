import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { archives, cache, download, root, runtime, win } from './download.mjs';

const dir = (p) => {
  fs.mkdirSync(p, { recursive: true, mode: 0o700 });
  return p;
};
const exe = win ? '.exe' : '';
const env = process.env;
const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
const bundled = win && !sdk;
export const apk = path.join(root, 'dist/Milo.apk');
export function findAdb() {
  return (
    env.MILO_SETUP_ADB ||
    (sdk
      ? path.join(sdk, 'platform-tools', 'adb' + exe)
      : win
        ? fs.existsSync(path.join(cache, 'sdk/platform-tools/adb.exe'))
          ? path.join(cache, 'sdk/platform-tools/adb.exe')
          : 'adb.exe'
        : 'adb')
  );
}
const toolDir = path.join(cache, 'sdk');
const tools = bundled ? path.join(toolDir, 'android-13') : path.join(sdk || '.', 'build-tools', '33.0.2');
const platform = bundled
  ? path.join(toolDir, 'android-12/android.jar')
  : path.join(sdk || '.', 'platforms/android-31/android.jar');
const jdk = bundled ? path.join(toolDir, 'jdk-17.0.21.1+2') : env.JAVA_HOME;
const javaTool = (name) => (jdk ? path.join(jdk, 'bin', name + exe) : name);
const run = (file, args, options = {}) =>
  execFileSync(file, args, { cwd: root, stdio: 'inherit', windowsHide: true, ...options });
const java = (name, ...args) => run(javaTool(name), args);
const npm = (prefix) =>
  run(process.execPath, [
    env.npm_execpath,
    'ci',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--prefix',
    prefix,
  ]);
const inputFiles = [
  'server.mjs',
  'config.mjs',
  'pairing.mjs',
  'controller.mjs',
  'catalog.mjs',
  'device.mjs',
  'direct-playback.mjs',
  'alexa.mjs',
  'subtitle-addon.mjs',
  'tv-power.mjs',
  'continue-show.mjs',
  'package.json',
  'package-lock.json',
];

async function prepareSDK() {
  if (!bundled) {
    if (!sdk || !fs.existsSync(platform) || !fs.existsSync(tools))
      throw Error('Install platform android-31 and build-tools 33.0.2 in ANDROID_HOME. See docs/build.md.');
    return;
  }
  if (env.MILO_ACCEPT_ANDROID_SDK !== 'yes')
    throw Error(
      'Read https://developer.android.com/studio/terms and run npm run setup, or provide your own Android SDK.',
    );
  await download(archives);
  if (!fs.existsSync(path.join(toolDir, 'complete'))) {
    dir(toolDir);
    for (const [name] of archives) run('tar.exe', ['-xf', path.join(cache, name), '-C', toolDir]);
    fs.writeFileSync(path.join(toolDir, 'complete'), '33.0.2');
  }
}
function dex(build, name, sources, api) {
  const classes = dir(path.join(build, name + '-classes')),
    out = dir(path.join(build, name + '-dex'));
  java(
    'javac',
    '-encoding',
    'UTF-8',
    '-source',
    '8',
    '-target',
    '8',
    '-cp',
    platform,
    '-d',
    classes,
    ...sources,
  );
  const compiled = fs
    .readdirSync(classes, { recursive: true })
    .filter((f) => f.endsWith('.class'))
    .map((f) => path.join(classes, f));
  java(
    'java',
    '-cp',
    path.join(tools, 'lib/d8.jar'),
    'com.android.tools.r8.D8',
    '--release',
    '--min-api',
    api,
    '--lib',
    platform,
    '--output',
    out,
    ...compiled,
  );
  return path.join(out, 'classes.dex');
}
function sign(input) {
  const privateDir = dir(path.join(root, '.local'));
  const keystore = path.join(privateDir, 'milo.p12'),
    password = path.join(privateDir, 'password');
  const passFile = 'file:' + password;
  if (!fs.existsSync(keystore)) {
    if (!fs.existsSync(password))
      fs.writeFileSync(password, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    java(
      'keytool',
      '-genkeypair',
      '-alias',
      'milo',
      '-keyalg',
      'RSA',
      '-keysize',
      '3072',
      '-validity',
      '10000',
      '-storetype',
      'PKCS12',
      '-keystore',
      keystore,
      '-storepass:file',
      password,
      '-dname',
      'CN=Milo local build',
    );
  }
  const signer = path.join(tools, 'lib/apksigner.jar');
  dir(path.dirname(apk));
  java('java', '-jar', signer, 'sign', '--ks', keystore, '--ks-pass', passFile, '--out', apk, input);
  java('java', '-jar', signer, 'verify', apk);
  console.log(
    'Verified dist/Milo.apk   SHA-256 ' + createHash('sha256').update(fs.readFileSync(apk)).digest('hex'),
  );
}
export async function build() {
  if (!env.npm_execpath) throw Error('Use npm run build.');
  await prepareSDK();
  await download(runtime);
  const work = fs.mkdtempSync(path.join(cache, 'build-'));
  const backend = dir(path.join(work, 'backend'));
  const host = path.join(root, 'android-host'),
    matter = path.join(host, 'matter');
  console.log('Preparing the TV runtime and isolated production dependencies…');
  run(process.execPath, ['android-host/prepare-runtime.mjs'], { env: { ...env, MILO_BUILD: work } });
  for (const file of inputFiles) fs.copyFileSync(path.join(root, file), path.join(backend, file));
  for (const file of ['demo/manifest.json', 'demo/stream/movie/tt0017925.json']) {
    dir(path.dirname(path.join(backend, file)));
    fs.copyFileSync(path.join(root, file), path.join(backend, file));
  }
  npm(backend);
  npm(matter);
  run(process.execPath, ['android-host/matter/build.mjs']);
  fs.copyFileSync(path.join(matter, 'dist/matter-tv.mjs'), path.join(backend, 'matter-tv.mjs'));
  const helpers = dir(path.join(backend, 'android'));
  for (const [name, file] of [
    ['ShowPosition', 'show-position'],
    ['HdmiPower', 'hdmi-power'],
  ])
    fs.copyFileSync(dex(work, name, ['android/' + name + '.java'], '26'), path.join(helpers, file + '.dex'));
  const assets = path.join(work, 'assets');
  java('jar', 'cf', path.join(assets, 'backend.zip'), '-C', backend, '.');
  const sources = fs
    .readdirSync(path.join(host, 'src'), { recursive: true })
    .filter((f) => f.endsWith('.java'))
    .map((f) => path.join(host, 'src', f));
  const dexFile = dex(work, 'host', sources, '26');
  const unsigned = path.join(work, 'unsigned.apk'),
    aligned = path.join(work, 'aligned.apk');
  run(path.join(tools, 'aapt' + exe), [
    'package',
    '-f',
    '-M',
    path.join(host, 'AndroidManifest.xml'),
    '-S',
    path.join(host, 'res'),
    '-I',
    platform,
    '-A',
    assets,
    '-F',
    unsigned,
  ]);
  java(
    'jar',
    'uf',
    unsigned,
    '-C',
    path.dirname(dexFile),
    'classes.dex',
    '-C',
    path.join(work, 'package'),
    'lib',
  );
  run(path.join(tools, 'zipalign' + exe), ['-f', '4', unsigned, aligned]);
  sign(aligned);
  // Only remove the new, private staging directory created by this build.
  if (
    path.dirname(work) !== cache ||
    !/^build-[a-zA-Z0-9]{6}$/.test(path.basename(work)) ||
    path.dirname(fs.realpathSync(work)) !== fs.realpathSync(cache) ||
    fs.lstatSync(work).isSymbolicLink()
  )
    throw Error('Unexpected staging directory');
  fs.rmSync(work, { recursive: true });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await build();
