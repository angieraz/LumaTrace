/**
 * Shared Playwright helpers for research browser experiments.
 * Does not import or call production enhancement methods.
 */
import fs from 'fs';
import path from 'path';
import { spawn, spawnSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '../..');
export const DATA_DIR = path.join(ROOT, 'research', 'data');
export const MANIFEST_PATH = path.join(ROOT, 'research', 'manifests', 'degrade_manifest.json');
export const SCORE_PAIR = path.join(__dirname, 'score_pair.py');

export function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(' ')} exited with ${code}`));
    });
  });
}

export async function ensurePlaywright() {
  const require = createRequire(import.meta.url);
  try {
    return require('playwright');
  } catch {
    console.log('Installing playwright (chromium) for research experiments…');
    await run('npm', ['install', '--no-save', 'playwright@1.49.1'], ROOT);
    await run(
      process.execPath,
      [path.join(ROOT, 'node_modules', 'playwright', 'cli.js'), 'install', 'chromium'],
      ROOT
    );
    return require(path.join(ROOT, 'node_modules', 'playwright'));
  }
}

export function csvEscape(value) {
  const s = value == null ? '' : String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function writeJson(filePath, data) {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  try {
    fs.rmSync(filePath, { force: true });
  } catch {
    // ignore
  }
  fs.renameSync(tmp, filePath);
}

export function writeCsv(filePath, fields, rows) {
  const lines = [fields.join(',')];
  for (const row of rows) {
    lines.push(fields.map((key) => csvEscape(row[key])).join(','));
  }
  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
}

export function loadJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function emptyMetrics() {
  return {
    sharpness: '',
    noise: '',
    contrast: '',
    dynamicRange: '',
    clipping: '',
    resolution: '',
  };
}

export function metricsFromQm(qm, side) {
  const key = side === 'original' ? 'original' : 'enhanced';
  const rows = (qm && qm.qualityRows) || {};
  return {
    sharpness: (rows.sharpness && rows.sharpness[key]) || '',
    noise: (rows.noise && rows.noise[key]) || '',
    contrast: (rows.contrast && rows.contrast[key]) || '',
    dynamicRange: (rows.dynamicRange && rows.dynamicRange[key]) || '',
    clipping: (rows.clipping && rows.clipping[key]) || '',
    resolution: (rows.resolution && rows.resolution[key]) || '',
  };
}

export function pythonCmd() {
  return process.env.PYTHON || 'python';
}

export function scoreAgainstReference(refPath, restoredPath) {
  const proc = spawnSync(
    pythonCmd(),
    [SCORE_PAIR, '--ref', refPath, '--restored', restoredPath],
    { encoding: 'utf8', cwd: ROOT }
  );
  const stdout = (proc.stdout || '').trim();
  const stderr = (proc.stderr || '').trim();
  if (!stdout) {
    return { ok: false, error: stderr || `score_pair.py exited ${proc.status}` };
  }
  try {
    return JSON.parse(stdout.split('\n').filter(Boolean).pop());
  } catch (err) {
    return { ok: false, error: `score_pair parse failed: ${err.message}; stdout=${stdout}` };
  }
}

export async function startDevServer() {
  const { createDevServer } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'dev-server.mjs')).href);
  const server = createDevServer({ rootDir: ROOT });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

export function sampleMeanStd(values) {
  const finite = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const n = finite.length;
  if (n === 0) return { n: 0, mean: null, std: null, report: 'n/a (n=0)' };
  const mean = finite.reduce((a, b) => a + b, 0) / n;
  const std = n > 1 ? Math.sqrt(finite.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  return {
    n,
    mean,
    std,
    report: `${mean.toFixed(4)} ± ${std.toFixed(4)} (n=${n})`,
  };
}

export function parseNumber(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
