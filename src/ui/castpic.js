// 角色编辑页里的「参考图」：选一张，或者就在这里画一张（照外貌画、垫一张图重画），画好直接当参考图。
import {app, jobSetup, packRef, paint, refsOf} from '../app.js';
import {castShot} from '../compose.js';
import {connOf, connSlot, ENGINES, ENGINE_NAMES, keyOf, styleKind, styleOf, stylesFor, uid} from '../settings.js';
import {imageKind, saveImage, say} from '../tavern.js';
import {askFile, btn, field, h, icon, note, text} from './kit.js';
import {lightbox} from './shell.js';

const REF_ENGINES = ['banana', 'gpt']; // 只有这两家收图
const last = {engine: '', style: {}}; // 在这里选过的引擎和画风，接着画下一个角色时不用再选；不改「出图」页的选择
const LABEL = {wait: '排队', draw: '正在画', save: '存图'};

/** o 是编辑页的草稿：画好、选好只改 o.ref，点「保存」才写进角色。 */
export function castPicture(o, {engineSeg, sample}) {
  const gen = {mode: '', base: null, note: ''}, picks = o.ref ? [{path: o.ref, title: '原来的参考图'}] : [];
  let run = null, failed = null, why = '', open = true;
  const view = h('div'), desk = h('div'), el = h('div', {}, view, desk);

  const usable = () => gen.mode === 'base' ? REF_ENGINES : ENGINES;
  const hasKey = e => !!keyOf(app.s, connSlot(e, connOf(app.s, e)));
  const engineNow = () => { const want = last.engine || app.s.engine; return usable().includes(want) ? want : !hasKey('banana') && hasKey('gpt') ? 'gpt' : 'banana'; };
  const styleNow = (e = engineNow()) => styleOf(app.s, e, last.style[e] || app.s.style[e]);
  const use = path => { o.ref = path; look(); if (!run) table(); };
  const setBase = base => { if (gen.base?.url) URL.revokeObjectURL(gen.base.url); gen.base = base; };

  /** 只滚编辑页自己。scrollIntoView 会连外面的面板一起顶上去。 */
  const reveal = part => {
    const box = el.closest('.slip>div'); if (!box) return;
    const a = part.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) box.scrollBy({top: a.top - b.top - 10, behavior: 'smooth'});
  };

  // ---------- 上半：现在的参考图 ----------
  const look = () => {
    const now = picks.find(p => p.path === o.ref);
    view.replaceChildren(...[
      o.ref && h('img', {class: 'refpic', src: o.ref, alt: '参考图', title: '点开看大图', referrerpolicy: 'no-referrer', onclick: () => lightbox([now || {path: o.ref, title: '参考图'}], 0, {allowDelete: false})}),
      picks.some(p => p.path !== o.ref) && h('div', {class: 'picks', role: 'group', 'aria-label': '选哪张当参考图'}, picks.map((p, i) => h('button', {type: 'button', class: p.path === o.ref ? 'on' : '', 'aria-pressed': String(p.path === o.ref), 'aria-label': `用第 ${i + 1} 张当参考图`, title: p.title, onclick: () => use(p.path)}, h('img', {src: p.path, alt: '', referrerpolicy: 'no-referrer'})))),
      h('div', {class: 'bar', style: 'margin-bottom:8px'},
        btn(o.ref ? '换一张' : '选一张图', {icon: 'frames', small: true, onclick: load}),
        o.ref && btn('去掉', {small: true, onclick: () => { const i = picks.findIndex(p => p.path === o.ref); if (i >= 0) picks.splice(i, 1); use(null); }}),
        btn('画一张', {icon: 'pencil', small: true, onclick: () => turn('look')}),
        btn('垫图重画', {icon: 'brush', small: true, onclick: () => turn('base')})),
    ].filter(Boolean));
  };
  async function load() {
    const f = await askFile('image/*'); if (!f) return;
    const path = await saveImage(f, {folder: 'huawaiyin-cast', name: 'ref-' + uid()});
    picks.push({path, title: '选的图'}); use(path);
    if (!run) { setBase({path}); table(); }
  }

  // ---------- 下半：在这里画 ----------
  const turn = mode => {
    if (run) throw Error('这张还在画，等它画好或者先点「停下」');
    gen.mode = gen.mode === mode ? '' : mode; why = ''; failed = null;
    if (mode === 'base' && !gen.base && o.ref) setBase({path: o.ref});
    table(); if (gen.mode) reveal(desk);
  };
  const pickBase = async () => {
    const f = await askFile('image/*'); if (!f) return;
    if (f.size > 20e6) throw Error('底图太大，请选 20 MB 以内的图片');
    if (!await imageKind(f)) throw Error('这个文件不是能用的图片');
    setBase({file: f, url: URL.createObjectURL(f)}); table();
  };
  const baseRow = () => h('div', {class: 'baserow'},
    gen.base ? h('img', {src: gen.base.url || gen.base.path, alt: '底图', referrerpolicy: 'no-referrer'}) : h('div', {class: 'none'}, icon('frames', 22)),
    h('div', {}, h('b', {}, '底图'), h('p', {class: 'hint'}, '人、姿势和构图照这张来，画风换成下面选的。比如把 2D 的图改成 3D。'),
      h('div', {class: 'line', style: 'margin-top:8px'},
        btn(gen.base ? '换底图' : '选底图', {icon: 'frames', small: true, onclick: pickBase}),
        o.ref && gen.base?.path !== o.ref && btn('用上面那张', {small: true, onclick: () => { setBase({path: o.ref}); table(); }}))));
  function table() {
    if (!gen.mode) return desk.replaceChildren();
    const e = engineNow(), now = styleNow(e), conn = connOf(app.s, e), prose = styleKind(e) === 'prose', base = gen.mode === 'base';
    const strip = h('div', {class: 'strip'}, stylesFor(app.s, e).map(x => h('button', {type: 'button', class: 'sty' + (x.id === now.id ? ' on' : ''), 'aria-pressed': String(x.id === now.id), onclick: () => { last.style[e] = x.id; const at = strip.scrollLeft; table(); desk.querySelector('.strip').scrollLeft = at; }}, h('div', {class: 'pic'}, sample(x) ? h('img', {src: sample(x), alt: '', loading: 'lazy'}) : icon('brush', 22)), x.name)));
    // 画的时候上面的选项先锁住：这一张用的是点「开画」时的选择。
    desk.replaceChildren(h('div', {class: 'castgen'}, h('div', {class: 'opts', inert: !!run},
      base ? baseRow() : note('照上面写的外貌画一张半身像，改过还没保存的也算。'),
      field('引擎', engineSeg(e, x => { last.engine = x; table(); }, usable())), base && note('NovelAI、ComfyUI 和 SD WebUI 收不了底图。'),
      field('画风', strip),
      field(base ? '还想改什么（可不填）' : '想补充的（可不填）', text(gen, 'note', {what: 'draft', placeholder: base ? '比如：换成白衬衫，背景改成书房' : prose ? '比如：穿白衬衫，戴眼镜，全身' : '写英文 tag，比如：white shirt, glasses'}))),
      run ? h('div', {class: 'line'}, h('span', {class: 'doing', role: 'status'}, icon('pencil', 22), h('span', {}, LABEL[run.state] + '…')), h('span', {class: 'gap'}), btn('停下', {icon: 'stop', small: true, onclick: () => run?.abort.abort()}))
        : failed ? h('div', {class: 'line'}, btn('再存一次', {icon: 'redo', kind: 'main', onclick: () => { start(failed); }}), btn('重新画', {onclick: () => { start(); }}))
          : btn('开画', {icon: 'pencil', kind: 'main', onclick: () => { start(); }}),
      why && h('p', {class: 'hint err', role: 'alert'}, why),
      h('p', {class: 'hint'}, [ENGINE_NAMES[e], conn.model || (prose || e === 'nai' ? '没选模型' : '当前模型'), now.name].join(' · '))));
    const on = strip.querySelector('.on'); if (on) strip.scrollLeft = on.offsetLeft - strip.offsetLeft - strip.clientWidth / 2 + 42;
  }
  function order() {
    const base = gen.mode === 'base', e = engineNow(), style = styleNow(e), name = o.name.trim() || '主角';
    const styled = !!String(style.look || '').trim();
    if (base && !gen.base) throw Error('先选一张底图');
    if (base && !styled && !gen.note.trim()) throw Error('选一种画风，或者写上想改什么');
    if (!base && !`${o.look}${o.tags}`.trim()) throw Error('先写外貌，才知道要画谁');
    // 垫图时不再带角色自己的参考图，不然旧图会把画风拉回去。
    const who = {...structuredClone(o), name, ref: null, useRef: false};
    return {base: base ? gen.base : null, shot: castShot(who, {base, note: gen.note, styled}), setup: jobSetup({engine: e, style: style.id, cast: [who], strictKey: true})};
  }
  async function start(again = null) {
    if (run) return;
    let job; try { job = again || order(); } catch (error) { why = error.message; return table(); }
    const me = run = {state: 'wait', abort: new AbortController()}, signal = me.abort.signal;
    failed = null; why = ''; table();
    try {
      const {base, shot, setup, made = null} = job;
      const resolvedRefs = !base || made ? [] : base.file ? [await packRef(base.file, {role: 'edit'})] : (await refsOf({refs: [{path: base.path, role: 'edit'}]}, [], signal)).refs;
      const pic = await paint({shot, setup, resolvedRefs, signal, premade: made, onState: x => { me.state = x; const at = desk.querySelector('.doing>span'); if (at) at.textContent = LABEL[x] + '…'; }});
      if (open) { picks.push(pic); use(pic.path); reveal(view); }
      else say(`${shot.title}画好了，放在「画廊」里`, 'success');
    } catch (error) {
      if (signal.aborted) why = '已停下';
      else { why = error.message || String(error); if (error.made) failed = {...job, made: error.made}; if (!open) say('参考图没画成：' + why, 'error'); }
    } finally { run = null; if (open) table(); }
  }

  look();
  return {
    el,
    busy: () => !!run,
    /** 关掉编辑页：还在排队的直接取消；已经在画的让它画完进画廊，不白花钱。 */
    close() { if (!open) return; open = false; if (run?.state === 'wait') run.abort.abort(); else if (run) say('参考图还在画，画好会放进「画廊」'); if (gen.base?.url) URL.revokeObjectURL(gen.base.url); },
  };
}
