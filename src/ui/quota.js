// NovelAI 还剩多少：订阅档位、点数、V5 免费额度。只查询，不出图、不花点数。
import {on} from '../app.js';
import {naiQuota} from '../engines.js';
import {TIER_NAMES, V5_MIN_PERCENT} from '../core/novelai.js';
import {btn, h} from './kit.js';

const FRESH = 20000, seen = new Map(); // 切页面、改设置会重画，20 秒内不重复查
const day = t => new Date(t).toLocaleDateString('zh-CN');
/** 查到的额度变成几行字：[名目, 数值, 说明, 要不要标红]。 */
export function quotaLines(sub) {
  const u = sub.usage, out = u && (u.negative || u.percent < V5_MIN_PERCENT) && !u.purchased;
  return [
    ['订阅', TIER_NAMES[sub.tier] || '未知档位', !sub.active ? (sub.tier ? '已经到期' : '') : sub.expiresAt ? `到 ${day(sub.expiresAt)}` : '', !sub.active],
    ['点数 Anlas', sub.anlas.toLocaleString('en-US'), '', false],
    u && ['V5 免费额度', u.percent + '%' + (u.purchased ? ` + 加购 ${u.purchased}%` : ''), out ? '用完了，V5 出图会扣点数' : '', !!out],
  ].filter(Boolean);
}
/** read() 给出 {conn, key, id}；没填密钥时 key 是空的。 */
export function quotaBox(read) {
  const body = h('div', {class: 'quota', 'aria-live': 'polite'}), box = h('div', {class: 'field'}); let seq = 0;
  const tell = (text, bad) => body.replaceChildren(h('span', {class: 'hint' + (bad ? ' err' : ''), style: 'margin:0'}, text));
  const show = sub => sub ? body.replaceChildren(...quotaLines(sub).map(([name, value, more, bad]) => h('div', {}, h('small', {}, name), h('b', {}, value), more && h('small', {class: bad ? 'err' : ''}, more)))) : tell('这个中转不提供额度查询，以它网站上显示的为准');
  async function load(force) {
    const mine = ++seq; let at;
    try { at = read(); } catch (e) { return tell(e.message, true); }
    if (!at.key) return tell('填好密钥后，这里会显示剩余点数和 V5 免费额度');
    const id = [at.id, at.conn.url, at.key].join('\n'), old = seen.get(id);
    if (!force && old && Date.now() - old.at < FRESH) return show(old.sub);
    tell('正在查…');
    try { const sub = await naiQuota(at); seen.set(id, {sub, at: Date.now()}); if (mine === seq) show(sub); }
    catch (e) { if (mine === seq) tell(e.message || String(e), true); }
  }
  box.append(h('div', {class: 'line', style: 'margin-bottom:4px'}, h('span', {class: 'lab', style: 'margin:0'}, '剩余额度'), h('span', {class: 'gap'}), btn('刷新', {icon: 'redo', small: true, onclick: () => load(true)})), body);
  const off = on('settings', k => { if (!box.isConnected) return off(); if (k === 'key') load(true); else if (k === 'url') { seq++; tell('地址改过了，点「刷新」重新查'); } });
  load(); return box;
}
