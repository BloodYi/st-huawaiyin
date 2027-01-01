// 和酒馆打交道的地方都在这里：上下文、存图、转发。
import {proxyAddress, withProxyHeaders, noTavernProxy, tavernLogin, NO_PROXY_HERE} from './core/proxy-url.js';
import {anySignal, timeoutSignal} from './core/signal.js';
import {isSafeRefPath} from './settings.js';

export const ctx = () => globalThis.SillyTavern?.getContext?.();
export const headers = () => ctx()?.getRequestHeaders?.() || {'Content-Type': 'application/json'};
export const tavernFetch = withProxyHeaders((...a) => globalThis.fetch(...a), headers);
export const say = (text, kind = 'info') => { const t = globalThis.toastr; if (t?.[kind]) t[kind](String(text ?? ''), '画外音', {escapeHtml: true, timeOut: kind === 'error' ? 9000 : 3500}); else console.log('[画外音]', text); };

export const blobToBase64 = blob => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.onerror = () => reject(Error('图片读不出来')); r.readAsDataURL(blob); });
export function base64ToBlob(data, type = 'image/png') {
  const bin = atob(data), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], {type});
}
/** 按字节认图片，不信文件名和响应头。 */
export async function imageKind(blob) {
  const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer()), t = String.fromCharCode(...b);
  if (b[0] === 0x89 && t.slice(1, 4) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (t.startsWith('RIFF') && t.slice(8, 12) === 'WEBP') return 'webp';
  if (t.startsWith('GIF8')) return 'gif';
  if (b.length >= 12 && t.slice(4, 8) === 'ftyp' && /^(avif|avis|mif1)/.test(t.slice(8, 12))) return 'avif';
  return '';
}
async function bitmap(blob) {
  const url = URL.createObjectURL(blob);
  try { const img = new Image(); img.src = url; await img.decode(); return img; } catch { throw Error('图片打不开，可能没有下载完整'); } finally { URL.revokeObjectURL(url); }
}
export async function imageDimensions(blob) {
  if (typeof Image !== 'function' || typeof URL?.createObjectURL !== 'function') return [0, 0];
  try { const img = await bitmap(blob); return [img.naturalWidth || 0, img.naturalHeight || 0]; } catch { return [0, 0]; }
}
export async function shrink(blob, {max = 0, type = 'image/webp', quality = .92} = {}) {
  const kind = await imageKind(blob);
  if (!kind) throw Error('文件不是有效的图片');
  if (typeof Image !== 'function' || typeof document === 'undefined') return blob;
  const img = await bitmap(blob);
  if (!(img.naturalWidth > 0 && img.naturalHeight > 0)) throw Error('图片尺寸无效');
  if (img.naturalWidth * img.naturalHeight > 64_000_000) throw Error('图片像素过高，请缩小后再试');
  const k = max && Math.max(img.naturalWidth, img.naturalHeight) > max ? max / Math.max(img.naturalWidth, img.naturalHeight) : 1;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const g = c.getContext('2d');
  if (!g) throw Error('浏览器无法处理图片画布');
  if (type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
  g.drawImage(img, 0, 0, c.width, c.height);
  const out = await new Promise(r => c.toBlob(r, type, quality));
  if (!out) throw Error('图片压缩编码失败');
  return out;
}
/** 存进酒馆的 user/images/<文件夹>，返回能直接用的地址。换设备打开聊天也看得到。 */
export async function saveImage(blob, {folder = 'huawaiyin', name, webp = true, signal} = {}) {
  signal?.throwIfAborted?.();
  let file = blob, kind = await imageKind(blob);
  if (!kind) throw Error('接口返回的内容不是图片');
  if (kind === 'avif') {
    const converted = await shrink(blob, {type: webp ? 'image/webp' : 'image/png', quality: .94});
    kind = converted.type === 'image/webp' ? 'webp' : 'png';
    file = converted;
  } else if (webp && kind !== 'gif') {
    const small = await shrink(blob);
    if (small.type === 'image/webp' && small.size < blob.size) { file = small; kind = 'webp'; }
  } else if (typeof Image === 'function' && typeof URL?.createObjectURL === 'function') {
    await bitmap(blob);
  }
  signal?.throwIfAborted?.();
  const timeout = timeoutSignal(60000), combined = anySignal(signal, timeout);
  let r;
  try {
    r = await fetch('/api/images/upload', {method: 'POST', headers: {...headers(), 'Content-Type': 'application/json'}, body: JSON.stringify({image: await blobToBase64(file), format: kind, ch_name: folder, filename: name}), signal: combined});
  } catch (error) {
    if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
    if (timeout.aborted || error?.name === 'TimeoutError') throw Error('图片画好了，但上传到酒馆超时');
    throw Error('图片画好了，但连不上酒馆上传接口');
  }
  if (!r.ok) throw Error(`图片画好了，但存不进酒馆（${r.status}）：${(await r.text().catch(() => '')).slice(0, 120)}`);
  const rawPath = String((await r.json())?.path || '').trim();
  const outPath = rawPath.startsWith('/') ? rawPath : '/' + rawPath;
  if (!isSafeRefPath(outPath)) throw Error('酒馆返回的图片路径不受信任，已拒绝写入');
  return outPath;
}
export async function imageBlob(path, {signal, maxBytes = 20 * 1024 * 1024} = {}) {
  const combined = anySignal(signal, timeoutSignal(30000));
  const r = await fetch(path, {signal: combined, referrerPolicy: 'no-referrer'});
  if (!r.ok) throw Error(`图片打不开（${r.status}）`);
  const len = Number(r.headers?.get?.('content-length') || 0);
  if (maxBytes && len > maxBytes) throw Error('参考图文件超过 20 MB 上限');
  const blob = await r.blob();
  if (maxBytes && blob.size > maxBytes) throw Error('参考图文件超过 20 MB 上限');
  return blob;
}

async function readPrefix(response, maxBytes = 4096) {
  const reader = response.clone().body?.getReader?.();
  if (!reader) return (await response.clone().text().catch(() => '')).slice(0, maxBytes);
  const chunks = []; let total = 0;
  try {
    while (total < maxBytes) {
      const {done, value} = await reader.read(); if (done) break;
      chunks.push(value.subarray(0, Math.max(0, maxBytes - total))); total += value.length;
    }
  } catch { /* ignore */ } finally { await reader.cancel().catch(() => {}); }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0)); let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return new TextDecoder().decode(out);
}
/**
 * 网页连不上、只有酒馆转发连得上的站点。记在这台设备上：重启酒馆后第一张图也直接走转发。
 * 点「读取模型」时会重新试一次直连，能直连了就划掉。
 */
const VIA_TAVERN = 'huawaiyin.viaTavern.v1';
const viaTavern = new Set((() => { try { const v = JSON.parse(globalThis.localStorage.getItem(VIA_TAVERN)); return Array.isArray(v) ? v.filter(h => typeof h === 'string' && h) : []; } catch { return []; } })());
const keepVia = () => { try { globalThis.localStorage.setItem(VIA_TAVERN, JSON.stringify([...viaTavern].slice(-40))); } catch { /* 存不了就只在这次打开有效 */ } };
const useTavern = host => { if (host && !viaTavern.has(host)) { viaTavern.add(host); keepVia(); } };
const useDirect = host => { if (viaTavern.delete(host)) keepVia(); };

/** 已经说清楚原因的错误：上层照原样给用户看，不再换成笼统的「连不上」。 */
const told = (text, more) => Object.assign(Error(text), {explained: true, ...more});
const behindLogin = label => `${label} 不让网页直接访问；这个酒馆开了密码登录，转发带不了接口的密钥。请换一个允许网页直接访问（CORS）的接口地址`;
const cancelled = () => new DOMException('已取消', 'AbortError');
const outright = {credentials: 'omit', referrerPolicy: 'no-referrer'};
const orCancel = (work, signal) => !signal ? work : new Promise((done, no) => {
  const stop = () => no(cancelled());
  if (signal.aborted) return stop();
  signal.addEventListener('abort', stop, {once: true});
  work.then(done, no).finally(() => signal.removeEventListener('abort', stop));
});
/**
 * 经酒馆转发。酒馆说自己没有转发、没开转发时，错误带 noProxy：请求肯定没有送出去。
 * 地址整个编码：不然问号后面的会被酒馆丢掉，双斜杠会被酒馆前面的 nginx 并成一个。asTyped：用户自己写的 /proxy/ 地址，照他写的发（带问号、百分号的除外）。
 */
async function throughTavern(target, init, label, {cancel, timeout, asTyped} = {}) {
  let r;
  try { r = await tavernFetch('/proxy/' + (asTyped && !/[?%]/.test(target) ? target : encodeURIComponent(target)), init); }
  catch (error) {
    if (error?.denied) throw error;
    if (cancel?.aborted) throw cancelled();
    if (timeout?.aborted || error?.name === 'TimeoutError') throw told(`经酒馆转发连 ${label} 超时`);
    throw told(`连不上 ${label}，请检查地址和网络`);
  }
  if (!r.ok || /text\/(html|plain)/i.test(r.headers?.get?.('content-type') || '')) {
    const head = await readPrefix(r);
    if (/CORS proxy is disabled/i.test(head)) throw told(`连不上 ${label}：网页不能直接访问它，酒馆的转发功能又没有打开。可在酒馆 config.yaml 里把 enableCorsProxy 改成 true 再重启酒馆`, {noProxy: true});
    if (noTavernProxy(head) || /<title>[^<]*Tavern/i.test(head)) throw told(`连不上 ${label}：网页不能直接访问它，${NO_PROXY_HERE}`, {noProxy: true});
  }
  return r;
}

const asking = new Map();
/** 发图的请求没回音时，用不花钱的 GET 看看这个站点该怎么连：direct、tavern、login（酒馆要登录，转发带不了密钥）、refused（转发到了，密钥被拒）、down。 */
function wayTo(host, probe, headers, tavernToo) {
  const id = host + tavernToo;
  if (!asking.has(id)) asking.set(id, (async () => {
    const drop = r => { r.body?.cancel?.().catch(() => {}); return r.status; };
    try { drop(await fetch(probe, {headers, signal: timeoutSignal(15000), ...outright})); return 'direct'; } catch { /* 网页连不上，再问酒馆 */ }
    if (!tavernToo) return 'down';
    if (headers.Authorization && await tavernLogin((...a) => fetch(...a))) return 'login';
    // TauriTavern 第一次连新地址会弹窗等人点，所以给足时间。
    const status = await throughTavern(probe, {headers, signal: timeoutSignal(60000)}, host).then(drop, error => { if (error.denied || error.noProxy) throw error; return 0; });
    if (status === 401) return 'refused';
    if (!status || status >= 500) return 'down';
    useTavern(host);
    return 'tavern';
  })().finally(() => asking.delete(id)));
  return asking.get(id);
}

/**
 * 先直连；连不上的 GET 自动改走酒馆转发，并记住这个站点。
 * 出图的 POST 没回音时不自动重发（说不准对方有没有收到，会重复扣费），只用 probe（同站点、不花钱的 GET 地址）查清原因，下一次就走对的路。
 * noProxyFallback：只许直连；recheck：记过要走转发的站点也重新试直连。
 */
export async function reach(url, {timeout: timeoutMs = 120000, noProxyFallback = false, probe = '', recheck = false, ...init} = {}) {
  const timeout = timeoutSignal(timeoutMs), cancel = init.signal;
  const sent = {...init, signal: anySignal(cancel, timeout)};
  const hostOf = u => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };
  const raw = String(url), own = raw.startsWith('/proxy/') ? raw.slice(7) : '', typed = /^https?%3A/i.test(own) ? decodeURIComponent(own) : own;
  const tavern = (target, label, asTyped) => throughTavern(target, sent, label, {cancel, timeout, asTyped});
  if (own && proxyAddress('/proxy/' + typed)) return tavern(typed, hostOf(typed), typed === own);
  const method = String(init.method || 'GET').toUpperCase(), isRead = method === 'GET' || method === 'HEAD';
  const host = hostOf(raw), label = host || raw, canRelay = !noProxyFallback && (!init.body || typeof init.body === 'string');
  if (canRelay && viaTavern.has(host) && !(recheck && isRead)) {
    try { return await tavern(raw, label); }
    catch (error) { if (!error.noProxy) throw error; useDirect(host); }
  }
  try { const r = await fetch(raw, {...sent, ...outright}); useDirect(host); return r; }
  catch (error) {
    if (cancel?.aborted) throw cancelled();
    if (timeout.aborted || error?.name === 'TimeoutError') throw told('请求超时，请稍后手动重试');
    if (error?.name === 'AbortError') throw error;
  }
  if (isRead && canRelay) {
    const r = await tavern(raw, label);
    if (r.status === 401 && new Headers(init.headers).has('Authorization') && await tavernLogin((...a) => fetch(...a))) throw told(behindLogin(label));
    if (r.status < 500 && r.status !== 401) useTavern(host);
    return r;
  }
  if (noProxyFallback || !probe) throw told(`连不上 ${label}：请检查地址和网络，接口还要允许网页直接访问（CORS）。为避免重复扣费，没有自动重发`);
  const {'Content-Type': skip, ...headers} = init.headers || {};
  const way = await orCancel(wayTo(host, probe, headers, canRelay), cancel);
  if (way === 'direct') throw told(`${label} 连得上，但这次的回答没有收到：可能是网络断了、参考图太大，或者接口出错了。为避免重复扣费，没有自动重发，稍后再试`);
  if (way === 'tavern') throw told(`${label} 不让网页直接访问，已经改成经酒馆转发。为避免重复扣费，这次没有自动重发，再试一次就好`);
  if (way === 'login') throw told(behindLogin(label));
  if (way === 'refused') throw told(`${label} 不让网页直接访问，经酒馆转发又被拒绝了（401）：请检查密钥`);
  throw told(canRelay ? `连不上 ${label}：请检查地址和网络，以及接口是不是开着` : `连不上 ${label}：带参考图时要按文件上传，酒馆的转发带不了，接口要自己允许网页直接访问（CORS）`);
}

// ---------- 画廊、设置以外的小文件（user/files） ----------
export async function readFileResult(name) {
  try {
    const r = await fetch('/user/files/' + name + '?t=' + Date.now(), {signal: timeoutSignal(15000)});
    if (r.status === 404) return {ok: false, notFound: true, status: 404, text: null};
    if (!r.ok) return {ok: false, notFound: false, status: r.status, text: null};
    return {ok: true, notFound: false, status: r.status, text: await r.text()};
  } catch { return {ok: false, notFound: false, status: 0, text: null}; }
}
export async function readFile(name) { const r = await readFileResult(name); return r.ok ? r.text : null; }
export async function writeFile(name, text) {
  const bytes = new TextEncoder().encode(text); let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const r = await fetch('/api/files/upload', {method: 'POST', headers: {...headers(), 'Content-Type': 'application/json'}, body: JSON.stringify({name, data: btoa(bin)}), signal: timeoutSignal(30000)});
  if (!r.ok) throw Error('存不进酒馆（' + r.status + '）');
}
