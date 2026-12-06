import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
import { writeSoundAssets } from './sound-assets.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, '..');
const require = createRequire(import.meta.url);
const staging = await mkdtemp(join(tmpdir(), 'moment-in-japan-build-'));
const dist = join(staging, 'dist');
const output = join(here, 'A-Moment-in-Japan.apk');
const tools = process.argv[2];
const models = ['kimono', 'luffy', 'mikasa', 'sakura-tree', 'samurai', 'tanjiro',
  'garden-lantern-low', 'garden-lantern-tall', 'garden-stepping-stones', 'garden-stone-lantern'];

function run(executable, args, environment = process.env) {
  const result = spawnSync(executable, args, { cwd: staging, env: environment, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(executable + ' exited with code ' + result.status);
}

function pngIcon() {
  const size = 256;
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x - size / 2, v = y - size / 2;
    const distance = Math.hypot(u, v);
    const angle = Math.atan2(u, -v);
    const border = 104;
    const petals = 40 + 17 * Math.cos(5 * angle) + 6 * Math.cos(10 * angle);
    const color = distance < 12 ? [247, 209, 144] :
      distance < petals ? [246, 162, 194] : Math.abs(distance - border) < 2 ? [214, 163, 116] : [55, 35, 62];
    const offset = y * (size * 4 + 1) + 1 + x * 4;
    rows.set([...color, 255], offset);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  function chunk(kind, payload) {
    const out = Buffer.alloc(payload.length + 12);
    out.writeUInt32BE(payload.length); out.write(kind, 4); payload.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
    return out;
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

try {
  await mkdir(join(dist, 'models'), { recursive: true });
  for (const name of models) {
    const model = name + '.glb';
    await copyFile(join(source, 'models', model), join(dist, 'models', model));
  }
  await writeSoundAssets(join(dist, 'audio'));
  await writeFile(join(staging, 'icon.png'), pngIcon());
  await writeFile(join(dist, 'index.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>A Moment in Japan</title></head><body><script type="module" src="./exhibit.js"></script></body></html>');
  await writeFile(join(staging, 'iwsdk.config.json'), JSON.stringify({ native: {
    packageId: 'com.daashh3.amomentinjapan',
    appName: 'A Moment in Japan',
    version: '1.0.0',
    icon: './icon.png',
    splash: { background: '#211629' },
    frameRate: 72,
    features: { handTracking: true },
    foveation: { level: 'medium', dynamic: true }
  } }, null, 2));

  const args = [join(source, 'main.js'), '--bundle', '--format=esm', '--platform=browser',
    '--minify-syntax', '--define:__QUEST_APP__=true', '--legal-comments=inline', '--outfile=' + join(dist, 'exhibit.js')];
  if (tools) {
    run(join(tools, 'esbuild', 'esbuild.exe'), args, { ...process.env, NODE_PATH: join(tools, 'node_modules') });
  } else {
    const esbuild = await import('esbuild');
    await esbuild.build({ entryPoints: [join(source, 'main.js')], outfile: join(dist, 'exhibit.js'),
      bundle: true, format: 'esm', minifySyntax: true, define: { __QUEST_APP__: 'true' },
      legalComments: 'inline', nodePaths: [join(here, 'node_modules')] });
  }
  const threeEntry = tools ? join(tools, 'node_modules', 'three') : resolve(dirname(require.resolve('three')), '..');
  await copyFile(join(threeEntry, 'LICENSE'), join(dist, 'THREE-LICENSE.txt'));
  const cli = tools ? join(tools, 'native', 'bin', 'iwer-native.mjs') :
    join(dirname(require.resolve('@iwer/native/package.json')), 'bin', 'iwer-native.mjs');
  run(process.execPath, [cli, 'pack', '--release', '--project', staging, '--out', output]);
} finally {
  await rm(staging, { recursive: true, force: true });
}
