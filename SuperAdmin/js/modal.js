import { esc } from './common.js';

// Opens a dialog. onSave(form) may throw; the message is shown inside the dialog. Read fields with f.elements.name.
export function modal(title, fields, onSave, submitLabel = 'Save', hideCancel = false) {
  const d = document.createElement('dialog');
  d.innerHTML = `<form><h2>${esc(title)}</h2>${fields}<p class="err" id="derr" hidden></p>` +
    `<div class="actions">${hideCancel ? '' : '<button class="btn" type="button" id="dc">Cancel</button>'}<button class="btn solid" type="submit">${esc(submitLabel)}</button></div></form>`;
  document.body.append(d); d.showModal();
  d.addEventListener('close', () => d.remove());
  const f = d.querySelector('form');
  d.querySelector('#dc')?.addEventListener('click', () => d.close());
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = f.querySelector('[type=submit]'); b.disabled = true;
    try { await onSave(f); d.close(); }
    catch (x) { const p = d.querySelector('#derr'); p.textContent = x?.message || String(x); p.hidden = false; b.disabled = false; }
  };
}
export const opts = (pairs, sel) => pairs.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(sel) ? 'selected' : ''}>${esc(l)}</option>`).join('');
export const isHttps = (u) => /^https:\/\/\S+$/i.test(u || '');
export const tag = (text, tone = 'gray') => `<span class="chip ${tone}">${esc(text || '-')}</span>`;
export const peacNo = (id) => 'PEAC-' + String(id).padStart(4, '0');   // peac_records has no number column, so it is built from peac_id