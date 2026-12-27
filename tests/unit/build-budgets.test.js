import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { checkBudgets } from '../../scripts/check-budgets.js';

test('budget checker includes modulepreloads and reports data sizes as not measured when catalog is absent', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ahme-budget-test-'));
  const distDir = path.join(root, 'dist');
  const dataDir = path.join(root, 'public-data');
  const messages = [];
  try {
    await mkdir(path.join(distDir, 'assets'), { recursive: true });
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(distDir, 'index.html'), '<link rel="stylesheet" href="/assets/main.css"><link rel="modulepreload" href="/assets/chunk.js"><script type="module" src="/assets/main.js"></script>');
    await writeFile(path.join(distDir, 'assets/main.css'), 'body{color:white}');
    await writeFile(path.join(distDir, 'assets/chunk.js'), 'export const chunk = 1;');
    await writeFile(path.join(distDir, 'assets/main.js'), 'console.log(1);');
    const result = await checkBudgets({ distDir, dataDir, logger: { log: (...args) => messages.push(args), warn: (...args) => messages.push(args) } });
    assert.deepEqual(result.initialJavaScriptFiles, ['/assets/main.js', '/assets/chunk.js']);
    assert.equal(result.catalogAndTitles, null);
    assert.equal(messages.some((entry) => String(entry[0]).includes('not measured')), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('budget checker fails when compressed catalog and titles exceed the hard limit', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ahme-budget-overflow-'));
  const distDir = path.join(root, 'dist');
  const dataDir = path.join(root, 'public-data');
  try {
    await mkdir(path.join(distDir, 'assets'), { recursive: true });
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(distDir, 'index.html'), '<link rel="stylesheet" href="/assets/main.css"><script type="module" src="/assets/main.js"></script>');
    await writeFile(path.join(distDir, 'assets/main.css'), 'a{}');
    await writeFile(path.join(distDir, 'assets/main.js'), 'x');
    await writeFile(path.join(dataDir, 'manifest.json'), JSON.stringify({ files: { catalog: 'catalog.synthetic.bin', titles: 'titles.synthetic.txt' } }));
    await writeFile(path.join(dataDir, 'catalog.synthetic.bin'), randomBytes(520 * 1024));
    await writeFile(path.join(dataDir, 'titles.synthetic.txt'), randomBytes(8 * 1024));
    await assert.rejects(() => checkBudgets({ distDir, dataDir, logger: { log() {}, warn() {} } }), /Catalog \+ titles gzip budget exceeded/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('budget checker rejects initial JavaScript above 25 KiB gzip', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ahme-budget-js-overflow-'));
  const distDir = path.join(root, 'dist');
  const dataDir = path.join(root, 'public-data');
  try {
    await mkdir(path.join(distDir, 'assets'), { recursive: true });
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(distDir, 'index.html'), '<script type="module" src="/assets/main.js"></script><link rel="stylesheet" href="/assets/main.css">');
    await writeFile(path.join(distDir, 'assets/main.js'), randomBytes(27 * 1024));
    await writeFile(path.join(distDir, 'assets/main.css'), 'body{}');
    await assert.rejects(() => checkBudgets({ distDir, dataDir, logger: { log() {}, warn() {} } }), /Initial JavaScript gzip budget exceeded/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('budget checker rejects CSS above 10 KiB gzip', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ahme-budget-css-overflow-'));
  const distDir = path.join(root, 'dist');
  const dataDir = path.join(root, 'public-data');
  try {
    await mkdir(path.join(distDir, 'assets'), { recursive: true });
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(distDir, 'index.html'), '<script type="module" src="/assets/main.js"></script><link rel="stylesheet" href="/assets/main.css">');
    await writeFile(path.join(distDir, 'assets/main.js'), 'console.log(1);');
    await writeFile(path.join(distDir, 'assets/main.css'), randomBytes(12 * 1024));
    await assert.rejects(() => checkBudgets({ distDir, dataDir, logger: { log() {}, warn() {} } }), /CSS gzip budget exceeded/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('budget checker warns above 300 KiB catalog gzip and still allows sizes below 500 KiB', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ahme-budget-catalog-warning-'));
  const distDir = path.join(root, 'dist');
  const dataDir = path.join(root, 'public-data');
  const warnings = [];
  try {
    await mkdir(path.join(distDir, 'assets'), { recursive: true });
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(distDir, 'index.html'), '<script type="module" src="/assets/main.js"></script><link rel="stylesheet" href="/assets/main.css">');
    await writeFile(path.join(distDir, 'assets/main.js'), 'console.log(1);');
    await writeFile(path.join(distDir, 'assets/main.css'), 'body{}');
    await writeFile(path.join(dataDir, 'catalog.synthetic.bin'), randomBytes(320 * 1024));
    await writeFile(path.join(dataDir, 'titles.synthetic.txt'), 'fixture title\n');
    await writeFile(path.join(dataDir, 'manifest.json'), JSON.stringify({ files: { catalog: 'catalog.synthetic.bin', titles: 'titles.synthetic.txt' } }));
    const result = await checkBudgets({ distDir, dataDir, logger: { log() {}, warn: (message) => warnings.push(message) } });
    assert.ok(result.catalogAndTitles.combinedGzip > 300 * 1024);
    assert.ok(result.catalogAndTitles.combinedGzip < 500 * 1024);
    assert.equal(warnings.some((message) => message.includes('catalog + titles gzip size')), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('budget checker also budgets lazy/worker JavaScript chunks not referenced by index.html', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ahme-budget-lazy-'));
  const distDir = path.join(root, 'dist');
  const dataDir = path.join(root, 'public-data');
  try {
    await mkdir(path.join(distDir, 'assets'), { recursive: true });
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(distDir, 'index.html'), '<script type="module" src="/assets/main.js"></script><link rel="stylesheet" href="/assets/main.css">');
    await writeFile(path.join(distDir, 'assets/main.js'), 'console.log(1);');
    await writeFile(path.join(distDir, 'assets/main.css'), 'body{}');
    await writeFile(path.join(distDir, 'assets/catalog.worker-abc.js'), 'console.log(2);');
    const result = await checkBudgets({ distDir, dataDir, logger: { log() {}, warn() {} } });
    assert.deepEqual(result.lazyJavaScriptFiles, ['/assets/catalog.worker-abc.js']);
    assert.ok(result.lazyJavaScript.gzip > 0);

    await writeFile(path.join(distDir, 'assets/catalog.worker-abc.js'), randomBytes(10 * 1024));
    await assert.rejects(
      () => checkBudgets({ distDir, dataDir, logger: { log() {}, warn() {} } }),
      /Lazy JavaScript \(worker\) gzip budget exceeded/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
