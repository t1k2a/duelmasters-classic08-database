/** カード詳細の可視領域補正、2段階の高さ切り替え、下スワイプによる終了。 */
(function () {
  'use strict';

  const INTERACTIVE_SELECTOR = [
    'a[href]', 'button', 'input', 'select', 'textarea', 'label', 'summary',
    '[contenteditable=""]', '[contenteditable="true"]', '[role="button"]',
  ].join(',');
  // 方向判定に使う最小移動量（CSS px）。これ未満の揺れではドラッグを成立させない。
  const DIRECTION_SLOP = 8;
  // 戻りアニメーション（transition）が transitionend を発火しない場合の保険。
  const SETTLE_FALLBACK_MS = 400;

  function findTouch(list, identifier) {
    for (let i = 0; i < list.length; i++) {
      if (list[i].identifier === identifier) return list[i];
    }
    return null;
  }

  function hasTextSelection() {
    const selection = window.getSelection && window.getSelection();
    return Boolean(selection && !selection.isCollapsed && String(selection).length);
  }

  function isZoomed() {
    const viewport = window.visualViewport;
    return Boolean(viewport && viewport.scale > 1.01);
  }

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function reachedDistance(distance, gap) {
    return distance >= Math.max(DIRECTION_SLOP, Math.min(50, gap / 2));
  }

  function createDetailSheetSwipe(options) {
    const overlay = options.overlay || null;
    const frame = options.frame || null;
    const sheet = options.sheet;
    const header = options.header;
    const scroller = options.scroller;
    const isOpen = options.isOpen || (() => Boolean(overlay && !overlay.classList.contains('hidden')));
    const isEnabled = options.isEnabled || (() => true);
    const onClose = options.onClose;
    const threshold = options.threshold ?? 100;
    if (!sheet || !header || !scroller || typeof onClose !== 'function') return null;

    let gesture = null;
    let settleTimer = 0;
    let viewportRaf = 0;

    const toggle = options.toggle;
    const handle = header.querySelector('.detail-sheet-handle');
    const coarse = window.matchMedia('(pointer: coarse)');
    const storageKey = 'dmc08:detailHeight:v1';
    let full = false;
    let enabled = false;
    let resizeRaf = 0;
    let suppressTap = false;
    try {
      full = sessionStorage.getItem(storageKey) === 'full';
    } catch { /* 保存不可の場合もページ内の選択は保持する。 */ }

    function applyMode() {
      if (enabled) sheet.dataset.height = full ? 'full' : 'normal';
      else delete sheet.dataset.height;
      if (!toggle || !handle) return;
      toggle.hidden = !enabled;
      if (enabled) {
        if (!toggle.contains(handle)) toggle.append(handle);
        toggle.setAttribute('aria-label', full ? 'カード詳細を通常の高さに戻す' : 'カード詳細を全画面にする');
      } else if (toggle.contains(handle)) {
        toggle.after(handle);
      }
    }

    function syncMode() {
      const active = Boolean(toggle && handle && frame && coarse.matches && isEnabled()
        && getComputedStyle(sheet).getPropertyValue('--supports-sheet-height').trim() === '1');
      if (active === enabled) return;
      reset();
      enabled = active;
      applyMode();
    }

    // 短い本文では通常高が上限より低いため、実際のレイアウトから両端を決める。
    function measure() {
      const top = scroller.scrollTop;
      if (full) sheet.dataset.height = 'normal';
      const normal = sheet.getBoundingClientRect().height;
      if (full) sheet.dataset.height = 'full';
      scroller.scrollTop = top;
      const max = frame.getBoundingClientRect().height;
      return { top, normal, max, start: full ? max : normal };
    }

    function setHeight(height, top) {
      sheet.style.setProperty('--sheet-height', height + 'px');
      sheet.classList.add('is-resizing');
      scroller.scrollTop = top;
    }

    function finishResize(bounds, next) {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = 0;
      sheet.classList.remove('is-dragging');
      const start = sheet.getBoundingClientRect().height;
      const end = next ? bounds.max : bounds.normal;
      setHeight(start, bounds.top);
      restoreTop = bounds.top;
      settleScrollTop = null;
      if (full !== next) {
        full = next;
        applyMode();
        try { sessionStorage.setItem(storageKey, sheet.dataset.height); } catch { /* メモリで継続 */ }
      }
      if (prefersReducedMotion() || Math.abs(start - end) < 0.5) {
        clearSettle();
        scroller.scrollTop = bounds.top;
        return;
      }
      sheet.classList.add('is-settling');
      void sheet.offsetHeight;
      setHeight(end, bounds.top);
      settleScrollTop = scroller.scrollTop;
      settleTimer = setTimeout(clearSettle, SETTLE_FALLBACK_MS);
    }

    // 指のドラッグに続く合成クリックだけを抑止し、別のポインター操作には持ち越さない。
    toggle?.addEventListener('pointerdown', () => { suppressTap = false; });
    toggle?.addEventListener('click', event => {
      if (!enabled || gesture || (event.detail && suppressTap)) return;
      clearSettle();
      finishResize(measure(), !full);
    });
    coarse.addEventListener('change', syncMode);

    function clearViewportOverride() {
      if (!frame) return;
      frame.style.top = '';
      frame.style.bottom = '';
      frame.style.height = '';
    }

    function syncViewport() {
      if (!overlay || !frame) return;
      syncMode();
      if (!isOpen()) {
        clearViewportOverride();
        return;
      }
      const vv = window.visualViewport;
      if (!vv) return;
      // ピンチズーム中は画面のパン・拡大を妨げない。
      if (vv.scale > 1.01) return;

      const overlayRect = overlay.getBoundingClientRect();
      const overlayHeight = overlayRect.height;
      if (overlayHeight <= 0) return;

      const topOffset = Math.max(0, Math.round(vv.offsetTop - overlayRect.top));
      const vvHeight = Math.round(vv.height);
      const needsClamp = topOffset > 1 || (vvHeight > 0 && vvHeight < overlayHeight - 1);
      if (!needsClamp) {
        clearViewportOverride();
        return;
      }

      const clampedHeight = Math.max(0, Math.min(vvHeight, Math.round(overlayHeight - topOffset)));
      frame.style.top = `${topOffset}px`;
      frame.style.bottom = 'auto';
      frame.style.height = `${clampedHeight}px`;
    }

    function scheduleViewportSync() {
      if (!isOpen() || viewportRaf) return;
      viewportRaf = window.requestAnimationFrame(() => {
        viewportRaf = 0;
        syncViewport();
        if (gesture?.bounds && frame.getBoundingClientRect().height !== gesture.bounds.max) reset();
      });
    }

    function setOffset(px) {
      sheet.style.transform = px > 0 ? `translate3d(0, ${px}px, 0)` : '';
    }

    let restoreTop = null;
    let settleScrollTop = null;
    function onScroll() {
      if (restoreTop !== null && scroller.scrollTop !== settleScrollTop) restoreTop = null;
    }
    function clearSettle() {
      clearTimeout(settleTimer);
      settleTimer = 0;
      const top = restoreTop !== null && (settleScrollTop === null || scroller.scrollTop === settleScrollTop) ? restoreTop : null;
      restoreTop = null;
      settleScrollTop = null;
      sheet.classList.remove('is-settling', 'is-resizing');
      sheet.style.removeProperty('--sheet-height');
      if (top !== null && scroller.scrollTop !== top) scroller.scrollTop = top;
    }

    function settle() {
      sheet.classList.remove('is-dragging');
      if (!sheet.style.transform) return;
      if (prefersReducedMotion()) {
        clearSettle();
        setOffset(0);
        return;
      }
      sheet.classList.add('is-settling');
      setOffset(0);
      clearTimeout(settleTimer);
      settleTimer = setTimeout(clearSettle, SETTLE_FALLBACK_MS);
    }

    function cancel() {
      const current = gesture;
      gesture = null;
      suppressTap = true;
      if (!current?.dragging) return;
      if (current.resize) finishResize(current.bounds, full);
      else settle();
    }

    function reset() {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = 0;
      gesture = null;
      clearSettle();
      sheet.classList.remove('is-dragging');
      setOffset(0);
      if (viewportRaf) {
        window.cancelAnimationFrame(viewportRaf);
        viewportRaf = 0;
      }
      if (!isOpen()) clearViewportOverride();
    }

    function canDragFromBody(fromHeader) {
      return fromHeader || scroller.scrollTop <= 0;
    }

    function onTouchStart(event) {
      if (event.touches.length !== 1) {
        // 2本目の指（ピンチ等）が加わったらドラッグを中止して元に戻す。
        cancel();
        return;
      }
      gesture = null;
      suppressTap = false;
      if (!isEnabled() || isZoomed() || hasTextSelection()) {
        suppressTap = true;
        return;
      }
      const rawTarget = event.target;
      // iOS Safari 等ではテキストノードが target になることがあるため親要素へフォールバックする。
      const target = rawTarget instanceof Element ? rawTarget : rawTarget && rawTarget.parentElement;
      if (!target || (target.closest(INTERACTIVE_SELECTOR) && !toggle?.contains(target))) return;
      const fromHeader = header.contains(target);
      if (!fromHeader && !(scroller.contains(target) && scroller.scrollTop <= 0)) return;
      const touch = event.touches[0];
      clearSettle();
      gesture = {
        bounds: enabled ? measure() : null,
        identifier: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        fromHeader,
        dragging: false,
        offset: 0,
      };
    }

    function onTouchMove(event) {
      if (!gesture) return;
      if (event.touches.length !== 1) {
        cancel();
        return;
      }
      const touch = findTouch(event.touches, gesture.identifier);
      if (!touch) {
        cancel();
        return;
      }
      const dx = touch.clientX - gesture.startX;
      const dy = touch.clientY - gesture.startY;

      if (!gesture.dragging) {
        if (Math.abs(dx) < DIRECTION_SLOP && Math.abs(dy) < DIRECTION_SLOP) {
          return;
        }
        suppressTap = true;
        const expand = enabled && !full && gesture.fromHeader && dy < 0;
        if (Math.abs(dx) > Math.abs(dy) || (!expand && dy <= 0) || !canDragFromBody(gesture.fromHeader)) {
          gesture = null;
          return;
        }
        gesture.resize = expand || (enabled && full);
        gesture.direction = expand ? -1 : 1;
        gesture.dragging = true;
        clearSettle();
        sheet.classList.add('is-dragging');
      }

      if (event.cancelable) event.preventDefault();
      gesture.offset = dy;
      if (gesture.resize) {
        if (!resizeRaf) {
          resizeRaf = requestAnimationFrame(() => {
            resizeRaf = 0;
            if (!gesture?.resize) return;
            const { start, normal, max, top } = gesture.bounds;
            setHeight(Math.max(normal, Math.min(max, start - gesture.offset)), top);
          });
        }
        return;
      }
      setOffset(gesture.offset);
    }

    function onTouchEnd(event) {
      if (!gesture) return;
      if (event.touches.length > 0) {
        // 別の指が残っている（複数指操作）場合は閉じない。
        cancel();
        return;
      }
      const current = gesture;
      gesture = null;
      if (!current.dragging) return;
      const touch = findTouch(event.changedTouches, current.identifier);
      const offset = touch ? touch.clientY - current.startY : current.offset;
      if (current.resize) {
        const { max, normal } = current.bounds;
        const change = reachedDistance(offset * current.direction, max - normal);
        finishResize(current.bounds, change ? !full : full);
        return;
      }
      if (offset >= threshold) {
        reset();
        onClose();
      } else {
        settle();
      }
    }

    function onDocumentTouchStart(event) {
      if (gesture && event.touches.length !== 1) {
        // 2本目の指がシート外（背景など）に加わった場合も複数指操作としてキャンセルする。
        cancel();
      }
    }

    function onTransitionEnd(event) {
      if (event.target === sheet && ['transform', 'height'].includes(event.propertyName)) clearSettle();
    }

    document.addEventListener('touchstart', onDocumentTouchStart, { capture: true, passive: true });
    sheet.addEventListener('touchstart', onTouchStart, { passive: true });
    sheet.addEventListener('touchmove', onTouchMove, { passive: false });
    sheet.addEventListener('touchend', onTouchEnd, { passive: true });
    sheet.addEventListener('touchcancel', cancel, { passive: true });
    sheet.addEventListener('transitionend', onTransitionEnd);
    scroller.addEventListener('scroll', onScroll, { passive: true });

    if (overlay && frame) {
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', scheduleViewportSync);
        window.visualViewport.addEventListener('scroll', scheduleViewportSync);
      }
      window.addEventListener('resize', scheduleViewportSync);
      window.addEventListener('orientationchange', scheduleViewportSync);
    }

    return { reset, syncViewport, threshold };
  }

  createDetailSheetSwipe.reachedDistance = reachedDistance;
  window.createDetailSheetSwipe = createDetailSheetSwipe;
})();
