import test from 'node:test';
import assert from 'node:assert/strict';
import { isAvailableAtHome } from '../../src/domain/home-availability.js';

test('digital, physical and TV releases in home regions count as available', () => {
  for (const type of [4, 5, 6]) {
    assert.equal(isAvailableAtHome({
      today: '2026-10-30',
      releases: [{ region: 'BR', type, releaseDate: '2026-10-29' }],
    }), true);
  }
});

test('future releases and releases outside home regions do not count directly', () => {
  assert.equal(isAvailableAtHome({
    today: '2026-10-30',
    releases: [{ region: 'JP', type: 4, releaseDate: '2026-10-01' }],
    fallbackDays: 180,
  }), false);
  assert.equal(isAvailableAtHome({
    today: '2026-10-30',
    releases: [{ region: 'US', type: 4, releaseDate: '2026-11-01' }],
  }), false);
});

test('fallback applies only after strictly more than configured days', () => {
  const releases = [{ region: 'JP', type: 3, releaseDate: '2026-04-03' }];
  assert.equal(isAvailableAtHome({ releases, today: '2026-09-30', fallbackDays: 180 }), false);
  assert.equal(isAvailableAtHome({ releases, today: '2026-10-01', fallbackDays: 180 }), true);
});

test('supports nested TMDB-style release_dates', () => {
  assert.equal(isAvailableAtHome({
    today: '2026-10-30',
    releases: [{
      iso_3166_1: 'US',
      release_dates: [{ type: 4, release_date: '2026-10-20T00:00:00.000Z' }],
    }],
  }), true);
});
