// Local test server: builds the site and serves it on http://localhost:3000
// Tip: add ?local to the URL to test with several tabs in ONE browser without internet.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from './build.js';

const root = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), '_site');
const PORT = Number(process.env.PORT ?? 3000);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8' };

await build();
http.createServer(async (req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (pathname.endsWith('/')) pathname += 'index.html'; // check before normalize: on Windows it turns '/' into '\'
  const full = path.join(root, path.normalize(pathname));
  if (full !== root && !full.startsWith(root + path.sep)) return res.writeHead(403).end();
  try {
    const body = await readFile(full);
    res.writeHead(200, { 'content-type': MIME[path.extname(full)] ?? 'application/octet-stream', 'cache-control': 'no-cache' }).end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));
