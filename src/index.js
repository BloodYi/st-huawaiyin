// 入口：挂按钮、接酒馆事件。其它都在各自的模块里。
import {app, cardKey, load, on, save} from './app.js';
import {ctx, say} from './tavern.js';
import {loadVoiceKeys, migrateInlineRefs, player} from './voice.js';
import {afterReply, applyInline, bumpChat, currentEpoch, hideHalfMark, jobs, plan, planning, purgePictureFromChat, receive, sayAll} from './story.js';
import {messageButton, messageMenu, pickup, render, renderAll} from './ui/cut.js';
import {closeBook, openBook} from './ui/panel.js';
import {ball, ballBusy, dress, shell} from './ui/shell.js';
import {needVoice} from './ui/voices.js';

function entrances() {
  const menu = document.querySelector('#extensionsMenu');
  if (menu && !menu.querySelector('#hwy-open')) { const row = document.createElement('div'); row.id = 'hwy-open'; row.className = 'list-group-item flex-container flexGap5 interactable'; row.tabIndex = 0; row.innerHTML = '<div class="fa-solid fa-clapperboard extensionsMenuExtensionButton"></div><span>画外音</span>'; row.addEventListener('click', () => openBook()); menu.append(row); }
  const box = document.querySelector('#extensions_settings2') || document.querySelector('#extensions_settings');
  if (box && !box.querySelector('#hwy-drawer')) { const d = document.createElement('div'); d.id = 'hwy-drawer'; d.innerHTML = '<div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>画外音 · 配图和配音</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content"><div class="flex-container flexGap5" style="padding:6px 0"><div class="menu_button menu_button_icon interactable" tabindex="0" data-tab="draw"><i class="fa-solid fa-clapperboard"></i><span>打开面板</span></div><div class="menu_button menu_button_icon interactable" tabindex="0" data-tab="link"><i class="fa-solid fa-plug"></i><span>填接口</span></div></div></div></div>'; d.addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) openBook(b.dataset.tab); }); box.append(d); }
}
function commands() {
  const c = ctx(), P = c.SlashCommandParser, C = c.SlashCommand; if (!P?.addCommandObject || !C?.fromProps) return;
  const taken = name => !!(P.commands && Object.prototype.hasOwnProperty.call(P.commands, name));
  const add = (name, help, run) => {
    const target = taken(name) ? '画外音-' + name : name;
    if (taken(target)) return;
    try { P.addCommandObject(C.fromProps({name: target, callback: async () => { try { await run(); } catch (e) { say(e?.message || String(e), 'error'); } return ''; }, helpString: help})); } catch { /* 名字被占了就算了 */ }
  };
  add('画外音', '打开画外音面板', () => openBook());
  add('配图', '给最后一楼配图', () => { const chat = ctx().chat; if (!chat?.length) throw Error('当前没有可配图的楼层'); return plan(chat.length - 1); });
  add('连播', '从头念最后一楼的台词', () => sayAll(ctx().chat?.at(-1)));
}
const syncBusy = () => ballBusy(planning.size > 0 || [...jobs.values()].some(j => j.state && j.state !== 'error'));
function start() {
  load(); loadVoiceKeys(app.s); player.setVolume(app.s.voice.volume); shell(); entrances(); messageButton(); ball(() => openBook()); syncBusy(); pickup(shell()); applyInline(); commands();
  migrateInlineRefs(app.s).then(migrated => { if (migrated) save('voice'); }).catch(() => {});
  const c = ctx(), E = c.eventTypes || c.event_types, hear = (name, fn) => { if (E[name]) c.eventSource.on(E[name], fn); }, soon = id => setTimeout(() => render(Number(id)), 0);
  hear('MESSAGE_RECEIVED', id => { if (receive(Number(id)) && document.querySelector(`#chat .mes[mesid="${Number(id)}"]`)) ctx().updateMessageBlock?.(Number(id), ctx().chat[id]); });
  hear('CHARACTER_MESSAGE_RENDERED', (id, type) => {
    const n = Number(id), m = ctx().chat?.[n];
    const snap = {epoch: currentEpoch(), m, swipe: m?.swipe_id ?? 0, chatKey: String(ctx()?.getCurrentChatId?.() || ctx()?.chatId || cardKey() || '')};
    soon(n);
    setTimeout(() => afterReply(n, type, snap), 50);
  });
  for (const e of ['USER_MESSAGE_RENDERED', 'MESSAGE_UPDATED', 'MESSAGE_EDITED']) hear(e, soon);
  hear('MESSAGE_SWIPED', id => { player.stop(); soon(id); });
  const all = () => setTimeout(() => { messageButton(); renderAll(); applyInline(); }, 60);
  hear('CHAT_CHANGED', () => { bumpChat(); player.stop(); all(); });
  hear('MORE_MESSAGES_LOADED', all);
  hear('MESSAGE_DELETED', () => { player.stop(); all(); });
  hear('GENERATION_STARTED', () => applyInline());
  // 流式输出、别的插件重新渲染楼层时，把图和波形补回去。TauriTavern 流式时直接改文字节点，所以文字变化也要看。
  let t = 0; const dirty = new Set();
  new MutationObserver(list => { if (app.s.on && app.s.voice.on && app.s.voice.source === 'inline') { const last = document.querySelector('#chat .mes.last_mes .mes_text') || [...document.querySelectorAll('#chat .mes .mes_text')].at(-1); if (last) hideHalfMark(last); } for (const r of list) { const mes = (r.target.nodeType === 1 ? r.target : r.target.parentElement)?.closest?.('.mes'); if (mes) dirty.add(mes); for (const n of r.addedNodes) if (n.classList?.contains('mes')) dirty.add(n); } if (dirty.size) { clearTimeout(t); t = setTimeout(() => { const ids = [...dirty].filter(m => m.isConnected).map(m => Number(m.getAttribute('mesid'))); dirty.clear(); messageButton(); ids.forEach(render); }, 180); } }).observe(document.querySelector('#chat'), {childList: true, characterData: true, subtree: true});
  document.querySelector('#chat').addEventListener('click', e => { const b = e.target.closest('.hwy-plan'); if (b) { e.stopPropagation(); messageMenu(b, Number(b.closest('.mes').getAttribute('mesid'))); } });
  document.addEventListener('hwy-ball', syncBusy);
  document.addEventListener('hwy-render', e => typeof e.detail === 'number' ? render(e.detail) : renderAll());
  on('settings', k => {
    if (['voice', 'cast', 'import', 'key', 'keys', 'on', 'theme'].includes(k)) {
      if (k !== 'voice' && k !== 'cast') loadVoiceKeys(app.s);
      if (k === 'import' || k === 'on' || k === 'theme') { const host = document.querySelector('#huawaiyin'); if (host) dress(host); ball(() => openBook()); syncBusy(); }
      if (k === 'import' || k === 'voice' || k === 'on') { player.setVolume(app.s.voice.volume); if (!app.s.on || !app.s.voice.on) player.stop(); }
      applyInline(); messageButton(); renderAll();
    }
  });
  on('picture-removed', ev => {
    const path = typeof ev === 'string' ? ev : ev?.path;
    if (path) purgePictureFromChat(path);
    renderAll();
  });
  on('message', syncBusy); on('queue', syncBusy); on('need-voice', needVoice); on('open', ({tab, more}) => openBook(tab, more));
  renderAll(); globalThis.huawaiyin = {open: openBook, close: closeBook, version: __VERSION__};
}
const boot = () => { try { start(); } catch (error) { console.error('[画外音] 没能启动', error); say('画外音没能启动：' + error.message, 'error'); } };
const c0 = ctx(), E0 = c0?.eventTypes || c0?.event_types;
if (document.querySelector('#extensionsMenu') && document.querySelector('#chat') && c0?.extensionSettings && Object.keys(c0.extensionSettings).length) boot(); else if (E0?.APP_READY) c0.eventSource.once ? c0.eventSource.once(E0.APP_READY, boot) : c0.eventSource.on(E0.APP_READY, boot); else addEventListener('load', boot, {once: true});
