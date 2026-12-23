// Loaded only in the packaged app, before the UI modules.
import { createMultiroomPhotoObserver, UnrelatedPhotosError } from '../src/photo/index.ts';
import { createAssistantHandler } from '../server/assistant-handler.mjs';

const localFetch = window.fetch.bind(window);
const session = 'native-credential-placeholder';
const pending = new Map();
let counter = 0;
window.fxcReply = (id, status, text) => pending.get(id)?.(status, text);
function transport(url, {body, signal}) {
  if (url !== 'https://api.deepseek.com/chat/completions') throw new Error('Unsupported endpoint');
  return new Promise((resolve, reject) => {
    const id = ++counter;
    const cleanup = () => { pending.delete(id); signal.removeEventListener('abort', abort); };
    const abort = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, {once:true});
    pending.set(id, (status, text) => {
      cleanup();
      resolve(new Response(text, {status, headers:{'Content-Type':'application/json'}}));
    });
    if (prompt('fxc:post:' + id, body) !== 'ok') {
      cleanup();
      reject(new Error('Request declined'));
    }
  });
}
const assistant = createAssistantHandler({apiKey:session, fetchImpl:transport});
const photo = createMultiroomPhotoObserver({provider:'deepseek', fetchImpl:transport, timeoutMs:120000});
window.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  if (url.origin !== location.origin || !['/api/photo-observations','/api/assistant'].includes(url.pathname))
    return localFetch(input, options);
  const request = new Request(input, options);
  if (request.method !== 'POST') return Response.json({}, {status:405});
  if (url.pathname === '/api/assistant') return assistant(request);
  try {
    const {photos} = await request.json();
    if (!Array.isArray(photos) || !photos.length || photos.length > 6) return Response.json({}, {status:400});
    return Response.json(await photo({photos, signal:request.signal, apiKey:session}));
  } catch (e) {
    request.signal.throwIfAborted();
    if (e instanceof UnrelatedPhotosError)
      return Response.json({code:'UNRELATED_PHOTOS',positions:e.positions},{status:422});
    return Response.json({code:e.code==='KEY_REQUIRED'?'SERVER_NOT_CONFIGURED':'UPSTREAM_FAILED'}, {status:e.code==='KEY_REQUIRED'?503:502});
  }
};

const help = document.querySelector('#help');
const settings = document.createElement('button');
settings.type='button';
settings.className='btn secondary gap';
settings.textContent='设置或清除 DeepSeek 密钥';
settings.onclick=()=>prompt('fxc:settings','');
help.insertBefore(settings, help.lastElementChild);
const originalClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  if (this.download.endsWith('.json') && this.href.startsWith('blob:')) {
    localFetch(this.href).then(r=>r.text()).then(text=>prompt('fxc:save',text));
  } else originalClick.call(this);
};
window.fxcBack = () => {
  const dialog = document.querySelector('dialog[open]');
  if (dialog) { (dialog.querySelector('[data-close]') || dialog.querySelector('button[aria-label^="关闭"]'))?.click(); if(dialog.open)dialog.close(); return true; }
  const back = document.querySelector('#header .page-back');
  if (back) { back.click(); return true; }
  if (!document.querySelector('#header .location-control')) {
    document.querySelector('#nav [data-tab="home"]')?.click(); return true;
  }
  return false;
};
