// 全插件共用的状态：设置、事件、画廊、出图队列。
import {NAME, normalize, connOf, connSlot, keyOf, styleOf, ENGINE_NAMES, isSafeRefPath, REF_ROLE_NAMES} from './settings.js';
import {planRefs} from './compose.js';
import {draw} from './engines.js';
import {timeoutSignal} from './core/signal.js';
import {blobToBase64, ctx, headers, imageBlob, imageDimensions, imageKind, readFileResult, saveImage, shrink, writeFile} from './tavern.js';

export const app = {s: null};
const ears = new Map();
let settingsEpoch = 0;
export const currentSettingsEpoch = () => settingsEpoch;
export const bumpSettings = () => ++settingsEpoch;
export const on = (name, fn) => { if (!ears.has(name)) ears.set(name, new Set()); ears.get(name).add(fn); return () => ears.get(name).delete(fn); };
export const emit = (name, value) => { for (const fn of ears.get(name) || []) try { fn(value); } catch (error) { console.error('[画外音]', error); } };

export function load() { const all = ctx().extensionSettings; app.s = all[NAME] = normalize(all[NAME]); settingsEpoch++; return app.s; }
export function save(what = '') { if (what === 'import') settingsEpoch++; ctx().saveSettingsDebounced(); emit('settings', what); }

/** 现在开着的角色卡：角色外貌按卡分开，免得两张卡里同名的人串脸。 */
export function cardKey() { const c = ctx(); if (c.groupId) return 'group:' + c.groupId; const who = c.characters?.[c.characterId]; return who?.avatar || ''; }
export function cardName() { const c = ctx(); return (c.groupId ? c.groups?.find(g => g.id === c.groupId)?.name : c.characters?.[c.characterId]?.name) || ''; }
export const castHere = (key = cardKey()) => app.s.cast.filter(c => !c.cards.length || c.cards.includes(key));
export const settingsHere = key => ({...app.s, cast: castHere(key)});

// ---------- 画廊：索引存在 user/files 里，换设备也在 ----------
const INDEX = 'huawaiyin-gallery.json', MOST = 2000, FULL = 200; // 提示词只给最近 200 张留着，索引文件才不会越来越大
let rows = null, loading = null, timer = 0, flushChain = Promise.resolve();
const gone = new Set();
const merge = (a, b) => { const seen = new Map(); for (const r of [...a, ...b]) if (r?.path && !gone.has(r.path) && !seen.has(r.path)) seen.set(r.path, r); return [...seen.values()].sort((x, y) => y.at - x.at).slice(0, MOST); };
async function readIndex() {
  const res = await readFileResult(INDEX);
  if (res.notFound) return {ok: false, notFound: true, rows: []};
  if (!res.ok) return {ok: false, notFound: false, rows: []};
  try {
    const v = JSON.parse(res.text || '[]');
    if (Array.isArray(v)) return {ok: true, notFound: false, rows: v};
    if (v && typeof v === 'object' && Array.isArray(v.rows)) {
      for (const p of Array.isArray(v.gone) ? v.gone : []) if (typeof p === 'string') gone.add(p);
      return {ok: true, notFound: false, rows: v.rows};
    }
    return {ok: false, notFound: false, rows: []};
  } catch { return {ok: false, notFound: false, rows: []}; }
}
export async function gallery() {
  if (!loading) {
    loading = readIndex().then(res => {
      if (!res.ok && !res.notFound) { loading = null; return rows || []; }
      rows = merge(rows || [], res.rows);
      return rows;
    }).catch(() => { loading = null; return rows || []; });
  }
  await loading;
  return rows || [];
}
async function flushOnce() {
  try {
    const remote = await readIndex();
    if (!remote.ok && !remote.notFound) { console.warn('[画外音] 画廊索引读取失败，跳过写回以免覆盖远端记录'); return; }
    // 在 await readIndex() 之后再读取最新的 rows，避免期间并发新增的图丢失。
    rows = merge(rows || [], remote.rows);
    const payload = {
      v: 2,
      rows: rows.map((r, i) => { if (i < FULL) return r; const {prompt, negative, ...rest} = r; return rest; }),
      gone: [...gone].slice(-500),
    };
    await writeFile(INDEX, JSON.stringify(payload));
  } catch (error) { console.warn('[画外音] 画廊索引没存上', error); }
}
function flush() { flushChain = flushChain.then(flushOnce, flushOnce); return flushChain; }
const later = () => { clearTimeout(timer); timer = setTimeout(flush, 800); };
export function addToGallery(pic) { gone.delete(pic.path); rows = merge([pic], rows || []); emit('gallery'); later(); }
export const isPictureDeleted = path => typeof path === 'string' && gone.has(path);
export async function removePicture(path) {
  let r;
  try { r = await fetch('/api/images/delete', {method: 'POST', headers: {...headers(), 'Content-Type': 'application/json'}, body: JSON.stringify({path}), signal: timeoutSignal(20000)}); }
  catch { throw Error('网络异常，删不掉这张图，请稍后再试'); }
  if (!r.ok && r.status !== 404) throw Error('删不掉这张图（' + r.status + '）');
  gone.add(path);
  rows = (rows || []).filter(x => x.path !== path);
  let castChanged = false, draftRefRemoved = false;
  if (app.s) {
    for (const c of app.s.cast || []) if (c.ref === path) { c.ref = null; castChanged = true; }
    if (Array.isArray(app.s.draft?.refs)) {
      for (let i = app.s.draft.refs.length - 1; i >= 0; i--) {
        if (app.s.draft.refs[i]?.path === path) { app.s.draft.refs.splice(i, 1); draftRefRemoved = true; }
      }
    }
    if (castChanged) save('cast');
    if (draftRefRemoved) save('draft');
  }
  emit('picture-removed', path);
  if (draftRefRemoved) emit('draft-ref-removed', path);
  emit('gallery');
  later();
}

// ---------- 出图 ----------
/** 每家同时最多画几张：NovelAI、本机显卡一张一张来，云端可以并排。 */
const LANES = {nai: 1, comfy: 1, sdwebui: 1, banana: 3, gpt: 3}, busy = {}, waiting = {};
const enter = (engine, signal) => new Promise((go, no) => {
  const cap = LANES[engine] || 1;
  const q = waiting[engine] ||= []; busy[engine] ||= 0;
  const leave = () => { busy[engine]--; q.shift()?.(); }, start = () => { if (signal?.aborted) { q.shift()?.(); return no(new DOMException('已取消', 'AbortError')); } busy[engine]++; go(leave); };
  if (busy[engine] < cap) return start();
  q.push(start); signal?.addEventListener('abort', () => { const i = q.indexOf(start); if (i >= 0) { q.splice(i, 1); no(new DOMException('已取消', 'AbortError')); } }, {once: true});
});
const sleep = (ms, signal) => new Promise((ok, no) => {
  if (signal?.aborted) return no(new DOMException('已取消', 'AbortError'));
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
  const stop = () => { clearTimeout(t); no(new DOMException('已取消', 'AbortError')); };
  signal?.addEventListener('abort', stop, {once: true});
});
const MIME_OF = {png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif'};
/** 把一张垫图缩小、转成接口要的样子。raw 可以是刚选的文件，不必先传进酒馆。 */
export async function packRef(raw, {role = 'edit', note = '', path = ''} = {}) {
  if (!await imageKind(raw)) throw Error('文件不是有效的图片');
  const [w, h] = await imageDimensions(raw);
  const small = await shrink(raw, {max: 1280, type: 'image/jpeg', quality: .88});
  const outKind = await imageKind(small);
  if (!outKind) throw Error('图片转换结果无效');
  return {kind: 'ref', role, note, path, image: await blobToBase64(small), type: MIME_OF[outKind] || 'image/jpeg', ...(w > 0 && h > 0 ? {w, h} : {})};
}
export async function refsOf(shot, cast, signal) {
  if (shot?.refs != null) {
    if (!Array.isArray(shot.refs)) throw Error('参考图配置格式无效，请重新选择参考图');
    for (const r of shot.refs) {
      if (!r || typeof r !== 'object' || !isSafeRefPath(r.path)) throw Error('参考图路径无效，请重新上传参考图');
      if (gone.has(r.path)) throw Error('参考图已被删除，请重新选择参考图后再画');
    }
  }
  const planned = planRefs(shot, cast);
  const out = [], missing = [];
  for (const item of planned) {
    if (item.kind === 'cast') {
      try {
        const raw = await imageBlob(item.path, {signal});
        const rawKind = await imageKind(raw);
        if (!rawKind) throw Error('文件不是有效的图片');
        const small = await shrink(raw, {max: 1024, type: 'image/jpeg', quality: .9});
        const outKind = await imageKind(small);
        if (!outKind) throw Error('图片转换结果无效');
        out.push({kind: 'cast', name: item.name, path: item.path, image: await blobToBase64(small), type: MIME_OF[outKind] || 'image/jpeg'});
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') throw err;
        missing.push(item.name);
      }
    } else {
      try {
        out.push(await packRef(await imageBlob(item.path, {signal}), item));
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') throw err;
        throw Error(`参考图加载失败（${REF_ROLE_NAMES[item.role] || '参考图'}：${err?.message || '打不开'}），已取消本次出图以免按纯文生图扣费`);
      }
    }
  }
  return {refs: out, missing};
}
/** 入队前冻结连接、画风、角色与目标站点绑定的密钥快照，避免排队期间改设置导致密钥错发。 */
export const jobSetup = ({engine = app.s.engine, connId = '', style, cast = castHere(), strictKey = false} = {}) => {
  const rawConn = (connId && app.s.conns[engine]?.list?.find(x => x.id === connId)) || connOf(app.s, engine);
  const conn = structuredClone(rawConn);
  const slot = connSlot(engine, conn);
  const key = keyOf(app.s, slot, {strict: strictKey ? 'throw' : true});
  return {engine, conn, key, style: structuredClone(styleOf(app.s, engine, style)), cast: structuredClone(cast), from: cardName(), card: cardKey(), settingsVer: settingsEpoch};
};

/** 画一张并存进酒馆。onState('wait' | 'draw' | 'save')。支持传入冻结的 setup、预解析 resolvedRefs 或 premade（仅重试存图）。 */
export async function paint({shot, setup = null, resolvedRefs = null, engine, connId, style, aspect = 'auto', extra, cast, signal, premade = null, onState = () => {}}) {
  const base = setup ? structuredClone(setup) : jobSetup({engine, connId, style, cast, strictKey: true});
  const job = {...base, shot: structuredClone(shot), aspect, extra, signal}; onState('wait');
  const leave = await enter(job.engine, signal);
  try {
    let made = premade;
    let refCount = made?.refCount ?? 0;
    let usedStyleRef = !!made?.usedStyleRef;
    if (!made) {
      onState('draw');
      if (job.engine === 'gpt' || job.engine === 'banana') {
        if (Array.isArray(resolvedRefs)) {
          for (const r of resolvedRefs) {
            if (r?.kind === 'ref' && r.path && gone.has(r.path)) throw Error('参考图已被删除，已取消本次出图');
          }
          job.refs = structuredClone(resolvedRefs);
        } else {
          const {refs, missing} = await refsOf(job.shot, job.cast, signal);
          job.refs = refs;
          if (missing.length) console.warn('[画外音] 参考图加载失败，已按文字外貌继续：', missing.join('、'));
        }
        refCount = job.refs.length;
        usedStyleRef = job.refs.some(r => r?.kind === 'ref' && r.role === 'style');
      }
      try { made = await draw(job); } catch (error) {
        // 仅对明确限流 429 自动退避重试，不对不确定是否已扣费的 502/503 重发。
        if (signal?.aborted || error?.status !== 429) throw error;
        await sleep(4000, signal);
        made = await draw(job);
      }
      made.refCount = refCount;
      made.usedStyleRef = usedStyleRef;
    }
    signal?.throwIfAborted?.();
    onState('save');
    const at = Date.now(), size = await imageDimensions(made.blob);
    let path;
    try {
      path = await saveImage(made.blob, {folder: 'huawaiyin', webp: app.s.save.webp, name: `${new Date(at).toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${Math.random().toString(36).slice(2, 6)}`, signal});
    } catch (saveErr) {
      if (!signal?.aborted) saveErr.made = made;
      throw saveErr;
    }
    const styleName = usedStyleRef ? '画风参考' : job.style.name;
    const pic = {path, engine: job.engine, model: job.conn.model || '', style: job.style.id, styleName, title: job.shot.title || '', prompt: made.prompt, ...(made.negative ? {negative: made.negative} : {}), ...(made.seed != null ? {seed: made.seed} : {}), ...(refCount ? {refCount} : {}), w: size[0], h: size[1], at, from: job.from};
    addToGallery(pic); return pic;
  } finally { leave(); }
}
export const picLabel = p => [ENGINE_NAMES[p.engine] || p.engine, p.styleName].filter(Boolean).join(' · ');
