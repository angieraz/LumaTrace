/**
 * LumaTrace local development server (Node built-ins only).
 * Serves the project root on port 4173 with path traversal protection.
 */
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_PORT = 4173;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

function contentType(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

/**
 * Resolve a URL path to a file inside ROOT. Returns null if outside root.
 */
export function resolveSafePath(urlPath, rootDir = ROOT) {
  const decoded = decodeURIComponent((urlPath || '/').split('?')[0].split('#')[0]);
  const relative = decoded.replace(/^\/+/, '');
  const candidate = path.resolve(rootDir, relative || 'index.html');
  const rootWithSep = rootDir.endsWith(path.sep) ? rootDir : rootDir + path.sep;
  if (candidate !== rootDir && !candidate.startsWith(rootWithSep)) {
    return null;
  }
  return candidate;
}

export function createDevServer(options = {}) {
  const rootDir = path.resolve(options.rootDir || ROOT);
  const server = http.createServer((req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      let filePath = resolveSafePath(req.url || '/', rootDir);
      if (!filePath) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
        const rootWithSep = rootDir.endsWith(path.sep) ? rootDir : rootDir + path.sep;
        if (!filePath.startsWith(rootWithSep) && filePath !== rootDir) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
      }

      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const type = contentType(filePath);
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      console.error('[LumaTrace] server error:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    }
  });

  return server;
}

function start() {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const server = createDevServer({ rootDir: ROOT });

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.error(
        `[LumaTrace] Port ${port} is already in use. Stop the other process or set PORT to another value.`
      );
    } else {
      console.error('[LumaTrace] Failed to start development server:', err.message || err);
    }
    process.exit(1);
  });

  server.listen(port, () => {
    console.log(`[LumaTrace] Dev server running at http://localhost:${port}/`);
    console.log(`[LumaTrace] Open http://localhost:${port}/frontend/`);
    console.log(`[LumaTrace] Serving root: ${ROOT}`);
  });
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  start();
}
