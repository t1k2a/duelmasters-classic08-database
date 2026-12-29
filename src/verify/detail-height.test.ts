import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../public/js/detail-sheet-swipe.js', import.meta.url), 'utf8');
const reached = vm.runInNewContext(source + '\nwindow.createDetailSheetSwipe.reachedDistance', { window: {} }) as
  (distance: number, gap: number) => boolean;

for (const [gap, limit] of [[72, 36], [120, 50], [73, 36.5], [12, 8]]) {
  test('高さの差 ' + gap + 'px の切り替え境界', () => {
    assert.equal(reached(limit - 0.5, gap), false);
    assert.equal(reached(limit, gap), true);
    assert.equal(reached(limit + 1, gap), true);
    assert.equal(reached(-limit, gap), false);
  });
}
