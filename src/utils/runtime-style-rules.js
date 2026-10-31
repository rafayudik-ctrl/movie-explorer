/**
 * Updates rules in the same-origin external application stylesheet.
 * Using CSSOM on an external sheet avoids creating CSP-blocked style attributes.
 */
export function createRuntimeStyleRules(documentRef = globalThis.document) {
  if (!documentRef?.styleSheets) throw new TypeError('A document with stylesheets is required.');
  const origin = documentRef.location?.origin ?? globalThis.location?.origin;
  let sheet = null;
  for (const candidate of documentRef.styleSheets) {
    if (!candidate.href) continue;
    try {
      if (origin && new URL(candidate.href, documentRef.baseURI).origin !== origin) continue;
      void candidate.cssRules;
      sheet = candidate;
      break;
    } catch {
      // Cross-origin or not-yet-readable stylesheets are not eligible.
    }
  }
  if (!sheet) throw new Error('The same-origin application stylesheet is unavailable; grid layout cannot satisfy the strict style CSP.');

  const managedSelectors = new Set();
  // Rules are looked up once per selector; scanning the whole stylesheet for
  // every card on every scroll frame is needless work on slow machines.
  const ruleCache = new Map();

  function getRule(selector) {
    const cachedRule = ruleCache.get(selector);
    if (cachedRule) return cachedRule;
    const rules = sheet.cssRules;
    let rule = null;
    for (let index = 0; index < rules.length; index += 1) {
      if (rules[index].selectorText === selector) {
        rule = rules[index];
        break;
      }
    }
    if (!rule) {
      sheet.insertRule(`${selector} {}`, rules.length);
      managedSelectors.add(selector);
      rule = sheet.cssRules[sheet.cssRules.length - 1];
    }
    ruleCache.set(selector, rule);
    return rule;
  }

  function setSpacerHeight(height) {
    getRule('.movie-grid__spacer').style.height = `${Math.max(0, Number(height) || 0)}px`;
  }

  function setCardTransform(slot, x, y) {
    const selector = `.movie-card[data-ahme-slot="${slot}"]`;
    getRule(selector).style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }

  function destroy() {
    const indexes = [];
    for (let index = 0; index < sheet.cssRules.length; index += 1) {
      if (managedSelectors.has(sheet.cssRules[index].selectorText)) indexes.push(index);
    }
    for (let index = indexes.length - 1; index >= 0; index -= 1) sheet.deleteRule(indexes[index]);
    managedSelectors.clear();
    ruleCache.clear();
  }

  return Object.freeze({ setSpacerHeight, setCardTransform, destroy });
}
