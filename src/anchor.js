// 在已经渲染好的楼层里找到一句话的位置。正文会被酒馆切成很多文字节点（<q>、<em>、<br>），所以先拼成一条再找。
const SKIP = 'script,style,textarea,button,hwy-cut,hwy-strip,.hwy-say,.mes_reasoning,iframe,svg';
const BLOCK = /^(P|DIV|LI|BLOCKQUOTE|H[1-6]|PRE|TABLE|UL|OL|DETAILS|SECTION|ARTICLE|HR)$/;
const DROP = /[\s\u200b-\u200f\ufeff*_~`"'“”‘’「」『』]/;

/** {text: 去掉空白和引号标记的正文, map: 每个字在哪个节点的第几位} */
export function readText(root) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {acceptNode: n => n.parentElement?.closest(SKIP) && root.contains(n.parentElement.closest(SKIP)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT});
  let text = ''; const map = [];
  for (let n; (n = walk.nextNode());) for (let i = 0; i < n.data.length; i++) if (!DROP.test(n.data[i])) { text += n.data[i]; map.push([n, i]); }
  return {text, map};
}
export const squeeze = s => [...String(s || '').replace(/<[^>]+>/g, '')].filter(c => !DROP.test(c)).join('');
const PUNCT = /[。！？!?…~～，,、；;：:.—-]+$/;
/** 找一句话：先整句，再去掉结尾标点，再用开头和结尾的一截。返回 [起, 止)。 */
export function locate(read, needle, from = 0) {
  const full = squeeze(needle); if (!full) return null;
  const tries = [full, full.replace(PUNCT, '')];
  if (full.length > 16) tries.push(full.slice(-12), full.slice(0, 12), full.slice(0, 8));
  for (const t of tries) { if (t.length < 1) continue; let at = read.text.indexOf(t, from); if (at < 0 && from) at = read.text.indexOf(t); if (at >= 0) return [at, at + t.length]; }
  return null;
}
/** 这个字所在的段落：root 下面、带换行效果的那一层。 */
export function blockOf(root, node) {
  let el = node.nodeType === 1 ? node : node.parentElement, best = null;
  while (el && el !== root) { if (BLOCK.test(el.tagName)) best = el; el = el.parentElement; }
  return best;
}
/** 把元素放到一句话后面（行内，跳过紧跟着的标点和收尾引号）。 */
export function insertAfter(read, end, element) {
  let [node, i] = read.map[end - 1]; i++;
  while (i < node.data.length && /[。！？!?…~～，,、”」』"’]/.test(node.data[i])) i++;
  if (i < node.data.length) node.splitText(i);
  // 句子刚好到 <q>、<em> 的末尾：放到标签外面，别被主题给引号上的样式带跑。
  let ref = node;
  while (ref.parentElement && /^(Q|EM|I|B|STRONG|SPAN|FONT)$/.test(ref.parentElement.tagName) && !ref.nextSibling) ref = ref.parentElement;
  ref.after(element);
  return element;
}
