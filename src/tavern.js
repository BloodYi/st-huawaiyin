// 和酒馆打交道的地方都在这里：上下文、存图、转发。
import {withProxyHeaders} from './core/proxy-url.js';

export const ctx = () => globalThis.SillyTavern?.getContext?.();
export const headers = () => ctx()?.getRequestHeaders?.() || {'Content-Type': 'application/json'};
export const tavernFetch = withProxyHeaders((...a) => globalThis.fetch(...a), headers);
export const say = (text, kind = 'info') => { const t = globalThis.toastr; if (t?.[kind]) t[kind](text, '画外音', {timeOut: kind === 'error' ? 9000 : 3500}); else console.log('[画外音]', text); };

export const blobToBase64 = blob => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.onerror = () => reject(Error('图片读不出来')); r.readAsDataURL(blob); });
export function base64ToBlob(data, type = 'image/png') {
  const bin = atob(data), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], {type});
}
/** 按字节认图片，不信文件名和响应头。 */
export async function imageKind(blob) {
  const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer()), t = String.fromCharCode(...b);
  return b[0] === 0x89 && t.slice(1, 4) === 'PNG' ? 'png' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : t.startsWith('RIFF') && t.slice(8, 12) === 'WEBP' ? 'webp' : t.startsWith('GIF8') ? 'gif' : '';
}
async function bitmap(blob) {
  const url = URL.createObjectURL(blob);
  try { const img = new Image(); img.src = url; await img.decode(); return img; } catch { throw Error('图片打不开，可能没有下载完整'); } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
}
export async function shrink(blob, {max = 0, type = 'image/webp', quality = .92} = {}) {
  const img = await bitmap(blob), k = max && Math.max(img.naturalWidth, img.naturalHeight) > max ? max / Math.max(img.naturalWidth, img.naturalHeight) : 1;
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const out = await new Promise(r => c.toBlob(r, type, quality));
  return out || blob;
}
/** 存进酒馆的 user/images/<文件夹>，返回能直接用的地址。换设备打开聊天也看得到。 */
export async function saveImage(blob, {folder = 'huawaiyin', name, webp = true} = {}) {
  let file = blob, kind = await imageKind(blob);
  if (!kind) throw Error('接口返回的内容不是图片');
  if (webp && kind !== 'gif') { const small = await shrink(blob); if (small.type === 'image/webp' && small.size < blob.size) { file = small; kind = 'webp'; } }
  const r = await fetch('/api/images/upload', {method: 'POST', headers: {...headers(), 'Content-Type': 'application/json'}, body: JSON.stringify({image: await blobToBase64(file), format: kind, ch_name: folder, filename: name})});
  if (!r.ok) throw Error(`图片画好了，但存不进酒馆（${r.status}）：${(await r.text().catch(() => '')).slice(0, 120)}`);
  const path = (await r.json()).path;
  return path.startsWith('/') ? path : '/' + path;
}
export async function imageBlob(path) {
  const r = await fetch(path); if (!r.ok) throw Error(`图片打不开（${r.status}）`); return r.blob();
}

/** 直接连；浏览器不让连（跨域）时，酒馆开着转发就走转发。 */
export async function reach(url, init = {}) {
  try { return await fetch(url, {...init, credentials: 'omit', referrerPolicy: 'no-referrer'}); }
  catch (error) {
    if (init.signal?.aborted || error?.name === 'AbortError') throw error;
    const host = (() => { try { return new URL(url).host; } catch { return url; } })();
    if (init.body && typeof init.body !== 'string') throw Error(`连不上 ${host}：地址不对、服务没开，或者它不让网页直接访问`);
    let r; try { r = await tavernFetch('/proxy/' + encodeURIComponent(url), init); } catch { throw Error(`连不上 ${host}，请检查地址和网络`); }
    const text = await r.clone().text().catch(() => '');
    if (/CORS proxy is disabled/i.test(text)) throw Error(`连不上 ${host}：地址不对，或者它不让网页直接访问。可以在酒馆 config.yaml 里把 enableCorsProxy 改成 true 再重启酒馆`);
    if (/<title>[^<]*Tavern/i.test(text.slice(0, 3000))) throw Error(`连不上 ${host}，这个酒馆也没有转发功能`);
    return r;
  }
}

// ---------- 画廊、设置以外的小文件（user/files） ----------
export async function readFile(name) { const r = await fetch('/user/files/' + name + '?t=' + Date.now()).catch(() => null); return r?.ok ? r.text() : null; }
export async function writeFile(name, text) {
  const bytes = new TextEncoder().encode(text); let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const r = await fetch('/api/files/upload', {method: 'POST', headers: {...headers(), 'Content-Type': 'application/json'}, body: JSON.stringify({name, data: btoa(bin)})});
  if (!r.ok) throw Error('存不进酒馆（' + r.status + '）');
}
