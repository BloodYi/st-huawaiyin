// 通用垫图 / 图生图参考图编辑器（出图页与楼层「改画面」共用）。
import {app, isPictureDeleted, save} from '../app.js';
import {connOf, ENGINE_NAMES, isSafeRefPath, MAX_SHOT_REFS, normalizeRefs, REF_ROLE_NAMES, REF_ROLES, uid} from '../settings.js';
import {gptTakesRefs} from '../core/image-engines.js';
import {headers, saveImage, say} from '../tavern.js';
import {askFile, btn, h, icon, note} from './kit.js';
import {lightbox} from './shell.js';

const ROLE_OPTS = REF_ROLES.map(r => [r, REF_ROLE_NAMES[r]]);

/** 编辑器级上传会话：跨重绘/切页追踪上传占位、取消和版本号，避免孤立文件与静默文生图。 */
export function createRefSession() {
  let ver = 0;
  const inflight = new Set();
  const subs = new Set();
  const notify = () => { for (const fn of subs) try { fn(); } catch { /* ignore */ } };
  return {
    get pending() { return inflight.size; },
    get version() { return ver; },
    start() {
      const ac = new AbortController(), startVer = ver;
      inflight.add(ac);
      notify();
      let ended = false;
      return {
        ac, ver: startVer,
        done() { if (ended) return; ended = true; inflight.delete(ac); notify(); },
      };
    },
    cancelAll() {
      ver++;
      for (const ac of inflight) ac.abort();
      inflight.clear();
      notify();
    },
    notify,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}

function cleanupOrphanUpload(path) {
  if (!isSafeRefPath(path)) return;
  fetch('/api/images/delete', {
    method: 'POST',
    headers: {...headers(), 'Content-Type': 'application/json'},
    body: JSON.stringify({path}),
  }).catch(() => {});
}

/** 把一张已保存的本地图片设为主「改图底图」：旧底图自动降为综合参考，保证主底图唯一。 */
export function addEditRef(list, path) {
  if (!isSafeRefPath(path)) throw Error('这张图片地址不能作为参考图');
  if (isPictureDeleted(path)) throw Error('这张图片已被删除，不能作为参考图');
  const clean = normalizeRefs(list);
  for (const r of clean) if (r.role === 'edit' && r.path !== path) r.role = 'general';
  const idx = clean.findIndex(r => r.path === path);
  if (idx >= 0) {
    const [existing] = clean.splice(idx, 1);
    existing.role = 'edit';
    clean.unshift(existing);
    list.splice(0, list.length, ...clean);
    return {added: false, updated: true};
  }
  if (clean.length >= MAX_SHOT_REFS) throw Error(`最多只能带 ${MAX_SHOT_REFS} 张参考图，请先移除一张`);
  clean.unshift({path, role: 'edit', note: ''});
  list.splice(0, list.length, ...clean);
  return {added: true, updated: false};
}

/** 统一入口：把图片设为出图草稿的主「改图底图」，失败时直接抛错，不静默关弹窗或跳页。 */
export function addDraftEditRef(path) {
  if (!Array.isArray(app.s.draft.refs)) app.s.draft.refs = [];
  const res = addEditRef(app.s.draft.refs, path);
  save('draft');
  const canRef = app.s.engine === 'banana' || app.s.engine === 'gpt';
  say(res.updated
    ? (canRef ? '已将这张图设为当前主「改图底图」' : '已设为「改图底图」（切到 Banana 或 GPT 后生效）')
    : (canRef ? '已加入「改图底图」，写下要改的地方再点开画' : '已加入「改图底图」（切到 Banana 或 GPT 后生效）'), 'success');
  return res;
}

export function refEditor({refs, session = null, getEngine, getStyleId, onChange = () => {}, onPickNoneStyle = null, extraActions = () => []}) {
  const wrap = h('div', {class: 'refs-box'});
  const sess = session || createRefSession();
  const current = () => typeof refs === 'function' ? refs() : refs;
  let focusRoleIdx = -1;

  const draw = () => {
    const engine = getEngine(), styleId = getStyleId?.() || '';
    const list = current();
    const used = list.length + sess.pending;
    const upload = btn(sess.pending > 0 ? `上传中(${sess.pending})…` : '上传垫图', {
      icon: 'frames', small: true, disabled: used >= MAX_SHOT_REFS,
      onclick: async () => {
        if (current().length + sess.pending >= MAX_SHOT_REFS) throw Error(`最多只能带 ${MAX_SHOT_REFS} 张参考图`);
        const f = await askFile('image/*'); if (!f) return;
        if (f.size > 20e6) throw Error('参考图太大，请选 20 MB 以内的图片');
        if (current().length + sess.pending >= MAX_SHOT_REFS) throw Error(`最多只能带 ${MAX_SHOT_REFS} 张参考图`);
        const job = sess.start();
        try {
          const path = await saveImage(f, {folder: 'huawaiyin-ref', name: 'ref-' + uid(), webp: app.s.save.webp, signal: job.ac.signal});
          if (job.ac.signal.aborted || sess.version !== job.ver || isPictureDeleted(path)) {
            cleanupOrphanUpload(path);
            return;
          }
          const live = current();
          if (live.some(r => r.path === path)) return;
          if (live.length >= MAX_SHOT_REFS) {
            cleanupOrphanUpload(path);
            throw Error(`最多只能带 ${MAX_SHOT_REFS} 张参考图`);
          }
          const defaultRole = live.some(r => r.role === 'edit') ? 'general' : 'edit';
          live.push({path, role: defaultRole, note: ''});
          onChange();
          sess.notify();
        } catch (err) {
          if (job.ac.signal.aborted || err?.name === 'AbortError') return;
          throw err;
        } finally {
          job.done();
        }
      },
    });
    const clearBtn = (list.length > 0 || sess.pending > 0) && btn('清空', {
      small: true,
      onclick: () => {
        sess.cancelAll();
        const live = current();
        live.splice(0, live.length);
        onChange();
        sess.notify();
      },
    });
    const extras = extraActions(() => { sess.notify(); }) || [];
    const rows = list.length ? h('div', {class: 'refs'}, list.map((r, i) => {
      const sel = h('select', {
        class: 'in ref-role', 'aria-label': `参考图 ${i + 1} 用途`,
        onchange: e => {
          const nextRole = REF_ROLES.includes(e.target.value) ? e.target.value : 'general';
          if (nextRole === 'edit') {
            for (const other of current()) if (other !== r && other.role === 'edit') other.role = 'general';
          }
          r.role = nextRole;
          focusRoleIdx = i;
          onChange();
          draw();
        },
      }, ROLE_OPTS.map(([v, n]) => h('option', {value: v, selected: v === r.role}, n)));
      const noteIn = h('input', {
        class: 'in ref-note', type: 'text', maxlength: 120, spellcheck: 'false', autocomplete: 'off',
        'aria-label': `参考图 ${i + 1} 补充说明`,
        value: r.note || '', placeholder: '补充说明（可选），如：保留这件外套 / 参考配色',
        oninput: e => { r.note = e.target.value.slice(0, 120); onChange(); },
      });
      const thumb = h('button', {
        type: 'button', class: 'ref-thumb', title: '查看大图', 'aria-label': `查看参考图 ${i + 1}`,
        onclick: () => lightbox([{path: r.path, title: `${REF_ROLE_NAMES[r.role] || '参考图'}${r.note ? ' · ' + r.note : ''}`, engine}], 0, {allowDelete: false}),
      }, h('img', {src: r.path, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: e => e.target.replaceWith(icon('frames', 20))}));
      return h('div', {class: 'ref-row'},
        thumb,
        h('div', {class: 'ref-meta'},
          h('div', {class: 'ref-top'}, sel, btn('', {icon: 'trash', small: true, title: '移除这张参考图', onclick: () => { const live = current(); const idx = live.indexOf(r); if (idx >= 0) live.splice(idx, 1); onChange(); sess.notify(); }})),
          noteIn,
        ),
      );
    })) : '';
    const hints = [];
    if (sess.pending > 0) {
      hints.push(note(`正在上传 ${sess.pending} 张参考图，上传完成前会暂停提交以免漏带参考图。`));
    }
    if (list.length) {
      const conn = connOf(app.s, engine);
      if (engine !== 'banana' && engine !== 'gpt') {
        hints.push(note(`当前引擎（${ENGINE_NAMES[engine] || engine}）不支持通用垫图/图生图；只有 Banana 和 GPT 会发送这些参考图。`, 'warn'));
      } else if (conn?.via === 'images' && conn?.model && !gptTakesRefs(conn.model)) {
        hints.push(note(`当前模型（${conn.model}）不支持带参考图，请换用 gpt-image 模型或切换到 Banana。`, 'warn'));
      } else if (list.some(r => r.role === 'style')) {
        hints.push(note('已带「画风参考」，出图时会以参考图画风为主（优先于当前画风预设）。'));
      } else if (list.some(r => r.role === 'edit') && styleId && styleId !== 'none') {
        hints.push(h('div', {class: 'ref-tip'},
          h('span', {class: 'hint'}, '改图时当前画风会参与重绘；想尽量保持底图原画风，可切到「不指定」。'),
          onPickNoneStyle && btn('切到不指定', {small: true, onclick: () => { onPickNoneStyle(); draw(); }}),
        ));
      }
    }
    wrap.replaceChildren(
      h('div', {class: 'bar', style: 'margin-bottom:8px'}, upload, ...extras, clearBtn, h('span', {class: 'gap'}), h('span', {class: 'hint'}, `${list.length}/${MAX_SHOT_REFS}`)),
      rows,
      ...hints,
    );
    if (focusRoleIdx >= 0) {
      const target = wrap.querySelectorAll('.ref-role')[focusRoleIdx];
      focusRoleIdx = -1;
      target?.focus();
    }
  };
  const unsub = sess.subscribe(() => { if (wrap.isConnected) draw(); });
  draw();
  wrap.refresh = draw;
  wrap.uploading = () => sess.pending > 0;
  wrap.destroy = unsub;
  return wrap;
}
