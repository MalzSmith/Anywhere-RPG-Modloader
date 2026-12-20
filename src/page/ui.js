// The Mod options window and the menu button that opens it. Behaviour unchanged from
// loader 0.3; plain DOM code, bundled into the page runtime.
export function installConfigUi(ctx) {
  const { bridge, version, state, effective } = ctx;

  const CSS = `
.ml-backdrop{position:fixed;inset:0;background:#000000a6;display:flex;align-items:center;justify-content:center;z-index:1150;font-family:var(--ui-font);color:var(--text);font-size:calc(15px * var(--font-scale,1))}
.ml-modal.ml-wide{width:min(1180px,96vw)}
.ml-modal{width:min(940px,94vw);height:min(660px,88vh);background:var(--panel);border:1px solid var(--border);border-radius:6px;display:flex;flex-direction:column;box-shadow:0 10px 40px #000b;overflow:hidden}
.ml-head{display:flex;align-items:center;justify-content:space-between;padding:12px 18px;border-bottom:1px solid var(--border);background:var(--panel2)}
.ml-title{color:var(--accent);letter-spacing:.22em;text-transform:uppercase;font-size:1.2em}
.ml-x{min-width:34px;padding:2px 8px;font-size:1.1em}
.ml-body{flex:1;display:flex;min-height:0}
.ml-tabs{width:230px;flex:none;border-right:1px solid var(--border);overflow:auto;padding:10px;display:flex;flex-direction:column;gap:6px;background:var(--bg2)}
.ml-tab{text-align:left;padding:8px 10px;white-space:normal;line-height:1.25}
.ml-tab.active{border-color:var(--accent);color:var(--accent);background:var(--panel2)}
.ml-panel{flex:1;overflow:auto;padding:16px 22px 22px}
.ml-mod-title{color:var(--accent);font-size:1.25em;margin:0 0 4px}
.ml-mod-desc{color:var(--text-dim);margin:0 0 12px;line-height:1.4;white-space:pre-wrap}
.ml-section{color:var(--accent);font-size:1.05em;letter-spacing:.08em;margin:18px 0 4px;padding-bottom:4px;border-bottom:1px solid var(--border)}
.ml-note{color:var(--text-dim);margin:8px 0;line-height:1.4;white-space:pre-wrap}
.ml-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(190px,300px) 30px;gap:12px;align-items:center;padding:9px 0;border-bottom:1px solid color-mix(in srgb,var(--border) 45%,transparent)}
.ml-label{display:flex;flex-direction:column;gap:3px;min-width:0}
.ml-label-line{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.ml-desc{color:var(--text-dim);font-size:.88em;line-height:1.35}
.ml-help{display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;border-radius:50%;border:1px solid var(--border);color:var(--text-dim);font-size:.75em;cursor:help;flex:none}
.ml-help:hover{border-color:var(--accent);color:var(--accent)}
.ml-badge{font-size:.72em;padding:1px 6px;border-radius:8px;border:1px solid var(--flavor);color:var(--flavor);letter-spacing:.04em}
.ml-control{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-width:0}
.ml-control input[type=text],.ml-control input[type=number],.ml-control select,.ml-control textarea{width:100%;box-sizing:border-box}
.ml-control textarea{min-height:4.5em;resize:vertical}
.ml-range{display:flex;align-items:center;gap:8px;width:100%}
.ml-range input{flex:1}
.ml-range-val{min-width:3.5em;text-align:right;color:var(--text-dim)}
.ml-unit{display:flex;align-items:center;gap:6px;width:100%}
.ml-unit span{color:var(--text-dim)}
.ml-reset{padding:0 6px;min-width:0;font-size:1em;line-height:1.6;visibility:hidden}
.ml-reset.on{visibility:visible}
.ml-status{font-size:.85em;color:var(--accent2)}
.ml-status.err{color:var(--danger)}
.ml-banner{margin:0 0 12px;padding:8px 12px;border:1px solid var(--flavor);border-radius:4px;color:var(--flavor);background:color-mix(in srgb,var(--flavor) 8%,transparent)}
.ml-foot{display:flex;align-items:center;justify-content:space-between;padding:10px 18px;border-top:1px solid var(--border);background:var(--panel2);color:var(--text-dim);font-size:.85em}
.ml-panel-foot{margin-top:18px;display:flex;justify-content:flex-end}
.ml-empty{color:var(--text-dim);padding:30px 10px;text-align:center;line-height:1.5}
.ml-problems{padding:8px 18px;border-bottom:1px solid var(--border);background:color-mix(in srgb,var(--danger) 10%,transparent)}
.ml-problem{color:var(--danger);line-height:1.5}
.ml-modal.ml-small{height:auto;max-height:80vh;width:min(720px,92vw)}
.ml-modal.ml-small .ml-problems{flex:1;overflow:auto;border:0;padding:14px 18px}
.ml-report{width:100%;box-sizing:border-box;min-height:16em;font-family:monospace;font-size:.85em}
.ml-foot-buttons{display:flex;gap:8px}
.ml-tip{position:fixed;z-index:1160;max-width:320px;padding:8px 10px;background:var(--bg);border:1px solid var(--border);border-radius:4px;color:var(--text);font-size:.9em;line-height:1.4;pointer-events:none;box-shadow:0 6px 18px #000a;white-space:pre-wrap;font-family:var(--ui-font)}
`;

  let overlay = null;
  let tip = null;
  let activeId = null;
  let mods = [];
  let rowUpdaters = [];
  let swallowEscapeUp = false;
  const restartPending = new Map();

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
    return el;
  }

  function ensureStyle() {
    if (document.getElementById('ml-style')) return;
    document.head.append(h('style', { id: 'ml-style', text: CSS }));
  }

  // Registered before the game's own listeners exist, so while the popup is open no
  // keystroke (typing in a field, Escape) reaches the game's hotkeys or pause toggle.
  const swallowKeys = e => {
    if (!overlay) {
      if (swallowEscapeUp && e.type === 'keyup' && e.key === 'Escape') { swallowEscapeUp = false; e.stopImmediatePropagation(); }
      return;
    }
    if (e.type === 'keydown' && e.key === 'Escape') {
      e.preventDefault();
      swallowEscapeUp = true;
      close();
    }
    e.stopImmediatePropagation();
  };
  for (const t of ['keydown', 'keyup', 'keypress']) window.addEventListener(t, swallowKeys, true);

  function showTip(target, text) {
    hideTip();
    tip = h('div', { class: 'ml-tip', text });
    document.body.append(tip);
    const r = target.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    let x = r.left + r.width / 2 - t.width / 2;
    let y = r.top - t.height - 8;
    if (y < 6) y = r.bottom + 8;
    x = Math.max(6, Math.min(x, window.innerWidth - t.width - 6));
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  }
  function hideTip() { if (tip) { tip.remove(); tip = null; } }
  function withTip(el, text) {
    if (!text) return el;
    el.addEventListener('mouseenter', () => showTip(el, text));
    el.addEventListener('mouseleave', hideTip);
    return el;
  }

  let onCloseHook = null;
  function close() {
    hideTip();
    if (overlay) overlay.remove();
    overlay = null;
    rowUpdaters = [];
    const hook = onCloseHook;
    onCloseHook = null;
    if (hook) { try { hook(); } catch (e) { console.error(e); } }
  }

  // One popup at a time: opening another replaces the current one, so key isolation
  // and Escape handling only ever have a single overlay to care about.
  function openModal({ title, content = [], footer = [], onClose = null, wide = false, small = false }) {
    close();
    ensureStyle();
    let downOnBackdrop = false;
    overlay = h('div', { class: 'ml-backdrop' });
    // Outside React's root, but the game also listens on window/document.
    for (const t of ['mousedown', 'mouseup', 'click', 'dblclick', 'pointerdown', 'pointerup', 'wheel', 'contextmenu']) {
      overlay.addEventListener(t, e => e.stopPropagation());
    }
    overlay.addEventListener('mousedown', e => { downOnBackdrop = e.target === overlay; });
    overlay.addEventListener('click', e => { if (e.target === overlay && downOnBackdrop) close(); });
    overlay.append(h('div', { class: `ml-modal${wide ? ' ml-wide' : ''}${small ? ' ml-small' : ''}`, role: 'dialog', 'aria-label': title },
      h('div', { class: 'ml-head' },
        h('div', { class: 'ml-title', text: title }),
        h('button', { class: 'ml-x', type: 'button', title: 'Close (Esc)', text: '✕', onclick: close })),
      ...content,
      h('div', { class: 'ml-foot' }, ...footer)));
    document.body.append(overlay);
    onCloseHook = onClose;
    return { close, overlay };
  }

  // Patch and start failures happen after the page loaded, so the main process is asked.
  async function currentStatus() {
    const st = (await bridge.status()) || {};
    return { ...st, problems: st.problems || [] };
  }

  // Shown once per distinct set of problems, so a player learns about a broken mod without
  // being nagged on every start; the report is what a mod author needs to look into it.
  const SEEN_KEY = 'anywhere-modloader:problems-seen';
  // Without storage (an opaque origin) the popup simply shows every time.
  const seen = () => { try { return localStorage.getItem(SEEN_KEY); } catch { return null; } };
  async function showStartupProblems() {
    const st = await currentStatus();
    const key = st.problems.map(p => `${p.id}\n${p.message}`).sort().join('\n\n');
    if (!key || overlay || seen() === key) return;
    const list = h('div', { class: 'ml-problems' }, ...st.problems.map(p => h('div', { class: 'ml-problem', text: `${p.title}: ${p.message}` })));
    const report = JSON.stringify({ loader: st.version, game: st.game, mods: st.mods, patches: st.patches, problems: st.problems }, null, 2);
    const copy = h('button', { type: 'button', text: 'Copy report' });
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(report);
        copy.textContent = 'Copied';
      } catch {
        // Some pages may not use the clipboard; the player can still copy it by hand.
        const area = h('textarea', { class: 'ml-report', readonly: true });
        area.value = report;
        list.replaceChildren(area);
        area.select();
      }
    });
    openModal({
      title: 'Mod problems',
      small: true,
      content: [list],
      footer: [
        h('span', { text: 'This message is shown again only if the problems change.' }),
        h('div', { class: 'ml-foot-buttons' },
          copy,
          h('button', { type: 'button', text: 'Mod options', onclick: () => { close(); open(); } }),
          h('button', { type: 'button', text: 'OK', onclick: close })),
      ],
      onClose: () => { try { localStorage.setItem(SEEN_KEY, key); } catch {} },
    });
  }

  async function open(focusId) {
    if (overlay) return;
    const tabs = h('div', { class: 'ml-tabs' });
    const panel = h('div', { class: 'ml-panel' }, h('div', { class: 'ml-empty', text: 'Loading…' }));
    const problemsBox = h('div', { class: 'ml-problems' });
    const showProblems = list => {
      problemsBox.replaceChildren(...list.map(p => h('div', { class: 'ml-problem', text: `${p.title}: ${p.message}` })));
      problemsBox.style.display = list.length ? '' : 'none';
    };
    showProblems([]);
    currentStatus().then(({ problems }) => { if (overlay) showProblems(problems); }, () => {});
    openModal({
      title: 'Mod options',
      content: [
        problemsBox,
        h('div', { class: 'ml-body' }, tabs, panel),
      ].filter(Boolean),
      footer: [
        h('span', { text: `Mod loader v${version}` }),
        h('button', { type: 'button', text: 'Close', onclick: close }),
      ],
    });

    try { mods = await bridge.config.list(); } catch (e) { mods = []; console.error('[modloader] config list failed', e); }
    if (!overlay) return;
    for (const m of mods) Object.assign(state(m.id), { schema: m.schema, stored: m.stored || {} });

    tabs.replaceChildren(...mods.map(m => {
      const b = h('button', { class: 'ml-tab', type: 'button', 'data-id': m.id, text: m.title || m.id });
      b.addEventListener('click', () => select(m.id));
      return b;
    }));
    if (!mods.length) {
      tabs.remove();
      panel.replaceChildren(h('div', { class: 'ml-empty' },
        'None of the enabled mods have options.', h('br'),
        'Mods add options with api.config.define({ options: [...] }).'));
      return;
    }

    function select(id) {
      activeId = id;
      for (const b of tabs.children) b.classList.toggle('active', b.dataset.id === id);
      renderPanel(panel, mods.find(m => m.id === id));
    }
    select(mods.some(m => m.id === focusId) ? focusId : mods[0].id);
  }

  function restartBanner(modId) {
    const keys = restartPending.get(modId);
    if (!keys || !keys.size) return null;
    return h('div', { class: 'ml-banner', text: `Restart the game to apply: ${[...keys].join(', ')}` });
  }

  function renderPanel(panel, mod) {
    hideTip();
    rowUpdaters = [];
    const st = state(mod.id);
    const options = (mod.schema && mod.schema.options) || [];
    const bannerSlot = h('div');
    const refreshBanner = () => bannerSlot.replaceChildren(...[restartBanner(mod.id)].filter(Boolean));
    refreshBanner();

    const body = [];
    for (const o of options) {
      if (o.type === 'header') body.push(h('div', { class: 'ml-section', text: o.label || '' }));
      else if (o.type === 'note') body.push(h('p', { class: 'ml-note', text: o.description || o.label || '' }));
      else if (o.type === 'action') body.push(actionRow(mod, o));
      else body.push(valueRow(mod, st, o, refreshBanner));
    }

    panel.replaceChildren(
      h('h2', { class: 'ml-mod-title', text: mod.title || mod.id }),
      // replaceChildren would print a null as the text "null".
      ...(mod.description ? [h('p', { class: 'ml-mod-desc', text: mod.description })] : []),
      bannerSlot,
      ...body,
      h('div', { class: 'ml-panel-foot' },
        h('button', {
          type: 'button',
          text: 'Reset all to defaults',
          onclick: async () => {
            if (!window.confirm(`Reset all options of "${mod.title || mod.id}" to their defaults?`)) return;
            await bridge.config.reset(mod.id);
          },
        })));
    panel.scrollTop = 0;
  }

  function labelCell(o) {
    return h('div', { class: 'ml-label' },
      h('div', { class: 'ml-label-line' },
        withTip(h('span', { text: o.label || o.key }), o.tooltip),
        o.tooltip ? withTip(h('span', { class: 'ml-help', text: '?' }), o.tooltip) : null,
        o.restart ? withTip(h('span', { class: 'ml-badge', text: 'restart' }), 'Takes effect after restarting the game.') : null),
      o.description ? h('div', { class: 'ml-desc', text: o.description }) : null);
  }

  function valueRow(mod, st, o, refreshBanner) {
    const current = () => effective(st)[o.key];
    let setDisplay = () => {};
    let control;
    const commit = async v => {
      try {
        await bridge.config.set(mod.id, o.key, v);
        if (o.restart) {
          if (!restartPending.has(mod.id)) restartPending.set(mod.id, new Set());
          restartPending.get(mod.id).add(o.label || o.key);
          refreshBanner();
        }
      } catch (e) {
        console.error('[modloader] config set failed', e);
        setDisplay(current());
      }
    };

    switch (o.type) {
      case 'boolean': {
        const cb = h('input', { type: 'checkbox' });
        cb.addEventListener('change', () => commit(cb.checked));
        setDisplay = v => { cb.checked = !!v; };
        control = cb;
        break;
      }
      case 'number': {
        const unit = o.unit ? ` ${o.unit}` : '';
        if (o.slider && o.min != null && o.max != null) {
          const range = h('input', { type: 'range', min: o.min, max: o.max, step: o.step != null ? o.step : 'any' });
          const out = h('span', { class: 'ml-range-val' });
          range.addEventListener('input', () => { out.textContent = range.value + unit; });
          range.addEventListener('change', () => commit(Number(range.value)));
          setDisplay = v => { range.value = v; out.textContent = v + unit; };
          control = h('div', { class: 'ml-range' }, range, out);
        } else {
          const inp = h('input', { type: 'number', min: o.min, max: o.max, step: o.step != null ? o.step : 'any' });
          inp.addEventListener('change', () => commit(inp.value));
          setDisplay = v => { inp.value = v; };
          control = o.unit ? h('div', { class: 'ml-unit' }, inp, h('span', { text: o.unit })) : inp;
        }
        break;
      }
      case 'select': {
        const sel = h('select', {}, ...o.choices.map((c, i) => h('option', { value: String(i), text: c.label, title: c.tooltip })));
        sel.addEventListener('change', () => commit(o.choices[Number(sel.value)].value));
        setDisplay = v => {
          const i = o.choices.findIndex(c => String(c.value) === String(v));
          sel.value = String(Math.max(0, i));
        };
        control = sel;
        break;
      }
      case 'color': {
        const inp = h('input', { type: 'color' });
        inp.addEventListener('change', () => commit(inp.value));
        setDisplay = v => { inp.value = v; };
        control = inp;
        break;
      }
      default: {
        const inp = o.multiline
          ? h('textarea', { placeholder: o.placeholder, rows: 3 })
          : h('input', { type: 'text', placeholder: o.placeholder });
        inp.addEventListener('change', () => commit(inp.value));
        setDisplay = v => { inp.value = v == null ? '' : v; };
        control = inp;
      }
    }

    const reset = h('button', { class: 'ml-reset', type: 'button', text: '↺', onclick: () => commit(o.default) });
    withTip(reset, 'Reset to default');
    const update = () => {
      const v = current();
      setDisplay(v);
      reset.classList.toggle('on', v !== o.default);
    };
    update();
    rowUpdaters.push({ modId: mod.id, update });
    return h('div', { class: 'ml-row' }, labelCell(o), h('div', { class: 'ml-control' }, control), reset);
  }

  function actionRow(mod, o) {
    const status = h('span', { class: 'ml-status' });
    const btn = h('button', { type: 'button', class: o.danger ? 'danger' : null, text: o.label || o.key });
    withTip(btn, o.tooltip);
    btn.addEventListener('click', async () => {
      if (o.confirm && !window.confirm(o.confirm)) return;
      btn.disabled = true;
      status.className = 'ml-status';
      status.textContent = '…';
      try {
        const local = state(mod.id).actions.get(o.key);
        let res;
        if (local) {
          const r = await local();
          res = { ok: true, message: typeof r === 'string' ? r : undefined };
        } else {
          res = await bridge.config.action(mod.id, o.key);
        }
        if (res.missing) throw new Error('No handler for this action');
        if (!res.ok) throw new Error(res.message || 'Failed');
        status.textContent = res.message || 'Done';
      } catch (e) {
        status.className = 'ml-status err';
        status.textContent = String((e && e.message) || e);
      } finally {
        btn.disabled = false;
      }
    });
    const desc = o.description ? h('div', { class: 'ml-desc', text: o.description }) : null;
    return h('div', { class: 'ml-row' },
      h('div', { class: 'ml-label' }, desc || h('span')),
      h('div', { class: 'ml-control' }, status, btn),
      h('span'));
  }

  ctx.onChanged(id => {
    if (!overlay) return;
    for (const r of rowUpdaters) if (r.modId === id) r.update();
  });

  // --- "Mod options" button in the main menu and the pause menu ---
  function decorate() {
    for (const box of document.querySelectorAll('.menu-buttons')) {
      if (box.querySelector(':scope > .ml-menu-btn')) continue;
      const buttons = [...box.querySelectorAll(':scope > button')];
      if (!buttons.length) continue;
      const ref = buttons.find(b => !b.classList.contains('primary')) || buttons[0];
      const btn = h('button', { class: `${ref.className.replace(/\bprimary\b/g, '').trim()} ml-menu-btn`, type: 'button', text: 'Mod options' });
      btn.addEventListener('click', e => { e.stopPropagation(); open(); });
      // Before the last entry (Quit / Exit to menu), i.e. next to the game's own Options.
      box.insertBefore(btn, buttons[buttons.length - 1]);
    }
  }

  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; decorate(); });
  };
  const start = () => {
    decorate();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });

  return { open, close, showStartupProblems, helpers: Object.freeze({ h, withTip, openModal, closeModal: close, ensureStyle, isOpen: () => !!overlay }) };
}
