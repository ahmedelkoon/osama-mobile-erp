import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = process.cwd();

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

test('ui-smoke: App.tsx keeps every React hook strictly above early returns (prevents React error #310)', () => {
  const src = read('src/App.tsx');
  const firstEarlyReturn = src.indexOf('if (routeMode === \'store\') {');
  assert.ok(firstEarlyReturn > 0, 'Expected routeMode early return in App.tsx');

  const afterEarlyReturn = src.slice(firstEarlyReturn);
  const hookAfterReturn = afterEarlyReturn.match(
    /\b(useState|useEffect|useRef|useCallback|useMemo)\s*(<[^>]+>)?\s*\(/
  );
  assert.equal(
    hookAfterReturn,
    null,
    `Found React hook after early return in App.tsx: ${hookAfterReturn?.[0] || ''}`
  );
});

test('ui-smoke: Layout.tsx keeps adhkar and whatsapp_inbox out of the main navigation dock', () => {
  const src = read('src/components/Layout.tsx');
  assert.match(src, /i\.id !== 'whatsapp_inbox'/);
  assert.match(src, /i\.id !== 'adhkar'/);
});

test('ui-smoke: Phase 0.2 closeTab permanently removes local POS draft with exact confirmation text', () => {
  const src = read('src/App.tsx');
  assert.match(src, /سيتم إلغاء الفاتورة غير المحفوظة نهائياً\. متابعة؟/);
  assert.match(src, /localStorage\.removeItem\(draftStorageKey\)/);
});

test('ui-smoke: Phase 0.3 F12 only runs completed checkout, ignores repeat keys, and uses synchronous ref lock', () => {
  const src = read('src/pages/PosPage.tsx');
  assert.match(src, /if \(e\.repeat\) return;/);
  assert.match(src, /submittingLockRef\.current/);
  assert.match(src, /e\.key === 'F12'[\s\S]{0,160}handleCheckoutRef\.current\('completed'/);
  assert.doesNotMatch(src, /e\.key === 'F12'[\s\S]{0,160}'held'/);
});
