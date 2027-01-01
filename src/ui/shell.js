// 最外面那层：一个 Shadow DOM 根，放面板、叠纸、小菜单、大图、悬浮球。酒馆主题和快捷键都进不来。
import {app, emit, on, picLabel, removePicture, save} from '../app.js';
import {ENGINES} from '../settings.js';
import {say} from '../tavern.js';
import {btn, copyText, download, h, icon} from './kit.js';
import {cast, halo} from './magic.js';
import {PANEL} from './theme.js';

let host, root;
/** 跟随酒馆：看正文是深字还是浅字。 */
export function isDark() {
  const t = app.s.look.theme; if (t !== 'auto') return t === 'dark';
  const m = getComputedStyle(document.body).color.match(/[\d.]+/g)?.map(Number) || [0, 0, 0]; return (m[0] * .299 + m[1] * .587 + m[2] * .114) > 128;
}
export const dress = el => { el.toggleAttribute('data-dark', isDark()); return el; };
export function shell() {
  if (root?.host.isConnected) return root;
  host = dress(h('div', {id: 'huawaiyin'})); root = host.attachShadow({mode: 'open'}); root.append(h('style', {}, PANEL));
  for (const e of ['keydown', 'keyup', 'keypress', 'click', 'mousedown', 'pointerdown', 'touchstart', 'touchmove', 'wheel', 'paste', 'copy', 'input', 'change']) host.addEventListener(e, x => x.stopPropagation(), {passive: true});
  document.body.append(host); return root;
}
on('settings', k => { if (k === 'theme' && host) dress(host); });
export const pegs = () => h('div', {class: 'pegs', 'aria-hidden': 'true'}, h('i'), h('i'), h('i'));
export const tint = engine => ENGINES.includes(engine) ? `--tint:var(--${engine})` : '';

// ---------- 叠一张纸 ----------
let sheetBox = null;
const openSlips = new Set();
export const setSheetBox = el => { sheetBox = el; };
export function closeAllSlips() { for (const close of [...openSlips]) close(); }
/** 从右边（手机从下面）叠上来的一张纸。没开面板时自己带一层底。 */
export function slip(title, body, actions = [], {onclose, small} = {}) {
  const above = !!shell().querySelector('.light'); let wrap = null, parent = sheetBox?.isConnected && !above ? sheetBox : null;
  if (!parent) { wrap = h('div', {class: 'back', style: above ? 'z-index:9997' : null}); shell().append(wrap); parent = wrap; }
  let closed = false;
  const close = () => { if (closed) return; closed = true; openSlips.delete(close); over.remove(); wrap?.remove(); document.removeEventListener('keydown', esc, true); onclose?.(); };
  openSlips.add(close);
  const x = h('button', {type: 'button', class: 'more', 'aria-label': '关闭', onclick: () => close()}, icon('x'));
  const main = h('div', {}), foot = h('footer', {}), over = h('div', {class: 'over' + (small ? ' ask' : ''), onclick: e => { if (e.target === over && small) close(); }}, h('section', {class: 'slip', role: 'dialog', 'aria-modal': 'true', 'aria-label': title}, h('header', {}, h('h2', {class: 'plain'}, title), x), main, foot));
  const esc = e => { if (e.key === 'Escape' && (above || !root.querySelector('.light,.pop')) && over === [...root.querySelectorAll('.over')].at(-1)) { e.stopImmediatePropagation(); close(); } };
  document.addEventListener('keydown', esc, true); parent.append(over);
  const api = {close, main, foot, over, actions: list => foot.replaceChildren(...list.filter(Boolean))};
  main.append(...[typeof body === 'function' ? body(api) : body].flat(9).filter(Boolean)); api.actions(typeof actions === 'function' ? actions(api) : actions); return api;
}
export const sure = (title, words, yes = '删除') => new Promise(ok => { let done = false; const end = v => { if (!done) { done = true; ok(v); s.close(); } }; const s = slip(title, h('p', {style: 'margin:0'}, words), [h('span', {class: 'gap'}), btn('取消', {onclick: () => end(false)}), btn(yes, {kind: 'main', onclick: () => end(true)})], {small: true, onclose: () => { if (!done) { done = true; ok(false); } }}); });

// ---------- 小菜单 ----------
export function popup(at, content) {
  const box = h('div', {class: 'pop', role: 'menu'}), close = () => { box.remove(); veil.remove(); document.removeEventListener('keydown', esc, true); }, esc = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
  const veil = h('div', {class: 'veil', onclick: close, oncontextmenu: e => { e.preventDefault(); close(); }}); shell().append(veil, box);
  box.append(...(Array.isArray(content) ? content.filter(Boolean).map(i => h('button', {type: 'button', role: 'menuitem', class: 'item ' + (i.kind || ''), onclick: () => { close(); try { const r = i.run(); r?.catch?.(e => say(e.message || String(e), 'error')); } catch (e) { say(e.message, 'error'); } }}, icon(i.icon), i.label)) : [content(close)]));
  const r = at.getBoundingClientRect ? at.getBoundingClientRect() : {left: at.x, right: at.x, top: at.y, bottom: at.y}, w = box.offsetWidth, t = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w < 8 ? r.left : r.right - w)) + 'px'; box.style.top = (r.bottom + 6 + t > innerHeight - 8 ? Math.max(8, r.top - t - 6) : r.bottom + 6) + 'px';
  document.addEventListener('keydown', esc, true); return close;
}

// ---------- 大图 ----------
export function lightbox(pics, at = 0, {onremove, onedit, allowDelete = true} = {}) {
  let i = at;
  const prevFocus = root?.activeElement || document.activeElement;
  const box = h('div', {class: 'light', role: 'dialog', 'aria-modal': 'true', 'aria-label': '看大图', tabindex: '-1'});
  const close = () => {
    box.remove();
    document.removeEventListener('keydown', key, true);
    if (prevFocus?.isConnected) prevFocus.focus?.();
  };
  const focusables = () => [...box.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')];
  const key = e => {
    if (root.querySelector('.ask')) return;
    if (e.key === 'Tab') {
      const list = focusables();
      if (!list.length) { e.preventDefault(); box.focus(); return; }
      const cur = root.activeElement, first = list[0], last = list[list.length - 1];
      if (e.shiftKey) {
        if (!box.contains(cur) || cur === first) { e.preventDefault(); last.focus(); }
      } else if (!box.contains(cur) || cur === last) {
        e.preventDefault(); first.focus();
      }
      return;
    }
    if (['Escape', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { e.stopImmediatePropagation(); e.preventDefault(); e.key === 'Escape' ? close() : go(e.key === 'ArrowLeft' ? -1 : 1); }
  };
  const go = d => { i = (i + d + pics.length) % pics.length; show(); };
  function show() {
    const p = pics[i]; if (!p) return close();
    box.replaceChildren(h('div', {class: 'stage', onclick: e => { if (e.target.classList.contains('stage')) close(); }}, h('img', {src: p.path, alt: p.title || '图', referrerpolicy: 'no-referrer'}), pics.length > 1 && h('button', {class: 'nav l', 'aria-label': '上一张', onclick: () => go(-1)}, icon('left', 24)), pics.length > 1 && h('button', {class: 'nav r', 'aria-label': '下一张', onclick: () => go(1)}, icon('right', 24)), h('button', {class: 'shut', 'aria-label': '关闭', onclick: close}, icon('x', 22))),
      h('div', {class: 'info'}, h('div', {}, h('b', {}, p.title || '未命名'), h('br'), `${picLabel(p)}${p.w ? ` · ${p.w}×${p.h}` : ''}${pics.length > 1 ? ` · ${i + 1}/${pics.length}` : ''}`),
        onedit && btn('拿去改图', {icon: 'frames', small: true, onclick: () => { if (onedit(p) !== false) close(); }}),
        p.prompt && btn('提示词', {icon: 'copy', small: true, onclick: () => copyText([p.prompt, p.negative && '负面：' + p.negative, p.seed != null && '种子：' + p.seed].filter(Boolean).join('\n\n')).then(() => say('提示词复制好了', 'success'))}),
        btn('下载', {icon: 'down', small: true, onclick: () => download(p.path, p.path.split('/').at(-1))}),
        allowDelete && btn('删除', {icon: 'trash', small: true, onclick: async () => { if (!await sure('删除这张图', '图片文件会从酒馆里删掉，不能恢复。')) return; await removePicture(p.path); onremove?.(p); pics = pics.filter(x => x !== p); i = Math.min(i, pics.length - 1); show(); }})));
    (box.querySelector('.shut') || box).focus();
  }
  document.addEventListener('keydown', key, true); shell().append(box); show(); return close;
}

// ---------- 悬浮球 ----------
const ART = new URL('./assets/', import.meta.url).href, IDLE = ART + 'ball.webp', CAST = ART + 'ball-cast.webp', SIZE = 62;
let ballResize = null;
export function ball(onopen) {
  const r = shell(); r.querySelector('.ball')?.remove();
  if (ballResize) { removeEventListener('resize', ballResize); ballResize = null; }
  if (!app.s.on || !app.s.look.ball) return;
  const own = app.s.look.pic, pic = (src, cls) => h('img', {src, class: cls, alt: '', draggable: 'false'});
  const faces = own ? [pic(own, 'own')] : [pic(IDLE, 'idle'), pic(CAST, 'wink')];
  const b = h('button', {class: 'ball', type: 'button', title: '画外音', 'aria-label': '打开画外音'}, halo(), faces);
  faces[0].addEventListener('error', () => { if (own) { faces[0].className = 'idle'; faces[0].src = IDLE; } }, {once: true});
  const put = () => { const a = app.s.look.at || {x: 1, y: .62}; b.style.left = Math.round(6 + a.x * (innerWidth - SIZE - 12)) + 'px'; b.style.top = Math.round(6 + a.y * (innerHeight - SIZE - 12)) + 'px'; };
  let from = null, moved = false;
  b.addEventListener('pointerdown', e => { from = {x: e.clientX, y: e.clientY, l: b.offsetLeft, t: b.offsetTop}; moved = false; b.setPointerCapture(e.pointerId); });
  b.addEventListener('pointermove', e => { if (!from) return; const dx = e.clientX - from.x, dy = e.clientY - from.y; if (!moved && Math.hypot(dx, dy) < 6) return; moved = true; b.style.left = Math.max(0, Math.min(innerWidth - SIZE, from.l + dx)) + 'px'; b.style.top = Math.max(0, Math.min(innerHeight - SIZE, from.t + dy)) + 'px'; });
  const end = () => { if (!from) return; from = null; if (moved) { app.s.look.at = {x: b.offsetLeft + SIZE / 2 > innerWidth / 2 ? 1 : 0, y: Math.max(0, Math.min(1, (b.offsetTop - 6) / (innerHeight - SIZE - 12)))}; save('ball-at'); put(); } };
  b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end);
  b.addEventListener('click', () => { if (moved) { moved = false; return; } b.classList.add('away'); cast(r, {x: b.offsetLeft + SIZE / 2, y: b.offsetTop + SIZE / 2}, own && faces[0].className === 'own' ? own : CAST, () => { b.classList.remove('away'); onopen(); }); });
  ballResize = put; addEventListener('resize', put); r.append(b); put();
}
export const ballBusy = yes => root?.querySelector('.ball')?.classList.toggle('busy', yes);
export const openPanel = (tab, more) => emit('open', {tab, more});
