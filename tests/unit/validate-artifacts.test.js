import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runBuild } from '../../scripts/build-catalog.js';
import { validateArtifacts } from '../../scripts/validate.js';
import { createFixtureProviders } from '../fixtures/providers.js';
import { decode } from '../../src/shared/catalog-format.js';

const now = new Date('2026-10-30T00:00:00.000Z');

async function fixtureArtifacts() {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ahme-validate-test-'));
  try {
    const report = await runBuild({
      providers: createFixtureProviders(),
      now,
      cacheDir: path.join(tempDir, 'cache'),
      dataDir: path.join(tempDir, 'data'),
      overrides: { sequel: {}, exclude: new Set() },
      publish: false,
      logger: { log() {}, error() {} },
    });
    return report.artifacts;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Recompute content-addressed names/version after tampering, like a real build would. */
function rehash(artifacts) {
  const manifest = structuredClone(artifacts.manifest);
  manifest.files = {
    catalog: `catalog.${sha256(artifacts.catalogBytes)}.bin`,
    titles: `titles.${sha256(artifacts.titlesBytes)}.txt`,
    posters: `posters.${sha256(artifacts.postersBytes)}.bin`,
    tmdbIds: `tmdb-ids.${sha256(artifacts.tmdbIdsBytes)}.bin`,
    synopses: artifacts.synopsisShards.map(
      (bytes, index) => `synopses-${String(index).padStart(4, '0')}.${sha256(bytes)}.bin`,
    ),
  };
  const versionBuilder = createHash('sha256')
    .update('catalog\0').update(artifacts.catalogBytes)
    .update('titles\0').update(artifacts.titlesBytes)
    .update('posters\0').update(artifacts.postersBytes)
    .update('tmdb-ids\0').update(artifacts.tmdbIdsBytes);
  for (const bytes of artifacts.synopsisShards) versionBuilder.update('synopses\0').update(bytes);
  manifest.version = versionBuilder.digest('hex');
  return { ...artifacts, manifest };
}

function tampered(artifacts, mutate) {
  const copy = {
    manifest: structuredClone(artifacts.manifest),
    catalogBytes: new Uint8Array(artifacts.catalogBytes),
    titlesBytes: new Uint8Array(artifacts.titlesBytes),
    postersBytes: new Uint8Array(artifacts.postersBytes),
    tmdbIdsBytes: new Uint8Array(artifacts.tmdbIdsBytes),
    synopsisShards: artifacts.synopsisShards.map((bytes) => new Uint8Array(bytes)),
  };
  mutate(copy, decode(copy.catalogBytes));
  return rehash(copy);
}

test('validator accepts the fixture artifacts and rejects manifest shape errors', async () => {
  const artifacts = await fixtureArtifacts();
  assert.equal((await validateArtifacts(artifacts)).count, 2);

  const badVersion = structuredClone(artifacts);
  badVersion.manifest.formatVersion = 999;
  await assert.rejects(validateArtifacts(badVersion), /formatVersion mismatch/);

  const badCount = structuredClone(artifacts);
  badCount.manifest.count = 3;
  await assert.rejects(validateArtifacts(badCount), /count does not match/);

  const duplicatePopular = structuredClone(artifacts);
  duplicatePopular.manifest.topPopularIds = [20, 20];
  await assert.rejects(validateArtifacts(duplicatePopular), /must not contain duplicates/);

  const badAssignments = structuredClone(artifacts);
  badAssignments.manifest.assignments.flags.popularBit = 6;
  await assert.rejects(validateArtifacts(badAssignments), /assignments do not match/);
});

test('validator rejects content whose hash does not match its filename', async () => {
  const artifacts = await fixtureArtifacts();
  const copy = { ...artifacts, catalogBytes: new Uint8Array(artifacts.catalogBytes) };
  copy.catalogBytes[copy.catalogBytes.length - 1] ^= 0xff;
  await assert.rejects(validateArtifacts(copy), /content hash does not match/);
});

test('validator rejects tampered records even with recomputed hashes', async () => {
  const artifacts = await fixtureArtifacts();

  // The tt5595168 shape: healthy votes/rating, very low metascore, not popular.
  const hidden = tampered(artifacts, (copy, decoded) => {
    copy.manifest.topPopularIds = [];
    copy.catalogBytes[decoded.offsets.metascores + 1] = 35;
    copy.catalogBytes[decoded.offsets.flags + 1] &= ~0b0000_0011; // border none for metascore 35
    copy.catalogBytes[decoded.offsets.flags + 1] &= ~0b0010_0000; // not popular anymore
  });
  await assert.rejects(validateArtifacts(hidden), /Hidden-rule violation.*metascore 35/);

  const border = tampered(artifacts, (copy, decoded) => {
    copy.catalogBytes[decoded.offsets.flags] ^= 0b0000_0001;
  });
  await assert.rejects(validateArtifacts(border), /Border flag mismatch/);

  const duplicate = tampered(artifacts, (copy, decoded) => {
    new DataView(copy.catalogBytes.buffer).setUint32(decoded.offsets.ids + 4, 10, true);
  });
  await assert.rejects(validateArtifacts(duplicate), /duplicate IMDb numeric id/);

  const oldYear = tampered(artifacts, (copy, decoded) => {
    new DataView(copy.catalogBytes.buffer).setUint16(decoded.offsets.years, 1900, true);
  });
  await assert.rejects(validateArtifacts(oldYear), /Year outside allowed range/);

  const reserved = tampered(artifacts, (copy, decoded) => {
    copy.catalogBytes[decoded.offsets.flags] |= 0b0100_0000;
  });
  await assert.rejects(validateArtifacts(reserved), /Reserved flag bits/);

  const badPoster = tampered(artifacts, (copy) => {
    copy.postersBytes[0] = 0x2f; // '/'
  });
  await assert.rejects(validateArtifacts(badPoster), /Invalid poster hash/);
});

test('validator rejects tampered sidecars even with recomputed hashes', async () => {
  const artifacts = await fixtureArtifacts();

  const duplicateTmdb = tampered(artifacts, (copy) => {
    new DataView(copy.tmdbIdsBytes.buffer).setUint32(4, 101, true);
  });
  await assert.rejects(validateArtifacts(duplicateTmdb), /Duplicate TMDB id 101/);

  const shortTmdb = { ...artifacts, tmdbIdsBytes: artifacts.tmdbIdsBytes.subarray(0, 4) };
  await assert.rejects(validateArtifacts(shortTmdb), /tmdb-ids size mismatch/);

  const missingShard = { ...artifacts, synopsisShards: [] };
  await assert.rejects(validateArtifacts(missingShard), /Synopsis shard count mismatch/);
});
