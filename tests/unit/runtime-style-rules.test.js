import test from 'node:test';
import assert from 'node:assert/strict';
import { createRuntimeStyleRules } from '../../src/utils/runtime-style-rules.js';

function createSheet() {
  const rules = [];
  return {
    href: 'https://app.example/src/styles/index.css',
    get cssRules() { return rules; },
    insertRule(text, index) {
      const selectorText = text.slice(0, text.indexOf('{')).trim();
      rules.splice(index, 0, { selectorText, style: {} });
      return index;
    },
    deleteRule(index) { rules.splice(index, 1); },
  };
}

test('runtime grid dimensions are written to a same-origin external stylesheet and removed on destroy', () => {
  const sheet = createSheet();
  const documentRef = {
    styleSheets: [sheet],
    location: { origin: 'https://app.example' },
    baseURI: 'https://app.example/',
  };
  const controller = createRuntimeStyleRules(documentRef);
  controller.setSpacerHeight(12_345);
  controller.setCardTransform(2, 40, 720);
  assert.equal(sheet.cssRules.length, 2);
  assert.equal(sheet.cssRules[0].selectorText, '.movie-grid__spacer');
  assert.equal(sheet.cssRules[0].style.height, '12345px');
  assert.equal(sheet.cssRules[1].selectorText, '.movie-card[data-ahme-slot="2"]');
  assert.equal(sheet.cssRules[1].style.transform, 'translate3d(40px, 720px, 0)');
  controller.destroy();
  assert.equal(sheet.cssRules.length, 0);
});

test('runtime style rules are looked up once per selector, not rescanned on every frame', () => {
  const sheet = createSheet();
  const rules = sheet.cssRules;
  let reads = 0;
  Object.defineProperty(sheet, 'cssRules', { get() { reads += 1; return rules; } });
  const controller = createRuntimeStyleRules({
    styleSheets: [sheet],
    location: { origin: 'https://app.example' },
    baseURI: 'https://app.example/',
  });
  controller.setCardTransform(0, 10, 20);
  const readsAfterFirstCall = reads;
  controller.setCardTransform(0, 30, 40);
  assert.equal(reads, readsAfterFirstCall);
  assert.equal(rules.length, 1);
  assert.equal(rules[0].style.transform, 'translate3d(30px, 40px, 0)');
  controller.destroy();
  assert.equal(rules.length, 0);
});

test('runtime style rules reject stylesheets from another origin', () => {
  const sheet = createSheet();
  sheet.href = 'https://third-party.example/styles.css';
  assert.throws(() => createRuntimeStyleRules({
    styleSheets: [sheet],
    location: { origin: 'https://app.example' },
    baseURI: 'https://app.example/',
  }), /same-origin application stylesheet/);
});
