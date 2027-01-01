// 「提示词」入口：把正文交给文字模型，拿回分镜（要画什么）和台词（谁在说、什么语气）。
// 每个画面同时写英文句子和 danbooru tag，换引擎重画时不用再请一次模型。
import {customRequest, listModels, tavernProfileRequest} from './core/llm.js';
import {squeeze} from './anchor.js';
import {ctx, tavernFetch} from './tavern.js';
import {keyOf, normalizeRefs, REF_ROLE_NAMES} from './settings.js';

const PROSE_RULE = `【scene 和 act：给 GPT、Banana 看的英文句子】
· scene 只写环境：地点、时间、天气、光从哪来、镜头远近和角度、画面里的关键物件。30～60 个英文词。
· act 只写这个人此刻的样子：穿什么（写出颜色和款式；从正文里找，没写就按身份和场合定一身）、姿势、手在做什么、看向哪里、表情。20～40 个英文词。
· 写看得见的东西，不写心理、声音、气味、比喻；正文没写的裸露不要自己加；不写画风、画质、镜头型号，这些由插件加。`;
const TAG_RULE = `【tags：给 NovelAI、ComfyUI 看的 danbooru tag】
· 全小写英文，逗号分隔，用 danbooru 上真有的 tag，不写句子，不写人名。
· 画面那一栏：先写人数（1girl, 1boy / 2girls / solo…），再写地点、时间、天气、光线、构图（cowboy shot, from side, wide shot…）、两个人之间的动作。10～20 个。
· 人物那一栏：这个人的衣着、姿势、手部动作、视线、表情。8～15 个。有固定外貌的角色不要再写发色、瞳色、发型。
· 两个人互动时，动作发起的一方写 source#动作，承受的一方写 target#动作，两个人一起做的写 mutual#动作。
· 不写画师、画质词和负面词，插件会加。`;
export const RULES = {prose: PROSE_RULE, tags: TAG_RULE};

const SHAPE = {
  shots: `"shots":[{"anchor":"画面对应的正文原句，连续 8～25 个字，一字不差地抄","title":"中文，10 字以内","aspect":"portrait 或 landscape 或 square","scene":"英文句子","tags":"danbooru tag","people":[{"name":"正文里的名字","at":"left / right / center / front / back","act":"英文句子","tags":"danbooru tag"}]}]`,
  cast: `"cast":[{"name":"名字","sex":"女 或 男","look":"英文句子，只写固定外貌","tags":"danbooru tag，只写固定外貌"}]`,
  lines: `"lines":[{"say":"正文里的台词原话，一字不差，不带引号","who":"说话人的名字","sex":"女 或 男","mood":"两三个字的语气","speak":"要念出来的文字，不带引号","fx":""}]`,
};
const LANGUAGE = {zh: '中文', ja: '日语', en: '英语', ko: '韩语', yue: '粤语'};

export function planMessages({text, before = [], count = 2, want = {shots: true, lines: false}, cast = [], voiceCast = null, writer = {}, aspect = 'auto', language = 'zh', wish = '', addCast = true, me = ''}) {
  const names = cast.map(c => c.name).filter(Boolean), voiceNames = (voiceCast || cast).map(c => c.name).filter(Boolean);
  const parts = ['你是动画剧组的分镜师兼配音导演。读一段已经写好的正文，按要求整理成 JSON。不续写、不改写正文。'];
  if (want.shots) {
    parts.push(`【分镜】挑出最值得画的 ${count} 个瞬间${count > 1 ? '，彼此要明显不同，按正文先后排' : ''}：人物登场、关键动作、情绪到顶点、两人有互动、场景转换。一个画面只定格一个瞬间，不要把前后两个动作写进同一张。
· 同一场戏里，同一个人在每张图里穿的一样：衣服的款式和颜色用同样的词写，正文写明换了才换。
· 画面里只放这一刻真正在场、看得见的人，最多 4 个；没有人就把 people 留空。「你」指的是主角${me ? `「${me}」，name 就写「${me}」；` : '本人，'}正文用第二人称时，镜头可以从旁观者角度看到主角。
· anchor 必须能在正文里原样找到，插件靠它决定图片放在哪一段后面。
${aspect === 'auto' ? '· 单人、全身、竖向动作用 portrait；两人以上并排、大场景用 landscape；特写、对坐可以用 square。' : `· aspect 一律写 ${aspect}，按这个画幅构图。`}`);
    parts.push(String(writer.prose || '').trim() || PROSE_RULE, String(writer.tags || '').trim() || TAG_RULE);
    if (names.length) parts.push(`【已经有固定外貌的角色】${names.join('、')}\n这些人的外貌由插件补上，act 和 tags 里只写衣着、动作、表情；name 必须用上面的写法。`);
    if (addCast) parts.push(`【新角色】画面里出现了上面没有的、有名字的人，就在 cast 里给他建档：年龄感、体型、发色发型、瞳色、脸上的特征；正文没写的按人设合理补全，以后每张图都照这个画。look 用英文句子，tags 用 danbooru tag（开头写 1girl 或 1boy）。没有新角色就写 "cast":[]。`);
  }
  if (want.lines) parts.push(`【台词】找出正文里每一句真正说出口的话（一般在引号里），旁白、动作、心里想的都不要；按先后顺序，一句一条，一句都不漏。
· who 写说话人的名字，不写「他」「她」「你」；${voiceNames.length ? `已有的名字：${voiceNames.join('、')}。` : ''}
· mood 写这句话的语气，比如 开心、委屈、冷淡、压低声音、撒娇。
· speak 用${LANGUAGE[language] || language}写：${language === 'zh' ? '和原话一样，只删掉念不出来的符号' : '把这句话完整、自然地翻译过去，不增不减'}。
· fx：隔着电话、对讲机说的写 "phone"，心声写 "inner"，其它写 ""。`);
  if (wish) parts.push(`【这次的特别要求】${wish}`);
  const keys = [want.shots && SHAPE.shots, want.shots && addCast && SHAPE.cast, want.lines && SHAPE.lines].filter(Boolean);
  parts.push(`【输出】只输出一个 JSON 对象，不要代码块，不要解释：\n{${keys.join(',')}}`);
  const user = [before.length ? `【前情，只用来理解人物和场景】\n${before.map(m => `${m.name}：${m.text}`).join('\n\n')}` : '', `【正文】\n${text}`, want.shots ? `（shots 恰好写 ${count} 个。）` : ''].filter(Boolean).join('\n\n');
  return [{role: 'system', content: parts.join('\n\n')}, {role: 'user', content: user}];
}

/** 一句中文想法 → 一个完整画面（「出图」页用）。带参考图时告知改图/构图/画风用途，避免乱编无关场景和手写冲突编号。 */
export function ideaMessages({idea, cast = [], writer = {}, aspect = 'auto', refs = [], requiredCast = []}) {
  const [system] = planMessages({text: '', count: 1, cast, writer, aspect, addCast: false});
  const refList = normalizeRefs(refs);
  const hasEdit = refList.some(r => r.role === 'edit');
  const hasStyle = refList.some(r => r.role === 'style');
  const reqNames = requiredCast.map(c => c?.name || c).filter(Boolean);
  let sys = system.content.replace(
    '读一段已经写好的正文，按要求整理成 JSON。不续写、不改写正文。',
    hasEdit
      ? '用户附带了「改图底图」并给出了修改想法，请按要求整理成可直接用于改图的 JSON。重点用英文准确写出需要修改和保留的画面内容，不要凭空编造与底图无关的整套新场景或多余人物。'
      : '用户用几句话说了想要的画面，把它补全成一个可以直接画的镜头，整理成 JSON。用户说到的都要画出来，没说的按常理补。',
  );
  if (refList.length) {
    const extraRules = ['【已附带图生图参考图】'];
    if (hasEdit) {
      extraRules.push(reqNames.length
        ? `· 用户已上传「改图底图」并明确指定出场角色（${reqNames.join('、')}）：people 必须保留这些角色；scene 重点写要修改和保留的细节，不要凭空新增未提到的无关场景或人物。`
        : '· 用户已上传「改图底图」：scene 用英文清楚写出要修改的细节和需要保留的部分，不要编造与底图无关的新人物或整套新场景；用户没要求新增或改动人物时，people 可留空数组 []。');
    }
    if (hasStyle) extraRules.push('· 用户已上传「画风参考」：不要在 scene / tags 里写入会与画风参考冲突的画风词。');
    if (!hasEdit) extraRules.push('· 结合用户附带的构图/综合参考图及其说明来组织画面描述。');
    extraRules.push('· 不要在 scene 或 act 里手写 "image 1"、"图1" 等参考图编号，编号会由插件按最终发图顺序自动添加。');
    sys += '\n\n' + extraRules.join('\n');
  } else if (reqNames.length) {
    sys += `\n\n【必须出场的角色】people 中必须包含：${reqNames.join('、')}。`;
  }
  const refNote = refList.length
    ? `\n\n【已附带参考图（用途说明，请勿手写编号）】\n${refList.map(r => `- ${REF_ROLE_NAMES[r.role] || '参考图'}${r.note ? `（说明：${r.note}）` : ''}`).join('\n')}`
    : '';
  return [{role: 'system', content: sys}, {role: 'user', content: `【想画的画面】\n${idea}${refNote}\n\n（shots 恰好写 1 个，anchor 留空。）`}];
}

/** 模型偶尔会包代码块、多写一句、漏个逗号，尽量读出来。repaired=true 表示经过截断修补。 */
export function readJsonMeta(reply) {
  let t = String(reply || '').replace(/<(think|thinking|reasoning)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/```(?:json)?/gi, '').trim();
  const a = t.indexOf('{'); if (a < 0) throw Error('模型没有按格式回答：' + (t.slice(0, 80) || '空的'));
  t = t.slice(a);
  const tries = [t.slice(0, t.lastIndexOf('}') + 1)];
  tries.push(tries[0].replace(/,\s*([}\]])/g, '$1').replace(/}\s*{/g, '},{'));
  for (const x of tries) try { return {value: JSON.parse(x), repaired: false}; } catch { /* 下一种 */ }
  // 写到一半被截断：去掉最后一个没写完的对象，把括号补上。
  for (let end = t.lastIndexOf('}'); end > 0; end = t.lastIndexOf('}', end - 1)) {
    const head = t.slice(0, end + 1), open = []; let quoted = false;
    for (let i = 0; i < head.length; i++) { const c = head[i]; if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; } else if (c === '"') quoted = true; else if (c === '{' || c === '[') open.push(c === '{' ? '}' : ']'); else if (c === '}' || c === ']') open.pop(); }
    if (quoted) continue;
    try { return {value: JSON.parse(head + open.reverse().join('')), repaired: true}; } catch { /* 再往前 */ }
  }
  throw Error('模型的回答不完整，可能是回复长度上限太小');
}
export function readJson(reply) { return readJsonMeta(reply).value; }
const str = (v, max = 2000) => String(Array.isArray(v) ? v.join(', ') : v ?? '').trim().slice(0, max);
const SEX = v => /女|female|girl/i.test(v) ? 'female' : /男|male|boy/i.test(v) ? 'male' : '';
const FIXED_ASPECT = v => ['portrait', 'landscape', 'square'].includes(v) ? v : '';
export function readPlan(reply, {maxShots = 0, maxPeople = 4, aspect = 'auto', sourceText = ''} = {}) {
  const {value: j, repaired} = readJsonMeta(reply), AT = ['left', 'right', 'center', 'front', 'back'];
  const list = v => Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [];
  const forcedAspect = FIXED_ASPECT(aspect);
  let shots = list(j.shots).map(x => ({anchor: str(x.anchor, 200), title: str(x.title, 40), aspect: forcedAspect || FIXED_ASPECT(x.aspect) || 'portrait', scene: str(x.scene), tags: str(x.tags),
    people: list(x.people).slice(0, maxPeople).map(p => ({name: str(p.name, 60), at: AT.includes(p.at) ? p.at : '', act: str(p.act), tags: str(p.tags)}))})).filter(x => x.scene || x.tags);
  if (maxShots > 0) shots = shots.slice(0, maxShots);
  let lines = list(j.lines).slice(0, 80).map(l => ({say: str(l.say, 2000).replace(/^[“"「『]+|[”"」』]+$/g, ''), who: str(l.who, 60), sex: SEX(str(l.sex)), mood: str(l.mood, 40), text: str(l.speak || l.say, 3000).replace(/^[“"「『]+|[”"」』]+$/g, ''), fx: ['phone', 'inner'].includes(l.fx) ? l.fx : ''})).filter(l => l.say && l.text);
  if (sourceText) {
    const body = squeeze(sourceText);
    if (body) lines = lines.filter(l => { const needle = squeeze(l.say); return needle && (body.includes(needle) || needle.length > 10 && body.includes(needle.slice(0, 10))); });
  }
  return {
    shots,
    cast: list(j.cast).slice(0, 16).map(c => ({name: str(c.name, 60), sex: SEX(str(c.sex)), look: str(c.look), tags: str(c.tags)})).filter(c => c.name && (c.look || c.tags)),
    lines,
    ...(repaired ? {repaired: true} : {}),
  };
}

// 保护正文中的字面 {{macro}} 不被 SillyTavern / Luker 的宏引擎误展开，并串行化 generateRaw 避免并发覆盖宿主静态 responseLength。
const shieldMacros = s => String(s || '').replace(/\{\{/g, '{\u200B{').replace(/\}\}/g, '}\u200B}');
const unshieldMacros = s => String(s || '').replace(/\{\u200B\{/g, '{{').replace(/\}\u200B\}/g, '}}');
let rawTurn = Promise.resolve();
const runRawSerial = fn => { const next = rawTurn.catch(() => {}).then(fn); rawTurn = next.catch(() => {}); return next; };

const AGY_HELD = /后台静默扩展请求|background_extension_blocked/;
/** 三种来源：酒馆现在用的模型、酒馆的某个连接配置、自己填的接口。 */
export async function ask(settings, messages, options) {
  try { return await askModel(settings, messages, options); }
  catch (e) { if (AGY_HELD.test(`${e?.message} ${e?.cause?.message || ''} ${JSON.stringify(e?.cause?.error || '')}`)) throw Error('现在连的是 AGY 桥接，它不让插件在后台用模型。到「接口 → 提示词模型」改选别的酒馆连接，或者自己填一个接口');
    if (settings.writer.source === 'tavern' && /\bstatus 403\b|^Forbidden$/.test(e?.message)) throw Error('酒馆现在连着的模型拒绝了这次请求（403）。连着 AGY 桥接时就会这样：到「接口 → 提示词模型」改选别的酒馆连接，或者自己填一个接口'); throw e; }
}
async function askModel(settings, messages, {signal, maxTokens, details = false} = {}) {
  const w = settings.writer, c = ctx(), room = maxTokens || w.maxTokens || 6000;
  if (w.source === 'api') {
    if (!w.url || !w.model) throw Error('提示词模型还没填好：到「接口 → 提示词」填地址、密钥并选一个模型');
    const key = keyOf(settings, 'writer', {strict: 'throw'});
    const res = await customRequest({text: {url: w.url, model: w.model, proxy: !!w.proxy, temperature: w.temperature, maxTokens: room}, key, prompt: messages, responseLength: room, fetch: tavernFetch, signal, details: true});
    return details ? res : res.text;
  }
  if (w.source === 'profile') {
    const res = await tavernProfileRequest({context: c, text: {profile: w.profile, temperature: w.temperature, maxTokens: room}, prompt: messages, responseLength: room, signal, details: true});
    return details ? res : res.text;
  }
  if (!c?.generateRaw) throw Error('这个酒馆版本不支持后台生成，请改用「自己填接口」');
  const text = await runRawSerial(async () => {
    if (signal?.aborted) throw new DOMException('已停止', 'AbortError');
    const out = await c.generateRaw({prompt: shieldMacros(messages[1].content), systemPrompt: shieldMacros(messages[0].content), responseLength: room, trimNames: false, ...(signal ? {signal} : {})});
    if (signal?.aborted) throw new DOMException('已停止', 'AbortError');
    return unshieldMacros(out);
  });
  if (!String(text || '').trim()) throw Error('酒馆的模型没有返回内容');
  return details ? {text, meta: {}} : text;
}
export const writerModels = settings => listModels({text: {url: settings.writer.url, proxy: !!settings.writer.proxy}, key: keyOf(settings, 'writer', {strict: 'throw'}), fetch: tavernFetch});
