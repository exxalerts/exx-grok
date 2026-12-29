// Inset resize handles for CollinHQ, TreyHQ, and ClaytonHQ.
// Double-click still unlocks move; these handles change inset size with mouse or touch.
(function () {
  const HANDLE = 22;
  const LAYER_ID = 'exx-inset-handles';
  let drag = null;
  let raf = 0;

  const canvasEl = () => document.querySelector('canvas');
  const overlayEl = () => document.querySelector('[data-inset-move]');
  const layerEl = () => document.getElementById(LAYER_ID);

  function sizeSlider() {
    return [...document.querySelectorAll('input[type="range"]')].find(el => {
      const min = Number(el.min);
      const max = Number(el.max);
      return min >= 10 && min <= 20 && max >= 50 && max <= 100;
    }) || null;
  }

  function insetSelected() {
    return !!sizeSlider() && /Inset size\s+\d+%/.test(document.body.innerText || '');
  }

  function readMakerState() {
    for (const key of Object.keys(localStorage)) {
      try {
        const raw = JSON.parse(localStorage.getItem(key) || 'null');
        const state = raw && raw.inset ? raw : raw && raw.state && raw.state.inset ? raw.state : null;
        if (state && state.inset && Array.isArray(state.inset.items) && state.inset.items.length) return state;
      } catch { /* ignore unrelated keys */ }
    }
    return null;
  }

  function selectedItem(state) {
    const card = document.querySelector('[data-inset-card][aria-selected="true"]');
    const id = card && card.getAttribute('data-inset-card');
    const items = state.inset.items;
    if (id) {
      const hit = items.find(it => (it.photo && it.photo.id) === id || it.id === id);
      if (hit) return hit;
    }
    return items[items.length - 1];
  }

  function rectFromItem(item, canvas) {
    const box = canvas.getBoundingClientRect();
    const cw = canvas.width || 1;
    const ch = canvas.height || 1;
    const frame = item.frame === '1:1' ? 1 : 5 / 4;
    let w = cw * (Number(item.size) || 34) / 100;
    let h = w * frame;
    if (h > ch * 0.9) {
      h = ch * 0.9;
      w = h / frame;
    }
    const cx = (Number.isFinite(Number(item.cx)) ? Number(item.cx) : 0.5) * cw;
    const cy = (Number.isFinite(Number(item.cy)) ? Number(item.cy) : 0.5) * ch;
    const x = cx - w / 2;
    const y = cy - h / 2;
    const left = box.left + x * box.width / cw;
    const top = box.top + y * box.height / ch;
    const width = w * box.width / cw;
    const height = h * box.height / ch;
    return { left, top, width, height, right: left + width, bottom: top + height };
  }

  function insetRect() {
    const overlay = overlayEl();
    if (overlay) {
      const r = overlay.getBoundingClientRect();
      if (r.width > 8 && r.height > 8) return r;
    }
    if (!insetSelected()) return null;
    const canvas = canvasEl();
    const state = readMakerState();
    if (!canvas || !state) return null;
    return rectFromItem(selectedItem(state), canvas);
  }

  function ensureLayer() {
    let layer = layerEl();
    if (layer) return layer;
    layer = document.createElement('div');
    layer.id = LAYER_ID;
    layer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(layer);
    for (const corner of ['nw', 'ne', 'sw', 'se']) {
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'exx-inset-handle';
      handle.dataset.corner = corner;
      handle.tabIndex = -1;
      handle.setAttribute('aria-label', 'Resize inset');
      handle.addEventListener('pointerdown', onHandleDown);
      layer.appendChild(handle);
    }
    return layer;
  }

  function layout() {
    const rect = insetRect();
    const layer = ensureLayer();
    if (!rect) {
      layer.hidden = true;
      return;
    }
    layer.hidden = false;
    const canvas = canvasEl();
    const box = canvas ? canvas.getBoundingClientRect() : null;
    const pad = HANDLE / 2 + 1;
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const points = {
      nw: [rect.left, rect.top],
      ne: [rect.right, rect.top],
      sw: [rect.left, rect.bottom],
      se: [rect.right, rect.bottom],
    };
    for (const handle of layer.querySelectorAll('.exx-inset-handle')) {
      const pt = points[handle.dataset.corner];
      const x = box ? clamp(pt[0], box.left + pad, box.right - pad) : pt[0];
      const y = box ? clamp(pt[1], box.top + pad, box.bottom - pad) : pt[1];
      handle.style.left = x + 'px';
      handle.style.top = y + 'px';
    }
  }

  function scheduleLayout() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      layout();
    });
  }

  function setInsetSize(next) {
    const slider = sizeSlider();
    if (!slider) return;
    const min = Number(slider.min);
    const max = Number(slider.max);
    const value = Math.max(min, Math.min(max, Math.round(next)));
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(slider, String(value));
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function onHandleDown(e) {
    const slider = sizeSlider();
    const canvas = canvasEl();
    if (!slider || !canvas) return;
    e.preventDefault();
    e.stopPropagation();
    drag = {
      corner: e.currentTarget.dataset.corner,
      startX: e.clientX,
      startY: e.clientY,
      startSize: Number(slider.value),
      canvasWidth: canvas.getBoundingClientRect().width || 1,
      pointerId: e.pointerId,
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
  }

  function onPointerMove(e) {
    if (!drag || (drag.pointerId != null && e.pointerId !== drag.pointerId)) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    let delta = 0;
    if (drag.corner === 'se') delta = (dx + dy) / 2;
    else if (drag.corner === 'nw') delta = (-dx - dy) / 2;
    else if (drag.corner === 'ne') delta = (dx - dy) / 2;
    else delta = (-dx + dy) / 2;
    setInsetSize(drag.startSize + (delta / drag.canvasWidth) * 100);
    scheduleLayout();
  }

  function onPointerUp(e) {
    if (!drag) return;
    if (drag.pointerId != null && e.pointerId !== drag.pointerId) return;
    drag = null;
    scheduleLayout();
  }

  const style = document.createElement('style');
  style.textContent = `
    #${LAYER_ID} { position: fixed; inset: 0; pointer-events: none; z-index: 80; }
    #${LAYER_ID}[hidden] { display: none !important; }
    #${LAYER_ID} .exx-inset-handle {
      position: absolute; width: ${HANDLE}px; height: ${HANDLE}px;
      margin: ${-HANDLE / 2}px 0 0 ${-HANDLE / 2}px; padding: 0;
      border-radius: 50%; border: 2px solid #111; background: #fff;
      box-shadow: 0 1px 5px rgb(0 0 0 / .45);
      pointer-events: auto; touch-action: none; cursor: pointer;
    }
    #${LAYER_ID} .exx-inset-handle[data-corner="nw"],
    #${LAYER_ID} .exx-inset-handle[data-corner="se"] { cursor: nwse-resize; }
    #${LAYER_ID} .exx-inset-handle[data-corner="ne"],
    #${LAYER_ID} .exx-inset-handle[data-corner="sw"] { cursor: nesw-resize; }
  `;
  document.documentElement.appendChild(style);

  window.addEventListener('pointermove', onPointerMove, true);
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('pointercancel', onPointerUp, true);
  window.addEventListener('resize', scheduleLayout);
  window.addEventListener('scroll', scheduleLayout, true);
  new MutationObserver(scheduleLayout).observe(document.documentElement, { childList: true, subtree: true, attributes: true });
  setInterval(scheduleLayout, 250);
  scheduleLayout();
})();
