// 楼层里的东西：画面卡、台词后面的小波形、「全部播放」、楼层按钮。
import {app, currentSettingsEpoch, emit, on, picLabel, paint, removePicture, settingsHere} from '../app.js';
import {ENGINES, ENGINE_NAMES, normalizeRefs, REF_ROLE_NAMES, stylesFor} from '../settings.js';
import {blockOf, insertAfter, locate, readText} from '../anchor.js';
import {changeShot, clearMessage, currentEpoch, dataOf, jobs, lineId, linesOf, paintShot, plan, planning, removeShot, sayAll, sayLine, stopPlan, stopShot} from '../story.js';
import {ask, readPlan} from '../writer.js';
import {player, speech, voiceFor} from '../voice.js';
import {ctx, say} from '../tavern.js';
import {btn, download, field, h, icon, pick, seg, stepper, text} from './kit.js';
import {CUT} from './theme.js';
import {dress, lightbox, openPanel, pegs, popup, slip, sure, tint} from './shell.js';
import {addDraftEditRef, addEditRef, createRefSession, refEditor} from './refs.js';

const WIDE = {small: '280px', medium: '420px', large: '720px'}, RATIO = {portrait: '2/3', landscape: '3/2', square: '1/1'};
const scrib = () => { const s = icon('pencil', 34); s.setAttribute('class', 'scrib'); s.firstChild.setAttribute('d', 'M3 17c3-9 6-12 7-9s-4 9-1 8 4-7 6-6-1 5 1 5 3-2 5-3'); return s; };
const DOING = {wait: '排队中', draw: '正在画', save: '存进酒馆'};

function card(m, shot, n) {
  const host = dress(h('hwy-cut', {'data-id': shot.id})), root = host.attachShadow({mode: 'open'}), pics = shot.pics || [], i = Math.min(shot.sel ?? 0, pics.length - 1), pic = pics[i], job = jobs.get(shot.id), busy = job && job.state !== 'error', engine = busy ? job.engine : pic?.engine || shot.engine || app.s.engine, styleId = busy ? job.style : pic?.style || shot.style;
  for (const e of ['click', 'mousedown', 'pointerdown', 'keydown', 'contextmenu', 'dblclick']) host.addEventListener(e, x => x.stopPropagation());
  const time = h('span', {}, ''), tick = () => { if (!host.isConnected && host.dataset.seen) return clearInterval(t); host.dataset.seen = 1; time.textContent = job.state === 'draw' ? ` ${Math.round((Date.now() - job.since) / 1000)} 秒` : ''; }, t = busy ? setInterval(tick, 1000) : 0;
  const retryTarget = {engine: job?.engine || shot.engine, style: job?.style || shot.style};
  const status = busy ? h('div', {class: 'hold'}, scrib(), h('div', {}, DOING[job.state], time)) : job?.error ? h('div', {class: 'hold'}, h('div', {class: 'err'}, job.error), btn(job.made ? '重试存图' : '再试一次', {icon: 'redo', small: true, onclick: () => paintShot(m, shot.id, {...retryTarget, retrySave: !!job.made}).catch(() => {})})) : null;
  const view = pic ? h('div', {class: 'view'}, h('img', {src: pic.path, alt: shot.title, loading: 'lazy', referrerpolicy: 'no-referrer', width: pic.w || null, height: pic.h || null, onclick: () => lightbox(pics, i, {onremove: p => changeShot(m, shot.id, {pics: shot.pics.filter(x => x !== p), sel: 0}), onedit: p => { addDraftEditRef(p.path); openPanel('draw'); }})}), status && h('div', {class: 'redo'}, status))
    : h('div', {class: 'view blank', style: `--r:${RATIO[shot.aspect] || '2/3'}`}, h('div', {class: 'safe'}), status || h('div', {class: 'hold'}, h('div', {class: 'scene'}, shot.anchor || shot.scene), btn('画这张', {icon: 'pencil', kind: 'main', onclick: () => paintShot(m, shot.id, {engine: shot.engine, style: shot.style}).catch(() => {})})));
  const op = (name, title, run, off) => h('button', {type: 'button', title, 'aria-label': title, disabled: off, onclick: run}, icon(name, 17));
  const refCount = normalizeRefs(shot.refs).length;
  root.append(h('style', {}, CUT), h('div', {class: 'cut', style: `--w:${WIDE[app.s.story.size] || WIDE.medium};${tint(engine)}`},
    h('div', {class: 'top'}, pegs(), h('span', {class: 'no title'}, 'C-' + String(n).padStart(2, '0')), h('b', {}, shot.title || '画面'), h('small', {}, pic && !busy ? picLabel(pic) : ENGINE_NAMES[engine]), refCount > 0 && h('span', {class: 'ref-pill', title: `附带 ${refCount} 张垫图`}, `垫图×${refCount}`)),
    view,
    h('div', {class: 'ops'}, pics.length > 1 && [op('left', '上一版', () => changeShot(m, shot.id, {sel: (i - 1 + pics.length) % pics.length})), h('span', {class: 'n'}, `${i + 1}/${pics.length}`), op('right', '下一版', () => changeShot(m, shot.id, {sel: (i + 1) % pics.length}))], h('i'),
      busy ? op('stop', '停下', () => stopShot(m, shot.id)) : pic && op('redo', '重画一张', () => paintShot(m, shot.id, {engine: shot.engine || pic.engine, style: shot.style || pic.style}).catch(() => {})),
      op('swap', '换引擎或画风', e => popup(e.currentTarget, close => swapForm({engine, style: styleId, go: o => { close(); paintShot(m, shot.id, o).catch(() => {}); }})), busy),
      op('pencil', '改画面', () => editShot(m, shot), busy), pic && op('down', '下载', () => download(pic.path, pic.path.split('/').at(-1))), op('trash', '拿掉这个画面', async () => { if (!pics.length || await sure('拿掉这个画面', '它会从这一楼消失，图片仍留在画廊里。', '拿掉')) removeShot(m, shot.id); }))));
  return host;
}
/** 选引擎和画风的小表单（楼层卡片和配图菜单共用）。 */
export function swapForm({engine, style, go, label = '画'}) {
  const o = {engine, style: style || app.s.style[engine]}, box = h('div', {class: 'body'});
  const draw = () => { const list = stylesFor(app.s, o.engine); if (!list.some(x => x.id === o.style)) o.style = app.s.style[o.engine]; if (!list.some(x => x.id === o.style)) o.style = list[0].id;
    box.replaceChildren(field('引擎', h('select', {class: 'in', onchange: e => { o.engine = e.target.value; o.style = ''; draw(); }}, ENGINES.map(x => h('option', {value: x, selected: x === o.engine}, ENGINE_NAMES[x])))), field('画风', h('select', {class: 'in', onchange: e => { o.style = e.target.value; }}, list.map(x => h('option', {value: x.id, selected: x.id === o.style}, x.name)))), go && btn(label, {icon: 'pencil', kind: 'main', onclick: () => go({...o})})); };
  draw(); box.value = o; return box;
}
/** 改画面：标题、英文描述、tag、每个人、垫图参考，也可以用中文说要怎么改。 */
export function editShot(m, shot) {
  const o = structuredClone({title: shot.title, aspect: ['auto', 'portrait', 'landscape', 'square'].includes(shot.aspect) ? shot.aspect : 'portrait', scene: shot.scene, tags: shot.tags, people: Array.isArray(shot.people) ? shot.people : [], refs: normalizeRefs(shot.refs)}), ask1 = {say: ''}; const quiet = {what: 'draft'};
  const openEpoch = currentEpoch(), openSettingsVer = currentSettingsEpoch();
  const targetEngine = shot.engine || app.s.engine;
  let targetStyle = shot.style || app.s.style[targetEngine], styleChanged = false;
  const refSession = createRefSession();
  const curPic = shot.pics?.[Math.min(shot.sel ?? 0, (shot.pics?.length || 1) - 1)] || null;
  const sanitizeOut = () => ({title: o.title, aspect: o.aspect, scene: o.scene, tags: o.tags, people: o.people, refs: normalizeRefs(o.refs), ...(styleChanged ? {style: targetStyle} : {})});
  let refsUI = null, offChat = null, offSettings = null, offRemove = null;
  const checkContext = api => {
    if (refSession.pending > 0) throw Error('参考图还在上传中，请稍候上传完成');
    if (currentEpoch() !== openEpoch || currentSettingsEpoch() !== openSettingsVer) {
      api.close();
      throw Error('聊天或设置已变更，已取消保存');
    }
  };
  const s = slip('改画面', api => { const body = h('div'); const draw = () => {
    refsUI?.destroy?.();
    refsUI = refEditor({
      refs: () => o.refs,
      session: refSession,
      getEngine: () => targetEngine,
      getStyleId: () => targetStyle,
      onPickNoneStyle: () => { if (stylesFor(app.s, targetEngine).some(x => x.id === 'none')) { targetStyle = 'none'; styleChanged = true; say('已把这张分镜画风切到「不指定」', 'info'); } },
      extraActions: refresh => curPic?.path ? [btn('用当前成图作底图', {icon: 'frames', small: true, onclick: () => { addEditRef(o.refs, curPic.path); refresh(); say('已把当前成图设为「改图底图」', 'success'); }})] : [],
    });
    body.replaceChildren(...[
      field('用中文说怎么改', h('div', {class: 'line'}, text(ask1, 'say', {placeholder: '比如：改成黄昏，她转过头来', ...quiet}), btn('改', {icon: 'wand', onclick: async () => {
        if (!ask1.say.trim()) throw Error('先写要改什么');
        const refCtx = o.refs.length ? `\n已附带参考图（请勿手写图片编号）：${o.refs.map(r => `${REF_ROLE_NAMES[r.role] || '参考图'}${r.note ? `(${r.note})` : ''}`).join('，')}` : '';
        const reply = await ask(app.s, [{role: 'system', content: '你是分镜师。按用户的要求修改这个画面，没提到的保持原样；scene 和 act 用英文句子，tags 用小写 danbooru tag，两边内容要一致；不要在 scene 里手写 "image 1" 等参考图编号。只输出改好的完整 JSON：{"shots":[{"title":"","aspect":"","scene":"","tags":"","people":[{"name":"","at":"","act":"","tags":""}]}]}'}, {role: 'user', content: JSON.stringify({shots: [{title: o.title, aspect: o.aspect, scene: o.scene, tags: o.tags, people: o.people}]}) + refCtx + '\n\n要改的：' + ask1.say}]);
        if (currentEpoch() !== openEpoch || currentSettingsEpoch() !== openSettingsVer) { api.close(); throw Error('聊天或设置已变更，已丢弃旧修改结果'); }
        const got = readPlan(reply).shots[0]; if (!got) throw Error('模型没有给出改好的画面');
        Object.assign(o, {title: got.title || o.title, aspect: o.aspect === 'auto' ? 'auto' : got.aspect, scene: got.scene, tags: got.tags, people: got.people});
        ask1.say = ''; draw(); say('改好了，看一眼再画', 'success'); }}))),
      h('div', {class: 'block'}, h('h3', {}, '垫图 / 图生图参考（Banana / GPT）'), refsUI),
      h('div', {class: 'grid2'}, field('标题', text(o, 'title', quiet)), field('画幅', seg([['auto', '自动'], ['portrait', '竖'], ['landscape', '横'], ['square', '方']], o.aspect, v => { o.aspect = v; }))),
      field('画面（英文句子，GPT 和 Banana 用）', text(o, 'scene', {area: 4, ...quiet})), field('画面 tag（NovelAI、ComfyUI 用）', text(o, 'tags', {area: 3, mono: true, ...quiet})),
      ...o.people.map((p, i) => h('div', {class: 'block'}, h('div', {class: 'bar'}, h('h3', {}, p.name || `人物 ${i + 1}`), h('span', {class: 'gap'}), btn('移除', {small: true, icon: 'trash', onclick: () => { o.people.splice(i, 1); draw(); }})), h('div', {class: 'grid2'}, field('名字', text(p, 'name', quiet)), field('位置', pick(p, 'at', [['', '不限'], ['left', '左'], ['right', '右'], ['center', '中间'], ['front', '前景'], ['back', '背景']], quiet))), field('衣着、动作、表情（英文）', text(p, 'act', {area: 2, ...quiet})), field('tag', text(p, 'tags', {area: 2, mono: true, ...quiet})))),
      btn('加一个人', {icon: 'plus', small: true, onclick: () => { o.people.push({name: '', at: '', act: '', tags: ''}); draw(); }})]);
  }; draw(); return body; },
  api => [
    btn('只保存', {onclick: () => { checkContext(api); changeShot(m, shot.id, sanitizeOut()); api.close(); }}),
    h('span', {class: 'gap'}),
    btn('保存并重画', {icon: 'pencil', kind: 'main', onclick: () => {
      checkContext(api);
      const cur = jobs.get(shot.id);
      if (cur?.state && cur.state !== 'error') throw Error('这张图正在生成中，请先停下再重画');
      changeShot(m, shot.id, sanitizeOut());
      api.close();
      paintShot(m, shot.id, {engine: shot.engine, style: styleChanged ? targetStyle : shot.style}).catch(() => {});
    }}),
  ], {
    onclose: () => { refSession.cancelAll(); refsUI?.destroy?.(); offChat?.(); offSettings?.(); offRemove?.(); },
  });
  offChat = on('chat-changed', () => { s.close(); say('聊天已切换，已关闭旧画面编辑器', 'info'); });
  offSettings = on('settings', k => { if (k === 'import') { s.close(); say('设置已更换，已关闭旧画面编辑器', 'info'); } });
  offRemove = on('picture-removed', path => {
    let hit = false;
    for (let i = o.refs.length - 1; i >= 0; i--) if (o.refs[i]?.path === path) { o.refs.splice(i, 1); hit = true; }
    if (hit) { refsUI?.refresh(); say('已从当前画面编辑器移除刚删除的参考图', 'warning'); }
  });
  return s;
}

// ---------- 波形按钮 ----------
function wave(m, i, line) {
  const b = h('button', {type: 'button', class: 'hwy-say', 'data-i': i, 'data-id': lineId(m, i), 'data-state': 'idle', title: `${line.who}${line.mood ? ' · ' + line.mood : ''}${line.text !== line.say ? '\n' + line.text : ''}`, 'aria-label': `播放：${line.say.slice(0, 40)}`}, h('i'), h('i'), h('i'), h('i'), h('i'));
  if (!voiceFor(settingsHere(), line)) b.dataset.mute = '';
  const extOf = type => /wav/.test(type) ? 'wav' : /flac/.test(type) ? 'flac' : /mp4|m4a/.test(type) ? 'm4a' : /webm/.test(type) ? 'webm' : /ogg|opus/.test(type) ? 'ogg' : 'mp3';
  const menu = at => popup(at, [{icon: 'redo', label: '重新生成这句', run: () => sayLine(m, i, {fresh: true})}, {icon: 'person', label: `换「${line.who}」的音色`, run: () => emit('need-voice', {who: line.who, sex: line.sex})}, {icon: 'down', label: '下载这句', run: async () => { const blob = await speech(settingsHere(), line); download(blob, `${line.who}-${line.say.slice(0, 12)}.${extOf(blob.type)}`); }}]);
  let held = 0, long = false; const drop = () => clearTimeout(held);
  b.addEventListener('pointerdown', e => { e.stopPropagation(); long = false; held = setTimeout(() => { long = true; menu(b); }, 550); }); ['pointerup', 'pointerleave', 'pointercancel'].forEach(x => b.addEventListener(x, drop));
  b.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); drop(); if (!long) { long = true; menu(b); } });
  b.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); if (long) { long = false; return; } sayLine(m, i); }); return b;
}
let beat = 0;
function showPlaying(now) {
  for (const b of document.querySelectorAll('#chat .mes .hwy-say')) { const mine = now?.id === b.dataset.id; b.dataset.state = mine ? now.state : 'idle'; if (!mine || now.state !== 'playing') for (const i of b.children) i.style.removeProperty('--s'); }
  for (const a of document.querySelectorAll('#chat .mes .hwy-all')) { const live = !!player.queue && now?.id?.startsWith(a.dataset.mes + ':'); a.toggleAttribute('data-on', live); if (a.firstChild) a.firstChild.replaceWith(icon(live ? 'stop' : 'play', 13)); if (a.lastChild) a.lastChild.textContent = live ? '停下' : a.dataset.label; }
  cancelAnimationFrame(beat); if (now?.state !== 'playing') return;
  const move = () => { const b = document.querySelector(`#chat .mes .hwy-say[data-id="${CSS.escape(now.id)}"]`), v = player.bars(); if (player.now !== now) return; if (b) [...b.children].forEach((x, i) => x.style.setProperty('--s', String(.18 + v[i] * .82))); beat = requestAnimationFrame(move); }; move();
}

// ---------- 放进楼层 ----------
const quickHash = s => { const t = String(s || ''); let h1 = 2166136261; for (let i = 0; i < t.length; i++) { h1 ^= t.charCodeAt(i); h1 = Math.imul(h1, 16777619); } return `${t.length}:${(h1 >>> 0).toString(36)}`; };
const stampOf = (id, m, lines) => { const d = dataOf(m); return JSON.stringify([id, m.swipe_id ?? 0, quickHash(m.mes), app.s.on, app.s.story.size, app.s.look.theme, app.s.voice.on, app.s.voice.source, (d?.shots || []).map(s => [s.id, s.title, s.sel, s.aspect, s.engine, s.style, Array.isArray(s.pics) ? s.pics.map(p => p?.path) : null, Array.isArray(s.refs) ? s.refs.map(r => r && typeof r === 'object' ? [r.path, r.role, r.note] : null) : null, jobs.get(s.id)?.state, jobs.get(s.id)?.error]), lines.map(l => [l.say, l.who, l.mood, l.fx, l.text, !!voiceFor(settingsHere(), l)]), d?.swipe]); };
export function render(id) {
  const mes = document.querySelector(`#chat .mes[mesid="${id}"]`), root = mes?.querySelector('.mes_text'), m = ctx()?.chat?.[id]; if (!root || !m || root.querySelector('textarea')) return;
  const b = mes.querySelector('.hwy-plan'); if (b) { b.hidden = !app.s.on; b.toggleAttribute('data-busy', planning.has(m) || (dataOf(m)?.shots || []).some(s => jobs.get(s.id)?.state && jobs.get(s.id).state !== 'error')); }
  const lines = linesOf(m), shots = app.s.on ? dataOf(m)?.shots || [] : [], sign = stampOf(id, m, lines);
  const waves = root.querySelectorAll('.hwy-say');
  const wavesOk = !lines.length ? waves.length === 0 : !!root.querySelector('hwy-strip') && (!waves.length || String(waves[0].dataset.id || '').startsWith(`${id}:${m.swipe_id ?? 0}:`)) && waves.length === (root.__hwyWaves ?? waves.length);
  const there = root.querySelectorAll('hwy-cut').length === shots.length && wavesOk;
  if (root.__hwy === sign && there) { root.querySelectorAll('hwy-cut').forEach(dress); return; }
  root.querySelectorAll('hwy-cut,hwy-strip,.hwy-say').forEach(x => x.remove()); root.normalize(); root.__hwy = sign; root.__hwyWaves = 0; if (!shots.length && !lines.length) return;
  const read = readText(root), jobsHere = []; let from = 0, placedWaves = 0;
  lines.forEach((l, i) => { const at = locate(read, l.say, from, {preferQuote: true, wrap: false}); if (!at) return; from = at[1]; placedWaves++; jobsHere.push({end: at[1], put: () => insertAfter(read, at[1], wave(m, i, l))}); });
  root.__hwyWaves = placedWaves;
  const tail = [];
  // 编号按正文里的先后，不按写分镜的先后。
  const spots = new Map(shots.map(s => [s, locate(read, s.anchor)])), order = [...shots].sort((a, b) => (spots.get(a)?.[1] ?? 1e9) - (spots.get(b)?.[1] ?? 1e9));
  order.forEach((s, i) => { const at = spots.get(s), el = card(m, s, i + 1), block = at && blockOf(root, read.map[at[1] - 1][0]); if (!at) return tail.push(el); if (block) jobsHere.push({end: at[1] + .5 + i / 100, put: () => { let after = block; after.after(el); }}); else jobsHere.push({end: at[1] + .5 + i / 100, put: () => { let node = read.map[at[1] - 1][0]; while (node.parentElement !== root) node = node.parentElement; while (node.nextSibling && node.nextSibling.nodeName !== 'BR' && !/^HWY-CUT$/.test(node.nextSibling.nodeName)) node = node.nextSibling; node.after(el); }}); });
  jobsHere.sort((a, b) => b.end - a.end).forEach(j => j.put()); root.append(...tail);
  if (lines.length) { const label = `全部播放 · ${lines.length} 句`, all = h('button', {type: 'button', class: 'hwy-all', 'data-mes': id, 'data-label': label, onclick: e => { e.stopPropagation(); sayAll(m); }}, icon('play', 13), h('span', {}, label)); root.prepend(h('hwy-strip', {}, all)); }
  if (player.now) showPlaying(player.now);
}
export function renderAll() { for (const el of document.querySelectorAll('#chat .mes')) render(Number(el.getAttribute('mesid'))); }

/** 每一楼右上角的按钮：点开选几张、什么画风，或者只配音。 */
export function messageButton() {
  const make = () => h('div', {class: 'mes_button hwy-plan fa-solid fa-clapperboard interactable', title: '画外音：配图、配音', tabindex: 0, hidden: !app.s.on});
  const tpl = document.querySelector('#message_template .mes_buttons'); if (tpl && !tpl.querySelector('.hwy-plan')) tpl.prepend(make());
  for (const el of document.querySelectorAll('#chat .mes_buttons')) {
    const btn1 = el.querySelector('.hwy-plan') || (el.prepend(make()), el.querySelector('.hwy-plan'));
    if (btn1) btn1.hidden = !app.s.on;
  }
}
export function messageMenu(at, id) {
  const m = ctx().chat[id]; if (!m) return; const o = {count: app.s.story.count, wish: ''};
  popup(at, close => {
    if (planning.has(m)) return h('div', {class: 'body'}, h('p', {class: 'note'}, '提示词模型正在读这一楼…'), btn('停下', {icon: 'stop', onclick: () => { stopPlan(m); close(); }}));
    const form = swapForm({engine: app.s.engine}), run = what => { close(); return plan(id, {...what, count: o.count, wish: o.wish, engine: form.value.engine, style: form.value.style}).catch(e => say(e.message || String(e), 'error')); };
    return h('div', {class: 'body'}, h('div', {class: 'bar'}, h('h2', {}, '给这段配图'), h('span', {class: 'gap'}), stepper(o, 'count', 1, 8, ' 张')), form, field('特别要求（可不填）', text(o, 'wish', {placeholder: '比如：画她拔剑那一下', what: 'draft'})),
      btn('配图', {icon: 'pencil', kind: 'main', onclick: () => { run({shots: true}); }}), ' ', app.s.voice.on && !m.is_user && btn('找出台词', {icon: 'wave', title: '让提示词模型认出谁在说、什么语气', onclick: () => { run({shots: false, lines: true}); }}), ' ', dataOf(m) && btn('清空', {icon: 'trash', onclick: async () => { close(); if (await sure('清空这一楼', '这一楼的画面和台词记录会拿掉，图片仍留在画廊里。', '清空')) clearMessage(m); }}));
  });
}

/** 划词配图：选中正文里的一句，旁边出现「画这句」。 */
export function pickup(shellRoot) {
  let chip = null; const off = () => { chip?.remove(); chip = null; };
  const look = () => { const sel = getSelection(), words = sel?.toString().trim(); off(); if (!app.s.on || !app.s.story.pick || !words || words.length < 4 || words.length > 300 || !sel.rangeCount) return;
    const elOf = n => n?.nodeType === 1 ? n : n?.parentElement;
    const startEl = elOf(sel.anchorNode), endEl = elOf(sel.focusNode);
    const startMes = startEl?.closest?.('#chat .mes'), endMes = endEl?.closest?.('#chat .mes');
    if (!startMes || startMes !== endMes || !startEl?.closest?.('.mes_text') || !endEl?.closest?.('.mes_text') || startEl.closest('textarea') || endEl.closest('textarea')) return;
    const r = sel.getRangeAt(0).getBoundingClientRect(); if (!r.width || r.bottom < 0 || r.top > innerHeight) return;
    chip = h('div', {class: 'pickup'}, h('button', {type: 'button', onpointerdown: e => e.preventDefault(), onclick: () => { const id = Number(startMes.getAttribute('mesid')); off(); getSelection().removeAllRanges(); plan(id, {anchor: words.slice(0, 200), count: 1}).catch(e => say(e.message, 'error')); }}, icon('pencil', 15), '画这句')); shellRoot.append(chip); chip.style.left = Math.max(8, Math.min(innerWidth - 110, r.right - 50)) + 'px'; chip.style.top = Math.min(innerHeight - 50, r.bottom + (matchMedia('(pointer:coarse)').matches ? 34 : 8)) + 'px'; };
  let t = 0; document.addEventListener('selectionchange', () => { clearTimeout(t); t = setTimeout(look, 260); });
}
on('message', render);
player.on(showPlaying);
export {paint, removePicture};
