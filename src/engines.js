// 五个出图入口：Banana（Gemini 原生）、GPT（Images API）、NovelAI、ComfyUI、SD WebUI；前两个也能走「聊天里出图」的中转。
import {gptGenerate, gptBase, gptSize, OPENAI_BASE, comfyGenerate, comfyCatalog, comfyValues, fillWorkflow, defaultWorkflow, comfyUrl, workflowPlaceholders} from './core/image-engines.js';
import {isPG} from './core/pg-banana.js';
import {keepOneOutput} from './core/comfy-graph.js';
import {NovelAIClient, buildImageRequest, guardParams, relayUrl, isV5, isFree} from './core/novelai.js';
import {redactSecrets} from './core/secrets.js';
import {checkDenied} from './core/proxy-url.js';
import {anySignal, timeoutSignal} from './core/signal.js';
import {composeProse, composeNai, composeSd, aspectOf, planRefs} from './compose.js';
import {base64ToBlob, headers, reach, tavernFetch} from './tavern.js';

const GOOGLE = /(^|\.)googleapis\.com$/i;
const words = (s, secret = '') => redactSecrets(String(s || ''), secret ? [secret] : []).replace(/\s+/g, ' ').trim().slice(0, 260);
const failText = async (r, secret = '') => { const t = await r.text().catch(() => ''); try { const j = JSON.parse(t); return words(j.error?.message || j.message || j.detail || (typeof j.error === 'string' ? j.error : '') || t, secret); } catch { return words(t.replace(/<[^>]+>/g, ' '), secret); } };
const HINT = {400: '请求没被接受', 401: '密钥不对', 402: '余额不足', 403: '这把密钥没有权限', 404: '地址或模型名不对', 413: '参考图太大', 429: '请求太多或额度用完了'};
const fail = (who, status, detail) => Object.assign(Error(`${who}：${HINT[status] || (status >= 500 ? '服务暂时出错' : '请求失败')}（${status}）${detail ? '，' + detail : ''}`), {status});

/** Gemini 地址只留站点根：粘贴 …/v1、…/v1beta 都行；前面带 /proxy/ 的照样经酒馆转发。 */
export function geminiRoot(value) {
  const raw = String(value || '').trim(), through = raw.startsWith('/proxy/') ? '/proxy/' : '';
  let u; try { u = new URL(raw.slice(through.length)); if (!/^https?:$/.test(u.protocol)) throw Error(); } catch { throw Error('Banana 的接口地址要以 https:// 开头（要经酒馆转发就写 /proxy/https://…）'); }
  return through + (u.origin + u.pathname).replace(/\/+$/, '').replace(/\/models(\/.*)?$/i, '').replace(/\/(v1beta|v1alpha|v1)$/i, '');
}
const isGoogle = root => GOOGLE.test(new URL(root.replace(/^\/proxy\//, '')).hostname);
const geminiModels = root => isGoogle(root) ? `${root}/v1beta/models?pageSize=1000` : `${root}/v1/models`;
const geminiAuth = (root, key) => isGoogle(root) ? {'x-goog-api-key': key} : {Authorization: 'Bearer ' + key};
const RATIO = {portrait: '2:3', landscape: '3:2', square: '1:1'};

export function readGemini(json, secret = '') {
  const list = json?.candidates || [];
  for (const c of list) for (const p of c?.content?.parts || []) { const d = p.inlineData || p.inline_data; if (d?.data && !p.thought) return base64ToBlob(d.data, d.mimeType || d.mime_type || 'image/png'); }
  const blocked = json?.promptFeedback?.blockReason || list[0]?.finishReason;
  const said = list.flatMap(c => c?.content?.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join(' ');
  if (blocked && blocked !== 'STOP') throw Error(`Banana 没有画这张（${blocked}）${said ? '：' + words(said, secret) : ''}`);
  throw Error('Banana 没有返回图片' + (said ? '，它说：' + words(said, secret) : '，可能这个模型不会出图'));
}
async function viaGemini({conn, key, prompt, refs, aspect, signal}) {
  const root = geminiRoot(conn.url), body = {
    contents: [{role: 'user', parts: [...refs.map(r => ({inlineData: {mimeType: r.type, data: r.image}})), {text: prompt}]}],
    generationConfig: {responseModalities: ['TEXT', 'IMAGE'], imageConfig: {aspectRatio: RATIO[aspect], ...(conn.size && conn.size !== '1K' ? {imageSize: conn.size} : {})}},
  };
  const r = await reach(`${root}/v1beta/models/${encodeURIComponent(String(conn.model).replace(/^(pg:|models\/)/i, ''))}:generateContent`, {method: 'POST', headers: {'Content-Type': 'application/json', ...geminiAuth(root, key)}, body: JSON.stringify(body), signal, probe: geminiModels(root)});
  if (!r.ok) throw fail('Banana', r.status, await failText(r, key));
  return readGemini(await r.json(), key);
}

/** 聊天接口回来的图：message.images、content 数组、或者正文里的 Markdown / data 链接。 */
export function findChatImage(json) {
  const m = json?.choices?.[0]?.message || {}, seen = [];
  const take = v => { const u = typeof v === 'string' ? v : v?.url || v?.image_url?.url || v?.image_url; if (typeof u === 'string' && u) seen.push(u); if (v?.b64_json) seen.push('data:image/png;base64,' + v.b64_json); };
  (m.images || []).forEach(take);
  if (Array.isArray(m.content)) m.content.forEach(p => { if (p?.type !== 'text') take(p); });
  const text = Array.isArray(m.content) ? m.content.map(p => p?.text || '').join('\n') : String(m.content || '');
  for (const x of text.matchAll(/data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g)) seen.push(x[0]);
  for (const x of text.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)) seen.push(x[1]);
  if (!seen.length) for (const x of text.matchAll(/https?:\/\/[^\s)"'<>]+\.(?:png|jpe?g|webp)[^\s)"'<>]*/gi)) seen.push(x[0]);
  return {url: seen[0] || '', text};
}
function resolvedBase(engine, conn) {
  const base = gptBase(conn.url);
  if (base) return base;
  if (engine === 'gpt' && conn.via === 'images') return OPENAI_BASE;
  throw Error(`请先填写 ${engine === 'gpt' ? 'GPT' : 'Banana'} 的中转接口地址`);
}
async function viaChat({engine, who, conn, key, prompt, refs, aspect, signal}) {
  const base = resolvedBase(engine, conn);
  const sentPrompt = `${prompt}\nASPECT RATIO: ${RATIO[aspect]}.`;
  const content = [{type: 'text', text: sentPrompt}, ...refs.map(r => ({type: 'image_url', image_url: {url: `data:${r.type};base64,${r.image}`}}))];
  const r = await reach(base + '/chat/completions', {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + key}, body: JSON.stringify({model: conn.model, stream: false, modalities: ['text', 'image'], messages: [{role: 'user', content}]}), signal, probe: base + '/models'});
  if (!r.ok) throw fail(who, r.status, await failText(r, key));
  const {url, text} = findChatImage(await r.json());
  if (!url) throw Error(`${who} 没有返回图片${text ? '，它说：' + words(text, key) : ''}`);
  const data = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(url);
  if (data) return {blob: base64ToBlob(data[2], data[1]), prompt: sentPrompt};
  if (!/^https?:\/\//i.test(url)) throw Error(`${who} 返回的图片地址不受支持`);
  const pic = await reach(url, {signal, timeout: 60000}); if (!pic.ok) throw Error(`${who} 给的图片链接打不开（${pic.status}）`);
  return {blob: await pic.blob(), prompt: sentPrompt};
}

const naiProxyHosts = new Set();
/** 每次请求独立创建 NovelAIClient，避免并发任务互相覆盖密钥或中转地址。 */
export function naiClient(conn, key, fetcher = tavernFetch) {
  const client = new NovelAIClient(fetcher);
  client.setKey(key);
  client.relay = relayUrl(conn.url);
  client.viaTavern = naiProxyHosts;
  return client;
}
export function workflowCheck(workflowText) {
  const raw = String(workflowText || '').trim();
  if (!raw) return {custom: false, placeholders: ['prompt'], warnings: []};
  let parsed; try { parsed = JSON.parse(raw); } catch { return {custom: true, placeholders: [], warnings: ['工作流不是合法的 JSON']}; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {custom: true, placeholders: [], warnings: ['工作流顶层应为节点对象（API 格式 JSON）']};
  const placeholders = workflowPlaceholders(raw), warnings = [];
  if (!placeholders.includes('prompt')) warnings.push('这个工作流里没有 %prompt% 占位符，画图时会忽略本次提示词');
  if (!placeholders.includes('seed')) warnings.push('这个工作流里没有 %seed% 占位符，每次可能会画出固定种子');
  return {custom: true, placeholders, warnings};
}
const flip = ([w, h], aspect) => aspect === 'landscape' ? [Math.max(w, h), Math.min(w, h)] : aspect === 'square' ? [1024, 1024] : [Math.min(w, h), Math.max(w, h)];
const SQUARE = ([w, h]) => { const n = Math.round(Math.sqrt(w * h) / 64) * 64; return [n, n]; };

const inferRefAspect = (refs = []) => {
  const lead = refs.find(r => r?.kind === 'ref' && r.role === 'edit' && r.w > 0 && r.h > 0)
    || refs.find(r => r?.kind === 'ref' && r.role === 'compose' && r.w > 0 && r.h > 0);
  if (!lead) return '';
  return lead.w > lead.h * 1.15 ? 'landscape' : lead.h > lead.w * 1.15 ? 'portrait' : 'square';
};

/** 拼好这次要发出去的东西，界面上「看看发了什么」也用它。 */
export function prepare({engine, conn, shot, style, cast, refs, aspect, extra = {}}) {
  const effectiveRefs = refs !== undefined ? refs : (engine === 'gpt' || engine === 'banana') ? planRefs(shot, cast) : [];
  const shape = aspectOf(shot, aspect, inferRefAspect(effectiveRefs) || 'portrait');
  if (engine === 'gpt' || engine === 'banana') {
    const basePrompt = composeProse({shot, style, cast, refs: effectiveRefs, extra: extra.prompt || ''});
    const prompt = conn?.via === 'chat' ? `${basePrompt}\nASPECT RATIO: ${RATIO[shape]}.` : basePrompt;
    return {aspect: shape, prompt, basePrompt, negative: '', refs: effectiveRefs};
  }
  if (engine === 'nai') {
    const w = composeNai({shot, style, cast, artist: conn.artist, extra: extra.prompt || '', negative: extra.negative || ''}), [width, height] = flip(conn.portrait, shape);
    let params = {model: conn.model, width, height, steps: conn.steps, sampler: conn.sampler, schedule: conn.schedule, variety: conn.variety, seed: conn.seed, scale: style.scale ?? 5, cfgRescale: style.cfgRescale ?? 0, quality: style.quality || 'none', ucPreset: style.uc || 'none'};
    if (conn.free) params = guardParams(params);
    return {aspect: shape, ...w, params};
  }
  return {aspect: shape, ...composeSd({shot, style, cast, extra: extra.prompt || '', negative: extra.negative || ''})};
}

/** refs: [{kind, name?, role?, note?, image(base64), type}]。返回 {blob, prompt, negative, seed}。 */
export async function draw(job) {
  const {engine, conn, key, signal, refs = []} = job, made = prepare({...job, refs}), {aspect, prompt, basePrompt, negative} = made;
  if (engine === 'gpt' || engine === 'banana') {
    if (!key) throw Error(`还没有填 ${engine === 'gpt' ? 'GPT' : 'Banana'} 的 API Key，请到「接口」里填`);
    if (conn.via === 'chat') return await viaChat({engine, who: engine === 'gpt' ? 'GPT' : 'Banana', conn, key, prompt: basePrompt, refs, aspect, signal});
    if (engine === 'banana' && conn.via === 'gemini') return {blob: await viaGemini({conn, key, prompt, refs, aspect, signal}), prompt};
    const settings = {url: resolvedBase(engine, conn), model: conn.model, quality: conn.quality || 'auto'};
    const fetcher = isPG(conn.model) ? (u, init = {}) => reach(u, {...init, noProxyFallback: true}) : (u, init = {}) => reach(u, {...init, probe: settings.url + '/models'});
    return {blob: await gptGenerate({fetch: fetcher, settings, key, prompt, size: gptSize(conn.model, aspect), refs, signal}), prompt};
  }
  if (engine === 'nai') {
    if (!key) throw Error('还没有填 NovelAI 的密钥，请到「接口」里填');
    const {body, seed, actual} = buildImageRequest({prompt, negative, characters: made.characters, params: made.params});
    const finalPrompt = [actual?.prompt || prompt, ...(actual?.characters || made.characters).map(c => '| ' + c.prompt + (c.negative ? ' [UC: ' + c.negative + ']' : ''))].join('\n');
    return {blob: await naiClient(conn, key).generate(body, signal), prompt: finalPrompt, negative: actual?.negative || negative, seed};
  }
  const seed = Math.floor(Math.random() * 4294967295), seat = conn.portrait || [conn.width, conn.height];
  const [width, height] = aspect === 'square' ? SQUARE(seat) : flip(seat, aspect);
  if (engine === 'comfy') {
    const wfText = conn.workflow || defaultWorkflow(conn);
    const usedPh = workflowPlaceholders(wfText);
    const values = comfyValues(conn, {prompt, negative, width, height, seed});
    let workflow = fillWorkflow(wfText, values);
    workflow = keepOneOutput(workflow, conn.output || ''); if (typeof workflow !== 'string') workflow = JSON.stringify(workflow);
    return {blob: await comfyGenerate({headers: headers(), url: comfyUrl(conn.url), workflow, signal}), prompt, negative, ...(usedPh.includes('seed') ? {seed} : {})};
  }
  const body = {prompt, negative_prompt: negative, width, height, steps: conn.steps, cfg_scale: conn.scale, sampler_name: conn.sampler, ...(conn.scheduler ? {scheduler: conn.scheduler} : {}), seed, batch_size: 1, n_iter: 1,
    ...(conn.model || conn.clipSkip ? {override_settings: {...(conn.model ? {sd_model_checkpoint: conn.model} : {}), ...(conn.clipSkip ? {CLIP_stop_at_last_layers: conn.clipSkip} : {})}} : {})};
  const json = await sd(conn, key, '/sdapi/v1/txt2img', {method: 'POST', body, signal}), data = json?.images?.[0];
  if (!data) throw Error('SD WebUI 没有返回图片');
  return {blob: base64ToBlob(String(data).replace(/^data:[^,]+,/, '')), prompt, negative, seed};
}

/** SD WebUI：直连（要 --api --cors-allow-origins），连不上再借酒馆自带的转发。 */
async function sd(conn, key, path, {method = 'GET', body, signal} = {}) {
  const base = String(conn.url || '').trim().replace(/\/+$/, ''); if (!/^https?:\/\//.test(base)) throw Error('SD WebUI 的地址要以 http:// 开头');
  const auth = key ? {Authorization: 'Basic ' + btoa(key)} : {};
  const timeout = timeoutSignal(method === 'GET' ? 25000 : 180000), combined = anySignal(signal, timeout);
  const started = Date.now();
  let r; try { r = await fetch(base + path, {method, headers: {...(body ? {'Content-Type': 'application/json'} : {}), ...auth}, body: body && JSON.stringify(body), signal: combined, credentials: 'omit', referrerPolicy: 'no-referrer'}); }
  catch (error) {
    if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
    if (timeout.aborted || error?.name === 'TimeoutError') throw Error('SD WebUI 响应超时');
    if (method !== 'GET' && Date.now() - started >= 3000) throw Error('与 SD WebUI 连接中断（可能已开始出图，未自动重发）');
    const parsed = new URL(base);
    if (parsed.pathname && parsed.pathname !== '/') throw Error(`无法直连带子路径的 SD WebUI（${parsed.pathname}），酒馆自带转发会丢弃子路径；请给 SD WebUI 加上 --cors-allow-origins 允许直连`);
    const own = {'/sdapi/v1/txt2img': 'generate', '/sdapi/v1/sd-models': 'models', '/sdapi/v1/samplers': 'samplers'}[path];
    r = own && await fetch('/api/sd/' + own, {method: 'POST', headers: {...headers(), 'Content-Type': 'application/json'}, body: JSON.stringify({url: base, auth: key, ...(body || {})}), signal: combined}).then(checkDenied).catch(error => { if (error?.denied) throw error; return null; });
    if (!r) throw Error('连不上 SD WebUI：启动参数要加 --api，地址要是酒馆所在设备或这台设备能打开的');
  }
  if (!r.ok) throw fail('SD WebUI', r.status, await failText(r, key));
  return r.json();
}

// ---------- 读模型、测连接（都不出图、不花钱） ----------
/** NovelAI 还剩多少。中转不提供查询时给 null。 */
export const naiQuota = ({conn, key, signal}) => naiClient(conn, key).subscription(anySignal(signal, timeoutSignal(30000))).catch(e => { if (e.status === 404 && conn.url) return null; throw e; });
const IMAGE_MODEL = /image|banana|dall|imagen|flux|seedream|kolors|sd-|stable|midjourney|wan|qwen-image|grok.*imag|painter/i;
/** {models: [{id, name}], note} */
export async function catalog({engine, conn, key, signal}) {
  const sig = anySignal(signal, timeoutSignal(30000));
  if (engine === 'nai') {
    const sub = await naiQuota({conn, key, signal});
    if (!sub) return {models: [], note: '中转能连上，但它不提供订阅查询（无法确认是否扣点数）'};
    const [w, h] = conn.portrait || [832, 1216];
    const probeParams = conn.free ? guardParams({model: conn.model, width: w, height: h, steps: conn.steps}) : {model: conn.model, width: w, height: h, steps: conn.steps};
    const free = isFree(probeParams, sub);
    const tierName = ['未订阅', 'Tablet', 'Scroll', 'Opus'][sub.tier] || '已订阅';
    const detail = isV5(conn.model)
      ? (free === true ? `，V5 免费额度剩余 ${sub.usage.percent}%` : free === false ? '，当前 V5 免费额度不足或参数超限，本次会扣 Anlas' : '，无法确认 V5 免费额度')
      : (free === true ? '，28 步、1024×1024 以内不花点数' : '，当前订阅或参数会扣 Anlas');
    return {models: [], note: `密钥可用 · ${tierName}${detail}`};
  }
  if (engine === 'comfy') { const c = await comfyCatalog({fetch: tavernFetch, headers: headers(), url: comfyUrl(conn.url)}); return {models: c.models.map(m => ({id: m.value, name: m.text, loader: m.loader})), samplers: c.samplers, schedulers: c.schedulers, vaes: c.vaes, note: c.warning || `连上了，${c.models.length} 个模型`}; }
  if (engine === 'sdwebui') {
    // 一个一个来：TauriTavern 第一次连新地址会弹窗，同时问两个就弹两个。
    const models = await sd(conn, key, '/sdapi/v1/sd-models', {signal: sig}), samplers = await sd(conn, key, '/sdapi/v1/samplers', {signal: sig}).catch(() => []);
    return {models: models.map(m => ({id: m.title || m.value || m.model_name || String(m), name: m.model_name || m.text || m.title || String(m)})), samplers: samplers.map(x => x.name || x), note: `连上了，${models.length} 个模型`};
  }
  if (!key) throw Error('先填 API Key');
  let rows;
  if (engine === 'banana' && conn.via === 'gemini') {
    const root = geminiRoot(conn.url);
    const r = await reach(geminiModels(root), {headers: geminiAuth(root, key), signal: sig, timeout: 30000, recheck: true});
    if (!r.ok) throw fail('Banana', r.status, await failText(r, key));
    const j = await r.json(); rows = (j.models || j.data || []).map(m => String(m.name || m.id || m).replace(/^models\//, ''));
  } else {
    const r = await reach(resolvedBase(engine, conn) + '/models', {headers: {Authorization: 'Bearer ' + key}, signal: sig, timeout: 30000, recheck: true});
    if (!r.ok) throw fail(engine === 'gpt' ? 'GPT' : 'Banana', r.status, await failText(r, key));
    const j = await r.json(); rows = (j.data || j.models || []).map(m => String(m.id || m.name || m));
  }
  const pictures = rows.filter(id => IMAGE_MODEL.test(id));
  return {models: (pictures.length ? pictures : rows).sort().map(id => ({id, name: id})), note: pictures.length ? `连上了，${pictures.length} 个能出图的模型` : `连上了，但没认出会出图的模型，列出全部 ${rows.length} 个`};
}
export {isV5, isFree};
