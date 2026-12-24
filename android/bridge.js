// Only the two existing first-party POST routes are relayed by Android.
const localFetch=window.fetch.bind(window);
const pending=new Map();
let counter=0;
window.fxcReply=(id,status,text)=>pending.get(id)?.(status,text);
window.fetch=async (input,options)=>{
  const url=new URL(input instanceof Request ? input.url : input,location.href);
  if (url.origin!==location.origin || !['/api/photo-observations','/api/assistant'].includes(url.pathname))
    return localFetch(input,options);
  const request=new Request(input,options);
  if (request.method!=='POST') return Response.json({}, {status:405});
  const signal=request.signal, body=await request.text();
  if (signal.aborted) throw new DOMException('已取消','AbortError');
  return new Promise((resolve,reject)=>{
    const id=++counter;
    const cleanup=()=>{ pending.delete(id); signal.removeEventListener('abort',abort); };
    const abort=()=>{
      cleanup();
      try { prompt('fxc:abort:'+id,''); } catch { /* Cancellation still settles locally. */ }
      reject(new DOMException('已取消','AbortError'));
    };
    signal.addEventListener('abort',abort,{once:true});
    pending.set(id,(status,text)=>{
      cleanup();
      if (status===204 || status===205 || status===304) status=502;
      resolve(new Response(text,{status,headers:{'Content-Type':'application/json'}}));
    });
    let accepted;
    try {
      accepted = prompt('fxc:post:'+url.pathname.slice(5)+':'+id,body);
    } catch (error) {
      cleanup();
      reject(error);
      return;
    }
    if (accepted!=='ok') {
      cleanup();
      reject(new Error('请求未发出'));
    }
  });
};
const originalClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  if (this.download.endsWith('.json') && this.href.startsWith('blob:')) {
    localFetch(this.href).then(r=>r.text()).then(text=>prompt('fxc:save',text));
  } else originalClick.call(this);
};
window.print = () => { prompt('fxc:print',''); };
window.fxcBack = () => {
  const dialog = document.querySelector('#photo-tag-permission[open]') ||
    document.activeElement?.closest('dialog[open]') || [...document.querySelectorAll('dialog[open]')].at(-1);
  if (dialog) {
    const cancel = dialog.querySelector('[data-x="dismiss"],[data-close],button[aria-label^="关闭"]');
    if (cancel) cancel.click();
    else if (dialog.dispatchEvent(new Event('cancel', {cancelable:true}))) dialog.close();
    return true;
  }
  const back = document.querySelector('#header .page-back');
  if (back) { back.click(); return true; }
  if (!document.querySelector('#header .location-control')) {
    document.querySelector('#nav [data-tab="home"]')?.click(); return true;
  }
  return false;
};

// A single in-flight Android map activity. Only accept the fields used by the UI.
let mapRequest;
function requestMap(mode, options, signal) {
  if (signal?.aborted) return Promise.reject(new DOMException('已取消','AbortError'));
  if (mapRequest) return Promise.reject(new Error('地图已打开'));
  return new Promise((resolve, reject) => {
    mapRequest = {mode, resolve, reject, signal};
    if (prompt('fxc:map', JSON.stringify({mode,options})) !== 'ok') {
      mapRequest = null;
      reject(new Error('无法打开地图'));
    }
  });
}
window.fxcMapResult = raw => {
  const request = mapRequest;
  mapRequest = null;
  if (!request) return;
  const {mode, resolve, reject, signal} = request;
  try {
    const result = JSON.parse(raw);
    if (signal?.aborted || result.cancel) {
      if (mode === 'locate') reject(new DOMException('已取消','AbortError'));
      else resolve(null);
      return;
    }
    if (result.denied) throw new DOMException('未允许定位','NotAllowedError');
    if (result.error) throw new Error('高德地图暂不可用，请检查网络或手动填写小区名');
    if (mode === 'search' || mode === 'viewer') return resolve(!result.missing);
    const p = result.place;
    if (!Number.isFinite(p.lng) || !Number.isFinite(p.lat) || Math.abs(p.lng)>180 || Math.abs(p.lat)>90)
      throw new Error('无效的地图位置');
    const str = v => typeof v === 'string' ? v.slice(0,256) : '';
    const place = {name:str(p.name), address:str(p.address), district:str(p.district), city:str(p.city), lng:p.lng, lat:p.lat};
    if (mode === 'locate') {
      place.quality=['good','fair','poor'].includes(p.quality)?p.quality:null;
      place.accuracy=Number.isFinite(p.accuracy)?p.accuracy:null;
      place.candidates=(Array.isArray(p.candidates)?p.candidates:[]).slice(0,5).map(c=>({
        name:str(c.name), address:str(c.address), distance:Number.isFinite(c.distance)?c.distance:undefined
      }));
    }
    resolve(place);
  } catch (e) { reject(e); }
};
window.fxcMapPicker = {
  open({initial,center,city,onPick}) {
    requestMap('open',{initial,center,city}).then(p=>{ if(p) onPick(p); }).catch(e=>alert(e.message));
  },
  locate({signal}={}) { return requestMap('locate',{},signal); },
  openViewer({label,address,lng,lat}) { return requestMap('viewer',{label,address,lng,lat}); },
  openViewerByName(name,address,city) { return requestMap('search',{name,address,city}); }
};
