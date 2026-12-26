/**
 * Stage 5.2A — NAFNet-GoPro-w32 vendored artifact smoke checks.
 * Does not load ORT Web, register methods, or touch Upscale/UI.
 */
import assert from 'assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'vendor', 'models', 'nafnet-gopro-w32');
const onnxPath = path.join(dir, 'nafnet-gopro-w32.onnx');
const expectedSha =
  '4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936';
const expectedBytes = 68893222;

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

console.log('NAFNet model verification (5.2A)\n');

test('vendor directory exists', () => {
  assert.ok(fs.existsSync(dir));
});

test('required provenance files present', () => {
  for (const f of [
    'nafnet-gopro-w32.onnx',
    'SHA256SUMS',
    'LICENSE',
    'NOTICE.md',
    'MODEL_CARD.md',
    'export_nafnet.py',
    'nafnet_arch.py',
    'verify.json',
  ]) {
    assert.ok(fs.existsSync(path.join(dir, f)), `missing ${f}`);
  }
});

test('ONNX byte size', () => {
  assert.equal(fs.statSync(onnxPath).size, expectedBytes);
});

test('ONNX SHA-256 matches pinned digest', () => {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(onnxPath)).digest('hex');
  assert.equal(hash, expectedSha);
});

test('SHA256SUMS sidecar agrees', () => {
  const line = fs.readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8').trim();
  assert.ok(line.startsWith(expectedSha));
});

test('verify.json records parity pass', () => {
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'verify.json'), 'utf8'));
  assert.equal(report.pth_sha256, '19394e6155d12ef6371d1d57496f87f0ec88f92bdffa27c0792690722d5d1a5c');
  assert.equal(report.onnx_inspect.opset, 17);
  assert.equal(report.onnx_inspect.inputs[0].name, 'input');
  assert.equal(report.onnx_inspect.outputs[0].name, 'output');
  assert.ok(report.parity_ok === true);
  assert.ok(report.parity_max_abs < 5e-4);
});

test('research verification doc exists with VERIFIED verdict', () => {
  const doc = fs.readFileSync(
    path.join(root, 'docs', 'research', 'NAFNET_MODEL_VERIFICATION.md'),
    'utf8'
  );
  assert.ok(doc.includes('### VERIFIED'));
  assert.ok(doc.includes(expectedSha));
});

test('AI Deblurring is registered in the engine under the production method id', () => {
  const engine = fs.readFileSync(path.join(root, 'core', 'engine.js'), 'utf8');
  assert.ok(engine.includes('ai-deblur-nafnet-gopro-w32'));
  assert.ok(engine.includes('registerNafnetDeblurMethod'));
  assert.ok(engine.includes('releaseNafnetDeblur'));
  const method = fs.readFileSync(path.join(root, 'core', 'methods', 'nafnet-deblur.js'), 'utf8');
  assert.ok(method.includes("id: METHOD_ID") || method.includes('ai-deblur-nafnet-gopro-w32'));
  assert.ok(method.includes('AI Deblurring'));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
