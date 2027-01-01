'use strict';
// A version notification is metadata only. URLs are built locally from a version,
// never taken from workspace data, a message body or a URL supplied by a webview.
const fs=require('node:fs');
const path=require('node:path');
const {gzipSync}=require('node:zlib');
const {createHash}=require('node:crypto');
const SITE='https://cecilwwww-cmd.github.io/shuangti/';
const PROJECT='cecilwwww-cmd/shuangti';
const API='https://api.github.com/repos/'+PROJECT+'/releases?per_page=20';
const RELEASES='https://github.com/'+PROJECT+'/releases';
const RUNTIME='v24.15.0';
const LIMIT=24*1024*1024;
const INTERVAL=6*60*60*1000;
const RETRY=15*60*1000;
const DAY=24*60*60*1000;
const digest=value=>createHash('sha256').update(value).digest('hex');
const problem=code=>{throw Object.assign(new Error(code),{code});};
function valid(v) {
  return typeof v==='string' && /^(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})(?:-(?:beta|rc)\.(?:0|[1-9]\d{0,7}))?$/.test(v);
}
function compare(a,b) {
  const part=value=>{
    if(!valid(value))problem('ST_VERSION');
    const [main,label]=value.split('-'), [name,n]=label?.split('.')||[];
    return [...main.split('.').map(Number),!name?3:name==='rc'?2:1,Number(n||0)];
  };
  const x=part(a),y=part(b);
  return x.reduce((result,item,i)=>result||item-y[i],0);
}
function safePatch(version,sha256,bytes) {
  if(!valid(version)||!Number.isSafeInteger(bytes)||bytes<1||bytes>LIMIT||typeof sha256!=='string'||!/^[a-f\d]{64}$/.test(sha256))return null;
  return {version,sha256,bytes};
}
const filename=v=>'shuangti-teacher-update-v'+v+'.stupdate';
const cleanItems=rows=>Array.isArray(rows)?rows.filter(r=>['新增','调整','修复'].includes(r?.type)&&typeof r.text==='string'&&r.text.trim()).slice(0,6).map(r=>({type:r.type,text:r.text.trim().slice(0,145)})):[];
function fromSite(raw) {
  if(raw?.format!==1||!valid(raw.version)||raw.history?.[0]?.version!==raw.version)problem('ST_FEED');
  return {version:raw.version,items:cleanItems(raw.history[0].items),patch:safePatch(raw.version,raw.teacher?.sha256,raw.teacher?.bytes)};
}
function fromGithub(list) {
  if(!Array.isArray(list))problem('ST_FEED');
  const latest=list.filter(r=>r?.draft===false&&typeof r.tag_name==='string'&&r.tag_name[0]==='v'&&valid(r.tag_name.slice(1)))
    .sort((a,b)=>compare(b.tag_name.slice(1),a.tag_name.slice(1)))[0];
  if(!latest)problem('ST_FEED');
  const version=latest.tag_name.slice(1);
  const item=Array.isArray(latest.assets)?latest.assets.find(r=>r?.name===filename(version)&&r.state==='uploaded'):null;
  const patch=safePatch(version,typeof item?.digest==='string'?item.digest.replace(/^sha256:/,''):'',item?.size);
  const rows=String(latest.body||'').split(/\r?\n/).flatMap(line=>{
    const m=/^[-*]\s+(?:【(新增|调整|修复)】\s*)?(.+)$/.exec(line);
    if(!m)return [];
    return [{type:m[1]||'调整',text:m[2].replace(/\[([^\]]*)\]\([^)]+\)/g,'$1').replace(/[*`]/g,'')}];
  });
  return {version,patch,items:cleanItems(rows)};
}
async function request(fetch,url,millis) {
  let timer;
  try {
    const reply=await Promise.race([
      fetch({url,headers:{Accept:url===API?'application/vnd.github+json':url.includes('.stupdate')?'application/octet-stream':'application/json','Cache-Control':'no-cache'}}),
      new Promise((_,no)=>{timer=setTimeout(()=>no(new Error('offline')),millis);})
    ]);
    if(reply.status!==200)problem('ST_NETWORK');
    return reply;
  } finally {clearTimeout(timer);}
}
async function latest(fetch,installed){
  // Works even with a GitHub API quota shared by an entire school. Only public
  // metadata leaves the host. A missing feed never advances the successful-check date.
  let found;
  try{found=fromSite((await request(fetch,SITE+'updates.json',8500)).json);}catch{}
  // A cached Pages result may lag an already published release.
  if(!found||compare(found.version,installed)<=0||!found.patch) {
    try {
      const other=fromGithub((await request(fetch,API,12500)).json);
      if(!found||compare(other.version,found.version)>0||other.version===found.version&&other.patch)found=other;
    }catch(err){if(!found)throw err;}
  }
  return compare(found.version,installed)>0?found:null;
}
async function download(fetch,patch){
  if(!patch||!safePatch(patch.version,patch.sha256,patch.bytes))problem('ST_FORMAT');
  const bytes=Buffer.from((await request(fetch,RELEASES+'/download/v'+patch.version+'/'+filename(patch.version),90000)).arrayBuffer);
  if(bytes.length!==patch.bytes||digest(bytes)!==patch.sha256)problem('ST_HASH');
  return bytes;
}
function preferences(data={},teacher=true) {
  // beta.1 used a daily opt-in switch which was saved as false even when untouched.
  // The new explicit setting takes precedence on every subsequent upgrade.
  const enabled=typeof data.automaticUpdates==='boolean'?data.automaticUpdates:teacher||!!data.check;
  return {automaticUpdates:enabled,checkedAt:Number(data.checkedAt)||0,remindedAt:Number(data.remindedAt)||0,
    announced:valid(data.announced)?data.announced:'',available:valid(data.available)?data.available:''};
}
function due(p,now,failedAt) {
  const last=failedAt||p.checkedAt;
  return p.automaticUpdates&&(!last||last>now||now-last>=(failedAt?RETRY:INTERVAL));
}
function remind(p,v,now){
  return p.announced!==v||!p.remindedAt||p.remindedAt>now||now-p.remindedAt>=DAY;
}
function localBundle(folder,version) {
  // Rebuild an offline payload only from the shipped file list. Never enumerate
  // a used vault. Neither its database nor its private preferences can be included.
  const read=name=>{
    const parts=name.split('/');
    if(!/^[a-zA-Z0-9._/-]{1,200}$/.test(name)||parts.some(k=>!k||k[0]==='.')||
       !(/^(?:server|public|manual)\//.test(name)||['manifest.json','main.js','start.cjs','styles.css','upgrade.cjs','updates.cjs','LICENSE','THIRD_PARTY.md','program.json'].includes(name)))problem('ST_PATH');
    let file=folder;
    for(const part of parts){
      file=path.join(file,part);
      if(fs.lstatSync(file).isSymbolicLink())problem('ST_PATH');
    }
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.size>8*1024*1024)problem('ST_FORMAT');
    return fs.readFileSync(file);
  };
  const info=read('program.json');
  const index=JSON.parse(info.toString('utf8'));
  if(!valid(version)||version!==index.version||!index.files||Object.keys(index.files).length>1024)problem('ST_FORMAT');
  const files=Object.create(null);
  let length=0;
  for(const [key,hash] of Object.entries(index.files)){
    const blob=read(key);
    length+=blob.length;
    if(length>36*1024*1024||digest(blob)!==hash)problem('ST_HASH');
    files[key]=blob.toString('base64');
  }
  files['program.json']=info.toString('base64');
  const bytes=gzipSync(JSON.stringify({version,format:1,runtime:RUNTIME,files}),{level:3});
  return {version,bytes,sha256:digest(bytes)};
}
function targetFolder(root,current,platform,version) {
  if(!path.isAbsolute(root)||!fs.lstatSync(root,{throwIfNoEntry:false})?.isDirectory())problem('ST_TARGET');
  let folder=root;
  for(const name of ['.obsidian','plugins','shuangti-sync']){
    folder=path.join(folder,name);
    if(!fs.lstatSync(folder,{throwIfNoEntry:false})?.isDirectory())problem('ST_TARGET');
  }
  if(fs.realpathSync.native(folder)===fs.realpathSync.native(current))problem('ST_SELF');
  const json=name=>{
    const file=path.join(folder,name);
    const check=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!check?.isFile()||check.size>64*1024)problem('ST_TARGET');
    return JSON.parse(fs.readFileSync(file,'utf8'));
  };
  const target=json('flavor.json'),old=json('manifest.json');
  if(target.edition!=='teacher'||old.id!=='shuangti-sync'||old.name!=='双提工作台')problem('ST_EDITION');
  if(target.platform!==platform)problem('ST_DEVICE');
  if(compare(old.version,'2.1.0-beta.1')<0||compare(old.version,version)>=0)problem('ST_VERSION');
  return {folder,version:old.version};
}
module.exports={latest,fromSite,fromGithub,valid,compare,download,preferences,remind,due,localBundle,targetFolder};
