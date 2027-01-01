// 界面的小零件：建元素、图标、表单控件。都直接读写传进来的对象，改完叫 save。
import {save} from '../app.js';
import {say} from '../tavern.js';

export function h(tag, props = {}, ...kids) {
  const el = tag === 'svg' || props?.svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false || k === 'svg') continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') for (const [a, b] of Object.entries(v)) el.style.setProperty(a, b);
    else if (['value', 'checked', 'disabled', 'selected', 'textContent', 'innerHTML', 'indeterminate'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false)); return el;
}
const P = {
  pencil: 'M4 20l1-4.5L16.5 4a2 2 0 0 1 3 3L8.5 18.5zM14.5 6l3.5 3.5M4 20l4.5-1.5', brush: 'M20 4c-5 2-9 6-11 10l2 2c4-2 8-6 9-12zM8.5 14.5C5.500 14.500 6 18 3.500 19.500c3.500 1 7.500 0 7.500-3.500', person: 'M12 11.500a3.700 3.700 0 1 0 0-7.400 3.700 3.700 0 0 0 0 7.400zM4.500 20.500c.6-4 3.500-6 7.500-6s6.900 2 7.500 6',
  wave: 'M3 10v4M7 7v10M11 4v16M15 8v8M19 5.500v13', plug: 'M8 3v5M16 3v5M5.500 8h13v3.500a6.500 6.500 0 0 1-13 0zM12 18v3.500', frames: 'M3.500 7.500h13v13h-13zM7.500 7.500v-4h13v13h-4M6.500 17.500l3-4 2.500 3 1.500-2 2.500 3', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.800v4.400M9 14.800v4.400',
  x: 'M5.500 5.500l13 13M18.500 5.500l-13 13', play: 'M7 4.500l12 7.500-12 7.500z', stop: 'M6.500 6.500h11v11h-11z', redo: 'M19.500 12a7.500 7.500 0 1 1-2.300-5.400M19.500 3.500v4.500H15', swap: 'M4 8h14M14.500 4.500L18 8l-3.500 3.500M20 16H6M9.500 12.500L6 16l3.500 3.500', down: 'M12 3.500v12M7 11l5 5 5-5M4.500 20.500h15', trash: 'M4.500 6.500h15M9 6.500v-3h6v3M6.500 6.500l1 14h9l1-14M10 10.500v6M14 10.500v6',
  plus: 'M12 4.500v15M4.500 12h15', left: 'M14.500 5l-7 7 7 7', right: 'M9.500 5l7 7-7 7', search: 'M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13zM15.500 15.500l5 5', copy: 'M8.500 8.500h12v12h-12zM15.500 8.500v-5h-12v12h5', check: 'M4.500 12.500l5 5 10-11', wand: 'M4 20L15 9M17.500 3v4M15.500 5h4M20 10.500v3M18.500 12h3M9.500 4v3M8 5.500h3', clap: 'M3.500 9.500h17v11h-17zM3.500 9.500L2.800 5.800l16.500-3 .7 3.700zM8 4.900l2.500 3.400M13.500 3.900l2.500 3.400',
  dots: 'M5 12h.01M12 12h.01M19 12h.01', pin: 'M12 21s7-6.200 7-11.500a7 7 0 0 0-14 0C5 14.800 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z', eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 14.800a2.800 2.800 0 1 0 0-5.600 2.800 2.800 0 0 0 0 5.600z', book: 'M4.500 4.500h6a2 2 0 0 1 1.500 1 2 2 0 0 1 1.500-1h6v14h-6a2 2 0 0 0-1.500 1 2 2 0 0 0-1.500-1h-6zM12 5.500v14', chat: 'M4 5h16v11.500H10.500L6 20.500v-4H4z',
};
export const icon = (name, size = 18) => { const s = h('svg', {viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': name === 'dots' ? 3 : 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'}); s.append(h('path', {svg: true, d: P[name] || ''})); return s; };

const fire = (fn, e) => { try { const r = fn?.(e); return r?.catch ? r.catch(x => say(x.message || String(x), 'error')) : r; } catch (x) { say(x.message || String(x), 'error'); } };
/** 按钮：点下去返回 Promise 的，做完之前不能再点。 */
export function btn(label, {icon: i, kind = '', onclick, title, small, disabled} = {}) {
  const b = h('button', {type: 'button', class: ['btn', kind, small && 'small', !label && 'bare'].filter(Boolean).join(' '), title: title || (!label ? i : null), 'aria-label': label ? null : title, disabled}, i && icon(i, small ? 15 : 17), label && h('span', {}, label));
  b.addEventListener('click', e => { const r = fire(onclick, e); if (r?.finally) { b.disabled = true; b.classList.add('busy'); r.finally(() => { b.disabled = false; b.classList.remove('busy'); }); } });
  return b;
}
export const note = (text, kind = '') => h('p', {class: 'note ' + kind}, text);
export function field(label, control, hint) { const id = 'f' + Math.random().toString(36).slice(2, 9); const c = control.matches?.('input,textarea,select') ? control : control.querySelector?.('input,textarea,select'); if (c) c.id ||= id; return h('div', {class: 'field'}, h('label', {class: 'lab', for: c?.id}, label), control, hint && h('div', {class: 'hint'}, hint)); }
/** 写进对象并存盘；change 是存完再做的事。 */
const bind = (o, k, read, change, what) => e => { o[k] = read(e.target); save(what || k); fire(change, o[k]); };
export function text(o, k, {placeholder = '', area = 0, type = 'text', change, what, mono, list} = {}) {
  const p = {class: 'in' + (mono ? ' mono' : ''), placeholder, value: o[k] ?? '', oninput: bind(o, k, t => t.value, change, what), spellcheck: 'false', autocomplete: 'off'};
  return area ? h('textarea', {...p, rows: area}) : h('input', {...p, type, list});
}
export const number = (o, k, {min, max, step = 1, change, what, allowEmpty = false} = {}) => h('input', {class: 'in num', type: 'number', inputmode: 'decimal', min, max, step, value: o[k] ?? '', onchange: e => {
  let v = e.target.value === '' ? '' : Number(e.target.value);
  if (v === '' && !allowEmpty) v = o[k] ?? (min ?? 0);
  if (v !== '') {
    if (!Number.isFinite(v)) v = o[k] ?? (min ?? 0);
    if (step === 1) v = Math.round(v);
    if (min != null) v = Math.max(min, v);
    if (max != null) v = Math.min(max, v);
  }
  e.target.value = v; o[k] = v; save(what || k); fire(change, v);
}});
export function pick(o, k, options, {change, what, map = v => v} = {}) {
  const now = String(o[k] ?? ''), rows = options.map(x => Array.isArray(x) ? x : [x, x]);
  if (now && !rows.some(([v]) => String(v) === now)) rows.unshift([now, now]);
  return h('select', {class: 'in', onchange: bind(o, k, t => map(rows[t.selectedIndex][0]), change, what)}, rows.map(([v, n]) => h('option', {value: v, selected: String(v) === now}, n)));
}
export function toggle(o, k, label, {hint, change, what} = {}) {
  return h('label', {class: 'toggle'}, h('input', {type: 'checkbox', checked: !!o[k], onchange: bind(o, k, t => t.checked, change, what)}), h('span', {class: 'sw', 'aria-hidden': 'true'}), h('span', {class: 'tl'}, h('b', {}, label), hint && h('small', {}, hint)));
}
/** 一排里选一个。 */
export function seg(options, now, onpick, {kind = ''} = {}) {
  const box = h('div', {class: 'seg ' + kind, role: 'radiogroup'});
  options.forEach(([v, n, extra = {}]) => box.append(h('button', {type: 'button', role: 'radio', 'aria-checked': String(v === now), class: v === now ? 'on' : '', ...extra, onclick: () => { [...box.children].forEach(b => { const me = b.dataset.v === String(v); b.classList.toggle('on', me); b.setAttribute('aria-checked', String(me)); }); fire(onpick, v); }}, n)));
  [...box.children].forEach((b, i) => { b.dataset.v = String(options[i][0]); }); return box;
}
export const segOf = (o, k, options, {change, what, kind} = {}) => seg(options, o[k], v => { o[k] = v; save(what || k); return change?.(v); }, {kind});
export const stepper = (o, k, min, max, unit = '') => { const n = h('b', {}, o[k] + unit), go = d => () => { o[k] = Math.max(min, Math.min(max, Number(o[k]) + d)); n.textContent = o[k] + unit; save(k); }; return h('div', {class: 'step'}, h('button', {type: 'button', 'aria-label': '减', onclick: go(-1)}, '−'), n, h('button', {type: 'button', 'aria-label': '加', onclick: go(1)}, '+')); };
/** 密钥：存着的只显示有没有，不回显。 */
export function secret({has, placeholder = '粘贴密钥', onset}) {
  const input = h('input', {class: 'in mono', type: 'password', autocomplete: 'new-password', placeholder: has ? '已经填好了，粘贴新的会替换' : placeholder, onchange: e => { const v = e.target.value.trim(); if (!v) return; fire(() => { onset(v); e.target.value = ''; e.target.placeholder = '已经填好了，粘贴新的会替换'; say('密钥存好了', 'success'); clear.hidden = false; }); }});
  const clear = btn('清除', {small: true, onclick: () => { onset(''); input.placeholder = placeholder; clear.hidden = true; }}); clear.hidden = !has;
  return h('div', {class: 'line'}, input, clear);
}
export const clock = () => new Date().toLocaleTimeString('zh-CN', {hour: '2-digit', minute: '2-digit'});
export const askFile = accept => new Promise(ok => {
  let settled = false;
  const finish = file => { if (settled) return; settled = true; removeEventListener('focus', onFocus, true); ok(file || null); };
  const onFocus = () => setTimeout(() => { if (!settled) finish(i.files?.[0] || null); }, 350);
  const i = h('input', {type: 'file', accept});
  i.addEventListener('change', () => finish(i.files?.[0] || null), {once: true});
  i.addEventListener('cancel', () => finish(null), {once: true});
  addEventListener('focus', onFocus, true);
  i.click();
});
export async function copyText(text) {
  const s = String(text ?? '');
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(s); return; } catch { /* fallback below */ }
  }
  const ta = h('textarea', {value: s, style: 'position:fixed;left:-9999px;top:0;opacity:0'});
  document.body.append(ta); ta.focus(); ta.select();
  let ok = false; try { ok = document.execCommand?.('copy'); } catch { ok = false; }
  ta.remove();
  if (!ok) throw Error('浏览器限制了自动复制（常见于非 HTTPS 局域网地址），请手动选中文字复制');
}
export function download(blob, name) {
  const isBlob = blob instanceof Blob;
  if (!isBlob) {
    const u = String(blob || '').trim();
    if (!(u.startsWith('/') && !u.startsWith('//')) && !/^blob:/i.test(u)) throw Error('不支持直接下载这个外部链接');
  }
  const a = h('a', {href: isBlob ? URL.createObjectURL(blob) : blob, download: name});
  document.body.append(a); a.click(); a.remove();
  if (isBlob) setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
