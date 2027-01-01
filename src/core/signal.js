// AbortSignal.any / .timeout 的兼容写法：iOS 17.3 及以前、安卓 WebView 115 及以前没有 any，更早的连 timeout 也没有。
export function timeoutSignal(ms) {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const c = new AbortController(), t = setTimeout(() => c.abort(new DOMException('请求超时', 'TimeoutError')), ms);
  t?.unref?.();
  return c.signal;
}
/** 任何一个停了就停，停的原因照传；空的跳过。 */
export function anySignal(...signals) {
  const list = signals.filter(Boolean);
  if (list.length === 1) return list[0];
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(list);
  const c = new AbortController(), stop = e => { for (const s of list) s.removeEventListener('abort', stop); c.abort(e.target.reason); };
  const dead = list.find(s => s.aborted);
  if (dead) c.abort(dead.reason); else for (const s of list) s.addEventListener('abort', stop);
  return c.signal;
}
