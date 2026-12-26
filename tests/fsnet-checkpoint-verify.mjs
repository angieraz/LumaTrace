/**
 * Stage 7.3A — FSNet GoPro checkpoint provenance smoke checks.
 * Does not load ORT Web, register methods, or touch NAFNet / Restormer / UI.
 */
import assert from 'assert/strict';
import crypto from 'crypto';
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'vendor', 'models', 'fsnet');
const pklPath = path.join(dir, 'gopro.pkl');
const expectedSha =
  '565efc0c9691efd28ac07a10f6540321e7b1db1301e940ee1306f59c156fa876';
const expectedBytes = 53531557;

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${name}`);
    console.log(`    ${err.message}`);
  }
}

console.log('FSNet checkpoint verification (7.3A)\n');

test('vendor directory exists', () => {
  assert.ok(fs.existsSync(dir));
});

test('required provenance files present', () => {
  for (const f of [
    'gopro.pkl',
    'SHA256SUMS',
    'LICENSE',
    'NOTICE.md',
    'MODEL_CARD.md',
    'FSNet.py',
    'layers.py',
    'verify.json',
  ]) {
    assert.ok(fs.existsSync(path.join(dir, f)), `missing ${f}`);
  }
});

test('no invented DPDD / defocus weight file', () => {
  const names = fs.readdirSync(dir).map((n) => n.toLowerCase());
  for (const banned of ['dpdd.pkl', 'defocus.pkl', 'dpdd.pth', 'defocus.pth']) {
    assert.ok(!names.includes(banned), `unexpected ${banned}`);
  }
});

test('gopro.pkl byte size', () => {
  assert.equal(fs.statSync(pklPath).size, expectedBytes);
});

test('gopro.pkl SHA-256 matches pin', () => {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(pklPath)).digest('hex');
  assert.equal(hash, expectedSha);
});

test('SHA256SUMS sidecar agrees', () => {
  const text = fs.readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8');
  assert.ok(text.includes(expectedSha));
  assert.ok(text.includes('gopro.pkl'));
});

test('LICENSE is MIT (Yuning Cui 2023)', () => {
  const lic = fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8');
  assert.ok(lic.includes('MIT License'));
  assert.ok(lic.includes('Yuning Cui'));
});

test('verify.json records GoPro motion identity and missing defocus', () => {
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'verify.json'), 'utf8'));
  assert.equal(report.ok, true);
  assert.equal(report.measured.sha256, expectedSha);
  assert.equal(report.measured.n_tensors, 1012);
  assert.equal(report.expected.task, 'motion_deblurring');
  assert.equal(report.defocus_checkpoint.acquired, false);
});

test('research verification doc exists', () => {
  const doc = fs.readFileSync(
    path.join(root, 'docs', 'research', 'FSNET_CHECKPOINT_VERIFICATION.md'),
    'utf8'
  );
  assert.ok(doc.includes('Stage 7.3A'));
  assert.ok(/VERIFIED/.test(doc));
  assert.ok(doc.includes('DPDD'));
});

test('python identity check passes', () => {
  const r = spawnSync('python', [path.join(root, 'scripts', 'fsnet', 'verify_checkpoint.py')], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
