/**
 * カード詳細ボトムシートの可視領域補正と下スワイプ閉じる (#150)。
 *
 * - 可視領域補正: iOS Safari 等で fixed オーバーレイより visualViewport が小さい
 *   （URLバー・キーボード等）場合のみ、シート枠を visualViewport に合わせて
 *   ヘッダーと×ボタンが画面外に出ないようにする。ピンチズーム中（scale > 1.01）は介入しない。
 * - 下スワイプ閉じる: 1本指で、ヘッダー（ハンドル含む）または最上部までスクロール済みの本文から
 *   始めた下方向のドラッグだけを扱う。本文の途中から始めたジェスチャーは通常スクロールに任せる。
 * - ドラッグ成立後にのみ preventDefault し、上方向・横方向のスクロール、ピンチズーム、
 *   ボタン・リンク等の既存操作は妨げない。
 * - 閾値以上で指を離すと onClose() を呼び、未満・キャンセル・複数指では元の位置へ戻す。
 */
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

    function clearViewportOverride() {
      if (!frame) return;
      frame.style.top = '';
      frame.style.bottom = '';
      frame.style.height = '';
    }

    function syncViewport() {
      if (!overlay || !frame) return;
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
      });
    }

    function setOffset(px) {
      sheet.style.transform = px > 0 ? `translate3d(0, ${px}px, 0)` : '';
    }

    function clearSettle() {
      clearTimeout(settleTimer);
      settleTimer = 0;
      sheet.classList.remove('is-settling');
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
      const wasDragging = Boolean(gesture && gesture.dragging);
      gesture = null;
      if (wasDragging) settle();
    }

    function reset() {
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
      if (!isEnabled() || isZoomed() || hasTextSelection()) return;
      const rawTarget = event.target;
      // iOS Safari 等ではテキストノードが target になることがあるため親要素へフォールバックする。
      const target = rawTarget instanceof Element ? rawTarget : rawTarget && rawTarget.parentElement;
      if (!target || target.closest(INTERACTIVE_SELECTOR)) return;
      const fromHeader = header.contains(target);
      if (!fromHeader && !(scroller.contains(target) && scroller.scrollTop <= 0)) return;
      const touch = event.touches[0];
      clearSettle();
      gesture = {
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
        const downward = dy > 0 && dy >= Math.abs(dx);
        if (!downward || !canDragFromBody(gesture.fromHeader)) {
          // 上方向・横方向、またはスクロールが始まった後は通常の操作に任せる。
          gesture = null;
          return;
        }
        gesture.dragging = true;
        clearSettle();
        sheet.classList.add('is-dragging');
      }

      if (event.cancelable) event.preventDefault();
      gesture.offset = Math.max(0, dy);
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
      const offset = touch ? Math.max(0, touch.clientY - current.startY) : current.offset;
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
      if (event.target === sheet && event.propertyName === 'transform') clearSettle();
    }

    document.addEventListener('touchstart', onDocumentTouchStart, { capture: true, passive: true });
    sheet.addEventListener('touchstart', onTouchStart, { passive: true });
    sheet.addEventListener('touchmove', onTouchMove, { passive: false });
    sheet.addEventListener('touchend', onTouchEnd, { passive: true });
    sheet.addEventListener('touchcancel', cancel, { passive: true });
    sheet.addEventListener('transitionend', onTransitionEnd);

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

  window.createDetailSheetSwipe = createDetailSheetSwipe;
})();
