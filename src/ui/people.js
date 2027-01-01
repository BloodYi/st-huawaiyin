// 「从设定里读」：选要读哪些 → 请模型读 → 勾选要哪些人。
import {cardKey, cardName, currentSettingsEpoch} from '../app.js';
import {keepPeople, loreSources, MOST_WORDS, readLore} from '../people.js';
import {say} from '../tavern.js';
import {btn, h, icon, note} from './kit.js';
import {slip} from './shell.js';

const words = n => n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万字' : n + ' 字';
/** 一行可以勾的东西。 */
const row = (on, change, title, small, more) => h('label', {class: 'pk'}, h('input', {type: 'checkbox', checked: on, onchange: e => change(e.target.checked)}), h('span', {}, h('b', {}, title), small && h('small', {}, small), more));

export async function readFromLore(done) {
  const key = cardKey(); if (!key) throw Error('先打开一张角色卡或一个群聊');
  const {sources, lost, me} = await loreSources();
  if (!sources.length) throw Error('角色卡、你的人设和世界书里都没有可以读的文字');
  let ctrl = null, rows = [];
  const s = slip('从设定里读角色', '', [], {onclose: () => ctrl?.abort()});
  const put = (...kids) => { s.main.replaceChildren(...kids.flat(9).filter(Boolean)); s.main.scrollTop = 0; };

  function choose(error = '') {
    const sum = h('span', {class: 'hint'}), go = btn('开始读', {icon: 'wand', kind: 'main', onclick: () => read()});
    const count = () => { const n = sources.filter(x => x.on).reduce((a, x) => a + x.chars, 0); go.disabled = !n; sum.textContent = !n ? '先勾上要读的' : `共 ${words(n)}` + (n > MOST_WORDS ? `，超过一次能读的 ${words(MOST_WORDS)}，会先读角色卡和最像人物设定的条目` : ''); };
    const rowOf = x => row(x.on, v => { x.on = v; count(); }, x.name, [x.from, x.kind === 'book' && x.parts.length + ' 条', words(x.chars)].filter(Boolean).join(' · '));
    const part = (title, list) => list.length ? h('div', {class: 'block'}, h('h3', {}, title), list.map(rowOf)) : null, of = kind => sources.filter(x => x.kind === kind);
    put(error && note(error, 'warn'), part(of('card').length > 1 ? '群里的角色卡' : '角色卡', of('card')), part('我的人设', of('me')), part('世界书', of('book')),
      lost.length && note('读不到这些世界书：' + lost.join('、')), sources.some(x => x.from === '全局') && note('全局世界书多半是写作规则，默认不勾；里面有人物再勾上。'), note('会请提示词模型一次。读完先给你看名单，勾了才会写进「角色」。'));
    s.actions([sum, h('span', {class: 'gap'}), go]); count();
  }
  async function read() {
    ctrl = new AbortController(); const mine = ctrl;
    put(h('div', {class: 'wait', style: 'min-height:220px'}, icon('pencil', 34), '正在读设定，人多的时候要等一会儿')); s.actions([h('span', {class: 'gap'}), btn('停下', {icon: 'stop', onclick: () => { mine.abort(); choose(); }})]);
    try {
      const got = await readLore(sources.filter(x => x.on), {key, me, signal: mine.signal}); if (mine.signal.aborted) return;
      rows = got.rows.map(r => ({...r, on: r.state !== 'has'})); pick(got);
    } catch (e) { if (!mine.signal.aborted) choose(e.message || String(e)); }
  }
  function pick(got) {
    if (!rows.length) return choose('这些设定里没有读到有名字的人物。可以多勾几本世界书再试。');
    const go = btn('加进来', {kind: 'main', icon: 'check', onclick: () => {
      if (got.epoch !== currentSettingsEpoch()) throw Error('设置刚换过，请重新读一次');
      const n = keepPeople(rows.filter(r => r.on), key); say([n.added && `加了 ${n.added} 个角色`, n.changed && `更新了 ${n.changed} 个人的外貌`].filter(Boolean).join('，'), 'success'); s.close(); done?.();
    }});
    const label = go.querySelector('span');
    const count = () => { const on = rows.filter(r => r.on), a = on.filter(r => !r.old).length, b = on.length - a; go.disabled = !on.length; label.textContent = !on.length ? '先勾上要的人' : [a && `加 ${a} 个`, b && `更新 ${b} 个外貌`].filter(Boolean).join('，'); };
    const STATE = {new: '', fill: '已有这个人，补上外貌', has: '已有外貌，勾上会换成这份'};
    const list = h('div'), draw = () => list.replaceChildren(...rows.map(r => row(r.on, v => { r.on = v; count(); }, r.name, [{female: '女', male: '男'}[r.sex], r.note, r.aliases.length && '也叫 ' + r.aliases.join('、')].filter(Boolean).join(' · '),
      [h('p', {}, r.look || r.tags), (STATE[r.state] || r.guess) && h('span', {class: 'tags'}, STATE[r.state] && h('span', {class: 'tag ' + (r.state === 'fill' ? 'ok' : '')}, STATE[r.state]), r.guess && h('span', {class: 'tag no'}, '设定没写长相，是模型补的'))])));
    const all = v => () => { rows.forEach(r => { r.on = v; }); draw(); count(); };
    put(h('div', {class: 'bar'}, h('span', {class: 'hint'}, `读到 ${rows.length} 个人，写进「${cardName() || '现在这张卡'}」`), h('span', {class: 'gap'}), btn('全选', {small: true, onclick: all(true)}), btn('全不选', {small: true, onclick: all(false)})),
      got.repaired && note('模型的回答没写完，后面可能还有人。把「提示词模型」的回复长度调大，或者少勾几本再读一次。', 'warn'), got.skipped > 0 && note(`太长了，有 ${got.skipped} 段没读到。缺人的话，只勾那一本再读一次。`), list, note('写进去以后可以在「角色」里改，也可以加参考图和音色。'));
    draw(); s.actions([btn('重新选', {onclick: () => choose()}), h('span', {class: 'gap'}), go]); count();
  }
  choose();
}
