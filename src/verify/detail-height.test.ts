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

function createSheetHarness(options: { resetScrollOnClear?: boolean } = {}) {
  class FakeElement {
    dataset: Record<string, string> = {};
    hidden = false;
    parentElement: FakeElement | null = null;
    private classes = new Set<string>();
    private attrs = new Map<string, string>();
    private listeners = new Map<string, Array<(event: Record<string, unknown>) => void>>();
    private children: FakeElement[] = [];
    private styles = new Map<string, string>();
    scrollTop = 0;

    classList = {
      add: (...names: string[]) => { names.forEach(n => this.classes.add(n)); },
      remove: (...names: string[]) => {
        const hadResizing = this.classes.has('is-resizing');
        names.forEach(n => this.classes.delete(n));
        if (options.resetScrollOnClear && hadResizing && names.includes('is-resizing')) {
          scroller.scrollTop = 0;
        }
      },
      contains: (name: string) => this.classes.has(name),
    };

    style = {
      setProperty: (name: string, value: string) => { this.styles.set(name, value); },
      removeProperty: (name: string) => { this.styles.delete(name); },
      get transform() { return ''; },
      set transform(_v: string) {},
      top: '',
      bottom: '',
      height: '',
    };

    get offsetHeight() { return this.getBoundingClientRect().height; }

    addEventListener(type: string, fn: (event: Record<string, unknown>) => void) {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    }

    dispatch(type: string, event: Record<string, unknown> = {}) {
      for (const fn of this.listeners.get(type) ?? []) fn({ target: this, ...event });
    }

    append(child: FakeElement) {
      if (!this.children.includes(child)) this.children.push(child);
      child.parentElement = this;
    }

    after(child: FakeElement) { child.parentElement = this.parentElement; }
    contains(node: FakeElement | null): boolean {
      return node === this || this.children.some(child => child.contains(node));
    }
    closest(_selector: string) { return null; }
    querySelector(selector: string) { return selector === '.detail-sheet-handle' ? handle : null; }
    setAttribute(name: string, value: string) { this.attrs.set(name, value); }
    getBoundingClientRect() {
      if (this === frame) return { top: 0, height: 480 };
      if (this === overlay) return { top: 0, height: 480 };
      const inlineHeight = this.styles.get('--sheet-height');
      if (inlineHeight) return { top: 0, height: Number.parseFloat(inlineHeight) };
      return { top: 0, height: this.dataset.height === 'full' ? 480 : 408 };
    }
  }

  const overlay = new FakeElement();
  const frame = new FakeElement();
  const sheet = new FakeElement();
  const header = new FakeElement();
  const toggle = new FakeElement();
  const handle = new FakeElement();
  const scroller = new FakeElement();
  const bodyChild = new FakeElement();
  header.append(toggle);
  header.append(handle);
  scroller.append(bodyChild);
  sheet.append(header);
  sheet.append(scroller);

  const doc = new FakeElement();
  const win: Record<string, unknown> = {
    Element: FakeElement,
    matchMedia: (query: string) => ({
      matches: query === '(pointer: coarse)',
      addEventListener: () => {},
    }),
    getComputedStyle: () => ({ getPropertyValue: (prop: string) => (prop === '--supports-sheet-height' ? '1' : '') }),
    addEventListener: () => {},
    requestAnimationFrame: (fn: () => void) => { fn(); return 1; },
    cancelAnimationFrame: () => {},
    getSelection: () => null,
    sessionStorage: { getItem: () => null, setItem: () => {} },
  };
  const sandbox = {
    window: win,
    document: doc,
    Element: FakeElement,
    getComputedStyle: win.getComputedStyle,
    sessionStorage: win.sessionStorage,
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  vm.runInNewContext(source, sandbox);
  const create = win.createDetailSheetSwipe as (opts: Record<string, unknown>) => {
    syncViewport: () => void;
    reset: () => void;
  };
  const api = create({
    overlay,
    frame,
    sheet,
    toggle,
    header,
    scroller,
    isOpen: () => true,
    isEnabled: () => true,
    onClose: () => {},
  });
  api.syncViewport();
  return { sheet, toggle, scroller, bodyChild };
}

test('高さ遷移中にスクロール操作がなければ終了時にスクロール位置を保持する', () => {
  const { sheet, toggle, scroller } = createSheetHarness({ resetScrollOnClear: true });
  scroller.scrollTop = 100;
  toggle.dispatch('click', { detail: 1 });
  assert.equal(sheet.classList.contains('is-settling'), true);
  sheet.dispatch('transitionend', { target: sheet, propertyName: 'height' });
  assert.equal(sheet.classList.contains('is-settling'), false);
  assert.equal(scroller.scrollTop, 100);
});

test('高さ遷移中に本文をスクロールした場合は終了時に古い位置へ戻さない', () => {
  const { sheet, toggle, scroller, bodyChild } = createSheetHarness();
  scroller.scrollTop = 100;
  toggle.dispatch('click', { detail: 1 });
  assert.equal(sheet.classList.contains('is-settling'), true);

  // 本文の途中からのタッチ操作＋スクロールを模擬
  sheet.dispatch('touchstart', { target: bodyChild, touches: [{ identifier: 1, clientX: 100, clientY: 200 }] });
  scroller.scrollTop = 180;
  scroller.dispatch('scroll');

  sheet.dispatch('transitionend', { target: sheet, propertyName: 'height' });
  assert.equal(sheet.classList.contains('is-settling'), false);
  assert.equal(scroller.scrollTop, 180);
});

test('scroll イベント発火前に transitionend が届いた場合も新しいスクロール位置を上書きしない', () => {
  const { sheet, toggle, scroller } = createSheetHarness();
  scroller.scrollTop = 100;
  toggle.dispatch('click', { detail: 1 });
  scroller.scrollTop = 180;
  sheet.dispatch('transitionend', { target: sheet, propertyName: 'height' });
  assert.equal(scroller.scrollTop, 180);
});

test('遷移中に別位置へスクロールしてから元の位置に戻した場合は保留復元を破棄する', () => {
  const { sheet, toggle, scroller } = createSheetHarness({ resetScrollOnClear: true });
  scroller.scrollTop = 100;
  toggle.dispatch('click', { detail: 1 });
  scroller.scrollTop = 180;
  scroller.dispatch('scroll');
  scroller.scrollTop = 100;
  scroller.dispatch('scroll');
  sheet.dispatch('transitionend', { target: sheet, propertyName: 'height' });
  // resetScrollOnClear によりクリア時に 0 になるが、保留中の restoreTop が破棄されているため 100 へ再代入されない
  assert.equal(scroller.scrollTop, 0);
});
