import {teachingClasses,isStudentAssistant} from './class-leads.js';
export const $ = (s,p=document) => p.querySelector(s);
export const $$ = (s,p=document) => [...p.querySelectorAll(s)];
export const E = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const ROLE = {assistant:'联席老师',lead:'主讲老师',leader:'组长',admin:'管理员'};
export const isAdminApp = document.body.dataset.surface === 'admin';
export const embedded = new URLSearchParams(location.search).get('obsidian') === '1';
export const VERSION = '2.2.0';
export const APP = isAdminApp ? '双提主控台' : '双提工作台';
export function icon(name,size=18) {
  const id = name.replace(/(^|[-_])([a-z0-9])/g,(_,p,x)=>x.toUpperCase());
  const spec = window.lucide?.icons?.[id] || window.lucide?.[id] || [];
  return `<svg aria-hidden="true" class="ico" xmlns="http://www.w3.org/2000/svg" width="${Number(size)}" height="${Number(size)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${spec.map(([tag,a])=>`<${tag} ${Object.entries(a).map(([k,v])=>`${k}="${E(v)}"`).join(' ')}/>`).join('')}</svg>`;
}
export const brand = sub => `<div class="brand"><img width="40" height="40" src="/book.svg" alt=""><div><strong>${APP}</strong>${sub?`<span>${E(sub)}</span>`:''}</div></div>`;
export const btn = (name,label,attrs='',kind='')=>`<button type="button" class="btn ${kind}" ${attrs}>${name?icon(name,17):''}${E(label)}</button>`;
export const ibtn = (name,label,attrs='',size=18)=>`<button type="button" class="btn icon" title="${E(label)}" aria-label="${E(label)}" ${attrs}>${icon(name,size)}</button>`;
export const option = (value,text,selected) => `<option value="${E(value)}"${String(value)===String(selected)?' selected':''}>${E(text)}</option>`;
export const tag = (txt,tone='') => `<span class="tag ${tone}">${E(txt)}</span>`;
export const empty = (title,sub='',img='inbox')=>`<div class="vacant">${icon(img,26)}<strong>${E(title)}</strong>${sub?`<p>${E(sub)}</p>`:''}</div>`;
export const toDay = (value=new Date()) => {
  const d=new Date(value); return Number.isFinite(d.getTime())?new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10):'';
};
export const when = v=> v ? new Date(v).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}) : '';
export const day = delta => {let d=new Date(); d.setDate(d.getDate()+delta); return toDay(d);};
export const firstDay = ()=> day(-((new Date().getDay()+6)%7));
export const dateShort = s=>String(s||'').slice(5,10).replace('-','/');
export const termName = t=> t ? `${t.year} 年${t.season}${t.phase?' · '+t.phase:''}` : '暂无学期';
export const termFull = t=>t? termName(t)+' · '+t.subject:'暂无课程';
export const personName = (s,id,alt='未分配')=>s.users.find(p=>p.id===id)?.name||alt;
export const studentName = (s,id,alt='')=>s.students.find(p=>p.id===id)?.name||alt;
export const className = (s,id,alt='')=>s.classes.find(p=>p.id===id)?.name||alt;
export const avatar = (str,c='')=>`<span class="avatar ${c}">${E(Array.from(str||'未')[0])}</span>`;
export const contacts = (s,role='')=>s.users.filter(p=>p.id!==s.me.id && p.active!==false && p.canContact!==false && (role?p.role===role:p.role!=='admin'));
export function teacherName(str) {
  const raw=String(str??'').trim().replace(/老师$/,'');
  return (/^\p{Script=Han}{1,4}$/u.test(raw)?Array.from(raw).slice(-2).join(''):raw)+'老师';
}
export function pickLabel(title,options,value,key) {
  return `<label class="field">${E(title)}<select name="${E(key)}" required>${options.map(v=>option(v[0],v[1],value)).join('')}</select></label>`;
}
export function formField(key,label,value='',attributes='',type='text') {
  return `<label class="field">${E(label)}${type==='textarea'?`<textarea name="${E(key)}" ${attributes}>${E(value)}</textarea>`:`<input type="${type}" name="${E(key)}" value="${E(value)}" ${attributes}>`}</label>`;
}
export function trimData(form){
  const result=Object.fromEntries(new FormData(form));for (const [k,v] of Object.entries(result))if(typeof v==='string'&&!/password/i.test(k)) result[k]=v.trim();return result;
}
let toastHandle;
export function toast(text) {
  const out=$('#feedback');out.textContent=text;out.classList.add('visible');clearTimeout(toastHandle);
  toastHandle=setTimeout(()=>out.classList.remove('visible'),4100);
}
export function showError(form,e){
  const out=$('[data-error]',form);
  if(!out)return toast(e.message||e);out.textContent=e.message||String(e);out.hidden=false;out.scrollIntoView({block:'nearest'});
}
export async function runForm(form,job){
  if(form.dataset.busy)return;
  const err=$('[data-error]',form);if(err)err.hidden=true;
  form.dataset.busy='yes';
  const submit=$('button[type=submit]',form);if(submit)submit.disabled=true;
  try {await job(trimData(form));}catch(error){showError(form,error);}
  finally{delete form.dataset.busy;if(submit)submit.disabled=false;}
}
export function closeDialogs(){for(const dialog of $$('dialog[open]'))dialog.close();}
export function modal(title,content,{submit='',onSubmit,side=false,wide=false,foot='',close='取消',onClose}={}) {
  const d=document.createElement('dialog');d.className='sheet'+(side?' drawer':'')+(wide?' wide':'');
  d.setAttribute('aria-label',title);
  d.innerHTML=`<form><header><h2>${E(title)}</h2>${ibtn('x','关闭','data-dismiss')}</header><section class="sheet-body">${content}<div class="error" role="alert" data-error hidden></div></section>${submit||foot?`<footer>${foot}${submit?btn('',close,'data-dismiss')+`<button type="submit" class="btn primary">${E(submit)}</button>`:''}</footer>`:''}</form>`;
  const form=$('form',d);form.onsubmit=ev=>{ev.preventDefault(); if(!onSubmit)return;
    runForm(form, async v=>{if(await onSubmit(v,form,d)!==false)d.close();});
  };
  d.addEventListener('click',e=>{if(e.target.closest('[data-dismiss]')||e.target===d)d.close();});
  d.addEventListener('close',()=>{d.remove();if(onClose)onClose();},{once:true});
  document.body.append(d);d.showModal();return d;
}
export function ask(title,text,ok,job){
  return modal(title,`<p class="note">${E(text)}</p>`,{submit:ok,onSubmit:job});
}
export function cleanAddress(value) {
  const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password||u.hash||u.search||u.pathname!=='/'||
     /^(?:127\.|(?:[\w.-]+\.)?localhost\.?$|\[::(?:1|ffff:7f[\da-f]{2}:[\da-f]+)\]$)/i.test(u.hostname))
    throw new Error('请填写机构的 HTTPS 根地址，例如 https://school.example.org');
  return u.origin;
}
// The host only accepts its narrow, documented command list from the current origin.
export function hostCommand(action,data={}) {
  if(!embedded)return false;
  console.info('shuangti-host:'+JSON.stringify({action,...data}));return true;
}
export function visit(href){
  const url=new URL(href,location.href);
  if(href==='/manual/'){
    const theme=document.documentElement.dataset.theme;
    if(theme==='night'||theme==='linen')url.searchParams.set('theme',theme==='night'?'dark':'light');
  }
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return toast('只支持普通网页地址');
  if(!hostCommand('external',{url:url.href}))window.open(url.href,'_blank','noopener,noreferrer');
}
export const stored={
 get(k,fallback=''){try{return localStorage.getItem('st2.'+k)??fallback;}catch{return fallback;}},
 set(k,v){try{if(v==null)localStorage.removeItem('st2.'+k);else localStorage.setItem('st2.'+k,v);}catch{}}
};
export function connection() {
  if(embedded)return hostCommand('connect',{url:''});
  const d=modal('连接机构',
    `<p class="note">向管理员获取工作台地址。同一所机构的老师使用同一个地址。</p>${formField('address','机构地址',stored.get('institution'),'required placeholder="https://school.example.org" autocomplete="url"','url')}<p class="hint">连接后在机构的登录页输入账号。体验数据留在本机。</p>`,
    {submit:'前往登录',onSubmit:({address})=>{
      let origin;try{origin=cleanAddress(address);}catch{throw new Error('请输入有效的机构 HTTPS 地址，不带路径或参数。');}
      stored.set('institution',origin);
      if(!hostCommand('connect',{url:origin}))location.assign(origin+(isAdminApp?'/admin/':'/'));
    }});
  return d;
}
export function relevant(s,cls=''){
  const rooms=s.me?.role==='lead'?new Set(teachingClasses(s).map(c=>c.id)):null;
  const personal=s.features?.multiAssistant===true&&['assistant','leader'].includes(s.me?.role);
  return s.students.filter(p=>p.active!==false&&(!cls||cls===p.classId)&&(!rooms||rooms.has(p.classId))&&
    (!personal||isStudentAssistant(s,p,s.me.id)));
}
export const inScope = (s,cls='')=>{const ids=new Set(relevant(s,cls).map(st=>st.id));return s.records.filter(r=>ids.has(r.studentId));};
export const safeId = v=> encodeURIComponent(String(v));
