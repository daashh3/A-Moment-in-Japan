const { createReadStream } = require('node:fs');
const { stat } = require('node:fs/promises');
const { createServer } = require('node:http');
const { networkInterfaces } = require('node:os');
const { join } = require('node:path');

const port = 8001;
const host = process.argv[2] || '127.0.0.1';
const privateIpv4 = /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/;
const localAddresses = Object.values(networkInterfaces()).flat().map(({ address }) => address);

if (host !== '127.0.0.1' && (!privateIpv4.test(host) || !localAddresses.includes(host))) {
  console.error('Use 127.0.0.1 or a private IPv4 address assigned to this computer.');
  process.exit(1);
}

const html = 'text/html; charset=utf-8';
const files = new Map([
  ['/', ['index.html', html]],
  ['/index.html', ['index.html', html]],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/main.js', ['main.js', 'text/javascript; charset=utf-8']]
]);
for (const name of [
  'kimono', 'luffy', 'mikasa', 'sakura-tree', 'samurai', 'tanjiro',
  'garden-lantern-low', 'garden-lantern-tall', 'garden-stepping-stones', 'garden-stone-lantern'
]) {
  const file = `models/${name}.glb`;
  files.set('/' + file, [file, 'model/gltf-binary']);
}

const server = createServer(async (request, response) => {
  const pathname = request.url.split('?', 1)[0];
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (pathname === '/favicon.ico') {
    response.writeHead(204).end();
    return;
  }
  const asset = files.get(pathname);
  if (!asset) {
    response.writeHead(404).end();
    return;
  }
  const file = join(__dirname, asset[0]);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    'Content-Type': asset[1],
    'Content-Length': info.size,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  createReadStream(file).on('error', () => response.destroy()).pipe(response);
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${port} is already in use on ${host}.`
    : error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => console.log(`A Moment in Japan · http://${host}:${port}/`));
