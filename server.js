import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/diff.js', ['diff.js', 'text/javascript']],
  ['/diff-view.js', ['diff-view.js', 'text/javascript']],
  ['/model.js', ['model.js', 'text/javascript']],
  ['/view.js', ['view.js', 'text/javascript']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);
const policy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'",
  'connect-src http: https:', "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');
const port = Number(process.env.PORT ?? 3000);
const server = createServer((request, response) => {
  response.setHeader('Content-Security-Policy', policy);
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'no-cache');
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const asset = assets.get(request.url.split('?', 1)[0]);
  if (!asset) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    return;
  }
  const [file, type] = asset;
  const stream = createReadStream(new URL(`./${file}`, import.meta.url));
  stream.once('error', () => response.writeHead(500).end('Could not read the app asset.'));
  stream.once('open', () => {
    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
    if (request.method === 'HEAD') {
      stream.destroy();
      response.end();
    } else {
      response.once('close', () => stream.destroy());
      stream.pipe(response);
    }
  });
});

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${port} is already in use. Set PORT to another port and try again.`
    : error.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Spec Navigator is available at http://127.0.0.1:${server.address().port}`);
});
