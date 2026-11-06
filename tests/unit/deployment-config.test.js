import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function read(relativePath) {
  return readFile(path.join(ROOT, relativePath), 'utf8');
}

test('Cloudflare headers enforce same-origin scripts/styles and override wildcard data caching for manifest', async () => {
  const headers = await read('public/_headers');
  assert.match(headers, /Content-Security-Policy: default-src 'self'; img-src 'self' https:\/\/image\.tmdb\.org data:; script-src 'self'; style-src 'self'; connect-src 'self'; worker-src 'self'/);
  assert.match(headers, /X-Content-Type-Options: nosniff/);
  assert.match(headers, /Referrer-Policy: strict-origin-when-cross-origin/);
  assert.match(headers, /\/assets\/\*[\s\S]*?Cache-Control: public, max-age=31536000, immutable/);
  assert.match(headers, /\/data\/\*[\s\S]*?Cache-Control: public, max-age=31536000, immutable/);
  assert.match(headers, /\/data\/manifest\.json\s+! Cache-Control\s+Cache-Control: no-cache/);
  assert.match(headers, /\/data\/series\/manifest\.json\s+! Cache-Control\s+Cache-Control: no-cache/);
  assert.match(headers, /\/sw\.js\s+Cache-Control: no-cache/);
});

test('web app manifest refers to same-origin PNG icons with correct dimensions', async () => {
  const manifest = JSON.parse(await read('public/manifest.webmanifest'));
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.deepEqual(manifest.icons.map((icon) => icon.sizes), ['192x192', '512x512']);
  for (const icon of manifest.icons) {
    const bytes = await readFile(path.join(ROOT, 'public', icon.src.replace(/^\//, '')));
    assert.equal(bytes.toString('ascii', 1, 4), 'PNG');
    assert.equal(bytes.readUInt32BE(16), Number.parseInt(icon.sizes.split('x')[0], 10));
    assert.equal(bytes.readUInt32BE(20), Number.parseInt(icon.sizes.split('x')[1], 10));
  }
});

test('source HTML has no inline script or style and links the manifest and external stylesheet', async () => {
  const html = await read('index.html');
  assert.doesNotMatch(html, /<script\b(?![^>]*\bsrc\s*=)[^>]*>/i);
  assert.doesNotMatch(html, /<style\b|\sstyle\s*=/i);
  assert.match(html, /<link\s+rel="icon"\s+type="image\/svg\+xml"\s+href="\/favicon\.svg"/);
  assert.match(html, /<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"/);
  assert.match(html, /<link\s+rel="stylesheet"\s+href="\/src\/styles\/index\.css"/);
});

test('CI and catalog update workflows use fixture validation, isolated cache branch and explicit publication authorization', async () => {
  const ci = await read('.github/workflows/ci.yml');
  assert.match(ci, /branches-ignore: \[data-cache\]/);
  assert.match(ci, /pull_request:/);
  assert.match(ci, /npm ci/);
  assert.match(ci, /npm run build:data -- --fixtures/);
  assert.match(ci, /npm run validate -- --fixtures/);
  assert.match(ci, /npm run build/);
  assert.match(ci, /npm run check:budgets/);

  const update = await read('.github/workflows/update-catalog.yml');
  assert.match(update, /cron: ['"]\d+ \d+ \* \* \d+['"]/);
  assert.match(update, /workflow_dispatch:/);
  assert.match(update, /if: github\.ref == 'refs\/heads\/main' && vars\.DATA_PUBLICATION_AUTHORIZED == 'true'/);
  assert.match(update, /git -C "\$worktree" add -f --all data-cache/);
  assert.match(update, /git -C "\$worktree" push origin HEAD:refs\/heads\/data-cache/);
  assert.match(update, /cloudflare\/wrangler-action@v3/);
  assert.ok(update.indexOf('Require explicit authorization') < update.indexOf('Persist enrichment cache'));
  assert.ok(update.indexOf('Check transfer budgets') < update.indexOf('Deploy Cloudflare Pages'));
  assert.doesNotMatch(update, /actions\/cache/);
});
