// Serves ONE built pack on a local port, for the phone walk (journeys.json + the phone-walk test).
//
//   LKG_KEEP_PACK_DISTS=/tmp/packs node scripts/build_all_packs.js
//   node scripts/walk_server.mjs /tmp/packs/dentistry_v1 4101
//
// A walk is read-only: GET and HEAD are answered, and any other method (a form sent) is refused
// with 405 and a line on stderr, so a walker that ever pressed Send would be seen, not stored.
// /api/* GETs answer {"ok":true} so a page that asks the API on load does not show an error.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const [dir, portText] = process.argv.slice(2);
const port = Number(portText);
if (!dir || !fs.existsSync(path.join(dir, 'index.html')) || !(port > 0)) {
  console.log('NAMED STOP [WALK_SERVER_USAGE] usage: node scripts/walk_server.mjs <built pack dir with index.html> <port>');
  process.exit(2);
}
const ROOT = path.resolve(dir);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jsonl': 'application/x-ndjson', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

http.createServer((req, res) => {
  // The one POST a walk allows: the anonymous screen-number beacon the Memphis intake sends on each page view (no answers, no contact details).
  // It is answered here and stored nowhere. Every other POST is a form being sent, and is refused.
  if (req.method === 'POST' && req.url === '/api/senior-event') {
    console.error('WALK_SERVER_BEACON POST /api/senior-event: answered 204, stored nowhere');
    res.writeHead(204);
    return res.end();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    console.error(`WALK_SERVER_REFUSED ${req.method} ${req.url}: a walk never sends a form`);
    res.writeHead(405, { allow: 'GET, HEAD' });
    return res.end('a walk never sends');
  }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end('bad path'); }
  if (pathname.startsWith('/api/')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"ok":true}'); }
  let file = path.resolve(ROOT, '.' + pathname);
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end('no'); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  return req.method === 'HEAD' ? res.end() : res.end(fs.readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log(`walk server: ${ROOT} on http://127.0.0.1:${port}`));
