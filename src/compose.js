// 把「一个画面」拼成各家引擎要的提示词。画面里场景和人物分开存，换引擎重画时不用再请一次文字模型。
//
// shot：{title, aspect, scene, tags, people: [{name, act, tags, at}]}
// cast：角色固定外貌 [{name, aliases, look, tags, negative, ref}]，出场时由插件带进去，不靠模型记。

import {isSafeAssetUrl, MAX_SHOT_REFS, normalizeRefs} from './settings.js';

const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const sentence = s => { const t = clean(s).replace(/[,，;；]+$/, ''); return t && !/[.!?。！？]$/.test(t) ? t + '.' : t; };
const joinTags = (...parts) => parts.map(p => clean(p).replace(/^[,，\s]+|[,，\s]+$/g, '')).filter(Boolean).join(', ');
const same = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

export function castOf(cast = [], name) {
  return cast.find(c => same(c.name, name)) || cast.find(c => (c.aliases || []).some(a => same(a, name))) || null;
}

/** 统一规划要附带的参考图顺序：角色参考图（最多 4 张）在前，通用垫图/图生图参考（最多 4 张）在后。 */
export function planRefs(shot = {}, cast = []) {
  const out = [], seenCast = new Set();
  for (const p of shot?.people || []) {
    const c = castOf(cast, p.name);
    if (!c?.ref || !c.useRef || seenCast.has(c.name) || out.length >= 4) continue;
    if (!isSafeAssetUrl(c.ref, {allowExternal: false}) || /^\/(?:api|proxy)\//i.test(String(c.ref).trim())) continue;
    seenCast.add(c.name);
    out.push({kind: 'cast', name: c.name, path: c.ref});
  }
  let extra = 0;
  for (const r of normalizeRefs(shot?.refs)) {
    if (extra >= MAX_SHOT_REFS) break;
    extra++;
    out.push({kind: 'ref', path: r.path, role: r.role, note: r.note});
  }
  return out;
}

/** 角色参考图的画面。照外貌画是一张设定图；base 是垫着一张图画：人和构图都照它，只换画风（styled）或只改 note 说的地方。 */
export function castShot(c, {base = false, note = '', styled = true} = {}) {
  const more = clean(note), title = `${clean(c.name) || '角色'} 参考图`;
  if (base) return {
    title, aspect: 'auto', tags: '', people: [],
    scene: styled
      ? `Repaint all of image 1 from scratch in the ART STYLE above, so that nothing of its old drawing style is left: every surface, hair strand, eye and shadow is made the way the ART STYLE describes. It must still be recognised at once as the same person: same face shape and features, hairstyle, hair colour, eye colour, marks on the face, expression, clothes and accessories. Keep the pose, framing and background.${more ? ` Besides the style, change this: ${more}` : ''}`
      : `Change only this in image 1 and leave everything else exactly as it is: ${more}`,
  };
  const who = {female: 'one female character', male: 'one male character'}[c.sex] || 'one character';
  return {
    title, aspect: 'portrait', people: [{name: c.name, act: '', tags: '', at: ''}],
    scene: `Character reference picture of ${who}, alone: upper body, facing the viewer, calm natural expression, the whole face and hair clearly visible, simple clothes that suit the character, plain light background, soft even light.${more ? ` Where it differs, this request comes first: ${more}` : ''}`,
    tags: joinTags('solo, upper body, looking at viewer, straight-on, simple background, white background', more || 'shirt'),
  };
}

const WHERE = {left: 'on the left', right: 'on the right', center: 'in the centre', front: 'in the foreground', back: 'in the background'};

/** 读句子的模型（GPT、Banana、聊天式出图）。画风放最前：放在后面会被画面描述里的词带跑。 */
export function composeProse({shot, style = {}, cast = [], refs = [], extra = ''}) {
  const out = [];
  const genRefs = refs.map((r, i) => ({r, num: i + 1})).filter(({r}) => r && r.kind === 'ref').map(({r, num}) => ({num, role: r.role || 'general', note: clean(r.note)}));
  const styleRefs = genRefs.filter(r => r.role === 'style');
  const hasStyleRef = styleRefs.length > 0;
  const hasEditRef = genRefs.some(r => r.role === 'edit');
  const styleNums = styleRefs.map(r => `image ${r.num}`).join(' and ');
  const styleLook = clean(style.look), styleAvoid = clean(style.avoid);
  if (hasStyleRef) {
    out.push(`ART STYLE (this decides how everything is rendered): Match the art medium, brushwork, linework, shading, color palette, and lighting style of ${styleNums}.`);
  } else if (styleLook) {
    out.push(`ART STYLE (this decides how everything is rendered): ${sentence(styleLook)}`);
    if (styleAvoid) out.push(`The result must not look like: ${sentence(styleAvoid)}`);
  }
  if (genRefs.length) {
    out.push('REFERENCE IMAGES (follow each attached image strictly by its 1-based number):');
    for (const r of genRefs) {
      let desc;
      if (r.role === 'edit') {
        desc = hasStyleRef
          ? `base image to edit — preserve its subjects, composition, and background except for the changes requested in EDIT INSTRUCTIONS / SCENE, re-rendered in the art style of ${styleNums}`
          : styleLook
            ? 'base image to edit — preserve its subjects, composition, and background except for the changes requested in EDIT INSTRUCTIONS / SCENE, rendered in the ART STYLE above'
            : 'base image to edit — keep its original art style, lighting, subjects, composition, and background unchanged except for the specific changes requested in EDIT INSTRUCTIONS / SCENE';
      } else if (r.role === 'compose') {
        desc = 'composition and pose reference — follow its framing, camera angle, spatial layout, and character poses while rendering the scene and subjects described below';
      } else if (r.role === 'style') {
        desc = 'art style and palette reference — adopt its rendering medium, linework, brushwork, shading, color palette, and lighting without copying unrelated subjects or layout';
      } else {
        desc = 'general visual reference — incorporate matching visual details and visual direction from this image as guided below';
      }
      if (r.note) desc += `; user note: ${r.note}`;
      out.push(`- Image ${r.num} (${r.role}): ${sentence(desc)}`);
    }
  }
  const people = (shot.people || []).filter(p => clean(p.name) || clean(p.act));
  out.push(`${hasEditRef ? 'EDIT INSTRUCTIONS / SCENE' : 'SCENE'}: ${sentence(shot.scene || shot.tags || shot.title)}`);
  if (people.length) {
    out.push(`PEOPLE (exactly ${people.length} ${people.length === 1 ? 'person' : 'people'} unless the scene names a crowd):`);
    people.forEach((p, i) => {
      const c = castOf(cast, p.name), ref = refs.findIndex(r => c && r && r.kind !== 'ref' && r.name === c.name);
      const look = clean(c?.look || c?.tags || ''), bits = [];
      if (look) bits.push(`appearance: ${look}`);
      if (clean(p.act)) bits.push(`in this picture: ${clean(p.act)}`);
      if (WHERE[p.at]) bits.push(`placed ${WHERE[p.at]}`);
      if (ref >= 0) {
        const keep = hasEditRef
          ? 'keep this person\'s facial identity, hair, and eye colour unless EDIT INSTRUCTIONS / SCENE explicitly requests changing them'
          : 'keep the same face, hair and eye colour';
        bits.push(hasStyleRef || styleLook
          ? `image ${ref + 1} shows this person: ${keep}, but redraw them in the art style above, not in the style of that image`
          : `image ${ref + 1} shows this person: ${keep}`);
      }
      out.push(`- Person ${i + 1}${clean(c?.name || p.name) ? ` (${clean(c?.name || p.name)})` : ''}: ${bits.join('; ')}.`);
    });
  }
  const rules = [
    'One single finished picture that fills the whole frame',
    hasEditRef
      ? 'no unwanted watermarks, signatures, borders, or interface elements (only add or modify text if explicitly requested in EDIT INSTRUCTIONS / SCENE)'
      : 'no captions, lettering, signatures, watermarks, borders or interface elements',
  ];
  if (!hasStyleRef && (style.id === 'chibi2d' || style.id === 'manga' || style.id === 'comic')) rules[0] = 'One single picture, not a page of several panels';
  out.push(`RULES: ${rules.join('; ')}.`);
  if (clean(extra)) out.push(sentence(extra));
  return out.join('\n');
}

const COLOR = /\b(?:(?:light|dark|pale|deep|bright|navy|sky|blood|rose|jet|snow|ivory)[ -])?(?:red|crimson|scarlet|vermilion|orange|yellow|gold(?:en)?|amber|green|emerald|teal|cyan|aqua|blue|navy|indigo|purple|violet|lavender|pink|magenta|brown|beige|cream|tan|khaki|maroon|burgundy|turquoise|colou?rful|multicolou?red)(?:[ -]colou?red)?\b(?!-)/gi;
/** 单色画风：去掉颜色词，「red umbrella」留「umbrella」，只剩颜色的整个 tag 丢掉。黑、白、灰、银留着，它们决定深浅。 */
export const dropColors = tags => String(tags || '').split(',').map(t => { const left = t.replace(COLOR, '').replace(/\s+/g, ' ').trim(); return left === t.trim() ? left : /[a-z]{3}/i.test(left.replace(/\b(theme|background|hour|and|with|of)\b/gi, '')) ? left : ''; }).filter(Boolean).join(', ');

const AT = {left: {x: .3, y: .5}, right: {x: .7, y: .5}, center: {x: .5, y: .5}, front: {x: .5, y: .7}, back: {x: .5, y: .3}};

/** NovelAI：画风在最前，人物各占一格（V4 以后），V3 由请求那层并回主提示词。 */
export function composeNai({shot, style = {}, cast = [], artist = '', extra = '', negative = ''}) {
  const people = (shot.people || []).filter(p => clean(p.tags) || clean(p.act) || clean(p.name));
  const plain = style.mono ? dropColors : clean;
  const prompt = joinTags(artist, style.front, plain(shot.tags || shot.scene), style.back, extra);
  const characters = people.map(p => {
    const c = castOf(cast, p.name);
    const look = plain(c?.tags || c?.look || ''), act = plain(p.tags || p.act || '');
    return {prompt: joinTags(look, act), negative: clean(c?.negative || ''), ...(AT[p.at] ? {center: AT[p.at]} : {})};
  }).filter(c => c.prompt);
  return {prompt, negative: joinTags(style.negative, negative), characters};
}

/** 1.2::tag:: 是 NovelAI 的权重写法，SD 系认的是 (tag:1.2)。负权重 SD 没有，去掉。 */
export function naiWeightsToSd(text) {
  return String(text || '').replace(/(-?\d+(?:\.\d+)?)::([\s\S]*?)::/g, (m, w, body) => Number(w) <= 0 ? '' : `(${body.trim().replace(/,\s*$/, '')}:${w})`)
    .replace(/\{+([^{}]*)\}+/g, '$1').replace(/,\s*(?:,\s*)+/g, ', ').trim();
}

/** ComfyUI / SD WebUI：人物直接接在画面后面。 */
export function composeSd({shot, style = {}, cast = [], extra = '', negative = ''}) {
  const people = (shot.people || []).map(p => { const c = castOf(cast, p.name); return {words: joinTags(c?.tags || c?.look || '', p.tags || p.act || ''), negative: clean(c?.negative || '')}; }).filter(p => p.words);
  return {
    prompt: naiWeightsToSd(joinTags(style.front, shot.tags || shot.scene, ...people.map(p => p.words), style.back, extra)),
    negative: naiWeightsToSd(joinTags(style.negative, ...people.map(p => p.negative), negative)),
  };
}

export const ASPECTS = {portrait: '竖图', landscape: '横图', square: '方图'};
export const aspectOf = (shot, wanted = 'auto', fallback = 'portrait') => ASPECTS[wanted] ? wanted : ASPECTS[shot?.aspect] ? shot.aspect : ASPECTS[fallback] ? fallback : 'portrait';
