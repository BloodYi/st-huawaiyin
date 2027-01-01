// 主面板：出图、画风、角色、配音、接口、画廊、设置。
import {app, cardKey, cardName, castHere, currentSettingsEpoch, gallery, isPictureDeleted, jobSetup, on, paint, picLabel, refsOf, removePicture, save} from '../app.js';
import {clearOrphanImageKeys, connOf, connSlot, defaults, ENGINES, ENGINE_NAMES, keyMismatch, keyOf, moveKeys, NAME, newConn, normalize, normalizeRefs, REF_ROLE_NAMES, sanitizeExport, setKey, slotDestination, styleKind, styleOf, stylesFor, uid, VOICE_ENGINES, VOICE_NAMES} from '../settings.js';
import {castOf} from '../compose.js';
import {TTSParameters as P} from '../core/parameters.js';
import {NAI_MODELS, NAI_MODEL_NAMES} from '../core/novelai.js';
import {GPT_QUALITIES} from '../core/image-engines.js';
import {catalog, prepare, workflowCheck} from '../engines.js';
import {ask, ideaMessages, readJson, readPlan, RULES, writerModels} from '../writer.js';
import {cacheSize, clearCache, loadVoiceKeys, player, providers, saveRefAudio} from '../voice.js';
import {appendManualShot, applyInline, storyText} from '../story.js';
import {ctx, saveImage, say} from '../tavern.js';
import {importPhone, phone} from '../phone.js';
import check from '../../style-check.json';
import {askFile, btn, copyText, download, field, h, icon, note, number, pick, secret, seg, segOf, stepper, text, toggle} from './kit.js';
import {ball, closeAllSlips, dress, lightbox, pegs, popup, setSheetBox, shell, slip, sure, tint} from './shell.js';
import {addDraftEditRef, createRefSession, refEditor} from './refs.js';
import {voicePicker} from './voices.js';

const TABS = [['draw', '出图', 'pencil'], ['style', '画风', 'brush'], ['cast', '角色', 'person'], ['voice', '配音', 'wave'], ['link', '接口', 'plug'], ['wall', '画廊', 'frames'], ['set', '设置', 'gear']];
export const ASSETS = new URL('./assets/', import.meta.url).href;
const ui = {tab: 'draw', box: null, page: null, kind: 'banana', link: 'banana', table: [], show: 0, wall: ''};
const draftRefSession = createRefSession();
const shape = a => h('span', {class: 'shape ' + a});
const engineSeg = (now, pickOne, list = ENGINES) => { const s = seg(list.map(e => [e, ENGINE_NAMES[e], {style: tint(e)}]), now, pickOne, {kind: 'tint'}); return s; };
const sample = (style, scene = 'rain') => style.sample || (style.built && style.look !== '' && check.styles[style.id] ? `${ASSETS}styles/${style.id}-${scene}.webp` : '');
const WRITER = {tavern: '酒馆当前模型', profile: '酒馆连接配置', api: '自己的接口'};

// ---------- 框架 ----------
export function openBook(tab, more) {
  const host = document.querySelector('#huawaiyin'); if (host) dress(host);
  if (more?.editRef) {
    try { addDraftEditRef(more.editRef); }
    catch (e) { say(e.message || String(e), 'error'); return false; }
  }
  if (tab && Object.prototype.hasOwnProperty.call(PAGES, tab)) ui.tab = tab;
  if (ui.box?.isConnected) { show(); return true; }
  const esc = e => { if (e.key === 'Escape' && !shell().querySelector('.over,.pop,.light')) { e.stopImmediatePropagation(); closeBook(); } };
  ui.head = h('div', {class: 'head'}); ui.holder = h('div', {style: 'flex:1;min-height:0;display:flex;flex-direction:column'}); ui.tabs = h('div', {class: 'tabs', role: 'tablist'});
  const sheet = h('section', {class: 'sheet'}, pegs(), ui.head, ui.holder); setSheetBox(sheet);
  ui.box = h('div', {class: 'back', role: 'dialog', 'aria-modal': 'true', 'aria-label': '画外音', onclick: e => { if (e.target === ui.box) closeBook(); }}, h('div', {class: 'book'}, ui.tabs, sheet)); ui.esc = esc;
  document.addEventListener('keydown', esc, true); shell().append(ui.box); show();
  return true;
}
export function closeBook() { closeAllSlips(); ui.refCleanup?.(); ui.refCleanup = null; ui.box?.remove(); ui.box = null; document.removeEventListener('keydown', ui.esc, true); if (/^(?:try|sample):/.test(player.now?.id || '')) player.stop(); }
function head() {
  if (!ui.box) return; const s = app.s, e = s.engine, cell = (a, b, tab, cls = '', style = null) => h('button', {type: 'button', class: 'cell ' + cls, style, ...(style ? {'data-tint': ''} : {}), onclick: () => { if (tab === 'link') ui.link = e; openBook(tab); }}, h('small', {}, a), h('span', {}, b));
  ui.head.replaceChildren(h('div', {class: 'name'}, h('b', {class: 'title'}, '画外音'), h('span', {class: 'stamp title'}, 'V.O.')), cell('引擎', ENGINE_NAMES[e], 'link', 'eng', tint(e)), cell('画风', styleOf(s, e).name, 'style', 'sty1'), cell('提示词', WRITER[s.writer.source], 'link', 'wri'), cell('配音', s.voice.on ? VOICE_NAMES[s.voice.engine] : '关着', 'voice', 'voi'), h('button', {type: 'button', class: 'close', 'aria-label': '关闭', onclick: closeBook}, icon('x', 20)));
  ui.head.querySelector('.wri').onclick = () => { ui.link = 'writer'; openBook('link'); };
}
function show() {
  ui.refCleanup?.(); ui.refCleanup = null;
  ui.tabs.replaceChildren(...TABS.map(([id, name, i]) => h('button', {type: 'button', role: 'tab', 'aria-selected': String(ui.tab === id), class: ui.tab === id ? 'on' : '', onclick: () => { ui.tab = id; show(); }}, icon(i, 19), name)));
  head(); ui.page = h('div', {class: 'page'}); ui.holder.replaceChildren(ui.page); PAGES[ui.tab](ui.page);
}
const again = () => { if (!ui.box) return; const top = ui.page.scrollTop; show(); ui.page.scrollTop = top; };
on('settings', k => {
  if (k === 'import') draftRefSession.cancelAll();
  head();
});
on('gallery', () => { if (ui.box && ui.tab === 'wall') again(); });
on('draft-ref-removed', () => say('刚删除的图片已从出图草稿垫图中移除，请重新确认垫图后再开画', 'warning'));
on('picture-removed', path => {
  const before = ui.table.length;
  ui.table = ui.table.filter(x => x.pic?.path !== path);
  for (const x of ui.table) {
    if (Array.isArray(x.shot?.refs) && x.shot.refs.some(r => r?.path === path)) {
      x.shot.refs = x.shot.refs.filter(r => r?.path !== path);
      x.lostRef = true;
    }
  }
  if (ui.table.length !== before) { ui.show = Math.min(ui.show, Math.max(0, ui.table.length - 1)); if (ui.right?.isConnected) table(ui.right); }
  ui.refreshRefs?.();
});

// ---------- 出图 ----------
function drawPage(page) {
  page.classList.add('split'); const s = app.s, d = s.draft, left = h('div'), right = h('div', {class: 'table'}); page.append(left, right);
  d.refs = normalizeRefs(d.refs);
  const idea = text(d, 'idea', {area: 5, what: 'draft', placeholder: '想画什么？用中文说就行。\n比如：下雨的傍晚，她撑着伞站在便利店门口等人'}); idea.classList.add('idea');
  const syncIdeaHint = () => {
    idea.placeholder = d.refs.some(r => r.role === 'edit')
      ? '写下要怎么改这张底图（用中文说就行）。\n比如：把红伞换成黄伞，背景改成傍晚夕阳'
      : '想画什么？用中文说就行。\n比如：下雨的傍晚，她撑着伞站在便利店门口等人';
  };
  const strip = h('div', {class: 'strip'}), sum = h('p', {class: 'sum'}), people = h('div', {class: 'chips'}), here = castHere();
  const sums = () => { const j = jobSetup(); const refList = Array.isArray(app.s.draft?.refs) ? app.s.draft.refs : []; sum.textContent = [ENGINE_NAMES[j.engine], j.conn.model || (j.engine === 'comfy' || j.engine === 'sdwebui' ? '当前模型' : '没选模型'), j.style.name, refList.length ? `垫图 ${refList.length} 张` : ''].filter(Boolean).join(' · '); };
  const strips = () => strip.replaceChildren(...stylesFor(s, s.engine).map(x => h('button', {type: 'button', class: 'sty' + (styleOf(s, s.engine).id === x.id ? ' on' : ''), onclick: () => { s.style[s.engine] = x.id; save('style'); again1(); }}, h('div', {class: 'pic'}, sample(x) ? h('img', {src: sample(x), alt: '', loading: 'lazy'}) : icon('brush', 22)), x.name)));
  d.cast = d.cast.filter(id => here.some(c => c.id === id));
  people.append(...here.map(c => h('button', {type: 'button', class: 'chip' + (d.cast.includes(c.id) ? ' on' : ''), onclick: e => { d.cast = d.cast.includes(c.id) ? d.cast.filter(x => x !== c.id) : [...d.cast, c.id]; e.target.classList.toggle('on'); save('draft'); }}, c.name)));
  const refsUI = refEditor({
    refs: () => (app.s.draft.refs = Array.isArray(app.s.draft.refs) ? app.s.draft.refs : []),
    session: draftRefSession,
    getEngine: () => app.s.engine,
    getStyleId: () => styleOf(app.s, app.s.engine).id,
    onChange: () => { save('draft'); syncIdeaHint(); sums(); },
    onPickNoneStyle: () => { if (stylesFor(app.s, app.s.engine).some(x => x.id === 'none')) { app.s.style[app.s.engine] = 'none'; save('style'); again1(); } },
  });
  const unsubSummary = draftRefSession.subscribe(() => { if (refsUI.isConnected) { syncIdeaHint(); sums(); } });
  ui.refCleanup = () => { refsUI.destroy(); unsubSummary(); };
  const center = () => { const on1 = strip.querySelector('.on'); if (on1) strip.scrollLeft = on1.offsetLeft - strip.offsetLeft - strip.clientWidth / 2 + 42; };
  const again1 = () => { strips(); sums(); refsUI.refresh(); syncIdeaHint(); center(); };
  ui.refreshRefs = () => { if (refsUI.isConnected) { refsUI.refresh(); syncIdeaHint(); sums(); } };
  left.append(field('画面', idea), toggle(d, 'polish', '让提示词模型补全画面', {what: 'draft', hint: '关掉就把上面的话原样发出去，适合自己会写提示词或精确改图的时候'}),
    field('垫图 / 图生图参考（Banana / GPT）', refsUI),
    here.length ? field('谁出场', people) : '', field('引擎', engineSeg(s.engine, e => { s.engine = e; save('engine'); again1(); })), field('画风', strip),
    h('div', {class: 'grid2'}, field('画幅', segOf(d, 'aspect', [['auto', '自动'], ['portrait', shape('portrait')], ['landscape', shape('landscape')], ['square', shape('square')]], {what: 'draft'})), field('张数', stepper(d, 'count', 1, 4, ' 张'))),
    h('div', {class: 'bar'}, btn('先看看会发出去什么', {icon: 'eye', small: true, onclick: async () => {
      const snap = freezeDrawSnap(false);
      const shot = await shotOf(snap);
      await showPrompt(shot, null, snap);
    }})),
    h('div', {class: 'foot'}, btn('开画', {icon: 'pencil', kind: 'main go title', onclick: async () => {
      const snap = freezeDrawSnap(true);
      const shot = await shotOf(snap);
      for (let i = 0; i < snap.count; i++) shoot(shot, {setup: snap.setup, aspect: snap.aspect});
    }}), sum));
  function freezeDrawSnap(strictKey) {
    if (draftRefSession.pending > 0) throw Error('参考图还在上传中，请等上传完成后再继续');
    const curS = app.s, curD = curS.draft, curHere = castHere();
    if (!String(curD.idea || '').trim()) throw Error('先写想画什么');
    const setup = jobSetup({engine: curS.engine, style: curS.style[curS.engine], cast: curHere, strictKey});
    const refs = normalizeRefs(curD.refs);
    for (const r of refs) if (isPictureDeleted(r.path)) throw Error('草稿里有已删除的参考图，请重新选择后再继续');
    return {
      count: Math.max(1, Math.min(4, Math.round(Number(curD.count) || 1))),
      aspect: curD.aspect,
      idea: curD.idea.trim(),
      polish: !!curD.polish,
      setup,
      writer: structuredClone(curS.writer),
      settingsSnap: curS,
      here: structuredClone(curHere),
      selectedCast: structuredClone(curHere.filter(c => curD.cast.includes(c.id))),
      refs,
      supportsRefs: setup.engine === 'banana' || setup.engine === 'gpt',
    };
  }
  async function shotOf(snap) {
    const activeRefs = snap.supportsRefs ? snap.refs : [];
    if (!snap.polish) {
      return {
        title: snap.idea.slice(0, 12), aspect: snap.aspect, scene: snap.idea, tags: snap.idea,
        people: snap.selectedCast.map(c => ({name: c.name, act: '', tags: '', at: ''})),
        ...(activeRefs.length ? {refs: structuredClone(activeRefs)} : {}),
      };
    }
    const reply = await ask(snap.settingsSnap, ideaMessages({
      idea: snap.idea + (snap.selectedCast.length ? `\n出场的人：${snap.selectedCast.map(c => c.name).join('、')}` : ''),
      cast: snap.selectedCast.length ? snap.selectedCast : snap.here,
      requiredCast: snap.selectedCast,
      writer: snap.writer,
      aspect: snap.aspect,
      refs: activeRefs,
    }));
    if (currentSettingsEpoch() !== snap.setup.settingsVer) throw Error('设置已更换，已取消本次提交，请重新点击');
    if (cardKey() !== snap.setup.card) throw Error('角色卡已切换，已取消本次提交，请重新点击');
    for (const r of activeRefs) if (isPictureDeleted(r.path)) throw Error('等待提示词期间参考图已被删除，已取消本次提交');
    const shot = readPlan(reply, {maxShots: 1, aspect: snap.aspect}).shots[0];
    if (!shot) throw Error('提示词模型没有给出画面，再试一次');
    // 补全模式下若用户明确勾选了角色，确保不会因模型漏写 people 而静默丢掉角色参考图。
    if (snap.selectedCast.length) {
      const existing = shot.people ||= [];
      for (const c of snap.selectedCast) {
        if (existing.length >= 4) break;
        if (!existing.some(p => castOf([c], p.name))) existing.push({name: c.name, act: '', tags: '', at: ''});
      }
    }
    if (activeRefs.length) {
      shot.refs = structuredClone(activeRefs);
      if (snap.aspect === 'auto' && activeRefs.some(r => r.role === 'edit' || r.role === 'compose')) shot.aspect = 'auto';
    }
    return shot;
  }
  again1(); table(right); setTimeout(center, 30);
  ui.right = right;
}
function shoot(shot, over = {}) {
  const frozenShot = structuredClone(shot);
  const setup = over.setup ? structuredClone(over.setup) : null;
  const resolvedRefs = Array.isArray(over.resolvedRefs) ? structuredClone(over.resolvedRefs) : null;
  const engine = setup?.engine || over.engine || app.s.engine;
  const style = setup?.style?.id || over.style || app.s.style[engine];
  const item = {state: 'wait', shot: frozenShot, abort: new AbortController(), since: Date.now(), engine, style, aspect: over.aspect || app.s.draft.aspect};
  ui.table.unshift(item);
  // 裁剪到 40 条时只移除已完成或失败的旧项，绝不丢弃仍在排队/生成中的任务。
  while (ui.table.length > 40) {
    const idx = ui.table.findLastIndex(x => x.state === 'done' || x.state === 'error');
    if (idx < 0) break;
    ui.table.splice(idx, 1);
  }
  ui.show = 0;
  const paintTable = () => { if (ui.right?.isConnected) table(ui.right); }; paintTable();
  paint({shot: frozenShot, setup, resolvedRefs, engine: item.engine, style: item.style, aspect: item.aspect, signal: item.abort.signal, onState: x => { item.state = x; paintTable(); }}).then(pic => { item.pic = pic; item.state = 'done'; }, e => { item.state = 'error'; item.error = item.abort.signal.aborted ? '已停下' : e.message; if (e.made) item.made = e.made; }).finally(paintTable);
}
function table(box) {
  const t = ui.table, now = t[ui.show]; if (!now) { box.replaceChildren(h('div', {class: 'empty'}, pegs(), h('h2', {}, '这里放画好的图'), h('p', {}, '每张都会存进酒馆，也能在「画廊」里找到。'))); return; }
  const waiting = x => h('div', {class: 'wait'}, x.state === 'error' ? [icon('x', 24), h('span', {class: 'err'}, '没画成')] : [icon('pencil', 26), {wait: '排队', draw: '正在画', save: '存图'}[x.state]]), pics = t.filter(x => x.pic).map(x => x.pic);
  const useAsEdit = p => { addDraftEditRef(p.path); ui.refreshRefs?.(); };
  box.replaceChildren(now.pic ? h('div', {class: 'frame'}, h('img', {src: now.pic.path, alt: now.pic.title, referrerpolicy: 'no-referrer', onclick: () => lightbox(pics, pics.indexOf(now.pic), {onremove: p => { ui.table = ui.table.filter(x => x.pic !== p); ui.show = 0; table(box); }, onedit: useAsEdit})})) : h('div', {class: 'empty'}, waiting(now), now.error && h('p', {class: 'err'}, now.error), now.state !== 'error' && btn('停下', {icon: 'stop', small: true, onclick: () => now.abort.abort()})),
    h('div', {class: 'bar', style: 'justify-content:center'}, now.pic && [btn('再来一张', {icon: 'redo', small: true, onclick: () => {
      if (now.lostRef || (now.shot?.refs || []).some(r => isPictureDeleted(r?.path))) throw Error('原任务依赖的参考图已被删除，请重新选择参考图后再画');
      shoot(now.shot, {engine: now.pic.engine, style: now.pic.style, aspect: now.aspect});
    }}), btn('以此图改图', {icon: 'frames', small: true, onclick: () => useAsEdit(now.pic)}), btn('看提示词', {icon: 'eye', small: true, onclick: () => showPrompt(now.shot, now.pic)}), btn('用作角色参考图', {icon: 'person', small: true, onclick: e => castMenu(e.currentTarget, now.pic.path)}), btn('放进聊天', {icon: 'chat', small: true, onclick: () => toChat(now)}), btn('下载', {icon: 'down', small: true, onclick: () => download(now.pic.path, now.pic.path.split('/').at(-1))})]),
    t.length > 1 ? h('div', {class: 'rack'}, t.map((x, i) => h('button', {type: 'button', class: i === ui.show ? 'on' : '', 'aria-label': x.shot.title, onclick: () => { ui.show = i; table(box); }}, x.pic ? h('img', {src: x.pic.path, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer'}) : waiting(x)))) : '');
}
const castMenu = (at, path) => { const list = castHere(); if (!list.length) return say('还没有角色，先到「角色」里加一个'); popup(at, list.slice(0, 30).map(c => ({icon: 'person', label: c.name, run: () => { c.ref = path; c.useRef = true; save('cast'); say(`这张图成了「${c.name}」的参考图`, 'success'); }}))); };
/** 放进聊天：挂在最后一楼下面，和自动配图一样不占上下文。 */
async function toChat(item) {
  await appendManualShot(item.shot, item.pic);
  say('放到最后一楼了', 'success');
}
async function showPrompt(shot, pic = null, snap = null) {
  if (pic) {
    slip('实际发送的提示词', [
      note(`${picLabel(pic)}${pic.model ? ' · ' + pic.model : ''}${pic.w ? ` · ${pic.w}×${pic.h}` : ''}${pic.refCount ? ` · 参考图 ${pic.refCount} 张` : ''}`),
      field('提示词', h('pre', {}, pic.prompt || '（未记录）')),
      pic.negative && field('负面', h('pre', {}, pic.negative)),
      pic.seed != null && field('种子', h('pre', {}, String(pic.seed))),
    ], [btn('复制', {icon: 'copy', onclick: () => copyText([pic.prompt, pic.negative && '负面：' + pic.negative, pic.seed != null && '种子：' + pic.seed].filter(Boolean).join('\n\n')).then(() => say('复制好了', 'success'))})]);
    return;
  }
  const j = snap?.setup ? structuredClone(snap.setup) : jobSetup(), aspect = snap?.aspect ?? app.s.draft.aspect;
  let resolvedRefs = [], missing = [];
  if (j.engine === 'banana' || j.engine === 'gpt') {
    const res = await refsOf(shot, j.cast);
    resolvedRefs = res.refs;
    missing = res.missing;
    if (currentSettingsEpoch() !== j.settingsVer) throw Error('设置已更换，预览已取消');
    if (cardKey() !== j.card) throw Error('角色卡已切换，预览已取消');
  }
  const p = prepare({...j, shot, refs: resolvedRefs, aspect});
  const missingNote = missing.length ? note(`以下角色参考图无法加载，本次将按文字外貌绘制：${missing.join('、')}`, 'warn') : '';
  const refBlock = p.refs?.length ? field(`附带参考图（${p.refs.length} 张，按实际发送顺序编号）`, h('div', {class: 'ref-preview'}, p.refs.map((r, i) => h('figure', {}, h('img', {src: r.path, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer'}), h('figcaption', {}, `图 ${i + 1} · ${r.kind === 'cast' ? `角色 ${r.name}` : (REF_ROLE_NAMES[r.role] || '参考图')}`))))) : '';
  let offImport = null, offChat = null, offRemove = null;
  const s = slip('会发出去的内容', [
    note(`${ENGINE_NAMES[j.engine]} · ${j.conn.model || ''} · ${p.aspect === 'landscape' ? '横图' : p.aspect === 'square' ? '方图' : '竖图'}${p.refs?.length ? ` · 参考图 ${p.refs.length} 张` : ''}`),
    missingNote,
    refBlock,
    field('提示词', h('pre', {}, p.prompt)),
    ...(p.characters || []).map((c, i) => field(`人物 ${i + 1}`, h('pre', {}, c.prompt))),
    p.negative && field('负面', h('pre', {}, p.negative)),
    p.params && field('参数', h('pre', {}, JSON.stringify(p.params, null, 1))),
  ], api => [
    btn('复制', {icon: 'copy', onclick: () => copyText([p.prompt, ...(p.characters || []).map(c => '| ' + c.prompt), p.negative && '负面：' + p.negative].filter(Boolean).join('\n')).then(() => say('复制好了', 'success'))}),
    h('span', {class: 'gap'}),
    btn('就这样画', {icon: 'pencil', kind: 'main', onclick: () => {
      if (currentSettingsEpoch() !== j.settingsVer) { api.close(); throw Error('设置已更换，请重新预览后再画'); }
      if (cardKey() !== j.card) { api.close(); throw Error('角色卡已切换，请重新预览后再画'); }
      for (const r of resolvedRefs) if (r.kind === 'ref' && isPictureDeleted(r.path)) { api.close(); throw Error('参考图已被删除，请重新选择后再画'); }
      const slot = connSlot(j.engine, j.conn);
      const liveConn = app.s.conns[j.engine]?.list?.find(x => x.id === j.conn.id);
      if (!liveConn || liveConn.url !== j.conn.url || liveConn.model !== j.conn.model || liveConn.via !== j.conn.via) {
        api.close(); throw Error('接口配置已改动，请重新预览后再画');
      }
      const liveKey = keyOf(app.s, slot, {strict: 'throw'});
      const frozenSetup = {...j, key: liveKey};
      api.close();
      shoot(shot, {setup: frozenSetup, resolvedRefs, aspect});
    }}),
  ], {
    onclose: () => { offImport?.(); offChat?.(); offRemove?.(); },
  });
  offImport = on('settings', k => { if (k === 'import') { s.close(); say('设置已更换，已关闭旧提示词预览', 'info'); } });
  offChat = on('chat-changed', () => { if (cardKey() !== j.card) { s.close(); say('角色卡已切换，已关闭旧提示词预览', 'info'); } });
  offRemove = on('picture-removed', removedPath => {
    if (resolvedRefs.some(r => r.path === removedPath)) { s.close(); say('预览里的参考图已被删除，已关闭旧预览', 'warning'); }
  });
}

// ---------- 画风 ----------
const KINDS = [['prose', 'GPT / Banana'], ['nai', 'NovelAI'], ['sd', 'ComfyUI / SD']], ENGINE_OF = {prose: ['banana', 'gpt'], nai: ['nai'], sd: ['comfy', 'sdwebui']};
function stylePage(page) {
  const s = app.s, kind = ui.styleKind ||= styleKind(s.engine), engine = ENGINE_OF[kind].includes(s.engine) ? s.engine : ENGINE_OF[kind][0], list = stylesFor(s, engine), mine = list.filter(x => !x.built), groups = [...new Set(list.filter(x => x.built).map(x => x.group))];
  const choose = x => { for (const e of ENGINE_OF[kind]) s.style[e] = x.id; save('style'); again(); };
  const one = x => { const on1 = styleOf(s, engine).id === x.id, img = sample(x) && h('img', {src: sample(x), alt: x.name + '的样图', loading: 'lazy'}); const c = h('div', {class: 'card' + (on1 ? ' on' : ''), role: 'button', tabindex: 0, 'aria-pressed': String(on1), onclick: () => choose(x), onkeydown: e => { if (e.target === c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(x); } }, onpointerenter: () => { if (img && x.built) img.src = sample(x, 'sword'); }, onpointerleave: () => { if (img && x.built) img.src = sample(x); }}, h('div', {class: 'pic'}, img || icon('brush', 28)), h('div', {class: 'cap'}, h('b', {}, x.name), h('button', {type: 'button', class: 'more', 'aria-label': x.name + '：更多', onclick: e => { e.stopPropagation(); more(e.currentTarget, x); }}, icon('dots', 17))), on1 && circle()); return c; };
  const more = (at, x) => popup(at, [{icon: 'eye', label: '看写法和测试结果', run: () => styleInfo(x, kind)}, {icon: 'copy', label: x.built ? '复制一份来改' : '再复制一份', run: () => styleEdit({...structuredClone(x), id: '', name: x.name + ' 改', built: undefined, kind, sample: sample(x)}, kind)}, !x.built && {icon: 'pencil', label: '修改', run: () => styleEdit(x, kind)}, !x.built && {icon: 'down', label: '导出', run: () => download(new Blob([JSON.stringify([x], null, 1)], {type: 'application/json'}), `画外音-画风-${x.name}.json`)}, !x.built && {icon: 'trash', label: '删除', kind: 'danger', run: async () => { if (await sure('删除这个画风', `「${x.name}」删掉后不能恢复。`)) { s.styles = s.styles.filter(y => y.id !== x.id); save('style'); again(); } }}]);
  page.append(h('div', {class: 'bar'}, seg(KINDS, kind, k => { ui.styleKind = k; again(); }), h('span', {class: 'gap'}), btn('导入', {icon: 'book', small: true, onclick: () => importStyles(kind)}), btn('新建画风', {icon: 'plus', small: true, onclick: () => styleEdit({id: '', name: '', group: '我的', kind, look: '', avoid: '', front: '', back: '', negative: '', quality: 'standard', uc: 'heavy', scale: 5, cfgRescale: 0}, kind)})));
  if (kind === 'sd') page.append(note('ComfyUI 和 SD WebUI 画出来什么样，主要看你装的底模和 LoRA，所以这里不放内置画风；可以建自己的，也能直接用下面建好的 NovelAI 画风（权重写法会自动换）。'));
  if (mine.length) page.append(h('div', {class: 'group'}, h('h2', {}, '我的')), h('div', {class: 'cards'}, mine.map(one)));
  for (const g of groups) page.append(h('div', {class: 'group'}, h('h2', {}, g)), h('div', {class: 'cards'}, list.filter(x => x.built && x.group === g).map(one)));
}
const circle = () => { const s = h('svg', {viewBox: '0 0 62 42', class: 'mark', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'aria-hidden': 'true'}); s.append(h('path', {svg: true, d: 'M50 8C36 0 9 3 5 19s20 21 36 17 19-19 8-26S26 3 20 6'})); return s; };
function styleInfo(x, kind) {
  const c = check.styles[x.id], rows = c ? Object.entries(c).filter(([, v]) => Array.isArray(v)).map(([m, v]) => h('p', {class: 'note'}, h('b', {}, m), h('br'), v.map(r => `${r.scene === 'rain' ? '雨夜共伞' : '庭院拔剑'}：${r.exact ? '认准了' : '被认成「' + (stylesFor(app.s, kind === 'nai' ? 'nai' : 'gpt').find(y => y.id === r.judged)?.name || r.judged) + '」'}，内容 ${r.content}`).join('；'))) : [];
  slip(x.name, [c && h('div', {style: 'display:flex;gap:10px;margin-bottom:16px'}, ['rain', 'sword'].map(k => h('img', {src: `${ASSETS}styles/${x.id}-${k}.webp`, alt: '', style: 'width:calc(50% - 5px)'}))), rows.length ? [h('h3', {style: 'margin-bottom:8px'}, '出图测试'), ...rows] : '', ...(kind === 'prose' ? [field('画面长什么样', h('pre', {}, x.look || '（不加）')), field('不要像什么', h('pre', {}, x.avoid || '（不加）'))] : [field('放在最前', h('pre', {}, x.front || '（不加）')), field('放在最后', h('pre', {}, x.back || '（不加）')), field('负面', h('pre', {}, x.negative || '（不加）'))])]);
}
function styleEdit(from, kind) {
  const o = structuredClone(from), q = {what: 'draft'}, wish = {say: ''}; let body;
  const draw = () => body.replaceChildren(...[field('名字', text(o, 'name', {placeholder: '比如：冬日胶片', ...q})),
    field('用一句话描述，让模型替你写', h('div', {class: 'line'}, text(wish, 'say', {placeholder: '比如：新海诚那种通透的天空和光', ...q}), btn('写', {icon: 'wand', onclick: async () => { if (!wish.say.trim()) throw Error('先写想要的感觉'); const shape1 = kind === 'prose' ? '{"name":"中文名，8 字以内","look":"英文，60 到 90 词：媒介、线条、上色、光影、脸怎么画，写得具体到一看就知道是这种画","avoid":"英文，最容易跑偏成的样子，逗号分隔"}' : '{"name":"中文名，8 字以内","front":"danbooru 风格 tag，最关键的两三个用 1.3::tag:: 加权","back":"光影、氛围 tag","negative":"要避开的画风 tag"}'; const j = readJson(await ask(app.s, [{role: 'system', content: `你给文生图模型写画风预设。只写画风，不写人物、地点、剧情；不写在世画师的名字，改成描述他们画面的特征。只输出 JSON：${shape1}`}, {role: 'user', content: wish.say}])); for (const k of ['name', 'look', 'avoid', 'front', 'back', 'negative']) if (j[k]) o[k] = String(j[k]); draw(); }}))),
    ...(kind === 'prose' ? [field('画面长什么样（英文效果最稳）', text(o, 'look', {area: 7, ...q})), field('不要像什么', text(o, 'avoid', {area: 3, ...q}))] : [field('放在最前的 tag', text(o, 'front', {area: 4, mono: true, ...q}), kind === 'nai' ? '画师串也可以写在这里；越靠前越管用，1.3::tag:: 是加权。' : '(tag:1.2) 是加权。'), field('放在最后的 tag', text(o, 'back', {area: 2, mono: true, ...q})), field('负面 tag', text(o, 'negative', {area: 3, mono: true, ...q})), kind === 'nai' && h('div', {class: 'grid2'}, field('官方质量词', pick(o, 'quality', [['standard', '标准'], ['none', '不加']], q)), field('官方负面预设', pick(o, 'uc', [['heavy', '重'], ['light', '轻'], ['humanFocus', '人物'], ['none', '不加']], q)), field('提示词强度', number(o, 'scale', {min: 0, max: 10, step: .1, ...q})), field('强度修正', number(o, 'cfgRescale', {min: 0, max: 1, step: .05, ...q}))), kind === 'nai' && toggle(o, 'mono', '单色画风', {hint: '拼提示词时去掉画面里的颜色词，黑白画不会冒出颜色', ...q})])].filter(Boolean));
  const s = slip(from.id ? '修改画风' : '新建画风', () => { body = h('div'); draw(); return body; }, [h('span', {class: 'gap'}), btn('保存并使用', {kind: 'main', onclick: () => { if (!o.name.trim()) throw Error('给画风起个名字'); delete o.built; const saveKind = from.id && ['prose', 'nai', 'sd'].includes(from.kind) ? from.kind : kind; o.kind = saveKind; o.group = '我的'; if (from.id) Object.assign(app.s.styles.find(x => x.id === from.id), o); else { o.id = 'my-' + uid(); app.s.styles.push(o); } for (const e of ENGINE_OF[kind]) app.s.style[e] = o.id; save('style'); s.close(); again(); }})]);
}
async function importStyles(kind) {
  const f = await askFile('.json,application/json'); if (!f) return; let list; try { list = JSON.parse(await f.text()); } catch { throw Error('这个文件不是画风 JSON'); } list = (Array.isArray(list) ? list : [list]).filter(x => x && x.name && (x.look || x.front || x.back)); if (!list.length) throw Error('文件里没有画风');
  for (const x of list) { const str = k => String(x[k] || '').slice(0, 4000); const sc = Number(x.scale), rs = Number(x.cfgRescale); app.s.styles.push({id: 'my-' + uid(), name: str('name').slice(0, 40), group: '我的', kind: ['prose', 'nai', 'sd'].includes(x.kind) ? x.kind : x.look ? 'prose' : kind === 'prose' ? 'nai' : kind, look: str('look'), avoid: str('avoid'), front: str('front'), back: str('back'), negative: str('negative'), quality: ['standard', 'none'].includes(x.quality) ? x.quality : 'standard', uc: ['heavy', 'light', 'humanFocus', 'none'].includes(x.uc) ? x.uc : 'heavy', scale: Number.isFinite(sc) ? Math.min(10, Math.max(0, sc)) : 5, cfgRescale: Number.isFinite(rs) ? Math.min(1, Math.max(0, rs)) : 0, mono: !!x.mono}); } save('style'); again(); say(`导入了 ${list.length} 个画风`, 'success');
}

// ---------- 角色 ----------
function castPage(page) {
  const s = app.s, here = castHere(), rest = s.cast.filter(c => !here.includes(c)), fresh = () => ({id: uid(), name: '', aliases: [], sex: '', look: '', tags: '', negative: '', ref: null, useRef: true, voice: null, cards: cardKey() ? [cardKey()] : []});
  const one = c => h('button', {type: 'button', class: 'cast', onclick: () => castEdit(c)}, h('div', {class: 'pic'}, c.ref ? h('img', {src: c.ref, alt: '', loading: 'lazy', onerror: e => e.target.replaceWith(icon('person', 30))}) : icon('person', 30)), h('div', {style: 'min-width:0'}, h('b', {}, c.name), h('p', {}, c.look || c.tags || '还没写外貌'), h('span', {class: 'tag ' + (c.voice ? 'ok' : '')}, icon('wave', 13), c.voice ? c.voice.name || '有音色' : '没有音色'), c.auto && h('span', {class: 'tag'}, '自动建的')));
  page.append(h('div', {class: 'bar'}, h('h2', {class: 'plain'}, cardName() ? `「${cardName()}」里的人` : '角色'), h('span', {class: 'gap'}), phone() && btn('从小手机导入', {icon: 'down', small: true, onclick: async () => { const r = await importPhone(); loadVoiceKeys(s); again(); say(`导入了 ${r.cast} 个角色、${r.keys} 把配音密钥`, 'success'); }}), ctx().characterId != null && btn('从角色卡读', {icon: 'wand', small: true, onclick: () => fromCard().then(again)}), btn('加角色', {icon: 'plus', small: true, onclick: () => castEdit(fresh(), true)})), note('写在这里的外貌会跟着每一张图，衣着和动作由提示词模型按正文写。正文里第一次出场的人会自动建档，可以回来改。'),
    here.length ? h('div', {class: 'casts'}, here.map(one)) : h('div', {class: 'empty'}, pegs(), h('p', {}, '这张角色卡还没有人物设定。配一次图会自动建，也可以自己加。')), rest.length ? [h('div', {class: 'group'}, h('h2', {}, '别的角色卡')), h('div', {class: 'casts'}, rest.map(one))] : '');
}
function castEdit(c, isNew) {
  const s = app.s, o = structuredClone(c), q = {what: 'draft'}, a = {names: o.aliases.join('、')}; let pic;
  const refs = () => pic.replaceChildren(...(o.ref ? [h('img', {src: o.ref, alt: '参考图', style: 'max-height:200px;max-width:100%;margin-bottom:8px;border:1px solid var(--line)'}), h('div', {class: 'line'}, btn('换一张', {small: true, onclick: load}), btn('去掉', {small: true, onclick: () => { o.ref = null; refs(); }}))] : [btn('选一张图', {icon: 'frames', small: true, onclick: load})])), load = async () => { const f = await askFile('image/*'); if (!f) return; o.ref = await saveImage(f, {folder: 'huawaiyin-cast', name: 'ref-' + uid()}); refs(); };
  const look = text(o, 'look', {area: 4, placeholder: '英文：年龄、体型、发色发型、瞳色、脸上的特征', ...q}), tags = text(o, 'tags', {area: 3, mono: true, placeholder: '1girl, long hair, black hair, brown eyes', ...q}), wish = {say: ''}, scope = {all: !o.cards.length};
  const e = slip(isNew ? '加角色' : o.name, () => { pic = h('div'); refs(); return [
    h('div', {class: 'grid2'}, field('名字', text(o, 'name', {placeholder: '和正文里的写法一样', ...q})), field('性别', pick(o, 'sex', [['', '不限'], ['female', '女'], ['male', '男']], q))), field('别的叫法', text(a, 'names', {placeholder: '小夏、林同学', ...q})),
    field('用中文写外貌，让模型整理', h('div', {class: 'line'}, text(wish, 'say', {placeholder: '黑长直，左眼下有颗痣，高个子', ...q}), btn('写', {icon: 'wand', onclick: async () => { if (!wish.say.trim()) throw Error('先写外貌'); Object.assign(o, await writeLook(o.name, wish.say)); look.value = o.look; tags.value = o.tags; }}))),
    field('外貌（英文句子，GPT 和 Banana 用）', look), field('外貌 tag（NovelAI、ComfyUI 用）', tags), field('这个人的负面 tag', text(o, 'negative', {mono: true, ...q})),
    h('div', {class: 'block'}, h('h3', {}, '参考图'), pic, toggle(o, 'useRef', '画这个人时带上参考图', {hint: 'GPT 和 Banana 会照着它的脸画；NovelAI 和 ComfyUI 只看文字', ...q})),
    h('div', {class: 'block'}, h('h3', {}, '音色'), voicePicker(o.voice, v => { o.voice = v; }, () => o)), h('div', {class: 'block'}, toggle(scope, 'all', '所有角色卡里都用', {hint: '关着就只在建他的那张角色卡里生效', ...q}))]; },
  api => [!isNew && btn('删除', {icon: 'trash', kind: 'danger', onclick: async () => { if (await sure('删除角色', `「${c.name}」的外貌和音色会一起删掉。`)) { s.cast = s.cast.filter(x => x.id !== c.id); save('cast'); api.close(); again(); } }}), h('span', {class: 'gap'}), btn('保存', {kind: 'main', onclick: () => { if (!o.name.trim()) throw Error('写上名字'); o.name = o.name.trim(); o.aliases = a.names.split(/[、,，\n]/).map(x => x.trim()).filter(Boolean); o.cards = scope.all ? [] : o.cards.length ? o.cards : cardKey() ? [cardKey()] : []; delete o.auto; if (isNew) s.cast.push(o); else Object.assign(c, o); save('cast'); applyInline(); api.close(); again(); }})]); return e;
}
async function writeLook(name, words) { const j = readJson(await ask(app.s, [{role: 'system', content: '把人物外貌整理成文生图能用的固定外貌。只写年龄感、体型、发色发型、瞳色、脸上的特征，不写衣服、表情、动作。没说到的按常理补全，以后每张图都用它。只输出 JSON：{"sex":"female 或 male","look":"英文句子，20～40 词","tags":"danbooru tag，开头写 1girl 或 1boy，8～15 个"}'}, {role: 'user', content: `${name ? name + '：' : ''}${words}`}])); return {sex: /^f/i.test(j.sex) ? 'female' : /^m/i.test(j.sex) ? 'male' : '', look: String(j.look || ''), tags: String(j.tags || '')}; }
async function fromCard() {
  const c = ctx(), who = c.characters?.[c.characterId], startKey = cardKey(); if (!who) throw Error('先打开一张角色卡');
  const words = storyText([who.description, who.personality, who.scenario, who.data?.character_book?.entries?.slice?.(0, 30).map(e => e.content).join('\n')].filter(Boolean).join('\n\n')).slice(0, 14000); if (!words) throw Error('这张角色卡里没有设定文字');
  const j = readJson(await ask(app.s, [{role: 'system', content: '从角色卡设定里找出有名字、会出场的人物（最多 12 个），整理固定外貌：年龄感、体型、发色发型、瞳色、脸上的特征；不写衣服。设定没写的按人设补全。只输出 JSON：{"cast":[{"name":"","aliases":[""],"sex":"female 或 male","look":"英文句子","tags":"danbooru tag"}]}'}, {role: 'user', content: `角色卡名：${who.name}\n\n${words}`}]));
  if (cardKey() !== startKey) { say('角色卡已经切走了，没有写入新卡', 'warning'); return; }
  let n = 0;
  for (const x of j.cast || []) { const name = String(x.name || '').trim(); if (!name || castHere(startKey).some(y => y.name === name)) continue; app.s.cast.push({id: uid(), name, aliases: (Array.isArray(x.aliases) ? x.aliases : []).map(String).filter(Boolean), sex: /^f/i.test(x.sex) ? 'female' : /^m/i.test(x.sex) ? 'male' : '', look: String(x.look || ''), tags: String(x.tags || ''), negative: '', ref: null, useRef: true, voice: null, cards: startKey ? [startKey] : [], auto: true}); n++; } save('cast'); say(n ? `读到 ${n} 个人物` : '没有新的人物', n ? 'success' : 'info');
}

// ---------- 配音 ----------
const LANGS = [['zh', '中文'], ['ja', '日语'], ['en', '英语'], ['ko', '韩语'], ['yue', '粤语']];
function voicePage(page) {
  const v = app.s.voice, re = () => { applyInline(); document.dispatchEvent(new CustomEvent('hwy-render')); }, conf = phone()?.enabled && phone()?.general?.voiceEnabled !== false;
  page.append(toggle(v, 'on', '给正文配音', {hint: '台词后面会出现小波形，点一下就念；长按可以重新生成、换音色、下载', change: () => { re(); again(); }}), conf && v.on ? note('小手机的正文配音也开着，两边的波形会一起出现。只留一个会清楚些。', 'warn') : '');
  if (!v.on) return;
  page.append(h('div', {class: 'block'}, h('h3', {}, '怎么知道谁在说'), h('div', {class: 'cards', style: 'grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));margin-bottom:10px'}, [['quote', '直接读引号', '不用模型、不花钱。整楼用角色卡那个人的音色，语气平稳。'], ['plan', '回复后再认', '每次回复完请提示词模型认出谁在说、什么语气，可以翻译成别的语言。'], ['inline', '写正文时标好', '让写正文的模型顺手在台词后面标上说话人和语气，读者看不见，不多花一次请求。']].map(([id, n, d]) => h('button', {type: 'button', class: 'card' + (v.source === id ? ' on' : ''), style: 'padding:12px 14px', 'aria-pressed': String(v.source === id), onclick: () => { v.source = id; save('voice'); re(); again(); }}, h('b', {}, n), h('span', {class: 'hint'}, d), v.source === id && circle())))),
    h('div', {class: 'block'}, h('div', {class: 'grid2'}, field('念哪种语言', pick(v, 'language', LANGS, {change: re}), v.source === 'quote' ? '「直接读引号」只念原文，要翻译请选另外两种。' : ''), field('用哪一家', pick(v, 'engine', VOICE_ENGINES.map(e => [e, VOICE_NAMES[e]])), '新选的音色默认来自这一家。')), toggle(v, 'auto', '回复完自动念', {hint: '手机浏览器要先在页面上点过一次才会出声'}), field('音量', h('input', {type: 'range', min: 0, max: 1, step: .05, value: v.volume, style: 'width:100%;max-width:280px;accent-color:var(--blue)', oninput: e => { v.volume = Number(e.target.value); player.setVolume(v.volume); save('volume'); }})), btn('密钥和参数', {icon: 'plug', small: true, onclick: () => { ui.link = 'voice:' + v.engine; openBook('link'); }})),
    h('div', {class: 'block'}, h('h3', {}, '没有单独选音色的人'), note('在「角色」里给每个人选音色；没选的按性别用下面这两个，认不出性别的用女声。'), h('div', {class: 'grid2'}, [['female', '女声'], ['male', '男声']].map(([k, n]) => h('div', {}, h('div', {class: 'voice' + (v.fallback[k] ? ' on' : ''), style: 'margin-bottom:12px'}, h('span', {class: 'hear'}, icon('wave', 15)), h('div', {}, h('b', {}, n), h('small', {}, v.fallback[k]?.name || v.fallback[k]?.voice || '还没选')), btn('选', {small: true, onclick: () => { const s = slip('备用' + n, voicePicker(v.fallback[k], x => { v.fallback[k] = x; save('voice'); re(); }), [h('span', {class: 'gap'}), btn('好了', {kind: 'main', onclick: () => s.close()})], {onclose: again}); }})))))));
}

// ---------- 接口 ----------
function linkPage(page) {
  const s = app.s, has = id => id === 'writer' ? s.writer.source !== 'api' || !!keyOf(s, 'writer') : id.startsWith('voice:') ? !!keyOf(s, id) : ['comfy', 'sdwebui'].includes(id) ? !!(connOf(s, id).model || connOf(s, id).workflow) : !!keyOf(s, connSlot(id, connOf(s, id)));
  const go = (id, name, style) => h('button', {type: 'button', class: ui.link === id ? 'on' : '', style, onclick: () => { ui.link = id; again(); }}, name, h('span', {class: 'dot' + (has(id) ? ' ok' : ''), title: has(id) ? '填好了' : '还没填'})), main = h('div', {style: 'min-width:0'});
  page.append(h('div', {class: 'rail'}, h('nav', {}, h('h3', {}, '出图'), ENGINES.map(e => go(e, ENGINE_NAMES[e], tint(e))), h('h3', {}, '写提示词'), go('writer', '提示词模型'), h('h3', {}, '配音'), VOICE_ENGINES.map(e => go('voice:' + e, VOICE_NAMES[e]))), main));
  ui.link === 'writer' ? writerForm(main) : ui.link.startsWith('voice:') ? voiceForm(main, ui.link.slice(6)) : engineForm(main, ui.link); const nav = page.querySelector('nav'), at = nav.querySelector('.on'); if (at) nav.scrollLeft = at.offsetLeft - nav.offsetLeft - nav.clientWidth / 2 + at.offsetWidth / 2;
}
const modelBox = (o, k, load, {placeholder = '模型名', pickLabel = '读取模型', onrows, onpick} = {}) => {
  const input = text(o, k, {mono: true, placeholder, what: 'model'}), out = h('div', {class: 'hint'});
  let reqSeq = 0;
  return h('div', {}, h('div', {class: 'line'}, input, btn(pickLabel, {icon: 'redo', small: true, onclick: async e => {
    const at = e.currentTarget, seq = ++reqSeq;
    out.className = 'hint'; out.textContent = '正在连接…';
    try {
      const r = await load();
      if (seq !== reqSeq || !at.isConnected) return;
      out.textContent = r.note; out.className = 'hint good'; onrows?.(r);
      if (r.models?.length) popup(at, close => {
        const q = h('input', {class: 'in', placeholder: `在 ${r.models.length} 个里找`}), list = h('div');
        const draw = () => list.replaceChildren(...r.models.filter(m => (m.name + m.id).toLowerCase().includes(q.value.toLowerCase())).slice(0, 200).map(m => h('button', {type: 'button', class: 'item', onclick: () => { o[k] = m.id; if (m.loader) o.loader = m.loader; input.value = m.id; onpick?.(m); save('model'); close(); }}, m.name)));
        q.oninput = draw; draw(); return h('div', {}, r.models.length > 8 && h('div', {style: 'padding:4px 4px 8px'}, q), list);
      });
    } catch (x) { if (seq !== reqSeq || !at.isConnected) return; out.textContent = x.message; out.className = 'hint err'; }
  }})), out);
};
function engineForm(box, e) {
  const s = app.s, g = s.conns[e], c = connOf(s, e), slot = connSlot(e, c);
  const keyHint = base => keyMismatch(s, slot) ? '接口地址已改动，原有密钥已暂停发往新地址；请重新粘贴确认密钥。' : base;
  const key = (label, hint, ph) => field(label, secret({has: !!keyOf(s, slot), placeholder: ph, onset: v => { setKey(s, slot, v); save('key'); }}), keyHint(hint));
  const load = () => catalog({engine: e, conn: c, key: keyOf(s, slot, {strict: 'throw'})});
  const size = [['832x1216', '832 × 1216'], ['768x1152', '768 × 1152'], ['1024x1024', '1024 × 1024'], ['704x1472', '704 × 1472'], ['1024x1536', '1024 × 1536'], ['512x768', '512 × 768']], seat = {v: (c.portrait || [832, 1216]).join('x')};
  box.append(h('div', {class: 'bar'}, h('h2', {}, ENGINE_NAMES[e]), h('span', {class: 'gap'}), s.engine === e ? h('span', {class: 'tag ok'}, icon('check', 14), '正在用它出图') : btn('用它出图', {small: true, icon: 'check', onclick: () => { s.engine = e; save('engine'); again(); }})),
    h('div', {class: 'chips'}, g.list.map(x => h('button', {type: 'button', class: 'chip' + (x.id === c.id ? ' on' : ''), onclick: () => { g.active = x.id; save('conn'); again(); }}, x.name)), h('button', {type: 'button', class: 'chip', onclick: () => { const n = newConn(e, `接口 ${g.list.length + 1}`); g.list.push(n); g.active = n.id; save('conn'); again(); }}, '＋ 再加一个')),
    g.list.length > 1 && h('div', {class: 'line', style: 'margin-bottom:13px'}, text(c, 'name', {placeholder: '这个接口叫什么'}), btn('删掉', {small: true, icon: 'trash', onclick: async () => { if (await sure('删掉这个接口', `「${c.name}」的地址和密钥会一起删掉。`)) { setKey(s, slot, ''); g.list = g.list.filter(x => x !== c); g.active = g.list[0].id; save('conn'); again(); } }})) || '');
  const sizes = name => field(name, h('select', {class: 'in', onchange: x => { c.portrait = x.target.value.split('x').map(Number); save('size'); }}, [...new Map([[seat.v, seat.v.replace('x', ' × ')], ...size]).entries()].map(([v, n]) => h('option', {value: v, selected: v === seat.v}, n))), '横图会自动把长宽对调。');
  if (e === 'banana') box.append(field('接口类型', segOf(c, 'via', [['gemini', 'Gemini 原生'], ['chat', '聊天接口'], ['images', '生图接口']], {change: again}), {gemini: 'Google 官方，或者支持 generateContent 的中转。', chat: '中转用 /chat/completions 回图片的选这个。', images: '中转用 /images/generations 的选这个。'}[c.via]), field('接口地址', text(c, 'url', {mono: true, placeholder: c.via === 'gemini' ? 'https://generativelanguage.googleapis.com' : 'https://你的中转地址/v1'})), key('API Key', c.via === 'gemini' ? 'Google AI Studio 的密钥，或中转给的密钥。' : ''), field('模型', modelBox(c, 'model', load)), c.via === 'gemini' && field('清晰度', segOf(c, 'size', [['1K', '1K'], ['2K', '2K'], ['4K', '4K']]), '2K、4K 更贵也更慢，有的中转不支持。'));
  if (e === 'gpt') box.append(field('接口类型', segOf(c, 'via', [['images', '生图接口'], ['chat', '聊天接口']], {change: again}), c.via === 'images' ? 'OpenAI 官方的 /images/generations，带参考图时走 /images/edits。' : '中转用 /chat/completions 回图片的选这个。'), field('接口地址', text(c, 'url', {mono: true, placeholder: 'https://api.openai.com/v1'})), key('API Key'), field('模型', modelBox(c, 'model', load)), c.via === 'images' && field('质量', pick(c, 'quality', GPT_QUALITIES.map(q => [q, {auto: '自动', low: '低（最快最省）', medium: '中', high: '高'}[q] || q]))));
  if (e === 'nai') box.append(field('接口地址', text(c, 'url', {mono: true, placeholder: '留空就是 NovelAI 官方'}), '用中转时填它给的地址。'), key('密钥', '官方的在 NovelAI 网站「设置 → 账户 → 持久 API 令牌」里拿，以 pst- 开头。'), h('div', {class: 'bar'}, btn('测试连接', {icon: 'plug', small: true, onclick: async () => say((await load()).note, 'success')})), field('模型', pick(c, 'model', NAI_MODELS.map(m => [m, NAI_MODEL_NAMES[m] || m]))), field('画师串', text(c, 'artist', {area: 2, mono: true, placeholder: '可不填。会放在所有提示词的最前面'}), '每一张图都会带上；只想配某个画风，写进那个画风里。'), toggle(c, 'free', '只用免费额度内的尺寸和步数', {hint: 'V4.5 及更早的 Opus 订阅在 1024×1024、28 步以内不花点数；V5 需看剩余免费额度'}), h('details', {}, h('summary', {}, '采样参数'), h('div', {}, h('div', {class: 'grid2'}, sizes('竖图尺寸'), field('步数', number(c, 'steps', {min: 1, max: 50})), field('采样器', pick(c, 'sampler', ['k_euler_ancestral', 'k_euler', 'k_dpmpp_2s_ancestral', 'k_dpmpp_2m', 'k_dpmpp_2m_sde', 'k_dpmpp_sde'])), field('噪声表', pick(c, 'schedule', ['karras', 'exponential', 'polyexponential'])), field('种子（-1 随机）', number(c, 'seed', {min: -1, max: 4294967295}))), toggle(c, 'variety', '多样性增强'))));
  if (e === 'comfy') {
    const opts = {}, wfWarn = h('p', {class: 'note warn'});
    const checkWf = () => { const w = workflowCheck(c.workflow); wfWarn.textContent = w.warnings.join('；'); wfWarn.hidden = !w.warnings.length; };
    checkWf();
    const loaderSelect = pick(c, 'loader', [['checkpoint', '整合模型 checkpoint'], ['unet', 'UNet'], ['gguf', 'GGUF']]);
    box.append(note('ComfyUI 由酒馆去连，地址要写酒馆所在那台机器能打开的。还没有用真的显卡测过内置画风，效果看你的底模。'), field('地址', text(c, 'url', {mono: true, placeholder: 'http://127.0.0.1:8188'})), field('模型', modelBox(c, 'model', async () => { const r = await load(); Object.assign(opts, r); return r; }, {placeholder: '点右边读取，或者留空用工作流里的', onpick: m => { if (m.loader) loaderSelect.value = m.loader; }})), h('div', {class: 'grid2'}, sizes('竖图尺寸'), field('步数', number(c, 'steps', {min: 1, max: 150})), field('提示词强度', number(c, 'scale', {min: 0, max: 30, step: .5})), field('采样器', text(c, 'sampler', {mono: true})), field('调度器', text(c, 'scheduler', {mono: true}))), field('自己的工作流（API 格式 JSON）', text(c, 'workflow', {area: 5, mono: true, placeholder: '留空用内置的文生图工作流', change: checkWf}), '在 ComfyUI 里用「导出 (API)」。能写的占位：%prompt%、%negative_prompt%、%width%、%height%、%seed%、%steps%、%scale%、%model%、%sampler%、%scheduler%。'), wfWarn, h('div', {class: 'bar'}, btn('选一个工作流文件', {icon: 'book', small: true, onclick: async () => { const f = await askFile('.json'); if (!f) return; const t = await f.text(); JSON.parse(t); c.workflow = t; checkWf(); save('conn'); again(); if (workflowCheck(t).warnings.length) say(workflowCheck(t).warnings.join('；'), 'warning'); }})), h('details', {}, h('summary', {}, 'UNet / GGUF 模型另外要的文件'), h('div', {}, field('模型类型', loaderSelect), field('CLIP', text(c, 'clip', {mono: true})), field('CLIP 类型', text(c, 'clipType', {mono: true})), field('VAE', text(c, 'vae', {mono: true})))));
  }
  if (e === 'sdwebui') box.append(field('地址', text(c, 'url', {mono: true, placeholder: 'http://127.0.0.1:7860'}), '启动参数要加 --api；想从别的设备直接连，再加 --cors-allow-origins。'), key('账号:密码', '只有用 --api-auth 开了验证才要填。', 'user:password'), field('模型', modelBox(c, 'model', load, {placeholder: '留空用 WebUI 现在载入的'})), h('div', {class: 'grid2'}, sizes('竖图尺寸'), field('步数', number(c, 'steps', {min: 1, max: 150})), field('提示词强度', number(c, 'scale', {min: 1, max: 30, step: .5})), field('采样器', text(c, 'sampler', {mono: true})), field('调度器', text(c, 'scheduler', {mono: true, placeholder: '留空自动'})), field('CLIP 跳层', number(c, 'clipSkip', {min: 0, max: 12}))));
}
function writerForm(box) {
  const w = app.s.writer, svc = ctx().extensionSettings?.connectionManager?.profiles || [];
  box.append(...[h('div', {class: 'bar'}, h('h2', {}, '提示词模型')), note('它负责读正文、挑画面、写英文提示词和认台词。挑一个快的就行。'), field('用哪个', segOf(w, 'source', [['tavern', '酒馆当前模型'], ['profile', '酒馆连接配置'], ['api', '自己的接口']], {change: again})),
    w.source === 'tavern' && note('就是你现在聊天用的模型，不用另外填。'), w.source === 'profile' && field('连接配置', pick(w, 'profile', [['', svc.length ? '选一个' : '酒馆里还没有连接配置'], ...svc.map(p => [p.id, p.name])])),
    ...(w.source === 'api' ? [field('接口地址', text(w, 'url', {mono: true, placeholder: 'https://…/v1'}), 'OpenAI 格式的地址。'), field('API Key', secret({has: !!keyOf(app.s, 'writer'), onset: v => { setKey(app.s, 'writer', v); save('key'); }}), keyMismatch(app.s, 'writer') ? '接口地址已改动，原有密钥已暂停发往新地址；请重新粘贴确认密钥。' : ''), field('模型', modelBox(w, 'model', async () => { const list = await writerModels(app.s), models = list.map(m => typeof m === 'string' ? {id: m, name: m} : {id: m.id, name: m.name || m.id}); return {models, note: `连上了，${models.length} 个模型`}; })), toggle(w, 'proxy', '让酒馆去连', {hint: '接口不让网页直接访问时打开'}), h('div', {class: 'grid2'}, field('温度', number(w, 'temperature', {min: 0, max: 2, step: .1})), field('回复长度上限', number(w, 'maxTokens', {min: 500, max: 64000, step: 500})))] : []),
    h('div', {class: 'bar'}, btn('试一下', {icon: 'plug', small: true, onclick: async () => { const t = Date.now(), r = await ask(app.s, [{role: 'system', content: '只回答两个字：收到'}, {role: 'user', content: '在吗'}], {maxTokens: 2000}); say(`${((Date.now() - t) / 1000).toFixed(1)} 秒，它说：${String(r).slice(0, 40)}`, 'success'); }})),
    h('div', {class: 'block'}, h('h3', {}, '写提示词的规则'), note('两套分开：句子给 GPT 和 Banana，tag 给 NovelAI 和 ComfyUI。留空就用内置的。'), ...[['prose', '句子规则'], ['tags', 'tag 规则（NovelAI 专用写法在这里改）']].map(([k, n]) => { const area = text(w, k, {area: 6, placeholder: RULES[k]}); return field(n, h('div', {}, area, h('div', {class: 'line', style: 'margin-top:6px'}, btn('把内置的填进来改', {small: true, onclick: () => { w[k] = RULES[k]; area.value = w[k]; save('writer'); }}), btn('恢复内置', {small: true, onclick: () => { w[k] = ''; area.value = ''; save('writer'); }})))); }))].filter(Boolean));
}
/** 把参数目录里的一个字段变成控件；按目录的 allowed / unavailable 自动过滤选项并禁用无效项。 */
function paramField(o, f, engine = '', conn = null, onRelChange = null) {
  const why = engine && conn ? P.unavailable(engine, f, conn) : '';
  const opts = engine && conn && f.type === 'select' ? P.allowed(engine, f, conn) : f.options;
  const help = why ? `当前不可用：${why}` : f.help;
  let ctrl;
  if (f.type === 'boolean') ctrl = toggle(o, f.key, f.label, {hint: help, change: onRelChange});
  else if (f.type === 'rows') ctrl = rowsField(o, f);
  else {
    const input = f.type === 'select' ? pick(o, f.key, opts, {map: v => v, change: onRelChange}) : f.type === 'number' ? number(o, f.key, {...f, allowEmpty: f.value === '', change: onRelChange}) : text(o, f.key, {area: ['textarea', 'lines'].includes(f.type) ? 3 : 0, mono: ['lines', 'textarea'].includes(f.type), change: onRelChange});
    if (why && input) input.disabled = true;
    ctrl = field(f.label, input, help);
  }
  if (why && f.type === 'boolean') { const cb = ctrl.querySelector('input'); if (cb) cb.disabled = true; ctrl.style.opacity = '.55'; }
  return ctrl;
}
function rowsField(o, f) {
  const box = h('div'), rows = o[f.key] ||= [];
  const draw = () => box.replaceChildren(...rows.map((r, i) => h('div', {class: 'block', style: 'padding-top:10px;margin-top:8px'}, f.columns.map(c => c.type === 'file' ? field(c.label, h('div', {class: 'line'}, h('span', {class: 'hint gap'}, r[c.key] ? '已存本机浏览器' : '还没选'), btn('选文件', {small: true, onclick: async () => {
    const file = await askFile('audio/*'); if (!file) return;
    if (file.size > 4e6) throw Error('音频太大，请截到 4 MB 以内');
    const dataUrl = await new Promise((ok, no) => { const x = new FileReader(); x.onload = () => ok(x.result); x.onerror = () => no(Error('音频文件读取失败')); x.onabort = () => no(Error('音频文件读取已中止')); x.readAsDataURL(file); });
    r[c.key] = await saveRefAudio(app.s.scope, dataUrl, file.name);
    save('voice'); draw();
  }}))) : paramField(r, c)), btn('删掉这条', {small: true, icon: 'trash', onclick: () => { rows.splice(i, 1); save('voice'); draw(); }}))), btn('加一条', {icon: 'plus', small: true, onclick: () => { rows.push(Object.fromEntries(f.columns.map(c => [c.key, c.value ?? '']))); draw(); }}));
  draw(); return h('div', {class: 'field'}, h('div', {class: 'lab'}, f.label), f.help && h('div', {class: 'hint'}, f.help), box);
}
function voiceForm(box, e) {
  const s = app.s, c = s.voice.conns[e], cat = P.catalogs[e], slot = 'voice:' + e, [first, ...rest] = cat.groups || [];
  const relayWrap = h('div');
  const syncRelayApi = () => relayWrap.replaceChildren(e === 'fish' && String(c.relay || '').trim() ? field('中转格式', segOf(c, 'relayApi', [['fish', 'Fish 格式'], ['openai', 'OpenAI 格式']])) : '');
  syncRelayApi();
  const keyBaseHint = {fish: '在 fish.audio 的 API Keys 里建。', mini: '在 MiniMax 开放平台里建。', eleven: '在 elevenlabs.io 的 API Keys 里建。', mimo: '在小米 MiMo 开放平台里建。', doubao: '火山引擎「语音技术」新版控制台的 API Key。'}[e];
  const relRefresh = () => again();
  box.append(...[h('div', {class: 'bar'}, h('h2', {}, VOICE_NAMES[e]), h('span', {class: 'gap'}), s.voice.engine === e ? h('span', {class: 'tag ok'}, icon('check', 14), '默认用它配音') : btn('默认用它', {small: true, icon: 'check', onclick: () => { s.voice.engine = e; save('voice'); again(); }})),
    field(e === 'custom' ? '密钥（不需要就留空）' : 'API Key', secret({has: !!keyOf(s, slot), onset: v => { setKey(s, slot, v); loadVoiceKeys(s); save('key'); }}), keyMismatch(s, slot) ? '接口地址或中转已改动，原有密钥已暂停发往新地址；请重新粘贴确认密钥。' : keyBaseHint),
    e !== 'custom' && field('模型', pick(c, 'model', (cat.models || []).map(x => Array.isArray(x) ? x : [x, x]), {change: relRefresh})), e === 'mini' && field('账号在哪个站', pick(c, 'region', [['cn', '国内 minimaxi.com'], ['intl', '国际 minimax.io'], ['uw', '国际（美西）']])),
    ['fish', 'eleven'].includes(e) && field('中转地址', text(c, 'relay', {mono: true, placeholder: '留空连官方', change: () => { syncRelayApi(); loadVoiceKeys(s); }})),
    relayWrap,
    ['fish', 'eleven'].includes(e) && h('div', {class: 'bar'}, btn('查余额', {icon: 'redo', small: true, onclick: async () => { loadVoiceKeys(s); const b = await providers.balance(e, c); say(b.kind === 'credit' ? `Fish 余额 ${b.credit.toFixed(2)} 美元` : `还剩 ${b.left} / ${b.limit} 字符`, 'success'); }})),
    first && h('div', {class: 'block'}, h('h3', {}, first.title || first.name || '常用设置'), h('div', {class: 'grid2'}, first.fields.map(f => paramField(c.params, f, e, c, ['format', 'audio_setting.format', 'stream', 'dictionary_mode', 'subtitle_enable', 'voice_setting.latex_read', 'enable_logging'].includes(f.key) ? relRefresh : null)))), ...rest.map(g => h('details', {}, h('summary', {}, g.title || g.name), h('div', {}, h('div', {class: g.fields.some(f => f.type === 'rows') ? '' : 'grid2'}, g.fields.map(f => paramField(c.params, f, e, c, ['format', 'audio_setting.format', 'stream', 'dictionary_mode', 'subtitle_enable', 'voice_setting.latex_read', 'enable_logging'].includes(f.key) ? relRefresh : null))))))].filter(Boolean));
}

// ---------- 画廊 ----------
function wallPage(page) {
  const wall = h('div', {class: 'wall'}), count = h('span', {class: 'hint'}), foot = h('div', {style: 'text-align:center'}); let most = 60;
  page.append(h('div', {class: 'bar'}, seg([['', '全部'], ...ENGINES.map(e => [e, ENGINE_NAMES[e]])], ui.wall, v => { ui.wall = v; most = 60; fill(); }, {kind: 'scroll'}), h('span', {class: 'gap'}), count), wall, foot);
  const fill = async () => {
    const all = (await gallery()).filter(p => !ui.wall || p.engine === ui.wall);
    count.textContent = all.length + ' 张';
    foot.replaceChildren();
    if (!all.length) return wall.replaceChildren(h('div', {class: 'empty', style: 'column-span:all'}, pegs(), h('p', {}, '还没有图。到「出图」画一张，或者点楼层右上角的场记板。')));
    wall.replaceChildren(...all.slice(0, most).map((p, i) => h('button', {type: 'button', title: `${p.title || ''}\n${picLabel(p)}`, onclick: () => lightbox(all, i, {onedit: pic => { addDraftEditRef(pic.path); openBook('draw'); }})}, h('img', {src: p.path, alt: p.title || '图', loading: 'lazy', referrerpolicy: 'no-referrer', width: p.w || null, height: p.h || null}))));
    if (all.length > most) foot.replaceChildren(btn('再显示一些', {onclick: () => { most += 60; fill(); }}));
  };
  fill();
}

// ---------- 设置 ----------
function setPage(page) {
  const redoBall = () => { ball(() => openBook()); document.dispatchEvent(new CustomEvent('hwy-ball')); }, ballPic = h('div', {class: 'line', style: 'margin:6px 0 0'});
  const showPic = () => ballPic.replaceChildren(h('span', {}, '悬浮球的图'), h('span', {class: 'hint'}, app.s.look.pic ? '用的是你自己的图' : '默认是小樱'), h('span', {class: 'gap'}), btn(app.s.look.pic ? '换一张' : '换成自己的图', {small: true, onclick: async () => { const f = await askFile('image/*'); if (!f) return; const old = app.s.look.pic; app.s.look.pic = await saveImage(f, {folder: 'huawaiyin-ball', name: 'ball-' + uid()}); save('ball'); if (old) removePicture(old).catch(() => {}); redoBall(); showPic(); }}), app.s.look.pic ? btn('用回小樱', {small: true, onclick: async () => { const old = app.s.look.pic; app.s.look.pic = ''; save('ball'); redoBall(); showPic(); await removePicture(old); }}) : ''); showPic();
  const s = app.s, t = s.story, look = {dark: s.look.theme}, keys = {t: s.keysInTavern}, size = h('span', {class: 'hint'}), draw = () => document.dispatchEvent(new CustomEvent('hwy-render')); cacheSize(s.scope).then(c => { size.textContent = c.count ? `${c.count} 段，${(c.bytes / 1048576).toFixed(1)} MB` : '还没有'; });
  page.append(h('div', {class: 'block'}, toggle(s, 'on', '在楼层里显示画外音', {hint: '关掉后楼层里的图和波形都藏起来，数据还在', change: () => { applyInline(); ball(() => openBook()); draw(); }})),
    h('div', {class: 'block'}, h('h3', {}, '给正文配图'), toggle(t, 'auto', '回复完自动配图', {hint: '每次会用一次提示词模型，再按张数出图'}), h('div', {class: 'grid3'}, field('每次几张', stepper(t, 'count', 1, 8, ' 张')), field('隔几条配一次', stepper(t, 'every', 1, 20, ' 条')), field('少于多少字不配', number(t, 'minLength', {min: 0, max: 5000, step: 20})), field('往前看几楼', stepper(t, 'before', 0, 10, ' 楼')), field('画幅', pick(t, 'aspect', [['auto', '按画面自动选'], ['portrait', '都用竖图'], ['landscape', '都用横图'], ['square', '都用方图']])), field('楼层里图片多大', segOf(t, 'size', [['small', '小'], ['medium', '中'], ['large', '大']], {change: draw}))), toggle(t, 'confirm', '先看分镜再画', {hint: '写好的画面先放在楼层里，点了「画这张」才出图'}), toggle(t, 'addCast', '新出场的人自动建档', {hint: '记下外貌，后面的图都照着画'}), toggle(t, 'pick', '选中正文可以画这句'),
      h('details', {}, h('summary', {}, '正文里有状态栏、思维链？'), h('div', {}, field('只读这些标签里的字', text(t, 'only', {mono: true, placeholder: '比如 content。留空读整楼'})), field('跳过这些标签', text(t, 'drop', {area: 2, mono: true}))))),
    h('div', {class: 'block'}, h('h3', {}, '外观'), field('深浅', seg([['auto', '跟随酒馆'], ['light', '浅'], ['dark', '深']], look.dark, v => { s.look.theme = v; save('theme'); draw(); })), toggle(s.look, 'ball', '显示悬浮球', {change: redoBall}), ballPic),
    h('div', {class: 'block'}, h('h3', {}, '存放'), toggle(s.save, 'webp', '图片转成 WebP 再存', {hint: '小很多，看不出差别；关掉就存原图'}), toggle(keys, 't', '密钥跟着酒馆走', {what: 'draft', hint: '打开后换设备也能用，但会以明文写进酒馆的 settings.json；关着只留在这台浏览器', change: async v => { if (v && !await sure('密钥存进酒馆', '能登录这个酒馆、或者拿到 settings.json 的人都看得到这些密钥。', '存进去')) return again(); moveKeys(s, v); save('keys'); }}), h('div', {class: 'line', style: 'margin:6px 0 12px'}, h('span', {}, '声音缓存 '), size, h('span', {class: 'gap'}), btn('清掉', {small: true, onclick: async () => { await clearCache(s.scope); again(); }})),
      h('div', {class: 'bar'}, btn('导出设置', {icon: 'down', small: true, onclick: () => { const {data, stripped} = sanitizeExport(s); download(new Blob([JSON.stringify(data, null, 1)], {type: 'application/json'}), '画外音-设置.json'); if (stripped.length) say('已剔除敏感内容：' + stripped.join('、'), 'info'); }}), btn('导入设置', {icon: 'book', small: true, onclick: async () => {
        const f = await askFile('.json'); if (!f) return;
        let j; try { j = JSON.parse(await f.text()); } catch { throw Error('这个文件不是设置 JSON'); }
        if (!j || typeof j !== 'object' || Array.isArray(j) || !j.conns || !j.story) throw Error('这不是画外音的设置文件');
        const candidate = normalize({...j, scope: s.scope, keys: s.keys, keysInTavern: s.keysInTavern});
        const destChanged = ['writer', ...VOICE_ENGINES.map(e => 'voice:' + e), ...ENGINES.flatMap(e => candidate.conns[e].list.map(c => connSlot(e, c)))].some(slot => keyMismatch(candidate, slot));
        if (destChanged) { candidate.story.auto = false; candidate.voice.auto = false; }
        const warn = destChanged ? '检测到部分接口地址与已存密钥不一致：导入后会自动关闭自动配图/自动配音，并暂停向新地址发送旧密钥，需手动重新确认。' : '现在的设置会被换掉，密钥不受影响。';
        if (!await sure('导入设置', warn, '导入')) return;
        app.s = ctx().extensionSettings[NAME] = candidate;
        save('import'); applyInline(); again();
      }}), btn('恢复默认', {small: true, kind: 'danger', onclick: async () => { if (!await sure('恢复默认', '画风、角色、接口地址都会清空，配音密钥和图片不动。', '恢复')) return; app.s = ctx().extensionSettings[NAME] = normalize({...defaults(), scope: s.scope, keys: s.keys, keysInTavern: s.keysInTavern}); clearOrphanImageKeys(app.s); save('import'); applyInline(); again(); }})), note('导出的文件里不含密钥、草稿和参考音频。')));
}
const PAGES = {draw: drawPage, style: stylePage, cast: castPage, voice: voicePage, link: linkPage, wall: wallPage, set: setPage};
