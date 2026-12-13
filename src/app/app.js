import {
 normalizeSampleRooms,
 filterRecords,
 countPending,
 pendingVisitItems,
 partitionRecordsWithExamples,
} from './sample-view-model.mjs';

import { verificationObservations } from "./verification.ts";
'use strict';
import { runSampleRoom } from './sample-room.ts';
import { REPORT_RULES } from '../core/report-rules.ts';
import { toSafeError } from '../core/errors.ts';
import { diagnoseEmptySearch } from '../evidence/empty-search-guidance.ts';
import { synthesize } from '../agent/synthesize.ts';
// Replace this adapter with the team's photo service. Inputs remain local until run() is called.
// Contract: run({photos:[{id,mimeType,dataUrl}], signal}) returns a structured photo report.
window.HomeSafePhotoService = window.HomeSafePhotoService || null;
const SAMPLE_IMAGE='samples/sample-01.jpg';
const knowledge=window.HomeSafeKnowledge;
const corpus=Array.isArray(knowledge?.records)?knowledge.records:[];
if(!corpus.length)throw new Error('知识库未加载');
const $=id=>document.getElementById(id);
const icon=(name,cls='')=>`<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clean=value=>String(value??'').normalize('NFKC').replace(/\s+/g,'').toLowerCase();
const formatTime=value=>new Date(value).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const state={tab:'home',page:'home',confirmingPhotos:false,photos:[],uploadInitialized:false,uploadRoom:'',photoCommunity:'',photoPlace:null,photoError:'',reading:false,job:null,photoReport:null,city:'上海',query:'',pickedLocation:null,searchDistrict:'',districtExpanded:false,searchFocused:false,searchHistory:[],searched:false,results:[],resultsExpanded:false,searchSession:uid(),searchReports:new Map(),records:[],recordsLoading:true,recordError:'',filter:'all',recordType:'all',report:null,origin:null,scroll:{home:0,photo:0,search:0,records:0,assistant:0},chat:[],saveStates:new Map()};
let dbPromise,toastTimer,toastCallback,zoom=1,searchSequence=0,dropdownTimer=null,dropdownRaf=0,isComposing=false,dropdownSequence=0;
const DROPDOWN_BATCH=40;
let dropdownPool=[],dropdownRendered=0,dropdownMode='browse',dropdownQuery='';
function cancelDropdownSchedule(){
 clearTimeout(dropdownTimer);
 dropdownTimer=null;
 if(dropdownRaf){cancelAnimationFrame(dropdownRaf);dropdownRaf=0;}
}
const sampleRoom={controller:null,result:null,message:''};
function db(){if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{if(!window.indexedDB){reject(new Error('当前浏览器不支持本机记录'));return;}const request=indexedDB.open('homesafe-mobile-v1',1);request.onupgradeneeded=()=>request.result.createObjectStore('reports',{keyPath:'id'});request.onsuccess=()=>{const result=request.result;result.onversionchange=()=>{result.close();dbPromise=null;};resolve(result);};request.onerror=()=>{dbPromise=null;reject(request.error);};request.onblocked=()=>{dbPromise=null;reject(new Error('请关闭其他打开的本页面后重试'));};});return dbPromise;}
async function storage(mode,operation){const database=await db();return new Promise((resolve,reject)=>{const tx=database.transaction('reports',mode);let result;const request=operation(tx.objectStore('reports'));request.onsuccess=()=>{result=request.result;};tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||new Error('存储操作未完成'));tx.onerror=()=>reject(tx.error||new Error('存储失败'));});}
async function loadRecords(){state.recordsLoading=true;state.recordError='';if(state.page==='records')render();try{state.records=await storage('readonly',store=>store.getAll());}catch(error){state.recordError='本机记录读取失败，请确认浏览器允许保存站点数据后重试。';}finally{state.recordsLoading=false;if(state.page==='records'||state.page==='photo'||state.page==='home')render();}}
async function saveReport(report){const existing=state.saveStates.get(report.id);if(existing==='saving'||existing==='saved')return;state.saveStates.set(report.id,'saving');updateSave();try{await storage('readwrite',store=>store.put(report));state.records=state.records.filter(r=>r.id!==report.id);state.records.push(report);state.saveStates.set(report.id,'saved');}catch(error){state.saveStates.set(report.id,'error');}updateSave();}
function saveMarkup(report){const status=state.saveStates.get(report.id);if(status==='error')return `<div class="error save-error" role="alert">报告暂未保存，请确认浏览器存储可用。<button class="btn text" data-action="save">重试保存</button></div>`;return `<div class="saved">${status==='saved'?icon('check'):'<span class="spinner"></span>'}${status==='saved'?'已保存到看过的房':'正在保存报告…'}</div>`;}
function updateSave(){const target=$('save-state');if(target&&state.report)target.innerHTML=state.report.type==='community'?communitySaveMarkup(state.report):photoSaveMarkup(state.report);}
function toast(message,action,actionLabel='撤销'){clearTimeout(toastTimer);$('toast-text').textContent=message;$('toast-action').hidden=!action;$('toast-action').textContent=actionLabel;toastCallback=action;$('toast').hidden=false;toastTimer=setTimeout(()=>{$('toast').hidden=true;toastCallback=null;},action?9000:4200);}
$('toast-action').onclick=()=>{const action=toastCallback;toastCallback=null;$('toast').hidden=true;if(action)action();};
function header(title){if(title)return `<button class="icon-button page-back" data-action="back" aria-label="返回上一页">${icon('back')}</button><span class="top-title">${title}</span><button class="icon-button" data-action="help" aria-label="使用说明">${icon('info')}</button>`;return `<div class="brand"><span class="brand-logo">${icon('house')}</span>房小查</div><button class="icon-button" data-action="help" aria-label="使用说明">${icon('info')}</button>`;}
function dismissNotice(){if(!toastCallback){clearTimeout(toastTimer);$('toast').hidden=true;}}
function focusPage(){ $('main').focus({preventScroll:true}); }
function navigate(tab){cancelDropdownSchedule();++dropdownSequence;dismissNotice();if(state.page===state.tab)state.scroll[state.tab]=window.scrollY;state.tab=tab;state.page=tab;state.confirmingPhotos=tab==='photo';state.report=null;state.origin=null;state.searchFocused=false;render();window.scrollTo(0,state.scroll[tab]||0);focusPage();}
function openUpload(){if(!state.uploadInitialized){state.uploadInitialized=true;if(!window.HomeSafePhotoService&&!state.photos.length)state.photos=paSamplePhotos(paSampleRooms);}navigate('photo');}
function openReport(report,shouldSave=true){dismissNotice();state.origin={page:state.page,tab:state.tab,scroll:window.scrollY,previousReport:state.page==='report'?state.report:null,previousOrigin:state.page==='report'?state.origin:null,previousRoute:state.page==='report'?{...paRoute}:null};if(state.page===state.tab)state.scroll[state.tab]=window.scrollY;state.report=report;state.page='report';Object.assign(paRoute,{id:report.id,view:'overview',room:0,scroll:0,trigger:null,other:false,roomPhoto:0,overviewPhoto:0,section:'visible'});render();window.scrollTo(0,0);focusPage();if(shouldSave)saveReport(report);}
function back(){dismissNotice();const origin=state.origin||{page:state.tab,tab:state.tab,scroll:0};state.page=origin.page;state.tab=origin.tab;state.report=origin.previousReport||null;state.origin=origin.previousReport?origin.previousOrigin:null;if(origin.previousRoute)Object.assign(paRoute,origin.previousRoute);render();window.scrollTo(0,origin.scroll);focusPage();}
function render(){
 const isReport=state.page==='report';
 const isSample=state.page==='sample-room';
 $('app').classList.toggle('report-view',isReport);
 const isCommunity=isReport&&state.report.type==='community';
 $('app').classList.toggle('community-redesign',isCommunity);
 $('app').classList.toggle('photo-risk-report',isReport&&!isCommunity);
 $('header').classList.toggle('cr-header',isCommunity);
 const isPhotoAnalysis=isReport&&!isCommunity&&paRoute.view!=='full';
 $('app').classList.toggle('pa-view',isPhotoAnalysis);
 $('app').classList.toggle('pa-detail',isPhotoAnalysis&&paRoute.view==='room');
 $('header').classList.toggle('pa-header',isPhotoAnalysis);
 const isConfirm=state.page==='photo';
 const isHome=state.page==='home';
 const isAssistant=state.page==='assistant';
 $('app').classList.toggle('confirm-view',isConfirm);
 $('app').classList.toggle('assistant-view',isAssistant);
 $('app').classList.toggle('records-view',state.page==='records');
 const isSearch=state.page==='search';
 $('app').classList.toggle('search-view',isSearch);
 $('header').classList.toggle('location-header',isSearch);
 $('header').classList.toggle('location-topbar',isHome);
 $('header').innerHTML=header(isReport?(state.report.type==='photo'?'照片分析报告':'小区历史问题'):'');
 $('header').classList.toggle('sub',isReport||isSample);
 if(isSample)$('header').innerHTML=`<button type="button" class="icon-button page-back" data-action="close-sample-room" aria-label="返回首页">${icon('back')}</button><span class="top-title">样板间</span><span></span>`;
 if(isPhotoAnalysis)$('header').innerHTML=paHeader(state.report);
 if(isHome)$('header').innerHTML=`<button class="location-control" type="button" data-tab="search" aria-label="选择当前城市"><span class="circle">${icon('pin')}</span><span class="location-copy"><small lang="en">Location</small><strong lang="en">Yangpu, Shanghai</strong></span></button><div class="header-actions"><button class="circle" type="button" data-action="home-notices" aria-label="通知">${icon('home-bell')}</button><button class="circle profile-avatar" type="button" data-action="about" aria-label="个人中心">${icon('user')}</button></div>`;
 if(isConfirm){
  $('header').classList.add('sub');
  $('header').innerHTML=`<button class="icon-button page-back" data-action="close-photo-confirm" aria-label="返回首页" ${state.reading||state.job?'disabled':''}>${icon('back')}</button><span class="top-title">上传照片</span><span></span>`;
 }
 if(isAssistant)$('header').innerHTML=`<button class="icon-button page-back" data-tab="home" aria-label="返回首页">${icon('back')}</button><h1>小查助手</h1><button class="icon-button" data-action="help" aria-label="使用说明">${icon('info')}</button>`;
 if(state.page==='records')$('header').innerHTML=`<button class="icon-button page-back" data-tab="home" aria-label="返回首页">${icon('back')}</button><h1>看房记录</h1><span></span>`;
 if(isSearch){
  const locText=state.searchDistrict||((state.city||'上海').replace(/市$/u,'')||'上海');
  $('header').innerHTML=`<button class="icon-button page-back" data-tab="home" aria-label="返回首页">${icon('back')}</button><h1>小区查询</h1><button type="button" class="loc-header-filter${state.searchDistrict?' is-active':''}" id="header-district-toggle" data-action="toggle-district-filter" aria-expanded="${state.districtExpanded}" aria-controls="district-filter-panel" aria-label="按地理位置筛选区域">${icon('pin')}<span>${escapeHtml(locText)}</span><span class="loc-caret" aria-hidden="true">${state.districtExpanded?'▴':'▾'}</span></button>`;
 }
 $('nav').hidden=isReport||isSample;
 $('nav').innerHTML=[['home','house','首页'],['search','search','查小区'],['photo','camera','拍照查房'],['records','record','看房记录'],['assistant','spark','小查']].map(([key,i,label])=>key==='photo'?`<button type="button" data-tab="photo" class="camera-nav${state.tab==='photo'?' is-current':''}" aria-label="拍照查房">${icon(i)}</button>`:`<button type="button" data-tab="${key}" ${state.tab===key?'aria-current="page"':''}><span class="nav-icon">${icon(i)}</span><span>${label}</span></button>`).join('');
 $('main').innerHTML=isSample?sampleRoomPage():isReport?reportPage(state.report):state.page==='search'?searchPage():state.page==='records'?recordsPage():isAssistant?assistantPage():isConfirm?uploadPage():homePage();
 paRestoreGallery();
}
function openMapPicker(){
 const picker=window.HomeSafeLocationPicker;
 if(!picker){toast('定位服务尚未接入，请先搜索小区名称或地址');return;}
 const existing=state.pickedLocation;
 picker.open({
  initial:state.query,
  center:existing&&Number.isFinite(existing.lng)&&Number.isFinite(existing.lat)?[existing.lng,existing.lat]:undefined,
  city:existing?.city||state.city,
  onPick(place){
   const name=(place&&(place.name||place.address))||'';
   if(!name)return;
   const nextCity=(place.city||'上海').replace(/市$/u,'')||'上海';
   state.query=name;
   state.city=nextCity;
   if(!hasShanghaiLibrary(nextCity)){
    state.searchDistrict='';
   }else if(state.searchDistrict&&(!place.district||state.searchDistrict!==place.district)){
    state.searchDistrict='';
   }
   state.pickedLocation=Number.isFinite(place.lng)&&Number.isFinite(place.lat)
    ?{name,address:place.address||'',city:place.city||'',district:place.district||'',lng:place.lng,lat:place.lat,label:name}
    :null;
   if(state.page!=='search')navigate('search');
   runSearch(true);
  }
 });
}
function openTagMapPicker(){
 const picker=window.HomeSafeLocationPicker;
 if(!picker){toast('地图选点尚未准备好');return;}
 const input=$('photo-tag-name');
 const existing=photoTag.place;
 picker.open({
  initial:input?input.value:'',
  center:existing&&Number.isFinite(existing.lng)&&Number.isFinite(existing.lat)?[existing.lng,existing.lat]:undefined,
  city:existing?.city,
  onPick(place){
   if(!input)return;
   input.value=(place&&(place.name||place.address))||'';
   photoTag.place={lng:place.lng,lat:place.lat,address:place.address||'',city:place.city||'',district:place.district||''};
   updatePhotoTagSave();
   showPhotoTag('idle');
   document.querySelector('[data-action="tag-map"]')?.focus({preventScroll:true});
  }
 });
}
function analysisButton(){
 const sample=state.photos.some(photo=>photo.sample);
 const label=state.reading?'<span class="spinner" aria-hidden="true"></span> 正在读取照片':(sample?'开始示例分析':'开始分析')+(state.photos.length?' · '+state.photos.length+' 张':'');
 return `<button type="button" id="analyze-button" class="btn confirm-primary" data-action="analyze" ${!state.photos.length||state.reading?'disabled':''}>${label}</button>`;
}

function homeRecordScore(r){return r.demo?68:(typeof r.score==='number'&&Number.isFinite(r.score)&&r.score>=0&&r.score<=100?r.score:null);}
const homeExamples=[
 {id:'home-example-one',title:'松庭里 · 南向一居',image:'samples/sample-01.jpg',date:'2026-11-07',rooms:['客厅'],score:null},
 {id:'home-example-two',title:'巴黎花园 · 卧室',image:'samples/sample-03.jpg',date:'2026-11-06',rooms:['卧室'],score:null}
];

function homeRecentCard(report,example=false){
 const photo=report.type==='photo';
 const fallback=photo?'samples/sample-02.jpg':'samples/sample-01.jpg';
 const image=example?report.image:report.homeExample?.image||(photo&&report.photos?.[0]?.dataUrl)||fallback;
 const title=report.title||report.name||'照片分析';
 const parts=String(title).split(' · ');
 const name=parts[0];
 const subtitle=parts.slice(1).join(' · ')||(photo?'照片分析':'小区查询');
 const meta=`${icon('pin')} ${example||report.demo?'示例报告':(photo?'照片分析报告':'小区历史记录')}`;
 const action=example?`data-home-example="${report.id}"`:`data-open-record="${escapeHtml(report.id)}"`;
 return `<button type="button" class="recent-card" ${action}><img src="${escapeHtml(image)}" alt=""><span class="recent-copy"><strong>${escapeHtml(name)}${example?' <small>示例</small>':''}</strong><span>${escapeHtml(subtitle)}</span><small>${meta}</small></span></button>`;
}

function homePage(){
 const {realRecords,examples}=partitionRecordsWithExamples(state.records,homeExamples.map(makeHomeExample));
 const recent=realRecords.slice().sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,2);
 const showExamples=!state.recordsLoading&&!state.recordError&&!recent.length;
 const recentContent=state.recordsLoading?'<div class="home-loading" role="status"><span class="spinner"></span>正在读取…</div>'
  :state.recordError?'<div class="error" role="alert">读取失败<button class="btn text" data-action="reload-records">重试</button></div>'
  :`<div class="recently-list" aria-label="最近看房记录">${(showExamples?examples:recent).map(item=>homeRecentCard(item,showExamples)).join('')}</div>`;
 return `<h1 class="hero-title home-slogan" lang="en">A Place to Call <em>Home.</em></h1>
 <button class="searchbar" type="button" data-tab="assistant"><span class="spark">${icon('spark')}</span><span>问小查：看房时要注意些什么？</span><span class="end">${icon('plus')}</span></button>
 <article class="feature photo-feature">
  <div class="feature-image">
   <img src="samples/sample-01.jpg" alt="阳光洒入客厅，沙发与木质茶几">
   <div class="photo-topline"><span class="photo-label" lang="en">${icon('leaf')} Photo Check</span><button class="round-dark" type="button" data-action="open-photo-confirm" aria-label="打开照片查房">${icon('expand')}</button></div>
   <div class="photo-action-bar"><h3>上传照片，分析房源</h3><button class="round-dark" type="button" data-action="open-photo-confirm" aria-label="上传照片，分析房源">${icon('camera')}</button></div>
  </div>
 </article>
 <div class="entry-switch" role="group" aria-label="查房快捷入口">
  <button type="button" data-tab="search">小区查询</button>
  <button type="button" class="entry-emphasis" data-tab="records">看房记录</button>
 </div>
 <div class="section-heading recently-heading"><h2 lang="en">Recently</h2><button class="text-btn" type="button" data-tab="records" lang="en">See All</button></div>
 ${recentContent}
 <button class="sample-link" type="button" data-action="open-sample-room">打开双图样板间 · 免 API Key 演示</button>
 <p class="footer-note">房小查 · 照片分析、小区查询与看房记录均保存在本机浏览器</p>`;
}

function sampleRoomPage(){
 const {controller,result,message}=sampleRoom;
 const report=result?.report;
 const statusLabels={present:'可见',absent:'未见',unknown:'无法判断'};
 return `<section class="intro">
  <h1>双图样板间</h1>
  <p>演示数据 · 免 API Key。使用客厅和厨房样图，照片观察与小区证据均由本地模拟生成，不代表真实房源。</p>
 </section>
 ${controller?`<div class="progress"><p id="sample-room-progress" role="status">正在加载并处理样图…</p><button type="button" class="btn text" data-action="cancel-sample-room">取消演示</button></div>`:''}
 ${message?`<p class="${message==='已取消演示。'?'progress':'error'}" role="${message==='已取消演示。'?'status':'alert'}">${escapeHtml(message)}</p>`:''}
 ${result?.issues.length?`<div class="error" role="alert"><strong>${report?'已使用剩余样图生成演示报告。':'没有可分析的样图。'}</strong><ul>${result.issues.map(issue=>`<li>${escapeHtml(issue)}</li>`).join('')}</ul></div>`:''}
 ${report?`<section class="sample-room-section">
  <h2>照片观察 · 演示</h2>
  <p>已分析 ${result.photos.length} / 2 张样图</p>
  <div class="sample-room-photos">${result.photos.map(photo=>`<article class="sample-room-card">
   <img src="${escapeHtml(photo.dataUrl)}" alt="${escapeHtml(photo.name)}样图">
   <h3>${escapeHtml(photo.name)}</h3>
   <ul>${photo.observations.map(row=>`<li><strong>${REPORT_RULES.labels[row.category]} · ${statusLabels[row.state]}</strong><p>${escapeHtml(row.evidence.join('；'))}</p></li>`).join('')}</ul>
  </article>`).join('')}</div>
 </section>
 <section class="sample-room-section"><h2>示例小区证据</h2>
  ${report.evidence.items.map(item=>`<article class="sample-room-card"><h3>${escapeHtml(item.communityName)} · ${escapeHtml(item.title)}</h3><p>合成演示数据 · ${escapeHtml(item.publisher)}</p><p>${escapeHtml(item.summary)}</p></article>`).join('')}
 </section>
 <section class="sample-room-section"><h2>局限说明</h2>
  <p>${escapeHtml(report.risk.explanation)}</p>
  <ul>${report.limitations.map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ul>
 </section>`:''}
 ${controller?'':`<button type="button" class="btn secondary" data-action="retry-sample-room">${report&&!result.issues.length?'重新运行演示':'重试演示'}</button>`}`;
}

async function startSampleRoom(){
 if(sampleRoom.controller)return;
 if(state.page!=='sample-room'){
  state.scroll[state.tab]=window.scrollY;
  state.page='sample-room';
  window.scrollTo(0,0);
 }
 const controller=new AbortController();
 Object.assign(sampleRoom,{controller,result:null,message:''});
 render();
 focusPage();
 try{
  const stages={observing:'正在生成演示照片观察…',retrieving:'正在读取示例小区证据…',composing:'正在整理演示报告…'};
  const result=await runSampleRoom(stage=>{
   const progress=$('sample-room-progress');
   if(sampleRoom.controller===controller&&progress&&stages[stage])progress.textContent=stages[stage];
  },controller.signal);
  if(sampleRoom.controller===controller)sampleRoom.result=result;
 }catch(error){
  if(sampleRoom.controller===controller)sampleRoom.message='演示未完成：'+toSafeError(error).message+'。请重试。';
 }finally{
  if(sampleRoom.controller===controller){
   sampleRoom.controller=null;
   render();
   focusPage();
  }
 }
}

function cancelSampleRoom(){
 const controller=sampleRoom.controller;
 sampleRoom.controller=null;
 controller?.abort();
}

function openHomeExample(id){
 const example=homeExamples.find(item=>item.id===id);
 if(!example)return;
 const saved=state.records.find(r=>r.id===id);
 const report=saved?{...makeHomeExample(example),...saved,demo:true,homeExample:example}:makeHomeExample(example);
 openReport(report,false);
}

const photoSpaces = ['客厅', '卧室', '厨房', '卫生间', '阳台', '其他'];

function uploadPage(){
 const busy=state.reading||!!state.job,count=state.photos.length,disabled=count>=6||busy?'disabled':'';
 const thumbs=state.photos.map(photo=>`<div class="thumb"><button type="button" class="view-thumb" data-view="${photo.id}" aria-label="预览${escapeHtml(photo.name)}"><img src="${photo.dataUrl}" alt="${escapeHtml(photo.name)}"></button><button type="button" class="icon-button remove" data-remove="${photo.id}" aria-label="移除${escapeHtml(photo.name)}" ${busy?'disabled':''}>${icon('close')}</button><span class="confirm-room">${escapeHtml(photo.room||'未分类')}${photo.sample?' · 示例':''}</span></div>`).join('');
 return `<div class="page-intro"><h1 lang="en">Photo <em>Check.</em></h1><p>上传房源照片，查看装修、潮湿与采光线索。</p></div>
 <div class="flow-label"><span>${icon('camera')} 选择照片</span><i></i><span>${icon('record')} 分析报告</span></div>
 <button type="button" class="upload-zone" data-action="album" ${disabled}><span class="upload-symbol">${icon('camera')}</span><strong>${count?'继续添加照片':'添加房源照片'}</strong><small>点击选择相册照片</small><span class="upload-plus">${icon('plus')}</span></button>
 ${count?`<div class="thumbs confirm-grid">${thumbs}</div>`:''}<div class="upload-spec"><span>JPG / PNG / WebP</span><span>${count} / 6 张 · 每张 ≤ 15 MB</span></div>
 <div class="field-label">房源位置或标签 <span>选填</span></div><button class="jt-entry" type="button" data-action="tag-open" ${busy?'disabled':''}><span class="jt-icon">${icon('pin')}</span><span class="jt-entry-copy">${escapeHtml(state.photoCommunity||'添加小区名称或位置')}${state.photoPlace?'<small>已记录地图位置</small>':''}</span><span class="jt-action">${state.photoCommunity?'修改':'添加'}${photoTagArrow}</span></button>
 <div class="section-heading upload-tips-heading"><h2>拍摄建议</h2><button type="button" class="text-btn" data-action="camera" ${disabled}>${icon('camera')} 拍照</button></div><div class="capture-tips">${[['house','客厅 / 卧室','客厅'],['drop','墙角 / 厨卫','厨房'],['sun','窗户 / 采光','阳台']].map(([i,t,room])=>`<button type="button" data-action="album" data-room="${room}" ${disabled}>${icon(i)}<span>${t}</span></button>`).join('')}</div>
 <details class="space-options"><summary>按空间添加${icon('plus')}</summary><div class="confirm-tags">${['',...photoSpaces].map(space=>`<button type="button" data-action="album" data-room="${space}" aria-pressed="${space===state.uploadRoom}" ${disabled}>${space||'不限空间'}</button>`).join('')}</div></details>
 ${state.photoError?`<div class="error" role="alert">${escapeHtml(state.photoError)}<button class="btn text" data-action="clear-photo-error">知道了</button></div>`:''}
 ${state.job?`<div class="progress" role="status"><span class="spinner"></span>${state.job.demo?'正在生成示例报告':'正在分析照片'}<button type="button" class="btn text" data-action="cancel">取消</button></div>`:`<div class="analysis-action">${analysisButton()}</div>`}
 <button type="button" class="sample-link" data-action="sample-upload" ${busy?'disabled':''}>没有照片？使用示例照片</button><p class="footer-note">真实分析前会请你确认将照片发送给模型服务。<br>示例照片仅运行本地演示。</p>`;
}
const photoTagArrow='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>';
const photoTag={allowed:false,controller:null,status:'idle',candidates:[],selected:-1,sample:false,place:null};
const photoTagExamples=[
 {name:'松庭里',address:'普陀区 · 松庭路 18 弄',distance:90},
 {name:'松庭里东区',address:'普陀区 · 松庭路 36 弄',distance:160},
 {name:'青溪苑',address:'普陀区 · 青溪路 27 弄',distance:320}
];

function stopPhotoTagLookup(){
 photoTag.controller?.abort();
 photoTag.controller=null;
}

function updatePhotoTagSave(){
 $('photo-tag-save').disabled=!$('photo-tag-name').value.trim()&&!state.photoCommunity;
}

function showPhotoTag(status){
 photoTag.status=status;
 const busy=status==='loading';
 $('photo-tag-locate-title').textContent=busy?'正在定位…':['list','failed','empty','weak'].includes(status)?'重新定位':'使用当前位置';
 $('photo-tag-locate-end').innerHTML=busy?'<span class="jt-spinner"></span>':photoTagArrow;
 document.querySelector('[data-action="tag-locate"]').disabled=busy;
 const result=$('photo-tag-result');
 if(status==='list'){
  const placeNote=photoTag.place?'已记录位置 · 高德地图':(photoTag.sample?'高德地图 · 示例':'高德地图');
  const rows=photoTag.candidates.map((candidate,index)=>{
   const selected=index===photoTag.selected;
   return `<button type="button" class="jt-row" data-action="tag-pick" data-tag-index="${index}" aria-pressed="${selected}"><div><strong>${escapeHtml(candidate.name)}</strong>${candidate.address?'<small>'+escapeHtml(candidate.address)+'</small>':''}</div>${Number.isFinite(candidate.distance)?'<span class="jt-distance">约 '+Math.round(candidate.distance)+' 米</span>':''}<span class="jt-circle" aria-hidden="true">${selected?icon('check'):''}</span></button>`;
  });
  result.innerHTML=`<section class="jt-section" aria-label="附近小区"><div class="jt-section-title"><strong>附近小区</strong><span class="jt-muted">${placeNote}</span></div>${rows.join('')}</section>`;
  return;
 }
 const acc=Number.isFinite(photoTag.place?.accuracy)?Math.round(photoTag.place.accuracy):null;
 const messages={
  denied:['未开启定位权限','可在浏览器设置中开启，也可以在地图上手动选点或填写小区名。',true],
  failed:['暂时无法获取位置','室内 GPS 信号可能较弱，建议在地图上手动选点或直接填写名称。',true],
  weak:[`定位偏差较大${acc?`（误差约 ${acc} 米）`:''}`,'室内 GPS 常偏 50–200 米，蓝点可能落在隔壁小区，已跳过自动回填。建议在地图上手动选点。',true],
  empty:['附近暂未找到小区','位置已经记下来了，可以在地图上调整准星或手动填写名称。',true],
  unavailable:['定位服务尚未接入','可以手动填写小区名称。',false],
  loading:['正在查找附近小区','',false]
 };
 const message=messages[status];
 if(!message){result.innerHTML='';return;}
 const actions=busy
  ?'<button type="button" class="jt-text" data-action="tag-cancel">取消定位</button>'
  :(message[2]?`<div class="jt-guidance-actions"><button type="button" class="jt-guidance-btn is-primary" data-action="tag-map">在地图上手动选点</button><button type="button" class="jt-guidance-btn" data-action="tag-focus-input">手动填写名称</button></div>`:'');
 result.innerHTML=`<div class="jt-section jt-status"><div role="status"><strong>${escapeHtml(message[0])}</strong>${message[1]?'<p>'+escapeHtml(message[1])+'</p>':''}</div>${actions}</div>`;
}

function openPhotoTag(){
 photoTag.selected=-1;
 photoTag.place=state.photoPlace?{...state.photoPlace}:null;
 $('photo-tag-name').value=state.photoCommunity;
 updatePhotoTagSave();
 showPhotoTag('idle');
 $('photo-tag-sheet').showModal();
}

async function lookupPhotoTag(){
 stopPhotoTagLookup();
 const picker=window.HomeSafeLocationPicker;
 const sample=state.photos.some(photo=>photo.sample)&&!picker;
 if(!sample&&!picker){showPhotoTag('unavailable');return;}
 const controller=new AbortController();
 photoTag.controller=controller;
 photoTag.sample=sample;
 showPhotoTag('loading');
 try{
  let candidates=[];
  if(sample){
   await new Promise((resolve,reject)=>{
    const timer=setTimeout(resolve,650);
    controller.signal.addEventListener('abort',()=>{clearTimeout(timer);reject(new DOMException('已取消','AbortError'));},{once:true});
   });
   candidates=photoTagExamples;
  }else{
   const located=await picker.locate({signal:controller.signal});
   candidates=Array.isArray(located.candidates)?located.candidates:[];
   photoTag.place={lng:located.lng,lat:located.lat,address:located.address||'',city:located.city||'',district:located.district||'',accuracy:located.accuracy,quality:located.quality||null};
  }
  if(photoTag.controller!==controller||!$('photo-tag-sheet').open)return;
  if(photoTag.place?.quality==='poor'){
   photoTag.candidates=[];
   photoTag.selected=-1;
   updatePhotoTagSave();
   showPhotoTag('weak');
   return;
  }
  photoTag.candidates=candidates.filter(item=>typeof item?.name==='string'&&item.name.trim()).slice(0,3)
   .map(item=>({...item,name:item.name.trim().slice(0,60)}));
  const input=$('photo-tag-name');
  const suggestion=(photoTag.candidates[0]&&photoTag.candidates[0].name)||(photoTag.place&&photoTag.place.address)||'';
  if(!input.value.trim()&&suggestion)input.value=suggestion;
  photoTag.selected=photoTag.candidates.length?0:-1;
  updatePhotoTagSave();
  showPhotoTag(photoTag.candidates.length?'list':'empty');
 }catch(error){
  if(photoTag.controller!==controller||!$('photo-tag-sheet').open)return;
  const denied=error?.code===1||error?.code==='PERMISSION_DENIED'||error?.name==='NotAllowedError';
  showPhotoTag(denied?'denied':'failed');
 }finally{
  if(photoTag.controller===controller)stopPhotoTagLookup();
 }
}

function pickPhotoTag(index){
 const candidate=photoTag.candidates[index];
 if(!candidate)return;
 photoTag.selected=index;
 $('photo-tag-name').value=candidate.name;
 if(Number.isFinite(candidate.lng)&&Number.isFinite(candidate.lat)){
  photoTag.place={
   ...(photoTag.place||{}),
   lng:candidate.lng,
   lat:candidate.lat,
   address:candidate.address||photoTag.place?.address||''
  };
 }
 updatePhotoTagSave();
 showPhotoTag('list');
 document.querySelector(`[data-tag-index="${index}"]`)?.focus({preventScroll:true});
}

$('photo-tag-name').addEventListener('input',()=>{
 if(photoTag.selected!==-1){
  photoTag.selected=-1;
  showPhotoTag('list');
 }
 updatePhotoTagSave();
});
$('photo-tag-form').addEventListener('submit',event=>{
 event.preventDefault();
 const tagLabel=$('photo-tag-name').value.trim();
 state.photoCommunity=tagLabel;
 state.photoPlace=tagLabel&&photoTag.place?{...photoTag.place}:null;
 stopPhotoTagLookup();
 $('photo-tag-sheet').close();
 render();
 document.querySelector('[data-action="tag-open"]')?.focus({preventScroll:true});
});
$('photo-tag-sheet').addEventListener('close',()=>{
 if(!$('photo-tag-sheet').open)stopPhotoTagLookup();
});

async function readPhoto(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(new Error('读取失败'));reader.onload=()=>{const image=new Image();image.onerror=()=>reject(new Error('照片无法解码'));image.onload=()=>{try{const scale=Math.min(1,1600/Math.max(image.width,image.height));const canvas=document.createElement('canvas');canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale);const context=canvas.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);resolve({id:uid(),name:file.name,mimeType:'image/jpeg',dataUrl:canvas.toDataURL('image/jpeg',.86)});}catch(error){reject(error);}};image.src=reader.result;};reader.readAsDataURL(file);});}
async function addPhotos(files,room){if(!files.length||state.reading||state.job)return;state.confirmingPhotos=true;state.reading=true;state.photoError='';render();const errors=[];for(const file of files){if(state.photos.length>=6&&!state.photos.some(photo=>photo.sample)){errors.push('最多可选 6 张，超出的照片未添加。');break;}if(!['image/jpeg','image/png','image/webp'].includes(file.type)){errors.push(file.name+' 格式不支持，请选择 JPG、PNG 或 WebP。');continue;}if(file.size>15*1024*1024){errors.push(file.name+' 超过 15 MB，请压缩后重试。');continue;}try{const photo=await readPhoto(file);if(photoSpaces.includes(room))photo.room=room;state.photos=state.photos.filter(item=>!item.sample);state.photos.push(photo);}catch{errors.push(file.name+' 读取失败，请重新选择。');}}state.reading=false;state.photoError=[...new Set(errors)].join(' ');if(state.page==='photo')render();}
const sampleObservation={title:'沙发背后的墙脚看不清',phenomenon:'沙发遮挡了部分墙面，照片无法显示被遮挡区域的情况。',limitation:'遮挡本身无法判断墙面是否受潮，需要到现场查看。',advice:'查看沙发背后和墙脚有无水印、起皮，询问是否发生过漏水或维修。',photoIndex:0,marker:{x:.22,y:.71}};
async function analyze(demo=false,sampleRooms=null){if(state.job||state.reading)return;if(!demo&&!state.photos.length)return;if(!demo&&!window.HomeSafePhotoService){state.photoError='照片分析服务尚未接入，已选照片已保留。';if(state.page==='photo'){render();requestAnimationFrame(()=>document.querySelector('[role="alert"]')?.scrollIntoView({block:'nearest',behavior:'smooth'}));}return;}const controller=new AbortController();const job={id:uid(),demo,controller};const community=state.confirmingPhotos?state.photoCommunity:'';
 const communityPlace=state.confirmingPhotos&&state.photoPlace?{...state.photoPlace,label:community}:null;state.job=job;state.photoError='';if(state.page==='photo')render();try{let result;if(demo){await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,1600);controller.signal.addEventListener('abort',()=>{clearTimeout(timer);reject(new DOMException('已取消','AbortError'));},{once:true});});result=sampleRooms?paFullReportData({type:'photo',demo:true,title:'房屋照片分析 · 示例',summary:'照片分析示例 · '+sampleRooms.join('、'),sampleRooms}):{type:'photo',demo:true,title:'客厅照片分析 · 示例',summary:'1 处建议现场核实，1 项照片中可见的信息。',photos:[{id:'sample',name:'客厅全景 · 示例',mimeType:'image/jpeg',dataUrl:SAMPLE_IMAGE}],observations:[sampleObservation],visible:[{title:'客厅右侧有落地窗',text:'可以看到窗户与自然光。全天采光仍需结合朝向、楼层及实际看房时间判断。'}]};}else{result=await window.HomeSafePhotoService.run({photos:state.photos.map(p=>({...p})),signal:controller.signal});if(!result||!Array.isArray(result.observations))throw new Error('服务返回的报告格式不完整');result={...result,type:'photo',demo:false,photos:state.photos.map(p=>({...p}))};const roomLabels=window.HomeSafePhotoService.resolveRooms(result.photos,result.photoRooms);result.photos=result.photos.map((photo,i)=>({...photo,room:roomLabels[i]}));if(Array.isArray(result.crossRoomObservations))result.crossRoomObservations=result.crossRoomObservations.flatMap(item=>{const evidence=(Array.isArray(item?.evidence)?item.evidence:[]).filter(entry=>entry&&Number.isInteger(entry.photoIndex)&&result.photos[entry.photoIndex]);const rooms=new Set(evidence.map(entry=>result.photos[entry.photoIndex].room).filter(room=>room&&room!=='未分类'));return evidence.length>=2&&rooms.size>=2?[{...item,evidence}]:[];});}if(controller.signal.aborted||state.job!==job)return;const spaces=[...new Set(demo?(sampleRooms||['客厅']):(result.photos||[]).map(photo=>photo.room).filter(Boolean))];
const report={...result,communityLabel:community,location:communityPlace,spaceCount:spaces.length,title:(community||'未标注小区')+' · '+spaces.length+' 个空间',summary:result.summary||spaces.join('、'),id:uid(),createdAt:new Date().toISOString()};state.job=null;state.photoReport=report;if(state.page==='photo')openReport(report);else{saveReport(report);toast('报告已生成，可在记录中查看');}}catch(error){if(state.job!==job)return;state.job=null;if(error.name!=='AbortError')state.photoError=error&&error.message?'分析未完成：'+error.message:'分析未完成，照片已保留。请检查服务连接后重试。';if(state.page==='photo')render();}}
function cancelJob(){if(!state.job)return;const job=state.job;state.job=null;job.controller.abort();if(state.page==='photo')render();toast('已取消，已选照片保留');}
function districtLabel(group){
 return group.district?.trim() || '区属未注明';
}

function allCorpusGroups(){
 const communities=window.HomeSafeKnowledge?.communities;
 if(Array.isArray(communities)&&communities.length){
  return communities.map(community=>({
   key:community.id,
   name:community.name,
   city:community.city,
   district:community.district,
   address:(community.addresses||[])[0]||'',
   joint:!!community.joint,
   aliases:Array.isArray(community.aliases)?community.aliases:[],
   members:Array.isArray(community.members)?community.members:[],
   records:[],
   recordCount:community.recordCount||0,
   community
  }));
 }
 const grouped=new Map();
 for(const item of corpus){
  const key=[item.city,item.district,item.entity_name,item.address||''].join('|');
  if(!grouped.has(key))grouped.set(key,{key,name:item.entity_name,city:item.city,district:item.district,address:item.address,joint:!!item.entity_members?.length,aliases:[],members:[],records:[]});
  const entry=grouped.get(key);
  entry.records.push(item);
  for(const alias of item.entity_aliases||[]){if(alias&&!entry.aliases.includes(alias))entry.aliases.push(alias);}
  for(const member of item.entity_members||[]){if(member&&!entry.members.includes(member))entry.members.push(member);}
 }
 return [...grouped.values()];
}
function recordsForGroup(group){
 if(!group)return [];
 if(Array.isArray(group.records)&&group.records.length)return group.records;
 const ids=new Set(group.community?.recordIds||[]);
 if(!ids.size)return [];
 return corpus.filter(record=>ids.has(record.id));
}
const knowledgeRecordTotal=window.HomeSafeKnowledge?.manifest?.counts?.records;
const corpusGroups=allCorpusGroups();
const corpusGroupByKey=new Map(corpusGroups.map(g=>[g.key,g]));

// 供地图选点搜索框优先复用同一份本地模糊索引与锚点（命中直接 0 网络飞点，库外才回退高德 PlaceSearch）
window.HomeSafeLocalSearch={
 searchWithCoords(query,city){
  if(!hasShanghaiLibrary(city))return [];
  const spatial=window.HomeSafeSpatial;
  if(!spatial||typeof spatial.locateRecord!=='function')return [];
  const groups=groupMatches(query,'上海');
  const out=[];
  for(const group of groups){
   if((group._matchScore??0)<70)continue;
   let anchor=null;
   for(const rec of recordsForGroup(group)){
    if(rec?.id){anchor=spatial.locateRecord(rec.id);if(anchor)break;}
   }
   if(anchor&&Number.isFinite(anchor.lng)&&Number.isFinite(anchor.lat)){
    out.push({
     name:group.name,
     district:group.district||anchor.district||'',
     address:group.address||'',
     city:group.city||'上海市',
     lng:anchor.lng,
     lat:anchor.lat,
     score:group._matchScore??70,
     reason:group._matchReason||'contains'
    });
    if(out.length>=5)break;
   }
  }
  return out;
 }
};

function highlightCommunityName(name,query){
 const svc=window.HomeSafeFuzzySearch;
 if(svc&&typeof svc.highlight==='function')return svc.highlight(name,query);
 return escapeHtml(name);
}
function fuzzyReasonPill(reason){
 const svc=window.HomeSafeFuzzySearch;
 const label=svc&&typeof svc.reasonLabel==='function'&&reason?svc.reasonLabel(reason):'';
 return label?`<span class="loc-fuzzy-tag">${escapeHtml(label)}</span>`:'';
}

function districtFilter(){
 const source=state.searched&&state.results.length?state.results:corpusGroups;
 const counts = new Map();
 for(const group of source){
  const district = districtLabel(group);
  counts.set(district,(counts.get(district)||0)+1);
 }
 if(state.searchDistrict&&!counts.has(state.searchDistrict))counts.set(state.searchDistrict,0);
 const options = [['',source.length],...Array.from(counts).sort(([a],[b])=>a.localeCompare(b,'zh-CN'))];
 const heading=state.searched&&state.results.length?'按行政区筛选搜索结果':'先限定行政区，再查询小区（上海）';
 return `<section class="loc-filter-panel" id="district-filter-panel" aria-labelledby="district-filter-heading" ${state.districtExpanded?'':'hidden'}>
  <div class="loc-filter-head"><h3 id="district-filter-heading">${heading}</h3>${state.searchDistrict?'<button type="button" class="loc-filter-reset" data-search-district="">不限区域</button>':''}</div>
  <div class="loc-districts">${options.map(([district,count])=>{
   const selected = district===state.searchDistrict;
   return `<button type="button" data-search-district="${escapeHtml(district)}" aria-pressed="${selected}">
    <span>${escapeHtml(district||'全部区')}</span>
    <span class="loc-district-count">${count}${selected?' <span aria-hidden="true">✓</span>':''}</span>
   </button>`;
  }).join('')}</div>
 </section>`;
}

function corpusRecordById(recordId){
 return corpus.find(item=>item.id===recordId)||null;
}
function hasShanghaiLibrary(cityName){
 const normal=String(cityName||'').replace(/\s+/gu,'').replace(/市$/u,'');
 return !normal||normal==='上海';
}
function searchSpatialSection(){
 const loc=state.pickedLocation;
 const service=window.HomeSafeSpatial;
 if(!loc||!service||!Number.isFinite(loc.lng)||!Number.isFinite(loc.lat))return '';
 if(!hasShanghaiLibrary(loc.city)){
  return `<section class="loc-spatial"><div class="loc-section"><h2>周边 500 米内关联小区</h2></div><p class="loc-spatial-note">${escapeHtml(loc.city)}暂无历史资料库（目前仅收录上海历史记录）；已为你保留地图选点。</p></section>`;
 }
 const status=service.status?service.status():'ready';
 if(status==='unavailable')return '';
 if(status==='loading'){
  return '<section class="loc-spatial"><div class="loc-section"><h2>周边 500 米内关联小区</h2></div><p class="loc-spatial-note" role="status">正在匹配周边 500 米历史资料…</p></section>';
 }
 const matches=service.nearby({lng:loc.lng,lat:loc.lat,radiusM:500,limit:8,city:loc.city})||[];
 const label=escapeHtml(loc.label||loc.name||'当前选点');
 if(!matches.length){
  return `<section class="loc-spatial"><div class="loc-section"><h2>周边 500 米内关联小区 <span>0</span></h2></div><p class="loc-spatial-note">以「${label}」为中心 500 米内未匹配到历史记录。未匹配不等于没有风险。</p></section>`;
 }
 const kindText={entity:'小区本体',member:'联合项目成员点',address:'地址点位'};
 const cards=matches.map(match=>{
  const rec=corpusRecordById(match.recordId);
  const summary=rec?.issue_summary?`<small class="loc-spatial-summary">${escapeHtml(rec.issue_summary)}</small>`:'';
  const boundary=match.distanceMeters>=450?' · 接近 500 米边界':'';
  const meta=`${escapeHtml(match.district)} · 距选点 ${service.format(match.distanceMeters)}（直线）${boundary} · ${kindText[match.kind]||'关联点位'} · ${match.confidence==='verified'?'坐标已核验':'区县一致匹配'}`;
  return `<button type="button" class="loc-card loc-spatial-card" data-open-spatial="${escapeHtml(match.recordId)}">
   <span class="loc-building">${icon('pin')}</span>
   <span class="loc-label"><strong>${escapeHtml(match.communityName)}</strong><small>${meta}</small>${summary}</span>
   <span class="loc-card-side"><span>查看记录</span>${icon('arrow')}</span>
  </button>`;
 }).join('');
 return `<section class="loc-spatial">
  <div class="loc-section"><h2 aria-live="polite">周边 500 米内关联小区 <span>${matches.length}</span></h2><span class="loc-spatial-badge">位置召回</span></div>
  <p class="loc-spatial-note">以「${label}」为中心按直线距离召回：即使小区改名或别名不同，500 米内记录也会出现在这里。</p>
  <div class="loc-results">${cards}</div>
 </section>`;
}
function recordSearchHistory(term){
 const cleanTerm=String(term||'').trim();
 if(!cleanTerm)return;
 state.searchHistory=[cleanTerm,...state.searchHistory.filter(item=>item!==cleanTerm)].slice(0,6);
}
function renderDropdownRow(group,mode,q){
 if(mode==='match'){
  return `<button type="button" class="loc-dd-item" data-dd-key="${escapeHtml(group.key)}"><span class="loc-dd-icon">${icon('search')}</span><span class="loc-dd-copy"><span class="loc-dd-title"><strong>${highlightCommunityName(group.name,q)}</strong>${fuzzyReasonPill(group._matchReason)}</span><small>${escapeHtml((group.city||'上海').replace(/市$/,'')+' · '+districtLabel(group))}${group.address?' · '+escapeHtml(group.address):''} · ${group.recordCount??group.records.length} 条历史记录</small></span></button>`;
 }
 return `<button type="button" class="loc-dd-item" data-dd-key="${escapeHtml(group.key)}"><span class="loc-dd-icon">${icon('house')}</span><span class="loc-dd-copy"><strong>${escapeHtml(group.name)}</strong><small>${escapeHtml((group.city||'上海').replace(/市$/,'')+' · '+districtLabel(group))}${group.address?' · '+escapeHtml(group.address):''} · ${group.recordCount??group.records.length} 条记录</small></span></button>`;
}
function appendMoreDropdownItems(){
 if(dropdownRendered>=dropdownPool.length)return;
 const container=$('search-dropdown-items');
 if(!container)return;
 const nextEnd=Math.min(dropdownPool.length,dropdownRendered+DROPDOWN_BATCH);
 const chunk=dropdownPool.slice(dropdownRendered,nextEnd).map(group=>renderDropdownRow(group,dropdownMode,dropdownQuery)).join('');
 container.insertAdjacentHTML('beforeend',chunk);
 dropdownRendered=nextEnd;
 const more=$('search-dropdown-more');
 if(more){
  if(dropdownRendered>=dropdownPool.length)more.remove();
  else more.textContent=`向下滑动加载更多（已显示 ${dropdownRendered} / ${dropdownPool.length}）`;
 }
}
function searchDropdownMarkup(){
 const q=state.query.trim();
 const district=state.searchDistrict;
 if(!hasShanghaiLibrary(state.city)){
  dropdownPool=[];dropdownRendered=0;
  return `<div class="loc-dd-empty"><p>${escapeHtml(state.city)}暂无历史资料库（目前仅收录上海历史记录）。</p><button type="button" class="loc-dd-all" data-action="switch-shanghai-search">切换回上海查询小区</button></div>`;
 }
 if(!q){
  const historyRows=state.searchHistory.map(term=>`<button type="button" class="loc-dd-item" data-dd-query="${escapeHtml(term)}"><span class="loc-dd-icon">${icon('clock')}</span><span class="loc-dd-copy"><strong>${escapeHtml(term)}</strong></span></button>`).join('');
  const pool=(district?corpusGroups.filter(g=>districtLabel(g)===district):corpusGroups)
   .slice()
   .sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
  dropdownPool=pool;
  dropdownMode='browse';
  dropdownQuery='';
  dropdownRendered=Math.min(pool.length,DROPDOWN_BATCH);
  const suggestTitle=district?`${escapeHtml(district)}全部已收录小区（${pool.length}）`:`全部已收录小区（${pool.length}）`;
  const suggestRows=pool.slice(0,dropdownRendered).map(group=>renderDropdownRow(group,'browse','')).join('');
  const moreHint=dropdownRendered<pool.length?`<p class="loc-dd-more" id="search-dropdown-more">向下滑动加载更多（已显示 ${dropdownRendered} / ${pool.length}）</p>`:'';
  const footer=state.searchHistory.length?'<div class="loc-dd-foot"><button type="button" class="loc-dd-clear" data-action="clear-search-history">清空搜索历史记录</button></div>':'';
  return `${historyRows?`<div class="loc-dd-group"><p class="loc-dd-label">最近搜索</p>${historyRows}</div>`:''}
   ${suggestRows?`<div class="loc-dd-group"><p class="loc-dd-label">${suggestTitle}</p><div id="search-dropdown-items">${suggestRows}</div>${moreHint}</div>`:''}
   ${footer}`;
 }
 const matched=groupMatches(q,state.city,district);
 if(!matched.length){
  dropdownPool=[];dropdownRendered=0;
  const matchedAll=district?groupMatches(q,state.city,''):[];
  const diag=diagnoseSearchEmpty(q,district,matchedAll.length);
  const primaryBtn=diag.kind==='district_filtered'
   ?`<button type="button" class="loc-dd-all" data-action="search-all-districts">在其他行政区找到 ${matchedAll.length} 个结果，点此不限区域查看</button>`
   :(diag.kind==='core_term_suggestion'&&diag.suggestedQuery
    ?`<button type="button" class="loc-dd-all" data-dd-query="${escapeHtml(diag.suggestedQuery)}">改搜「${escapeHtml(diag.suggestedQuery)}」（找到 ${diag.suggestedCount} 个已收录小区）</button>`
    :(diag.kind==='other_city_in_query'
     ?'<button type="button" class="loc-dd-all" data-tab="photo">上传房源照片核查室内隐患</button>'
     :'<button type="button" class="loc-dd-all" data-action="location-status">地图选点查看周边 500 米关联记录</button>'));
  return `<div class="loc-dd-empty"><strong>${escapeHtml(diag.title)}</strong><p>${escapeHtml(diag.explanation)}</p><p class="loc-dd-scope">${escapeHtml(diag.scopeNotice)}</p>${primaryBtn}</div>`;
 }
 dropdownPool=matched;
 dropdownMode='match';
 dropdownQuery=q;
 dropdownRendered=Math.min(matched.length,DROPDOWN_BATCH);
 const rows=matched.slice(0,dropdownRendered).map(group=>renderDropdownRow(group,'match',q)).join('');
 const moreHint=dropdownRendered<matched.length?`<p class="loc-dd-more" id="search-dropdown-more">向下滑动加载更多（已显示 ${dropdownRendered} / ${matched.length}）</p>`:'';
 return `<div class="loc-dd-group"><p class="loc-dd-label">${district?`${escapeHtml(district)}匹配结果`:'匹配小区'}（${matched.length}）</p><div id="search-dropdown-items">${rows}</div>${moreHint}</div>`;
}
function updateSearchDropdown(){
 const box=$('search-dropdown');
 if(!box)return;
 if(!state.searchFocused||state.page!=='search'){
  box.hidden=true;
  return;
 }
 const html=searchDropdownMarkup();
 box.innerHTML=html;
 box.hidden=!html.trim();
}
function scheduleSearchDropdown(){
 cancelDropdownSchedule();
 const seq=++dropdownSequence;
 if(!state.query.trim()){
  updateSearchDropdown();
  return;
 }
 dropdownRaf=requestAnimationFrame(()=>{
  dropdownRaf=0;
  if(seq!==dropdownSequence)return;
  updateSearchDropdown();
 });
}
function diagnoseSearchEmpty(query,district,allDistrictCount){
 const diagnose=window.HomeSafeFuzzySearch?.diagnoseEmpty||diagnoseEmptySearch;
 return diagnose({
  query,
  city:state.city,
  totalRecords:knowledgeRecordTotal??corpus.length,
  district,
  allDistrictCount,
  countCoreMatches:core=>groupMatches(core,state.city,'').length
 });
}

function renderEmptySearchCard(query,district,allDistrictCount){
 const diag=diagnoseSearchEmpty(query,district,allDistrictCount);
 const actions=[];
 if(diag.kind==='district_filtered'){
  actions.push(`<button type="button" class="btn secondary" data-search-district="">切换为全部区查看（${allDistrictCount}）</button>`);
 }else if(diag.kind==='core_term_suggestion'&&diag.suggestedQuery){
  actions.push(`<button type="button" class="btn secondary" data-example="${escapeHtml(diag.suggestedQuery)}">改搜「${escapeHtml(diag.suggestedQuery)}」（${diag.suggestedCount} 个结果）</button>`);
 }
 if(diag.kind!=='other_city_in_query'){
  actions.push('<button type="button" class="btn secondary" data-action="location-status">定位找小区 · 查周边 500 米</button>');
 }
 actions.push('<button type="button" class="btn text" data-tab="photo">上传照片核查室内隐患</button>');
 return `<div class="empty loc-empty-card"><h3>${escapeHtml(diag.title)}</h3><p>${escapeHtml(diag.explanation)}</p><p class="loc-empty-scope">${escapeHtml(diag.scopeNotice)}</p><div class="loc-empty-actions">${actions.join('')}</div></div>`;
}

function searchResults(){
 if(state.searching){
  return '<div class="progress" role="status"><div class="row"><span class="spinner"></span>正在匹配小区名称…</div></div>';
 }
 if(!state.searched){
  const pool=state.searchDistrict?corpusGroups.filter(g=>districtLabel(g)===state.searchDistrict).slice(0,6):null;
  const chips=pool?pool.map(g=>g.name):['中远两湾城','浦江颐城尚院','荻泾花园'];
  const title=state.searchDistrict?`${escapeHtml(state.searchDistrict)}已收录小区`:'从已收录的小区开始';
  const cityBase=(state.city||'').trim().replace(/市$/u,'');
  const scopeCity=escapeHtml(cityBase?`${cityBase}市`:'当前城市');
  const scopeHint=hasShanghaiLibrary(state.city)?`<p class="loc-scope-hint">收录范围：目前仅覆盖${scopeCity} ${knowledgeRecordTotal??corpus.length} 条具名公开报道与政务记录（支持拼音、同音字、别名及周边 500 米关联检索）。</p>`:'';
  return `<div class="section-title"><h2>${title}</h2></div><div class="examples">${chips.map(name=>`<button data-example="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join('')}</div>${scopeHint}`;
 }
 const spatialBlock=searchSpatialSection();
 const filtered=state.searchDistrict?state.results.filter(group=>districtLabel(group)===state.searchDistrict):state.results;
 const shown=state.resultsExpanded?filtered:filtered.slice(0,20);
 const cards = shown.map(group=>`<button class="loc-card" data-candidate="${state.results.indexOf(group)}" data-candidate-key="${escapeHtml(group.key)}">
   <span class="loc-building">${icon('house')}</span>
   <span class="loc-label"><span class="loc-title-row"><strong>${highlightCommunityName(group.name,state.query)}</strong>${fuzzyReasonPill(group._matchReason)}</span><small>${escapeHtml(group.city.replace(/市$/,'')+' · '+districtLabel(group))}${group.address?' · '+escapeHtml(group.address):''}</small>${group.joint?'<small class="loc-joint">联合项目，请核对范围</small>':''}</span>
   <span class="loc-card-side"><span>${group.recordCount??group.records.length} 条历史记录</span>${icon('arrow')}</span>
  </button>`);
 const cityTag=escapeHtml((state.city||'上海').replace(/市$/u,'')||'上海');
 const nameEmpty=spatialBlock
  ?'<div class="empty"><h3>名称未直接匹配到历史记录</h3><p>若小区曾改名或分期命名不同，可查看下方「周边 500 米内关联小区」。</p></div>'
  :(!hasShanghaiLibrary(state.city)
   ?`<div class="empty"><h3>${cityTag}暂无历史资料库</h3><p>目前仅收录上海历史记录，可切换回上海查询小区。</p><button type="button" class="btn secondary" data-action="switch-shanghai-search">切换回上海查询</button></div>`
   :renderEmptySearchCard(state.query,state.searchDistrict,state.results.length));
 const more=!state.resultsExpanded&&filtered.length>cards.length
  ?`<button type="button" class="btn secondary" data-action="search-show-all">显示全部 ${filtered.length} 个结果</button>`
  :'';
 return `<div class="loc-section">
  <h2 aria-live="polite">小区搜索结果 <span>${cards.length}${!state.resultsExpanded&&filtered.length>cards.length?` / ${filtered.length}`:''}</span></h2>
  <button class="loc-filter-trigger" id="district-filter-toggle" data-action="toggle-district-filter" aria-expanded="${state.districtExpanded}" aria-controls="district-filter-panel">${cityTag} · ${escapeHtml(state.searchDistrict||'全部区')} <span aria-hidden="true">${state.districtExpanded?'▴':'▾'}</span></button>
 </div>${cards.length?`<div class="loc-results">${cards.join('')}</div>${more}`:nameEmpty}${spatialBlock}`;
}

function searchPage(){
 const target = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg>';
 const placeholder=state.searchDistrict?`在${state.searchDistrict}搜索小区名称或地址`:'搜索小区名称或地址';
 return `${districtFilter()}<div class="loc-search-wrap">
  <form id="search-form" class="loc-search">
   <input id="city" name="city" type="hidden" value="${escapeHtml(state.city||'上海')}">
   <div class="loc-field">${icon('search')}<input id="query" name="query" aria-label="搜索小区名称或地址" value="${escapeHtml(state.query)}" placeholder="${escapeHtml(placeholder)}" autocomplete="off" maxlength="100" required><button type="button" data-action="clear-community-search" aria-label="清空搜索">${icon('close')}</button></div>
   <button type="submit" class="btn loc-submit">搜索</button>
  </form>
  <div class="loc-dropdown" id="search-dropdown" role="listbox" aria-label="小区搜索建议" ${state.searchFocused?'':'hidden'}>${state.searchFocused?searchDropdownMarkup():''}</div>
 </div>
 <button class="loc-nearby" data-action="location-status"><span class="loc-target">${target}</span><span class="loc-label"><strong>定位找小区</strong><small>从附近的小区中选择</small></span>${icon('arrow')}</button>
 <div id="search-results-root">${searchResults()}</div>`;
}

function updateSearchResultsDom(){
 const root=$('search-results-root');
 const box=$('search-dropdown');
 if(box)box.hidden=true;
 const input=$('query');
 if(input&&input.value!==state.query)input.value=state.query;
 const cityInput=$('city');
 if(cityInput)cityInput.value=state.city||'上海';
 const panel=$('district-filter-panel');
 if(panel)panel.outerHTML=districtFilter();
 if(root){
  root.innerHTML=searchResults();
  const locText=state.searchDistrict||((state.city||'上海').replace(/市$/u,'')||'上海');
  const toggle=$('header-district-toggle');
  if(toggle){
   toggle.classList.toggle('is-active',!!state.searchDistrict);
   toggle.setAttribute('aria-expanded',String(state.districtExpanded));
   const labelSpan=toggle.querySelector('span');
   if(labelSpan)labelSpan.textContent=locText;
  }
 }else{
  render();
 }
}

function setDistrictFilter(expanded){
 state.districtExpanded=expanded;
 state.searchFocused=false;
 render();
 ($('header-district-toggle')||$('district-filter-toggle'))?.focus({preventScroll:true});
}

function groupMatches(query,city,district=''){
 if(clean(city).replace(/市$/,'')!=='上海')return [];
 const svc=window.HomeSafeFuzzySearch;
 if(svc&&typeof svc.search==='function'){
  const missingDistrict=district==='区属未注明';
  const hits=svc.search(corpusGroups,query,{city,district:missingDistrict?undefined:(district||undefined),limit:0})
   .map(hit=>({...hit.group,_matchReason:hit.reason,_matchScore:hit.score}));
  return missingDistrict?hits.filter(group=>districtLabel(group)==='区属未注明'):hits;
 }
 const q=clean(query);
 if(!q)return [];
 return corpusGroups.filter(group=>{
  if(district&&districtLabel(group)!==district)return false;
  const names=[group.name,...(group.aliases||[]),...(group.members||[]),group.address].filter(Boolean);
  return names.some(n=>clean(n).includes(q));
 }).sort((a,b)=>(clean(b.name)===q)-(clean(a.name)===q)||a.name.localeCompare(b.name,'zh-CN'));
}
async function runSearch(keepLocation=false){cancelDropdownSchedule();++dropdownSequence;++searchSequence;if(!keepLocation)state.pickedLocation=null;const query=state.query.trim(),city=state.city.trim();if(!query||!city)return;recordSearchHistory(query);state.searchFocused=false;state.searched=true;state.searching=false;state.districtExpanded=false;state.resultsExpanded=false;state.searchSession=uid();state.searchReports.clear();state.results=groupMatches(query,city);if(state.page==='search')updateSearchResultsDom();}
function openGroupByKey(key){
 const group=corpusGroupByKey.get(key)||state.results.find(g=>g.key===key);
 if(!group)return;
 const loc=state.pickedLocation?{...state.pickedLocation}:null;
 const cacheKey=loc?`${group.key}@${loc.lng.toFixed(5)},${loc.lat.toFixed(5)}`:group.key;
 let report=state.searchReports.get(cacheKey);
 if(!report){
  const groupRecords=recordsForGroup(group);
  report={id:uid(),communityId:group.key,type:'community',title:group.name+' · 历史问题',name:group.name,city:group.city,district:group.district,address:group.address,location:loc,items:structuredClone(groupRecords),createdAt:new Date().toISOString(),summary:groupRecords[0]?.issue_summary||''};
  state.searchReports.set(cacheKey,report);
 }
 openReport(report);
}
function chooseCandidate(index){const group=state.results[index];if(!group)return;openGroupByKey(group.key);}
function openSpatialRecord(recordId,originOverride=null){
 const seed=corpusRecordById(recordId);
 if(!seed){toast('未找到这条历史记录');return;}
 const records=corpus.filter(item=>item.city===seed.city&&item.district===seed.district&&item.entity_name===seed.entity_name);
 const groupRecords=records.length?records:[seed];
 const origin=originOverride||(state.pickedLocation?{...state.pickedLocation}:(state.report?.spatialOrigin||state.report?.location?{...(state.report.spatialOrigin||state.report.location)}:null));
 const report={id:uid(),type:'community',title:seed.entity_name+' · 历史问题',name:seed.entity_name,city:seed.city,district:seed.district,address:seed.address,location:null,spatialOrigin:origin,items:structuredClone(groupRecords),createdAt:new Date().toISOString(),summary:groupRecords[0].issue_summary};
 openReport(report);
}
function sourceUrl(raw){try{const url=new URL(raw);return ['https:','http:'].includes(url.protocol)?escapeHtml(url.href):'';}catch{return '';}}
const paAssets={"living":"samples/sample-02.jpg","bed":"samples/sample-03.jpg","kitchen":"samples/sample-04.jpg","bath":"samples/sample-05.jpg","balcony":"samples/sample-06.jpg","livingFull":"samples/sample-07.jpg","kitchenFull":"samples/sample-08.jpg"};
const paOverviewThumbs={"living":"samples/sample-09.jpg","bed":"samples/sample-10.jpg","kitchen":"samples/sample-11.jpg","bath":"samples/sample-12.jpg","balcony":"samples/sample-13.jpg"};
const paGlyphs={
 layers:'m2 8 10-6 10 6-10 6z M2 12l10 6 10-6 M2 16l10 6 10-6',
 alert:'M10.5 3.8 2.8 18a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.5 3.8a1.7 1.7 0 0 0-3 0Z M12 9v5m0 3v.1',
 like:'M7 21H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3m0 11V10l4-6c.8-1.2 3-.5 2.6 1.2L13 9h5.5a2.4 2.4 0 0 1 2.3 3l-1.7 7a2.5 2.5 0 0 1-2.4 2H7Z',
 cube:'m12 2 9 5v10l-9 5-9-5V7Zm-9 5 9 5 9-5m-9 5v10',
 sun:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19m12-7a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z',
 sparkle:'M12 2c1 6 3 8 10 10-7 2-9 4-10 10-2-6-4-8-10-10C8 10 10 8 12 2Z',
 shield:'M12 2c2.6 2 5.2 3 9 4v5c0 5.5-4 9-9 11-5-2-9-5.5-9-11V6c3.8-1 6.4-2 9-4Zm-4 10 3 3 5-6',
 star:'m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
 drop:'M12 2C9 7 5 10.8 5 15a7 7 0 1 0 14 0c0-4.2-4-8-7-13Zm3.5 14.5c-.4 1.4-1.6 2.4-3 2.5',
 wind:'M2 9h12c5 0 4-6 1-6-1 0-2 .5-2.5 1.5M2 13h17c4 0 4-5 1-5M2 17h12c4 0 4 5 1 5-1 0-2-.4-2.5-1.5',
 sofa:'M5 12V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v4m-13 6H4a2 2 0 0 1-2-2v-3a2 2 0 0 1 4 0v2h12v-2a2 2 0 0 1 4 0v3a2 2 0 0 1-2 2h-2M5 18v2m14-2v2M6 18h12',
 leaf:'M21 3C9 2 4 8 5 16c7 5 15-3 16-13ZM3 22c4-7 8-10 13-13',
 grid:'M3 3h7v7H3z m11 0h7v7h-7z M3 14h7v7H3z m11 0h7v7h-7z',
 boxes:'M3 4h12v7H3z M3 13h7v7H3z m9-2h9v9h-9z',
 forward:'M3 12h17m-7-7 7 7-7 7'
};
const paIcon=(name,cls='')=>paGlyphs[name]?`<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${paGlyphs[name]}"/></svg>`:icon(name,cls);
const paScore=value=>Number.isFinite(value)&&value>=0&&value<=100?value:null;

const paSampleRooms=[
 {name:'客厅',score:84,thumb:'living',asset:'livingFull',summary:'空间开阔明亮，布局合理，整体状态良好。',detail:'整体表现良好，采光充足、整洁度高，空间舒适且维护状态较好。',
  metrics:[["sun","日间采光",93],["sparkle","可见整洁度",86],["cube","布局便利度",84],["shield","可见维护状态",73]],
  features:['采光通透，日间自然光充足','空间布局规整，动线顺畅','整体干净整洁，风格简约温馨'],
  preview:['面积适中，采光良好，动线顺畅，功能齐全。','墙面局部有轻微使用痕迹，建议复核是否需要翻新。','窗边自然光充足，视野开阔，空间利用率高。'],
  risks:[['drop','潜在渗水风险','窗户周边未见明显渗水，但建议关注雨季的密封与防水情况。','现场查看窗框接缝与窗台是否有水印或起皮。'],['wind','通风待现场确认','照片无法判断通风，需现场开窗观察空气流通与室内气味。','现场打开窗户，观察是否能形成对流。']],
  highlights:[['sun','采光条件优越','大面积窗户，光线充足，空间更明亮通透。'],['sofa','使用舒适度高','面积适中，布局合理，适合家庭日常起居与会客。'],['leaf','居住氛围温馨','色调柔和、搭配简约，整体氛围舒适宜居。']]},
 {name:'卧室',score:83,asset:'bed',summary:'采光充足，空间规整，居住舒适。',metrics:[["sun","采光",89],["sparkle","整洁度",85],["shield","维护状态",75],["cube","空间舒适度",83]],features:['布局规整','光线柔和','地面整洁'],risks:[['drop','窗框待核实','可现场查看窗框密封和窗台状态。','查看窗边有没有水印。']],highlights:[['sun','自然采光','窗边采光开阔。']]},
 {name:'厨房',score:80,thumb:'kitchen',asset:'kitchenFull',summary:'功能完整，台面整洁，需关注橱柜五金使用状况。',detail:'功能完整，台面整洁，动线顺畅，但收纳空间略有不足，整体使用良好。',
  metrics:[["sparkle","整洁度",82],["layers","功能完整性",83],["shield","维护状态",75],["like","使用便利度",80]],
  features:['功能分区合理','台面整洁干净','设备状态良好','靠窗自然采光'],
  risks:[['drop','油烟排放风险','未见清晰的油烟机工作状态，建议确认排烟效果及清洁维护情况。','现场开启油烟机并确认排烟。'],['boxes','收纳空间不足','吊柜与地柜容量一般，如烹饪频率较高，可能存在收纳压力。','打开柜门，确认内部容量、五金与受潮情况。']],
  highlights:[['sun','靠窗自然采光','靠窗设计，自然采光充足；照片无法判断通风，需现场开窗确认。'],['grid','功能配置齐全','配备灶台、油烟机、洗槽及充足台面，满足日常烹饪需求。'],['leaf','动线高效顺畅','操作区、清洗区与备餐区衔接自然，使用流畅便捷。']]},
 {name:'卫生间',score:78,asset:'bath',summary:'干湿分离，整体整洁，建议复核防水及排水情况。',metrics:[["sparkle","整洁度",85],["layers","功能完整性",80],["shield","维护状态",69],["like","使用便利度",78]],features:['干湿分离','台面整洁'],risks:[['drop','排水待核实','照片无法验证防水和排水速度。','现场放水检查地漏及积水情况。']],highlights:[['grid','功能分区清楚','洗漱区与淋浴区分隔。']]},
 {name:'阳台',score:85,asset:'balcony',summary:'日间采光充足，可满足日常晾晒与收纳。',metrics:[["sun","采光",95],["sparkle","整洁度",85],["shield","维护状态",75],["cube","空间舒适度",85]],features:['视野开阔','晾晒空间充足'],risks:[['shield','护栏待核实','可现场确认护栏固定情况。','查看固定点有无明显松动或锈蚀。']],highlights:[['sun','视野开阔','阳台设有外窗，照片无法判断通风，需现场开窗确认。']]}
];
const paRoute={id:null,view:'overview',room:0,scroll:0};
const paVisitChecks=new Map();

function paRoomsForSample(report){
 return normalizeSampleRooms(paSampleRooms,report.sampleRooms);
}
function paSamplePhotos(rooms){
 return rooms.map(room=>({id:'example-room-'+room.asset,name:room.name+' · 示例',room:room.name,mimeType:'image/jpeg',dataUrl:room.cover||paAssets[room.asset],sample:true}));
}

function paModel(report){
 if(report.demo){
  const rooms=paRoomsForSample(report);
  const highlightCount=rooms.reduce((sum,room)=>sum+room.highlights.length,0);
  const riskCount=rooms.reduce((sum,room)=>sum+room.risks.length,0);
  const pendingCount=countPending(report,rooms);
  if(rooms.length===paSampleRooms.length)return {rooms,score:report.homeExample?.score??82,summary:'整体房屋日间采光充足，空间整洁有序，功能布局较为完善；照片无法判断通风，需现场开窗核实，细节处仍有少量事项建议进一步确认。',counts:[riskCount,highlightCount,pendingCount]};
  const score=rooms.length?Math.round(rooms.reduce((sum,room)=>sum+room.score,0)/rooms.length):null;
  return {rooms,score,summary:rooms.map(room=>room.name).join('、')+'的照片分析示例。',counts:[riskCount,highlightCount,pendingCount]};
 }
 const photos=Array.isArray(report.photos)?report.photos:[];
 const findings=Array.isArray(report.observations)?report.observations.filter(Boolean):[];
 const limitations=Array.isArray(report.limitations)?report.limitations.filter(Boolean):[];
 const visible=Array.isArray(report.visible)?report.visible.filter(Boolean):[];
 const rooms=new Map();
 function roomFor(name){
  if(!rooms.has(name))rooms.set(name,{name,score:paScore(report.spaceScores?.[name]),summary:'',metrics:[],features:[],risks:[],limits:[],highlights:[]});
  return rooms.get(name);
 }
 const names=photos.map(photo=>photo?.room||'未分类');
 photos.forEach((photo,i)=>{const room=roomFor(names[i]);room.photoIndex??=i;});
 findings.forEach(item=>{
  const room=roomFor(names[item.photoIndex]||'未分类');
  room.risks.push(['alert',item.title||'待现场核实',item.phenomenon||'请核对照片所示情况。',[item.advice,item.limitation].filter(Boolean).join(' ')]);
 });
 limitations.forEach(item=>{
  const room=roomFor(names[item.photoIndex]||'未分类');
  room.limits.push(['info',item.title||'照片无法判断',item.phenomenon||'画面中没有足以判断这一项的内容。',item.limitation||'需结合更多可见画面判断。']);
 });
 visible.forEach(item=>{
  const room=roomFor(names[item.photoIndex]||'未分类');
  room.features.push(item.title||'照片可见信息');
  room.highlights.push(['check',item.title||'照片可见信息',item.text||'']);
 });
 for(const room of rooms.values())room.summary=room.risks[0]?.[1]||room.limits[0]?.[1]||room.features[0]||'查看照片及该空间的分析详情。';
 return {rooms:[...rooms.values()],score:paScore(report.overallScore),summary:report.summary||'查看照片线索与各空间分析。',counts:[findings.filter(item=>item.type==='risk').length,visible.length,countPending(report)]};
}

function paVisitItems(report,rooms){
 return pendingVisitItems(report,rooms);
}

function getVisitChecks(report){
 if(!paVisitChecks.has(report.id)){
  const saved=Array.isArray(report.visitChecks)?report.visitChecks.filter(Number.isInteger):[];
  paVisitChecks.set(report.id,new Set(saved));
 }
 return paVisitChecks.get(report.id);
}

function paVisitCard(report,rooms){
 const items=paVisitItems(report,rooms);
 if(!items.length)return '';
 const checked=getVisitChecks(report);
 const rows=items.map(([label,advice],index)=>`<li><label class="pa-visit-row"><input type="checkbox" data-pa-visit="${index}" ${checked.has(index)?'checked':''}><strong>${escapeHtml(label)}</strong><span>${escapeHtml(advice)}</span></label></li>`).join('');
 return `<ul class="pa-visit-list" aria-label="现场核实重点">${rows}</ul>`;
}
$('main').addEventListener('change',event=>{
 const input=event.target;
 if(!input.matches('[data-pa-visit]')||state.page!=='report'||!state.report)return;
 const report=state.report;
 const index=Number(input.dataset.paVisit);
 const checked=getVisitChecks(report);
 if(input.checked)checked.add(index);
 else checked.delete(index);
 report.visitChecks=[...checked].sort((a,b)=>a-b);
 if(!report.demo&&state.records.some(r=>r.id===report.id)){
  state.records=state.records.map(r=>r.id===report.id?report:r);
  storage('readwrite',store=>store.put(report)).catch(()=>{});
 }
});

const paReferenceAngles={客厅:"samples/sample-14.jpg",卧室:"samples/sample-15.jpg",卫生间:"samples/sample-16.jpg",阳台:"samples/sample-17.jpg"};
const paReferenceSummaries={
 客厅:'大窗采光，窗边与墙脚待查',卧室:'布局规整，床侧通道待量',厨房:'台面连贯，水槽下方待查',卫生间:'淋浴有隔断，排水待试',阳台:'视野开阔，护栏固定点待查'
};
const paReferenceWholeCopy=[
 '从日间照片看，客厅和卧室都能接收到自然光，厨房转角台面连贯，卫生间用玻璃隔断分开淋浴区和洗手台。阳台视野开阔，靠外侧的地面和玻璃护栏可见。',
 '看房时，可以先查看客厅的窗边与被沙发挡住的墙脚，再量一量卧室床侧的净宽。厨房水槽下柜、卫生间排水和阳台护栏固定点，适合结合近景逐一核实。'
];
const paReferenceLivingCopy='照片中，左侧大窗让窗边和起居区显得明亮。电视柜与沙发相对，茶几居中，家具之间留有通行空间。沙发遮住了部分墙脚，照片只能看清外露的墙面。';

function paHeader(){
 const detail=paRoute.view==='room';
 return `<div class="pa-headline"><button type="button" class="icon-button page-back" data-action="pa-back" aria-label="${detail?'返回整屋报告':'返回上一页'}">${icon('back')}</button><h1>${detail?'空间详情':'看房报告'}</h1></div>`;
}

function paGalleryPhotos(report,rooms){
 if(report.homeExample)return [{src:report.homeExample.image,room:rooms[0]?.name||'空间',caption:'示例照片'}];
 if(!report.demo)return (report.photos||[]).filter(photo=>photo?.dataUrl).map(photo=>({src:photo.dataUrl,room:photo.room||'未分类',caption:photo.name||'空间照片'}));
 return rooms.flatMap(room=>{
  const main=paAssets[room.asset];
  const alternate=paReferenceAngles[room.name];
  return [
   {src:main,room:room.name,caption:'整体视角'},
   {src:alternate||main,room:room.name,caption:alternate?(room.name==='阳台'?'护栏近景':'另一视角'):'局部视角',crop:!alternate}
  ];
 });
}

function paGallery(photos,detail){
 if(!photos.length)return '<p class="pa-no-items">暂无空间照片</p>';
 const key=detail?'roomPhoto':'overviewPhoto';
 const index=Math.min(paRoute[key]||0,photos.length-1);
 const active=photos[index],e=escapeHtml;
 const image=(photo,thumb=false)=>`<img ${photo.crop?'class="pa-crop"':''} src="${e(photo.src)}" alt="${thumb?'':e(photo.room+' · '+photo.caption)}" draggable="false">`;
 const slides=photos.map((photo,i)=>`<button class="pa-gallery-slide" type="button" data-action="pa-photo" data-caption="${e(photo.caption)}" tabindex="${i===index?0:-1}" aria-label="放大${e(photo.room)}照片，第 ${i+1} 张">${image(photo)}<span class="pa-gallery-badge pa-gallery-room">${icon('camera')}${e(photo.room)}</span><span class="pa-gallery-badge pa-gallery-counter">${i+1} / ${photos.length}</span></button>`).join('');
 const thumbnails=photos.map((photo,i)=>`<button class="pa-thumb" type="button" data-action="pa-thumb" data-photo-index="${i}" aria-pressed="${i===index}" aria-label="${e(photo.room)}，第 ${i+1} 个视角">${image(photo,true)}</button>`).join('');
 return `<div class="pa-gallery">
  <div class="pa-gallery-main" role="group" aria-label="照片相册" data-photo-key="${key}" data-active="${index}">${slides}</div>
  <div class="pa-gallery-foot"><div class="pa-gallery-thumbs" role="group" aria-label="照片视角">${thumbnails}</div>${detail?`<div class="pa-gallery-side"><strong>${e(active.caption)}</strong><span>轻点缩略图或滑动大图</span></div>`:''}</div>
  ${detail?'':`<p class="pa-gallery-caption">${e(active.caption)}</p>`}
 </div>`;
}

function paUpdateGallery(track,index){
 const gallery=track.closest('.pa-gallery');
 const strip=gallery.querySelector('.pa-gallery-thumbs');
 const active=track.children[index];
 if(!active)return;
 paRoute[track.dataset.photoKey]=index;
 track.dataset.active=index;
 Array.from(track.children).forEach((slide,i)=>{slide.tabIndex=i===index?0:-1;});
 Array.from(strip.children).forEach((button,i)=>{button.setAttribute('aria-pressed',String(i===index));});
 const caption=gallery.querySelector('.pa-gallery-caption,.pa-gallery-side strong');
 caption.textContent=active.dataset.caption;
 const rect=strip.children[index].getBoundingClientRect(),visible=strip.getBoundingClientRect();
 if(rect.right>visible.right)strip.scrollLeft+=rect.right-visible.right;
 if(rect.left<visible.left)strip.scrollLeft-=visible.left-rect.left;
}

function paRestoreGallery(){
 paGalleryResize.disconnect();
 const track=document.querySelector('.pa-gallery-main');
 if(!track)return;
 const index=Number(track.dataset.active);
 track.dataset.width=track.clientWidth;
 track.scrollLeft=track.children[index].offsetLeft;
 paUpdateGallery(track,index);
 paGalleryResize.observe(track);
}

const paGalleryResize=new ResizeObserver(entries=>{
 for(const {target:track} of entries){
  if(!track.clientWidth||Number(track.dataset.width)===track.clientWidth)continue;
  const index=Number(track.dataset.active);
  track.dataset.width=track.clientWidth;
  track.scrollLeft=track.children[index].offsetLeft;
  paUpdateGallery(track,index);
 }
});

function paSelectPhoto(index,focus){
 const track=document.querySelector('.pa-gallery-main');
 const slide=track?.children[index];
 if(!slide)return;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 track.scrollTo({left:slide.offsetLeft,behavior:reduced?'instant':'smooth'});
 if(focus==='main')slide.focus({preventScroll:true});
 else if(focus==='thumb')track.closest('.pa-gallery').querySelectorAll('.pa-thumb')[index].focus({preventScroll:true});
}

$('main').addEventListener('scroll',event=>{
 const target=event.target;
 if(target?.matches?.('#search-dropdown')){
  if(dropdownRendered<dropdownPool.length&&target.scrollTop+target.clientHeight>=target.scrollHeight-120){
   appendMoreDropdownItems();
  }
  return;
 }
 const track=target;
 if(!track?.matches?.('.pa-gallery-main')||!track.clientWidth||Number(track.dataset.width)!==track.clientWidth)return;
 const index=Math.min(track.children.length-1,Math.max(0,Math.round(track.scrollLeft/track.clientWidth)));
 if(index!==Number(track.dataset.active))paUpdateGallery(track,index);
 },{capture:true,passive:true});
$('main').addEventListener('keydown',event=>{
 const gallery=event.target.closest('.pa-gallery');
 if(!gallery||!['ArrowLeft','ArrowRight'].includes(event.key))return;
 const track=gallery.querySelector('.pa-gallery-main');
 const thumb=event.target.closest('.pa-thumb');
 const slide=event.target.closest('.pa-gallery-slide');
 const index=thumb?Number(thumb.dataset.photoIndex):slide?Array.from(track.children).indexOf(slide):Number(track.dataset.active);
 event.preventDefault();
 paSelectPhoto(index+(event.key==='ArrowRight'?1:-1),thumb?'thumb':'main');
});

function paBar(score,extra=''){
 return `<span class="pa-bar ${extra}" role="meter" aria-valuenow="${score}" aria-valuemin="0" aria-valuemax="100" aria-label="评分"><span style="--score:${score}%"></span></span>`;
}

function paFindings(advantages,risks,checklist='',limitations=[]){
 const e=escapeHtml;
 function row(item,kind,extras=''){
  if(!item)return '';
  const verification=kind==='verification';
  const label=verification?'待核实':kind==='limitation'?'照片限制':'优势';
  const text=`<strong>${e(item[0])}</strong>${item[1]?`<p>${e(item[1])}</p>`:''}`;
  return `<div class="pa-finding${verification?' is-risk':''}"><span class="pa-finding-tag">${paIcon(verification?'alert':kind==='limitation'?'info':'check')}${label}</span><div class="pa-finding-content">${extras?`<details><summary>${text}</summary>${extras}</details>`:text}</div></div>`;
 }
 return advantages.length||risks.length||limitations.length?`<section class="pa-report-section"><h2 class="pa-section-title">优势与风险</h2><div class="pa-findings">${advantages.map(item=>row(item,'advantage')).join('')}${risks.map((item,index)=>row(item,'verification',index===0?checklist:'')).join('')}${limitations.map(item=>row(item,'limitation')).join('')}</div></section>`:'';
}

/**
 * 周边 500 米内关联小区（FR-2.3 的双模态里的「位置通道」）。
 *
 * 名称对不上、但位置落在 500 米内的历史记录也会出现在这里——这是小区改名、
 * 分期不同名时唯一能被召回的通路。所有距离都是直线距离，不是步行距离。
 */
function spatialSection(report,wrapped=false){
 const service=window.HomeSafeSpatial;
 if(!service)return '';
 const isCommunityReport=report?.type==='community';
 const sectionTitle=isCommunityReport?'周边 500 米内其他关联小区':'周边 500 米内关联小区';
 const wrap=html=>wrapped?`<div class="pa-wrap">${html}</div>`:html;
 const status=service.status?service.status():'ready';
 let location=report&&(report.spatialOrigin||report.location);
 // 小区报告自动使用自身锚点展示「周边 500 米内其他关联小区」，无需先去地图选点
 if((!location||!Number.isFinite(location.lng)||!Number.isFinite(location.lat))&&isCommunityReport){
  if(status==='loading'){
   return wrap(`<section class="pa-report-section pa-spatial"><h2 class="pa-section-title">${sectionTitle}</h2><p class="pa-spatial-note" role="status">正在匹配本地历史资料库…</p></section>`);
  }
  if(status==='ready'&&typeof service.locateRecord==='function'&&Array.isArray(report.items)){
   for(const item of report.items){
    const anchor=item?.id?service.locateRecord(item.id):null;
    if(anchor&&Number.isFinite(anchor.lng)&&Number.isFinite(anchor.lat)){
     location={lng:anchor.lng,lat:anchor.lat,city:report.city||anchor.city||'上海',district:report.district||anchor.district||'',label:report.name||anchor.communityName};
     break;
    }
   }
  }
 }
 if(!location||!Number.isFinite(location.lng)||!Number.isFinite(location.lat))return '';
 if(!hasShanghaiLibrary(location.city)){
  return wrap(`<section class="pa-report-section pa-spatial"><h2 class="pa-section-title">${sectionTitle}</h2><p class="pa-spatial-note">${escapeHtml(location.city)}暂无历史资料库（目前仅收录上海历史记录）；已为你保留当前选点位置。</p></section>`);
 }
 if(status==='unavailable')return '';
 if(status==='loading'){
  return wrap(`<section class="pa-report-section pa-spatial"><h2 class="pa-section-title">${sectionTitle}</h2><p class="pa-spatial-note" role="status">正在匹配本地历史资料库…</p></section>`);
 }
 const excludeIds=isCommunityReport&&Array.isArray(report.items)?new Set(report.items.map(item=>item.id)):null;
 const rawMatches=service.nearby({lng:location.lng,lat:location.lat,radiusM:500,limit:isCommunityReport?8:5,city:location.city})||[];
 const matches=excludeIds?rawMatches.filter(match=>!excludeIds.has(match.recordId)).slice(0,5):rawMatches;
 const label=escapeHtml(location.label||location.name||report.communityLabel||'当前选点');
 const coarseWarn=location.quality==='poor'&&Number.isFinite(location.accuracy)&&location.accuracy>300
  ?`（当前定位误差约 ${Math.round(location.accuracy)} 米，结果仅供参考，建议在地图上重新选点）`:'';
 if(!matches.length){
  return wrap(`<section class="pa-report-section pa-spatial"><h2 class="pa-section-title">${sectionTitle}</h2><p class="pa-spatial-note">以「${label}」为中心 500 米内没有匹配到${isCommunityReport?'其他':''}历史记录${coarseWarn}。未匹配不等于没有风险。</p></section>`);
 }
 const kindText={entity:'小区本体',member:'联合项目成员点',address:'地址点位'};
 const rows=matches.map(match=>{
  const rec=corpusRecordById(match.recordId);
  const summary=rec?.issue_summary?`<span class="pa-spatial-summary">${escapeHtml(rec.issue_summary)}</span>`:'';
  const boundary=match.distanceMeters>=450?' · 接近 500 米边界':'';
  const meta=`${escapeHtml(match.district)} · 距选点 ${service.format(match.distanceMeters)}（直线）${boundary} · ${kindText[match.kind]||'关联点位'} · ${match.confidence==='verified'?'坐标已核验':'区县一致匹配'}`;
  if(rec){
   return `<li><button type="button" class="pa-spatial-item" data-open-spatial="${escapeHtml(match.recordId)}"><span class="pa-spatial-copy"><strong>${escapeHtml(match.communityName)}</strong><span class="pa-spatial-meta">${meta}</span>${summary}</span><span class="pa-spatial-arrow" aria-hidden="true">${icon('arrow')}</span></button></li>`;
  }
  return `<li><div class="pa-spatial-static"><strong>${escapeHtml(match.communityName)}</strong><span class="pa-spatial-meta">${meta}</span></div></li>`;
 }).join('');
 return wrap(`<section class="pa-report-section pa-spatial">
  <h2 class="pa-section-title">${sectionTitle} <span class="pa-hint">${matches.length} 条</span></h2>
  <p class="pa-spatial-note">以「${label}」为中心按直线距离召回：名称对不上、但位置在 500 米内的记录也会出现在这里${coarseWarn}。</p>
  <ul class="pa-spatial-list">${rows}</ul>
  <p class="pa-spatial-note">历史资料不代表当前状态；直线距离不是步行距离。</p>
 </section>`);
}

function photoLocationCard(report){
 const location=report.location;
 const label=report.communityLabel||(location&&location.label)||'';
 if(!label&&!location)return '';
 const hasPin=!!(location&&Number.isFinite(location.lng)&&Number.isFinite(location.lat));
 const head=`<div class="pa-location-head"><span class="pa-location-icon">${icon('pin')}</span><div><small>小区标签</small><strong>${escapeHtml(label||'未命名标签')}</strong></div></div>`;
 const note=`<p class="pa-location-note">${hasPin?'已记录位置，点这里在地图上回看':'只打了标签，没有记录位置'}</p>`;
 if(!hasPin)return `<section class="pa-location-card">${head}${note}</section>`;
 return `<button type="button" class="pa-location-card pa-location-clickable" data-action="show-location" aria-label="在地图上查看小区标签${escapeHtml(label||'')}">${head}${note}<span class="pa-location-arrow">${icon('arrow')}</span></button>`;
}

function paCrossRoom(report){
 const items=Array.isArray(report.crossRoomObservations)?report.crossRoomObservations.filter(Boolean):[];
 const photos=Array.isArray(report.photos)?report.photos:[];
 const e=escapeHtml;
 const rows=items.map(item=>{
  const evidence=(Array.isArray(item.evidence)?item.evidence:[]).filter(entry=>entry&&Number.isInteger(entry.photoIndex)&&photos[entry.photoIndex]?.dataUrl);
  if(evidence.length<2)return '';
  const cards=evidence.map(entry=>{
   const photo=photos[entry.photoIndex],room=photo.room||'未分类',name=photo.name||'空间照片';
   return `<button type="button" class="pa-cross-photo" data-action="pa-photo" aria-label="放大${e(room)}照片，查看跨房间对照依据"><img src="${e(photo.dataUrl)}" alt="${e(room+' · '+name)}" draggable="false"><span class="pa-cross-label">${e(room)}</span><small>${e(entry.phenomenon)}</small></button>`;
  }).join('');
  return `<article class="pa-cross-item"><div class="pa-cross-photos">${cards}</div><p class="pa-cross-verify"><span>${icon('check')}现场对照</span>${e(item.verification||'')}</p></article>`;
 }).filter(Boolean);
 if(!rows.length)return '';
 return `<section class="pa-report-section pa-cross"><div class="pa-title-row"><h2 class="pa-section-title">跨房间对照</h2><span class="pa-hint">仅作对照，不计入待核实</span></div><div class="pa-cross-list">${rows.join('')}</div></section>`;
}

function paOverview(report,model){
 const e=escapeHtml,rooms=model.rooms,photos=paGalleryPhotos(report,rooms);
 const fullExample=report.demo&&rooms.length===paSampleRooms.length;
 const evaluation=fullExample?paReferenceWholeCopy:[model.summary];
 const firstAdvantage=rooms.find(room=>room.highlights.length)?.highlights[0];
 const firstRisk=rooms.find(room=>room.risks.length)?.risks[0];
 const firstLimit=rooms.find(room=>room.limits.length)?.limits[0];
 const findings=paFindings(
  fullExample?[['主要活动区日间光线较好','客厅窗边及起居区较亮，卧室靠窗位置也有自然光。']]:firstAdvantage?[firstAdvantage.slice(1)]:[],
  fullExample?[['优先核实遮挡处与用水部位','看窗边和墙脚有无水印，查看水槽下柜并试放水检查地漏。']]:firstRisk?[[firstRisk[1],firstRisk[3]||firstRisk[2]]]:[],
  paVisitCard(report,rooms),
  firstLimit?[[firstLimit[1],firstLimit[2]]]:[]
 );
 const rows=rooms.map((room,index)=>{
  const src=report.homeExample?.image||(room.asset?paAssets[room.asset]:report.photos?.[room.photoIndex]?.dataUrl);
  return `<button type="button" class="pa-room-row" data-action="pa-detail" data-room-index="${index}" aria-label="查看${e(room.name)}分析详情">${src?`<img src="${e(src)}" alt="">`:`<span class="pa-row-placeholder">${icon('house')}</span>`}<span><strong>${e(room.name)}</strong><small>${e((report.demo&&paReferenceSummaries[room.name])||room.summary)}</small></span>${icon('arrow')}</button>`;
 }).join('');
 const section=paRoute.section||'visible';
 const stored=state.records.find(r=>r.id===report.id)||report;
 const tabs=`<div class="report-tabs" role="group" aria-label="报告内容">${[['visible','照片观察'],['history','历史线索'],['check','看房清单']].map(([key,title])=>`<button data-action="pa-section" data-section="${key}" aria-pressed="${section===key}">${title}</button>`).join('')}</div>`;
 const historyBlock=`${spatialSection(report,true)}<section class="empty-card"><h3>${report.communityLabel?e(report.communityLabel):'尚未关联小区资料'}</h3><p>照片报告不代替历史资料检索。${report.communityLabel?'可继续查询关联小区。':'添加小区名称后可另行查询。'}</p><button class="btn" data-action="report-query">查询小区</button></section>`;
 const content=section==='visible'?`${synthesisCard(report)}${findings}${paCrossRoom(report)}<section class="pa-report-section pa-spaces"><div class="pa-title-row"><h2 class="pa-section-title">查看空间</h2></div>${rows?`<div class="pa-rooms-list">${rows}</div>`:'<p class="pa-no-items">暂无可分组的空间资料。</p>'}</section>`:section==='check'?`<section class="pa-report-section"><h2 class="pa-section-title">看房清单</h2>${paVisitCard(report,rooms)||'<p class="pa-no-items">暂无具体核实建议，请结合现场情况补充。</p>'}</section>`:historyBlock;
 return `<div class="unified-report"><section class="report-cover ${photos.length===1?'single-photo':''}">${paGallery(photos,false)}<span class="photo-label">${report.demo?'Sample Report':'Photo Report'}</span><button class="circle report-favorite ${stored.favorite?'saved':''}" data-favorite="${e(report.id)}" aria-label="${stored.favorite?'取消收藏':'收藏报告'}">${icon('heart')}</button></section><div class="report-title-line"><span lang="en">PHOTO REPORT</span><span>${report.demo?'预设示例':'照片观察'}</span></div><h2 class="report-name">${e(report.title||'照片分析报告')}</h2><p class="report-meta">${rooms.length} 个空间 · ${photos.length} 个照片视角</p>${photoLocationCard(report)}<div class="report-summary"><span>${icon('eye')}</span><div><strong>照片观察与待核实事项</strong><p>${report.demo?'示例资料，不代表真实房源。':'依据可见细节整理，现场情况仍需核实。'}</p></div></div>${tabs}<div class="report-content">${content}</div><div class="report-actions"><button class="btn" data-action="download">${icon('download')} 导出报告</button><button class="btn secondary" data-action="print">打印</button></div><p class="footer-note">${report.demo?'预设示例 · 非真实照片分析。<br>':''}照片不能证明空气质量、产权或合同真实性。</p></div>`;
}

function paRoomDetail(report,room,rooms){
 const e=escapeHtml;
 const photos=paGalleryPhotos(report,rooms).filter(photo=>photo.room===room.name);
 const living=report.demo&&!report.homeExample&&room.name==='客厅';
 const metrics=room.metrics.map(([,label,value,max])=>[label,max===10&&Number.isFinite(Number(value))?Math.round(Number(value)*10):value]);
 const rows=metrics.map(([label,value])=>`<div class="pa-metric"><span>${e(label)}</span>${Number.isFinite(value)?paBar(value)+`<b>${value}</b>`:`<b class="pa-qualitative">${e(value)}</b>`}</div>`).join('');
 const findings=paFindings(
  living?[['窗边自然光充足','大窗与浅色墙面让起居区显得明亮，白天看房时可留意远离窗户的位置。']]:room.highlights.map(item=>item.slice(1)),
  living?[['窗边与沙发后墙脚','到现场查看窗框接缝和窗台有无水印，再看沙发后墙脚有无起皮或返潮痕迹。']]:room.risks.map(([,title,description,advice])=>[title,[description,advice].filter(Boolean).join(' ')]),
  '',
  room.limits.map(([,title,description,limitation])=>[title,[description,limitation].filter(Boolean).join(' ')])
 );
 const description=living?paReferenceLivingCopy:room.detail||room.risks[0]?.[2]||room.limits[0]?.[2]||room.summary;
 return `<div class="pa-wrap">
  <nav class="pa-room-tabs" aria-label="切换空间">${rooms.map((item,index)=>`<button type="button" data-action="pa-room-tab" data-room-index="${index}" aria-pressed="${item===room}">${e(item.name)}</button>`).join('')}</nav>
  ${paGallery(photos,true)}
  <div class="pa-room-heading"><h2 class="pa-display-title">${e(room.name)}</h2><div class="pa-room-score"><span>空间评分</span><b>${report.demo?'示例':room.score??'—'}</b>${report.demo||room.score==null?'':'<span>/ 100</span>'}</div></div>
  <section class="pa-room-description"><h3>空间整体说明</h3><p class="pa-text">${e(description)}</p></section>
  ${!report.demo&&rows?`<section class="pa-report-section"><div class="pa-title-row"><h2 class="pa-section-title">分项评分</h2><span class="pa-hint">满分 100</span></div><div class="pa-metrics">${rows}</div></section>`:''}
  ${findings}
 </div>`;
}

function paPage(report){
 const model=paModel(report);
 return paRoute.view==='room'&&model.rooms[paRoute.room]?paRoomDetail(report,model.rooms[paRoute.room],model.rooms):paOverview(report,model);
}

function paFullReportData(report){
 if(!report.demo)return report;
 const rooms=paRoomsForSample(report).map(room=>({...room,cover:report.homeExample?.image}));
 return {...report,
  photos:paSamplePhotos(rooms),
  observations:rooms.flatMap((room,photoIndex)=>room.risks.map(([,title,phenomenon,advice])=>({title:room.name+' · '+title,phenomenon,advice,photoIndex}))),
  visible:rooms.flatMap(room=>room.highlights.map(([,title,text])=>({title:room.name+' · '+title,text})))
 };
}

function paAction(target){
 const report=state.report;
 if(state.page!=='report'||report?.type!=='photo')return;
 const action=target.dataset.action;
 if(action==='pa-back'||action==='pa-other'){
  if(paRoute.view==='overview'){back();return;}
  paRoute.other=action==='pa-other';
  history.back();
  return;
 }
 if(action==='pa-thumb'){
  paSelectPhoto(Number(target.dataset.photoIndex),'thumb');
  return;
 }
 if(action==='pa-room-tab'){
  const room=Number(target.dataset.roomIndex);
  if(paRoute.view!=='room'||room===paRoute.room||!paModel(report).rooms[room])return;
  paRoute.room=room;
  paRoute.roomPhoto=0;
  history.replaceState({photoReport:report.id,view:'room',room},'');
  render();
  document.querySelector('.pa-room-tabs [aria-pressed="true"]')?.focus({preventScroll:true});
  return;
 }
 if(action==='pa-photo'){
  const image=target.querySelector('img');
  if(image)openViewer(image.src,image.alt);
  return;
 }
 paRoute.scroll=window.scrollY;
 paRoute.trigger=target.getAttribute('aria-label');
 if(action==='pa-detail'){paRoute.room=Number(target.dataset.roomIndex);paRoute.roomPhoto=0;}
 paRoute.view=action==='pa-detail'?'room':'full';
 history.pushState({photoReport:report.id,view:paRoute.view,room:paRoute.room},'');
 render();window.scrollTo(0,0);focusPage();
}

window.addEventListener('popstate',event=>{
 if(state.page!=='report'||state.report?.type!=='photo'||state.report.id!==paRoute.id)return;
 const route=event.state?.photoReport===paRoute.id?event.state:null;
 if(!route&&paRoute.view==='overview')return;
 paRoute.view=route?.view||'overview';
 if(route)paRoute.room=route.room;
 render();
 if(route){window.scrollTo(0,0);focusPage();return;}
 window.scrollTo(0,paRoute.scroll);
 const trigger=[...document.querySelectorAll('[data-action="pa-detail"]')].find(button=>button.getAttribute('aria-label')===paRoute.trigger);
 if(paRoute.other)document.querySelector('.pa-spaces')?.scrollIntoView({block:'start'});
 (trigger||document.querySelector('.pa-room-row'))?.focus({preventScroll:true});
 paRoute.other=false;
});

function synthesisHistoryRecord(item){
 return {
  title:item.entity_name||item.title||'',
  issue_summary:item.issue_summary||item.overview||'',
  record_date:item.record_date||item.published_at||'',
  tags:Array.isArray(item.tags)?item.tags:[],
  source_name:item.source_name||'',
  source_url:item.source_url||''
 };
}
function synthesisForReport(report){
 if(!report)return null;
 if(report.synthesis)return report.synthesis;
 const photoObservations=(report.observations||[]).filter(item=>item&&item.advice).map(item=>({title:item.title,phenomenon:item.phenomenon,advice:item.advice}));
 const photoLimitations=(report.limitations||[]).map(item=>({title:item.title,phenomenon:item.phenomenon,limitation:item.limitation}));
 let historyRecords=[];
 if(report.type==='community'){
  historyRecords=(report.items||[]).map(synthesisHistoryRecord);
 }else if(report.communityLabel){
  historyRecords=corpus
   .filter(record=>record.entity_name===report.communityLabel||(record.entity_aliases||[]).includes(report.communityLabel))
   .slice(0,3)
   .map(synthesisHistoryRecord);
 }
 const synthesis=synthesize({
  photoObservations,
  photoLimitations,
  history:{communityName:report.communityLabel||report.name||'',records:historyRecords},
  listingText:report.listingText||''
 });
 report.synthesis=synthesis;
 return synthesis;
}
function synthesisCard(report){
 const result=synthesisForReport(report);
 if(!result)return '';
 const labels={high:'优先核实',medium:'建议核实',low:'了解'};
 const priorities=result.priorities.map(item=>`<li class="synthesis-priority synthesis-${item.severity}"><span class="synthesis-badge">${labels[item.severity]}</span><strong>${escapeHtml(item.title)}</strong>${item.reason?`<p>${escapeHtml(item.reason)}</p>`:''}<p class="synthesis-action">${escapeHtml(item.action)}</p></li>`).join('');
 const questions=result.questions.length?`<div class="synthesis-block"><h3>要问中介/房东</h3><ul>${result.questions.map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`:'';
 const missing=result.missingEvidence.length?`<div class="synthesis-block"><h3>还缺什么</h3><ul>${result.missingEvidence.map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`:'';
 if(!priorities&&!questions&&!missing)return '';
 return `<section class="pa-report-section synthesis-card"><div class="pa-title-row"><h2 class="pa-section-title">综合研判</h2><span class="pa-hint">规则版 · 历史/周边只作线索</span></div><p class="synthesis-summary">${escapeHtml(result.summary)}</p>${priorities?`<ol class="synthesis-list">${priorities}</ol>`:''}${questions}${missing}</section>`;
}
function reportPage(report){
 return report.type==='community'?communityReport(report):paRoute.view==='full'?photoReport(paFullReportData(report)):paPage(report);
}

function riskTier(score){
 if(score===null)return 'unscored';
 if(score<30)return 'low';
 return score<=60?'mid':'high';
}

function photoSaveMarkup(report){
 if(state.saveStates.get(report.id)==='saved')return `<span class="pr-saved">${icon('check')} 已保存</span>`;
 return saveMarkup(report);
}

function scorePanel(report,photoCount,issueCount){
 const score=homeRecordScore(report);
 const tier=riskTier(score);
 const label={low:'低风险',mid:'中风险',high:'高风险',unscored:'暂无评分'}[tier];
 const number=score===null?'—':String(score);
 const ranges=[['low','低于 30'],['mid','30–60'],['high','高于 60']];
 const arc='M 22 108 A 90 90 0 0 1 202 108';
 return `<section class="pr-score pr-${tier}" aria-label="${score===null?'风险指数暂无评分':'风险指数 '+number+' 分，'+label}">
  <div class="pr-score-heading"><h2>风险指数</h2><span>${label}</span></div>
  <div class="pr-gauge"><svg viewBox="0 0 224 122" aria-hidden="true"><path class="pr-track" d="${arc}" pathLength="100"/>${score>0?`<path class="pr-fill" d="${arc}" pathLength="100" stroke-dasharray="${score} 100"/>`:''}</svg><div class="pr-number${number.length>6?' pr-long-score':''}">${number}<small>/ 100</small></div></div>
  <div class="pr-legend" aria-label="风险指数分档">${ranges.map(([key,text])=>`<span${key===tier?' class="pr-legend-active"':''}><i></i>${text}</span>`).join('')}</div>
  <div class="pr-score-meta"><span>已分析 ${photoCount} 张照片</span><span>${issueCount} 项待核实</span></div>
 </section>`;
}

function reportPhotoButton(photo,index,marker,issueNumber){
 if(!photo?.dataUrl)return '';
 const name=photo.room||photo.name||('照片 '+(index+1));
 const validMarker=marker&&Number.isFinite(marker.x)&&Number.isFinite(marker.y)&&marker.x>=0&&marker.x<=1&&marker.y>=0&&marker.y<=1;
 return `<button class="pr-photo" data-report-photo="${index}" aria-label="放大${escapeHtml(name)}">
  <span class="pr-thumb"><img src="${escapeHtml(photo.dataUrl)}" alt="${escapeHtml(name)}">${validMarker?`<span class="pr-marker" style="left:${marker.x*100}%;top:${marker.y*100}%">${issueNumber}</span>`:''}</span>
  <span class="pr-photo-copy"><strong>${issueNumber?'对应照片':'照片 '+(index+1)}</strong><small>${escapeHtml(name)} · 点击放大</small></span>${icon('expand')}
 </button>`;
}

function photoIssue(report,observation,index,photos){
 const photoIndex=Number.isInteger(observation.photoIndex)?observation.photoIndex:-1;
 const exampleAdvice=report.demo&&observation.advice===sampleObservation.advice;
 const advice=exampleAdvice?'<ol><li>查看沙发背后和墙脚有没有水印、起皮。</li><li>询问这里是否漏过水或做过维修。</li></ol>':`<p>${escapeHtml(observation.advice||'结合现场情况进一步核实。')}</p>`;
 return `<article class="pr-issue" id="issue-${index}">
  <div class="pr-issue-heading"><span class="pr-numbered">${index+1}</span><h3>${escapeHtml(observation.title||'待核实事项')}</h3></div>
  <p class="pr-phenomenon">${escapeHtml(observation.phenomenon)}</p>
  ${reportPhotoButton(photos[photoIndex],photoIndex,observation.marker,index+1)}
  <div class="pr-checklist"><h4>到现场怎么查</h4>${advice}</div>
  <details class="pr-detail"><summary>判断局限 ${communityChevron}</summary><p>${escapeHtml(observation.limitation||'需结合现场情况进一步核实。')}</p></details>
 </article>`;
}

function photoLimitation(report,observation,photos){
 const photoIndex=Number.isInteger(observation.photoIndex)?observation.photoIndex:-1;
 return `<article class="pr-issue pr-limitation">
  <div class="pr-issue-heading"><h3>${escapeHtml(observation.title||'照片无法判断')}</h3></div>
  <p class="pr-phenomenon">${escapeHtml(observation.phenomenon)}</p>
  ${reportPhotoButton(photos[photoIndex],photoIndex,null,0)}
  <details class="pr-detail"><summary>判断局限 ${communityChevron}</summary><p>${escapeHtml(observation.limitation||'画面信息不足，不能据此作出判断。')}</p></details>
 </article>`;
}

function photoReport(report){
 const observations=verificationObservations(report).filter(item=>typeof item?.advice==='string'&&item.advice.trim().length>0);
 const pendingCount=countPending(report);
 const limitations=Array.isArray(report.limitations)?report.limitations.filter(Boolean):[];
 const photos=Array.isArray(report.photos)?report.photos:[];
 const visible=Array.isArray(report.visible)?report.visible:[];
 const related=new Set([...observations,...limitations].map(observation=>observation.photoIndex));
 const otherPhotos=photos.flatMap((photo,index)=>related.has(index)||!photo?.dataUrl?[]:[reportPhotoButton(photo,index)]);
 return `
  <div class="pr-title"><div>${report.demo?'<span class="pr-kicker">示例报告</span>':''}<h1>${escapeHtml(report.demo?(report.sampleRooms?'房屋照片分析':'客厅照片分析'):report.title||'照片分析报告')}</h1></div><div id="save-state" aria-live="polite">${photoSaveMarkup(report)}</div></div>
  ${scorePanel(report,photos.length,pendingCount)}
  ${photoLocationCard(report)}
  ${spatialSection(report)}
  ${!report.demo&&report.summary?`<p class="pr-phenomenon">${escapeHtml(report.summary)}</p>`:''}
  <div class="pr-section-title"><h2>现场核实清单</h2><span>${pendingCount} 项</span></div>
  ${observations.length?observations.map((observation,index)=>photoIssue(report,observation,index,photos)).join(''):'<p class="pr-empty">本次照片未识别到明确待核实项。</p>'}
  ${limitations.length?`<div class="pr-section-title"><h2>照片限制</h2><span>${limitations.length} 项</span></div>${limitations.map(observation=>photoLimitation(report,observation,photos)).join('')}`:''}
  ${otherPhotos.length?`<details class="pr-other"><summary><span>其他分析照片 <small>${otherPhotos.length} 张</small></span>${communityChevron}</summary><div class="pr-gallery">${otherPhotos.join('')}</div></details>`:''}
  ${visible.length?`<details class="pr-other"><summary><span>照片中可见 <small>${visible.length} 项</small></span>${communityChevron}</summary>${visible.map(item=>`<div><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.text)}</p></div>`).join('')}</details>`:''}
  <button class="btn secondary pr-followup" data-action="continue-search">${icon('search')} 继续查小区历史问题</button>
  <details class="pr-more"><summary>更多操作 ${communityChevron}</summary><div><button class="btn secondary" data-action="download">导出 JSON</button><button class="btn secondary" data-action="print">打印 / PDF</button></div></details>`;
}

const communityChevron = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

function communitySaveMarkup(report){
 if(state.saveStates.get(report.id)==='saved')return `<span class="cr-saved">${icon('check')} 已保存</span>`;
 return saveMarkup(report);
}

function elevatorScope(record){
 // The reviewed SH043 excerpt distinguishes the building case from the community tally.
 const verifiedProgress = '截至2024-08-12公开资料，报道记载241号楼两部电梯一部已更换、一部更换中；全小区188部启动更换，其中142部完成、46部施工。';
 if(record.id!=='SH043'||record.record_date!=='2024-08-12'||record.handling_progress!==verifiedProgress)return '';
 return `<div class="cr-scope">
  <h3>电梯更换进展</h3>
  <p class="cr-asof">截至 ${escapeHtml(record.record_date)} 的公开报道</p>
  <div class="cr-scope-row">
   <div class="cr-scope-name"><span class="cr-scope-icon">${icon('house')}</span><strong>241 号楼</strong><span>报道涉及 2 部电梯</span></div>
   <div class="cr-scope-metrics"><span><b>1 部</b> 已更换</span><span><b>1 部</b> 更换中</span></div>
  </div>
  <div class="cr-scope-row">
   <div class="cr-scope-name"><span class="cr-scope-icon">${icon('record')}</span><strong>全小区</strong><span>188 部已启动更换</span></div>
   <div class="cr-scope-metrics"><span><b>142 部</b> 已完成</span><span><b>46 部</b> 施工中</span></div>
  </div>
  <p class="cr-asof cr-asof-note">现场现状未核验。</p>
 </div>`;
}

function communityDetails(record){
 const fields = [
  ['涉及主体',record.entity_name],
  ['涉及范围',record.affected_scope],
  ['当事人或代表反映',record.reported_claims?.join('\n')||'本条未单列当事人主张。'],
  ['发布材料记载或回应',record.official_findings?.join('\n')||record.evidence_nature||'资料未说明'],
  ['当时处理进展',record.handling_progress],
  ['状态原文',record.status_label],
  ['记录时点说明',record.record_date_note],
  ['资料适用范围',record.limitations],
  ['原文标题',record.source_title],
  ['来源定位',record.source_locator],
  ['资料性质',[record.source_type,record.evidence_nature].filter(Boolean).join(' · ')],
  ['记录编号',record.id],
 ];
 return `<details class="cr-disclosure"><summary><span>${icon('record')} 事件详情</span>${communityChevron}</summary><dl class="cr-field-list">${fields.filter(([,value])=>value).map(([label,value])=>`<dt>${label}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl></details>`;
}

function communityIssue(record){
 const e=escapeHtml;
 const progress=elevatorScope(record);
 const title=progress?'电梯老化与更换进展':record.tags?.filter(tag=>tag!=='历史问题').slice(0,3).join('、')||'历史问题记录';
 const date=record.record_date||record.published_at;
 const dateLabel=record.record_date?'记录时间':'发布日期';
 const quotes=record.quotes||[];
 const link=sourceUrl(record.source_url);
 const provenance=[['资料来源',record.source_name],['资料收集日期',record.collected_at]];
 if(record.record_date&&record.published_at&&record.record_date!==record.published_at)provenance.push(['发布日期',record.published_at]);
 return `<article class="cr-card">
  <div class="cr-meta-line"><span class="cr-record-date">${date?dateLabel+' '+e(date):'记录时间未明示'}</span>${record.status_label?`<span class="cr-status${progress?'':' cr-status-neutral'}">${e(progress?'部分完成':record.status_label)}</span>`:''}</div>
  <h2>${e(title)}</h2>
  <p class="cr-lead">${e(record.issue_summary)}</p>
  ${progress||(record.affected_scope?`<div class="cr-scope"><h3>涉及范围</h3><p class="cr-scope-text">${e(record.affected_scope)}</p></div>`:'')}
  ${communityDetails(record)}
  ${quotes.length?`<section class="cr-evidence" aria-label="原文证据"><div class="cr-section-title"><h3><span class="cr-quote-mark" aria-hidden="true">“</span>原文证据</h3><span>共 ${quotes.length} 段</span></div>${quotes.map(quote=>`<blockquote>${e(quote)}</blockquote>`).join('')}</section>`:''}
  <section class="cr-provenance" aria-label="资料记录"><h3>资料记录</h3><dl>${provenance.map(([label,value])=>`<div><dt>${label}</dt><dd>${e(value||'未注明')}</dd></div>`).join('')}</dl></section>
  ${link?`<a class="btn cr-source" href="${link}" target="_blank" rel="noopener noreferrer">打开来源原文 ${icon('arrow')}</a>`:'<p class="cr-source-missing">来源链接暂缺，可按资料名称继续查找。</p>'}
 </article>`;
}

function communityReport(report){
 const illustration = `<svg class="cr-skyline" viewBox="0 0 176 120" aria-hidden="true">
        <defs><linearGradient id="cr-building" x2="0" y2="1"><stop stop-color="#D6E9F3"/><stop offset="1" stop-color="#F3F8FB"/></linearGradient></defs>
        <g fill="url(#cr-building)" stroke="#9BBBCB" stroke-width="1.1" stroke-linejoin="round">
         <path d="M18 114V78l28-10 17 8v38z"/><path d="M47 114V54l33-12 19 8v64z"/><path d="M83 114V29l37-14 21 9v90z"/><path d="M128 114V52l28-10 17 8v64z"/>
        </g>
        <g fill="none" stroke="#ADC9D7" stroke-width="1" stroke-linecap="round">
         <path d="M46 68v46m34-72v72m40-99v99m36-72v72M18 114h155"/>
         <path d="m25 87 14-5m-14 14 14-5m-14 14 14-5m16-32 17-6m-17 16 17-6m-17 16 17-6m-17 16 17-6m20-54 20-7m-20 18 20-7m-20 18 20-7m-20 18 20-7m-20 18 20-7m-20 18 20-7m22-35 14-5m-14 15 14-5m-14 15 14-5m-14 15 14-5"/>
        </g>
       </svg>`;
 return `<section class="cr-hero">${illustration}<div class="cr-hero-copy">
  <span class="cr-kicker">公开资料 · 历史记录</span>
  <h1>${escapeHtml(report.name)}</h1>
  <p>${escapeHtml([report.city,report.district,report.address].filter(Boolean).join(' · '))}</p>
  <div class="cr-hero-meta"><span>${report.items.length} 条历史问题记录</span><span class="cr-save-state" id="save-state" aria-live="polite">${communitySaveMarkup(report)}</span></div>
  <button type="button" class="btn secondary cr-map" data-action="show-community-location">${icon('pin')}在地图上查看小区</button>
 </div></section>
 ${spatialSection(report)}
 ${synthesisCard(report)}
 ${report.items.map(communityIssue).join('')}
 <details class="cr-more"><summary>更多操作 ${communityChevron}</summary><div><button class="btn secondary" data-action="download">导出 JSON</button><button class="btn secondary" data-action="print">打印 / PDF</button></div></details>`;
}

const assistantPrompts=[['看房检查清单','看房时要注意些什么？'],['照片与甲醛','照片能看出甲醛吗？'],['核实装修时间','怎么核实装修时间？']];
function assistantAnswer(text){
 if(/甲醛|空气|味道|气味/.test(text))return '照片无法检测甲醛，也不能证明空气质量。现场气味同样不能替代检测。可以询问装修时间与通风情况，必要时委托有资质的机构检测。';
 if(/装修/.test(text))return '可以向出租人索取装修时间、材料清单等资料，并在现场查看柜体、墙角与厨卫。照片只能提供外观线索，无法确认材料或装修时间。';
 if(/潮湿|渗水|漏水|霉|水渍/.test(text))return '照片只能看到外露的墙面与角落，不能判断渗水来源。可以查看天花板、墙脚、窗框以及厨卫有无水印、起皮或霉斑，并询问是否发生过漏水或维修。';
 if(/注意|看房|要看|核实|检查/.test(text))return '看房时建议重点核实：\n① 墙角、窗边、厨卫有无水渍或霉斑\n② 不同时段的采光、通风与噪声\n③ 最近装修时间及可提供的材料信息\n④ 出租人身份、产权与合同条款';
 return '当前是预设问答，还不能理解并回答这个问题。你可以试试上方的示例问题。';
}
function askAssistant(text){
 const question=String(text||'').trim();
 if(!question)return;
 state.chat.push({role:'user',text:question});
 state.chat.push({role:'bot',text:assistantAnswer(question)});
 render();
 focusPage();
 requestAnimationFrame(()=>window.scrollTo(0,document.body.scrollHeight));
}
function assistantPage(){
 const messages=state.chat.map(message=>`<div class="message ${message.role}">${message.role==='bot'?'<span class="message-label">小查 · 预设回答</span>':''}${escapeHtml(message.text).replace(/\n/g,'<br>')}</div>`).join('');
 return `<div class="assistant-mark">${icon('spark')}</div>
 <div class="page-intro"><h1 lang="en">Ask <em>Xiaocha.</em></h1><p>询问照片细节、看房要点和核实方法。</p></div>
 <p class="demo-notice">示例模式 · 当前为预设问答，未连接 AI 服务</p>
 <section class="assistant-suggestions"><h2 lang="en">Try Asking</h2><div class="suggestions">${assistantPrompts.map(([label,text])=>`<button type="button" data-prompt="${escapeHtml(text)}" aria-label="${escapeHtml(text)}"><span>${escapeHtml(label)}</span><span class="question-action">${icon('plus')}</span></button>`).join('')}</div></section>
 <div class="chat-log" id="chat-log">${messages}</div>
 <form class="chat-compose" id="chat-form"><input class="input" id="chat-input" type="text" placeholder="输入你的看房问题" aria-label="输入看房问题" autocomplete="off" maxlength="200" required><button type="submit" aria-label="发送">${icon('arrow')}</button></form>
`;
}

function makeHomeExample(example){return {id:example.id,createdAt:example.date+'T12:00:00+08:00',type:'photo',demo:true,title:example.title,sampleRooms:example.rooms,homeExample:example};}
async function toggleFavorite(id){const report=state.records.find(r=>r.id===id)||(state.report?.id===id?state.report:null)||homeExamples.filter(e=>e.id===id).map(makeHomeExample)[0];if(!report)return;const next={...report,favorite:!report.favorite};try{await storage('readwrite',store=>store.put(next));state.records=state.records.filter(r=>r.id!==id).concat(next);if(state.report?.id===id)state.report=next;state.saveStates.set(id,'saved');const y=window.scrollY;render();window.scrollTo(0,y);toast(next.favorite?'已加入收藏':'已取消收藏');}catch{toast('收藏未保存，请检查浏览器存储后重试');}}
function renderVisitCard(r,isPreset){
 const image=r.homeExample?.image||r.photos?.[0]?.dataUrl;
 return `<article class="visit-card"><div class="visit-photo">${image?`<img src="${escapeHtml(image)}" alt="${escapeHtml(r.title)}">`:`<span class="visit-placeholder">${icon('house')}</span>`}<span class="photo-label">${r.demo?'Sample Report':r.type==='photo'?'Photo Report':'Community Record'}</span><button class="circle ${r.favorite?'saved':''}" data-favorite="${escapeHtml(r.id)}" aria-label="${r.favorite?'取消收藏':'收藏'}${escapeHtml(r.title)}">${icon('heart')}</button></div><div class="visit-bottom"><button class="visit-info" ${isPreset?`data-home-example="${escapeHtml(r.id)}"`:`data-open-record="${escapeHtml(r.id)}"`}><strong>${escapeHtml(r.title)}</strong><small>${r.demo?'预设示例':formatTime(r.createdAt)}</small></button>${!isPreset?`<button class="icon-button record-delete" data-delete="${escapeHtml(r.id)}" aria-label="删除${escapeHtml(r.title)}">${icon('trash')}</button>`:icon('arrow')}</div></article>`;
}
function recordsPage(){
 const {realRecords,examples}=partitionRecordsWithExamples(state.records,homeExamples.map(makeHomeExample));
 const allCombined=[...realRecords,...examples];
 const realItems=filterRecords(realRecords,state.filter==='favorites',state.recordType).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 const exampleItems=filterRecords(examples,state.filter==='favorites',state.recordType).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 const hasAny=realItems.length>0||exampleItems.length>0;
 const sections=[
  realItems.length?`<div class="visit-list" aria-label="真实看房记录">${realItems.map(r=>renderVisitCard(r,false)).join('')}</div>`:'',
  exampleItems.length?`${realItems.length?'<div class="section-title"><h2>预设示例</h2></div>':''}<div class="visit-list" aria-label="预设示例">${exampleItems.map(r=>renderVisitCard(r,true)).join('')}</div>`:''
 ].filter(Boolean).join('');
 return `<div class="page-intro"><h1 lang="en">My <em>Visits.</em></h1><p>保存房源照片与观察记录，方便下次查看。</p></div><div class="filters" role="group" aria-label="记录筛选">${[['all','全部记录'],['favorites','我的收藏']].map(([v,t])=>`<button aria-pressed="${state.filter===v}" data-filter="${v}">${t}<small>${v==='all'?allCombined.length:allCombined.filter(r=>r.favorite).length}</small></button>`).join('')}</div><div class="record-types">${[['all','全部类型'],['photo','照片分析'],['community','小区查询']].map(([v,t])=>`<button data-record-type="${v}" class="${state.recordType===v?'selected':''}">${t}</button>`).join('')}</div>
 ${state.recordsLoading?'<div class="progress" role="status">正在读取记录…</div>':state.recordError?`<div class="error" role="alert">${state.recordError}<button data-action="reload-records">重试</button></div>`:hasAny?sections:`<div class="empty"><h2>${state.filter==='favorites'?'暂无符合条件的收藏':'暂无这类记录'}</h2><p>${state.filter==='favorites'?'在报告或记录卡片上点爱心，加入收藏。':'分析照片或查询小区后，报告会保存在本机。'}</p><button class="btn" data-filter="all">查看全部记录</button></div>`}<p class="footer-note">${realRecords.length?'真实记录与收藏仅保存在本机浏览器 · 预设示例不对应真实房源':'预设示例 · 不对应真实房源，收藏仅保存在本机浏览器'}</p>`;
}
async function deleteRecord(id){const report=state.records.find(r=>r.id===id);if(!report||state.deleting?.has(id))return;state.deleting??=new Set();state.deleting.add(id);try{await storage('readwrite',store=>store.delete(id));state.records=state.records.filter(r=>r.id!==id);state.saveStates.delete(id);if(state.page==='records')render();const restore=async()=>{try{await storage('readwrite',store=>store.put(report));state.records=state.records.filter(r=>r.id!==id);state.records.push(report);state.saveStates.set(id,'saved');if(state.page==='records')render();toast('报告已恢复');}catch{toast('恢复失败，请检查存储后重试',restore,'重试恢复');}};toast('已删除「'+report.title+'」',restore);}catch{toast('删除失败，报告已保留，请重试');}finally{state.deleting.delete(id);}}
function openViewer(src,title){zoom=1;$('viewer-image').src=src;$('viewer-image').alt=title;$('viewer-title').textContent=title;updateZoom();$('viewer').showModal();}
function updateZoom(){$('viewer-image').style.width=zoom*100+'%';$('zoom-label').textContent=Math.round(zoom*100)+'%';$('zoom-out').disabled=zoom<=1;$('zoom-in').disabled=zoom>=3;}
$('zoom-in').onclick=()=>{zoom=Math.min(3,zoom+.5);updateZoom();};$('zoom-out').onclick=()=>{zoom=Math.max(1,zoom-.5);updateZoom();};
function download(){const report=state.report;if(!report)return;const copy=structuredClone(report.type==='photo'?paFullReportData(report):report);if(report.type==='photo'){const checked=getVisitChecks(report);const items=paVisitItems(report,paModel(report).rooms);copy.visitChecks=[...checked].sort((a,b)=>a-b);if(items.length)copy.visitChecklist=items.map(([label,advice],index)=>({label,advice,checked:checked.has(index)}));}copy.exportedAt=new Date().toISOString();const blob=new Blob([JSON.stringify(copy,null,2)],{type:'application/json;charset=utf-8'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='房小查-'+report.title.replace(/[\\/:*?"<>|]/g,'-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('已导出 JSON 报告，可用于留存');}
document.addEventListener('click',async event=>{
 if(state.searchFocused&&!event.target.closest('.loc-search-wrap')){
  state.searchFocused=false;
  updateSearchDropdown();
 }
 const target=event.target.closest('button,a');
 if(!target||target.disabled)return;
 if(target.dataset.action==='search-show-all'){state.resultsExpanded=true;updateSearchResultsDom();return;}
 if(target.dataset.action==='pa-section'){paRoute.section=target.dataset.section;const y=window.scrollY;render();window.scrollTo(0,y);return;}
 if(target.dataset.recordType){state.recordType=target.dataset.recordType;render();return;}
 if(target.dataset.favorite){await toggleFavorite(target.dataset.favorite);return;}
 if(target.dataset.action?.startsWith('pa-')){paAction(target);return;}
 if(target.hasAttribute('data-close')){target.closest('dialog').close();return;}
 if(target.dataset.tab){if(target.dataset.tab==='photo')openUpload();else navigate(target.dataset.tab);return;}
 if(target.dataset.prompt){askAssistant(target.dataset.prompt);return;}
 if(target.dataset.remove){if(state.job){toast('请先取消分析再调整照片');return;}state.photos=state.photos.filter(p=>p.id!==target.dataset.remove);render();return;}
 if(target.dataset.view){const photo=state.photos.find(p=>p.id===target.dataset.view);if(photo)openViewer(photo.dataUrl,photo.name);return;}
 if(target.dataset.reportPhoto!==undefined){const p=state.report&&paFullReportData(state.report).photos?.[Number(target.dataset.reportPhoto)];if(p)openViewer(p.dataUrl,p.name);return;}
 if(target.dataset.issue){const item=$(target.dataset.issue);if(item){item.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'center'});item.classList.add('highlight');setTimeout(()=>item.classList.remove('highlight'),1800);}return;}
 if(target.dataset.ddKey!==undefined){cancelDropdownSchedule();++dropdownSequence;const picked=corpusGroupByKey.get(target.dataset.ddKey);if(picked){recordSearchHistory(picked.name);state.query=picked.name;state.city='上海';state.pickedLocation=null;state.searchFocused=false;openGroupByKey(picked.key);}return;}
 if(target.dataset.ddQuery!==undefined){state.query=target.dataset.ddQuery;state.city='上海';state.searchFocused=false;await runSearch();return;}
 if(target.dataset.example){state.query=target.dataset.example;state.city='上海';await runSearch();return;}
 if(target.dataset.searchDistrict!==undefined){
 state.searchDistrict=target.dataset.searchDistrict;
 state.city='上海';
 setDistrictFilter(false);
 return;
}if(target.dataset.candidateKey!==undefined){openGroupByKey(target.dataset.candidateKey);return;}if(target.dataset.candidate!==undefined){chooseCandidate(Number(target.dataset.candidate));return;}if(target.dataset.openSpatial){openSpatialRecord(target.dataset.openSpatial);return;}if(target.dataset.homeExample){openHomeExample(target.dataset.homeExample);return;}if(target.dataset.openRecord){const report=state.records.find(r=>r.id===target.dataset.openRecord);if(report){state.saveStates.set(report.id,'saved');openReport(report);}return;}if(target.dataset.delete){await deleteRecord(target.dataset.delete);return;}if(target.dataset.filter){state.filter=target.dataset.filter;render();return;}switch(target.dataset.action){
case 'home-notices':$('home-notices').showModal();break;
case 'about':$('help').showModal();break;
case 'open-sample-room':
case 'retry-sample-room':
 await startSampleRoom();break;
case 'cancel-sample-room':
 cancelSampleRoom();sampleRoom.message='已取消演示。';render();focusPage();break;
case 'close-sample-room':
 cancelSampleRoom();sampleRoom.result=null;navigate('home');
 document.querySelector('.sample-link')?.focus({preventScroll:true});break;
 case 'show-location':{
  const report=state.report;
  const location=report&&report.location;
  const picker=window.HomeSafeLocationPicker;
  if(!location||!Number.isFinite(location.lng)||!Number.isFinite(location.lat)){toast('这个标签没有记录位置');break;}
  if(!picker||!picker.openViewer){toast('地图尚未准备好，请稍后再试');break;}
  picker.openViewer({label:location.label||report.communityLabel||'小区标签',address:location.address,lng:location.lng,lat:location.lat});
  break;
 }
 case 'show-community-location':{
  const report=state.report;
  const picker=window.HomeSafeLocationPicker;
  if(!report||!picker){toast('地图尚未准备好，请稍后再试');break;}
  const address=[report.district,report.address].filter(Boolean).join(' ');
  const loc=report.location;
  if(loc&&Number.isFinite(loc.lng)&&Number.isFinite(loc.lat)&&picker.openViewer){
   picker.openViewer({label:loc.label||report.name||'小区位置',address:loc.address||address,lng:loc.lng,lat:loc.lat})
    .catch(err=>toast(err?.message||'地图打开失败，请检查高德 Key 与网络'));
   break;
  }
  // 优先复用本地坐标库（0 额外高德地理编码请求、秒开且绝不同名串区）
  const spatial=window.HomeSafeSpatial;
  if(spatial&&typeof spatial.locateRecord==='function'&&picker.openViewer&&Array.isArray(report.items)){
   if(spatial.status?.()==='loading'&&typeof spatial.ready==='function')await spatial.ready();
   let anchor=null;
   for(const item of report.items){
    if(item?.id){anchor=spatial.locateRecord(item.id);if(anchor)break;}
   }
   if(anchor&&Number.isFinite(anchor.lng)&&Number.isFinite(anchor.lat)){
    picker.openViewer({label:report.name||anchor.communityName||'小区位置',address,lng:anchor.lng,lat:anchor.lat})
     .catch(err=>toast(err?.message||'地图打开失败，请检查高德 Key 与网络'));
    break;
   }
  }
  if(!picker.openViewerByName){toast('地图尚未准备好，请稍后再试');break;}
  toast('正在定位小区位置…');
  picker.openViewerByName(report.name,address,report.city)
   .then(ok=>{if(!ok)toast('没有找到这个小区的坐标，可以先搜索小区名称');})
   .catch(err=>toast(err?.message||'地图打开失败，请检查高德 Key、安全密钥与网络'));
  break;
 }
case 'tag-open':openPhotoTag();break;
case 'tag-locate':if(photoTag.allowed)lookupPhotoTag();else $('photo-tag-permission').showModal();break;
case 'tag-allow':photoTag.allowed=true;$('photo-tag-permission').close();lookupPhotoTag();break;
case 'tag-deny':$('photo-tag-permission').close();showPhotoTag('denied');break;
case 'tag-cancel':stopPhotoTagLookup();showPhotoTag('idle');document.querySelector('[data-action="tag-locate"]').focus({preventScroll:true});break;
case 'tag-pick':pickPhotoTag(Number(target.dataset.tagIndex));break;
case 'toggle-district-filter':
 setDistrictFilter(!state.districtExpanded);break;
case 'location-status':
  openMapPicker();break;
 case 'tag-map':
  openTagMapPicker();break;
 case 'tag-focus-input':
  $('photo-tag-name')?.focus({preventScroll:true});break;
case 'clear-search-history':
 state.searchHistory=[];
 updateSearchDropdown();break;
case 'search-all-districts':
 state.searchDistrict='';
 state.city='上海';
 state.searchFocused=false;
 await runSearch();break;
case 'switch-shanghai-search':
 cancelDropdownSchedule();++dropdownSequence;
 state.city='上海';
 state.pickedLocation=null;
 state.searchDistrict='';
 if(state.query.trim()){
  state.searchFocused=false;
  await runSearch();
 }else{
  state.searched=false;
  state.results=[];
  state.searchFocused=true;
  render();$('query')?.focus();updateSearchDropdown();
 }
 break;
case 'clear-community-search':
 cancelDropdownSchedule();++dropdownSequence;++searchSequence;
 Object.assign(state,{city:'上海',query:'',pickedLocation:null,results:[],resultsExpanded:false,searched:false,searching:false,districtExpanded:false,searchFocused:true});
 render();$('query')?.focus();updateSearchDropdown();break;
case 'sample-upload':state.photos=paSamplePhotos(normalizeSampleRooms(paSampleRooms,['客厅','厨房']));render();break;
case 'report-query':{const name=state.report?.communityLabel;state.query=name||'';navigate('search');if(name)await runSearch();break;}
case 'open-photo-confirm':
 openUpload();window.scrollTo(0,0);focusPage();break;
case 'close-photo-confirm':
 navigate('home');document.querySelector('.photo-feature .round-dark')?.focus({preventScroll:true});break;
case 'album':
 state.uploadRoom=target.dataset.room||'';
 document.querySelectorAll('.confirm-tags [data-room]').forEach(button=>{
  button.setAttribute('aria-pressed',String(button.dataset.room===state.uploadRoom));
 });
 $('album').dataset.room=state.uploadRoom;
 $('album').click();break;case 'camera':$('camera').dataset.room=state.uploadRoom;$('camera').click();break;case 'help':$('help').showModal();break;case 'back':if(state.report?.type==='photo'&&paRoute.view==='full')history.back();else back();break;case 'analyze':if(state.photos.some(photo=>photo.sample)){await analyze(true,state.photos.map(photo=>photo.room));break;}if(window.HomeSafePhotoService&&state.photos.length){$('service-label').textContent=window.HomeSafePhotoService.label||'DeepSeek（deepseek-flash）';$('consent').showModal();}else await analyze(false);break;case 'confirm-analyze':$('consent').close();await analyze(false);break;case 'demo':await analyze(true);break;case 'cancel':cancelJob();break;case 'clear-photo-error':state.photoError='';render();break;case 'continue-search':navigate('search');break;case 'reload-records':await loadRecords();break;case 'save':if(state.report)await saveReport(state.report);break;case 'download':download();break;case 'print':window.print();break;}});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&state.page==='search'&&state.searchFocused){event.preventDefault();state.searchFocused=false;updateSearchDropdown();return;}
 if(event.key==='Escape'&&state.page==='search'&&state.districtExpanded){event.preventDefault();setDistrictFilter(false);}
});
document.addEventListener('focusin',event=>{
 if(event.target&&event.target.id==='query'&&state.page==='search'){
  if(state.districtExpanded){
   state.districtExpanded=false;
   const panel=$('district-filter-panel');
   if(panel)panel.hidden=true;
   $('header-district-toggle')?.setAttribute('aria-expanded','false');
   $('district-filter-toggle')?.setAttribute('aria-expanded','false');
  }
  state.searchFocused=true;
  updateSearchDropdown();
 }
});
document.addEventListener('compositionstart',event=>{
 if(event.target?.id==='query')isComposing=true;
});
document.addEventListener('compositionend',event=>{
 if(event.target?.id==='query'){
  isComposing=false;
  state.query=event.target.value;
  state.city=$('city')?.value||state.city||'上海';
  if(state.page==='search'){state.searchFocused=true;scheduleSearchDropdown();}
 }
});
document.addEventListener('input',event=>{
 if(event.target.id==='query'){
  state.query=event.target.value;
  state.city=$('city')?.value||state.city||'上海';
  if(state.page==='search'&&!isComposing){state.searchFocused=true;scheduleSearchDropdown();}
 }
 if(event.target.id==='city')state.city=event.target.value;
});
document.addEventListener('submit',event=>{
 if(event.target.id==='search-form'){
  event.preventDefault();
  state.city=$('city').value;
  state.query=$('query').value;
  runSearch();
 }else if(event.target.id==='chat-form'){
  event.preventDefault();
  const input=$('chat-input');
  const value=input?input.value:'';
  if(input)input.value='';
  askAssistant(value);
 }
});
for(const id of ['album','camera']){
 $(id).addEventListener('change',event=>{
  const input=event.target;
  const files=[...input.files];
  const room=input.dataset.room;
  input.value='';
  delete input.dataset.room;
  addPhotos(files,room);
 });
}
window.addEventListener('beforeunload',event=>{if(state.job||state.reading||sampleRoom.controller){event.preventDefault();event.returnValue='';}});
let printDetails=[];
window.addEventListener('beforeprint',()=>{printDetails=[...document.querySelectorAll('.cr-card details,.pr-detail,.pr-other')].filter(d=>!d.open);printDetails.forEach(d=>d.open=true);});
window.addEventListener('afterprint',()=>{printDetails.forEach(d=>d.open=false);printDetails=[];});
// 空间索引是异步加载的：就绪后如果正停在报告页或选点搜索结果页，补渲染一次，让「正在匹配…」变成结果。
if(window.HomeSafeSpatial&&typeof window.HomeSafeSpatial.onChange==='function'){
 window.HomeSafeSpatial.onChange(()=>{
  if((state.page==='report'&&state.report)||(state.page==='search'&&state.pickedLocation))render();
 });
}
render();loadRecords();
