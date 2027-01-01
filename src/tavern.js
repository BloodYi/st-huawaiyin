// 和酒馆打交道的地方都在这里：上下文、存图、转发。
import {proxyAddress, withProxyHeaders} from './core/proxy-url.js';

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
  const img = await bitmap(blob), k = max && Math.max(img.naturalWidth, img.naturalHeight) > max ? max / Math.max(img.naturalWidth, img.naturalHeight) : 1;
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const out = await new Promise(r => c.toBlob(r, type, quality));
  return out || blob;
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
  const timeout = AbortSignal.timeout(60000), combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let r;
  try {
    r = await fetch('/api/images/upload', {method: 'POST', headers: {...headers(), 'Content-Type': 'application/json'}, body: JSON.stringify({image: await blobToBase64(file), format: kind, ch_name: folder, filename: name}), signal: combined});
  } catch (error) {
    if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
    if (timeout.aborted || error?.name === 'TimeoutError') throw Error('图片画好了，但上传到酒馆超时');
    throw Error('图片画好了，但连不上酒馆上传接口');
  }
  if (!r.ok) throw Error(`图片画好了，但存不进酒馆（${r.status}）：${(await r.text().catch(() => '')).slice(0, 120)}`);
  const path = (await r.json()).path;
  return path.startsWith('/') ? path : '/' + path;
}
export async function imageBlob(path, {signal} = {}) {
  const timeout = AbortSignal.timeout(30000), combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const r = await fetch(path, {signal: combined, referrerPolicy: 'no-referrer'});
  if (!r.ok) throw Error(`图片打不开（${r.status}）`);
  return r.blob();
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
/** 直接连；浏览器不让连（跨域）时，酒馆开着转发就走转发。 */
export async function reach(url, init = {}) {
  const timeoutMs = init.timeout || 120000;
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  const reqInit = {...init, signal: combined};
  delete reqInit.timeout;
  if (proxyAddress(url)) {
    let r;
    try { r = await tavernFetch(url, reqInit); }
    catch (error) {
      if (init.signal?.aborted) throw new DOMException('已取消', 'AbortError');
      if (timeout.aborted || error?.name === 'TimeoutError') throw Error('经酒馆转发请求超时');
      throw Error('连不上酒馆转发接口，请检查酒馆连接');
    }
    const ct = r.headers?.get?.('content-type') || '';
    if (!r.ok || /text\/(html|plain)/i.test(ct)) {
      const head = await readPrefix(r);
      if (/CORS proxy is disabled/i.test(head)) throw Error('酒馆的转发功能未开启：可以在酒馆 config.yaml 里把 enableCorsProxy 改成 true 再重启酒馆');
      if (/<title>[^<]*Tavern/i.test(head)) throw Error('这个酒馆没有转发功能');
    }
    return r;
  }
  const started = Date.now(), method = String(reqInit.method || 'GET').toUpperCase();
  try { return await fetch(url, {...reqInit, credentials: 'omit', referrerPolicy: 'no-referrer'}); }
  catch (error) {
    if (init.signal?.aborted) throw new DOMException('已取消', 'AbortError');
    if (timeout.aborted || error?.name === 'TimeoutError') throw Error('请求超时，请稍后手动重试');
    if (error?.name === 'AbortError') throw error;
    const host = (() => { try { return new URL(url).host; } catch { return url; } })();
    if (method !== 'GET' && method !== 'HEAD' && Date.now() - started >= 3000) throw Error(`与 ${host} 连接中断（可能已经提交到服务端，已停止自动重发以避免重复扣费）`);
    if (reqInit.body && typeof reqInit.body !== 'string') throw Error(`连不上 ${host}：地址不对、服务没开，或者它不让网页直接访问`);
    let r;
    try { r = await tavernFetch('/proxy/' + encodeURIComponent(url), reqInit); }
    catch (err2) {
      if (init.signal?.aborted) throw new DOMException('已取消', 'AbortError');
      if (timeout.aborted || err2?.name === 'TimeoutError') throw Error(`经酒馆转发连 ${host} 超时`);
      throw Error(`连不上 ${host}，请检查地址和网络`);
    }
    const ct = r.headers?.get?.('content-type') || '';
    if (!r.ok || /text\/(html|plain)/i.test(ct)) {
      const head = await readPrefix(r);
      if (/CORS proxy is disabled/i.test(head)) throw Error(`连不上 ${host}：地址不对，或者它不让网页直接访问。可以在酒馆 config.yaml 里把 enableCorsProxy 改成 true 再重启酒馆`);
      if (/<title>[^<]*Tavern/i.test(head)) throw Error(`连不上 ${host}，这个酒馆也没有转发功能`);
    }
    return r;
  }
}

// ---------- 画廊、设置以外的小文件（user/files） ----------
export async function readFileResult(name) {
  try {
    const r = await fetch('/user/files/' + name + '?t=' + Date.now(), {signal: AbortSignal.timeout(15000)});
    if (r.status === 404) return {ok: false, notFound: true, status: 404, text: null};
    if (!r.ok) return {ok: false, notFound: false, status: r.status, text: null};
    return {ok: true, notFound: false, status: r.status, text: await r.text()};
  } catch { return {ok: false, notFound: false, status: 0, text: null}; }
}
export async function readFile(name) { const r = await readFileResult(name); return r.ok ? r.text : null; }
export async function writeFile(name, text) {
  const bytes = new TextEncoder().encode(text); let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const r = await fetch('/api/files/upload', {method: 'POST', headers: {...headers(), 'Content-Type': 'application/json'}, body: JSON.stringify({name, data: btoa(bin)}), signal: AbortSignal.timeout(30000)});
  if (!r.ok) throw Error('存不进酒馆（' + r.status + '）');
}
