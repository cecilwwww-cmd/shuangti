import {$,$$,E,APP,ROLE,VERSION,brand,avatar,btn,ibtn,empty,icon,tag,modal,when,pickLabel,option,termFull,termName,safeId,stored,toast,hostCommand,embedded,connection,visit,personName,studentName,contacts,relevant,day,dateShort} from './base.js';
import {picker,passwordField,setupPasswordFields} from './auth.js';
import {sendTask,sendMessage,renderTasks,renderMessages,editLink,renderLinks} from './sharing.js';
import {createAlerts} from './alerts.js';
import {teachingClasses,sharedLeadLabels} from './class-leads.js';

const allnav={
 assistant:[['home','工作台','layout-dashboard'],['students','学生档案','users','学生工作'],['boards','小黑板收集池','inbox'],['qa','答疑与分析','messages-square'],['assessment','期末测评','clipboard-check'],['records','全部记录','files','资料与协作'],['tasks','收到的任务','list-checks'],['messages','消息','mail']],
 lead:[['home','联席看板','layout-dashboard'],['classes','我的班级','school','教学管理'],['students','学生档案','users'],['boards','小黑板','inbox'],['qa','答疑与分析','messages-square'],['assessment','期末测评','clipboard-check'],['insights','学情总览','chart-no-axes-combined'],['tasks','任务与反馈','list-checks','联席协作'],['messages','消息','mail'],['records','全部记录','files']],
 admin:[['home','主控台','layout-dashboard'],['terms','课程与学期','calendar-range','教学管理'],['staff','老师账号','contact-round'],['classes','班级与主讲','school'],['roster','学生分配','users'],['students','学生档案','book-open'],['tasks','任务管理','list-checks','机构协作'],['messages','消息推送','mail'],['links','资料分发','link-2'],['audit','备份与操作记录','archive','数据管理']]
};
allnav.leader=[
  ...allnav.assistant.slice(0,2), ['assignment','联席分配','users-round'],
  ...allnav.assistant.slice(2).map(item=>item[0]==='tasks'?['tasks','任务与反馈','list-checks']:item),
  ['links','资料分发','link-2']
];
const canOpenAssistant=ctx=>['assistant','leader','lead'].includes(ctx.role)&&!teacherTab();
const companion=ctx=>ctx.role==='assistant'||ctx.role==='leader';
const teacherTab=()=>typeof location!=='undefined'&&new URLSearchParams(location.search).has('teacherTab');
export const nav=ctx=>allnav[ctx.role];
export const notifyTask=(ctx,s,r)=>sendTask(ctx,s,r);
const counts=ctx=>({
 messages:ctx.state.messages.filter(m=>m.toId===ctx.state.me.id&&m.fromId!==ctx.state.me.id&&!m.read).length,
 tasks:ctx.state.tasks.filter(t=>!t.done&&(!companion(ctx)||t.toId===ctx.state.me.id)).length
});
const linkKind=l=>l.kind==='feishu'?'link-2':'globe';
const labels={home:'工作台',records:'全部记录',links:'资料链接',student:'个人档案'};
function today(){
  const now=new Date();
  return `${now.getMonth()+1}月${now.getDate()}日　周${'日一二三四五六'[now.getDay()]}`;
}
function linkSet(ctx,kind,title){
  const links=ctx.state.links.filter(l=>l.active!==false&&l.kind===kind);
  return `<div class="rail-title"><button data-nav="links">${title}</button>${ctx.canSend?ibtn('plus','添加'+title,`data-add-link="${kind}"`,16):''}</div>${links.map(l=>`<button data-link="${E(l.id)}" title="${E(l.title)}">${icon(linkKind(l))}<span>${E(l.title)}</span></button>`).join('')}`;
}
const alertDot=kind=>`<span class="live-dot" data-live-dot="${kind}" aria-hidden="true" hidden></span>`;
function rail(ctx){
  const curr=ctx.view==='student'?'students':ctx.view;
  const list=nav(ctx).map(([k,label,img,group])=>`${k==='records'&&companion(ctx)?linkSet(ctx,'feishu','飞书链接')+linkSet(ctx,'web','网址链接'):''}
    ${group?`<div class="rail-title">${group}</div>`:''}
    <button data-nav="${k}" ${curr===k?'aria-current="page"':''}>${icon(img,18)}<span>${label}</span>${['tasks','messages'].includes(k)?`<span class="counter" data-count="${k}" hidden></span>${ctx.role==='admin'?'':alertDot(k)}`:''}</button>`).join('');
  return `<aside id="rail"><div class="between rail-brand">${brand(ctx.config.meeting?ROLE[ctx.role]+' · 同网演示':ctx.role==='admin'?'机构管理':ctx.role==='leader'?'组长版':ctx.role==='assistant'?'联席教师版':'主讲教师版')}${ibtn('x','关闭侧栏','data-trigger="hide-rail"')}</div>
    <nav class="rail-nav" aria-label="工作台导航">${list}${ctx.role==='lead'?linkSet(ctx,'feishu','飞书链接')+linkSet(ctx,'web','网址链接'):''}</nav>
    <div class="rail-foot"><button class="term-short" data-trigger="term" title="${E(termFull(ctx.state.term))}">${icon('calendar-days',15)}<span>${E(termName(ctx.state.term))}</span></button>
      ${ibtn('settings','设置','data-trigger="settings"',21)}</div></aside>`;
}
function toolbar(ctx){
  const name=nav(ctx).find(i=>i[0]===ctx.view)?.[1]||labels[ctx.view];
  const label=companion(ctx)&&ctx.view==='home'?icon('calendar-days',17)+today():E(name);
  const classes=teachingClasses(ctx.state).filter(a=>a.active!==false);
  const leads=sharedLeadLabels(ctx.state,classes);
  const term=`<button type="button" class="btn soft" data-trigger="term" title="${E(termFull(ctx.state.term))}">${icon('calendar-days',17)}<span>${E(termName(ctx.state.term))}</span></button>`;
  return `<header class="toolbar">
   ${ibtn('panel-left','展开或收起导航','data-trigger="rail"')}<div class="crumb">${label}</div><span class="spacer"></span>
   ${canOpenAssistant(ctx)?btn('sparkles','智能助手','data-trigger="copilot" aria-label="智能助手"','soft copilot'):''}
   <button class="quick-search" data-trigger="search">${icon('search',16)}查找学生</button>
   ${ctx.role!=='admin'&&ctx.view!=='assignment'&&!(ctx.role==='leader'&&ctx.view==='tasks')?`<select aria-label="筛选班级" id="class-filter">${option('','全部班级',ctx.classId)}${classes.map(c=>option(c.id,leads.has(c.id)?c.name+' · '+leads.get(c.id):c.name,ctx.classId)).join('')}</select>`:term}
   <span class="sync-control"><span id="net" role="status" hidden>正在自动重连</span>${ibtn('refresh-cw','刷新','data-trigger="refresh"')}</span>
   ${ctx.role==='admin'?'':`<button aria-label="查看新任务" class="btn icon task-alert" data-trigger="task-alert" hidden>${icon('list-checks',19)}${alertDot('tasks')}</button>`}
   <button aria-label="消息" class="btn icon inbox-button" data-nav="messages">${icon('bell',19)}<span class="dot${ctx.role==='admin'?'':' live-dot'}" data-count="messages" ${ctx.role==='admin'?'':'data-live-dot="messages"'} aria-hidden="true" hidden></span></button>
   ${!companion(ctx)?`<button class="userchip" data-trigger="settings">${icon('user-round',17)}<span>${E(ctx.state.me.name)}</span></button>`:''}
  </header>`;
}
export function shell(ctx){
  const t=ctx.state.term;
  return `<div id="desk" class="${stored.get('collapse')==='yes'?'collapsed':''}">${rail(ctx)}<button class="rail-shade" tabindex="-1" data-trigger="hide-rail" aria-label="关闭导航"></button>
    <section id="content">${toolbar(ctx)}
      <div id="scroll">${t?.archived?`<div class="notice-band">${icon('archive',16)}${E(termFull(t))} 已封存，当前仅供查阅。${btn('','切换学期','data-trigger="term"','text')}</div>`:!t?`<div class="notice-band">${icon('info',16)}${ctx.role==='admin'?'先开设课程，再安排班级和老师。':'尚无课程。分配后会自动显示。'}</div>`:''}
      <main id="page" class="view-${ctx.view}"></main></div></section></div>`;
}
export function showMessageCount(ctx){
 const nums=counts(ctx);
 for(const n of $$('[data-count]')){
   const c=nums[n.dataset.count]||0;n.hidden=!c;n.textContent=n.classList.contains('dot')?'':String(c);
 }
 ctx.settings.alerts?.paint(nums.messages);
 const label=teacherTab()&&ctx.config?.demo===true&&ROLE[ctx.role]?ROLE[ctx.role]+' · ':'';
 document.title=`${nums.messages?'('+nums.messages+') ':''}${label}${APP}`;
}
function findStudent(ctx){
  const d=modal('查找学生',`<input type="search" placeholder="姓名、学号或别名" aria-label="查找学生" class="big-search" autofocus><div class="stack" data-found></div>`);
  const f=$('input',d),list=$('[data-found]',d);
  function show(){
    const q=f.value.trim().toLowerCase();
    const found=relevant(ctx.state).filter(p=>[p.code,p.name,...(p.aliases||[])].some(n=>n?.toLowerCase().includes(q))).slice(0,30);
    list.innerHTML=found.map(s=>`<button class="person-row" type="button" data-found-id="${E(s.id)}">${avatar(s.name)}<strong>${E(s.name)}</strong><span>${E(s.code)}</span><small>${E(ctx.state.classes.find(c=>c.id===s.classId)?.name)}</small>${icon('chevron-right',15)}</button>`).join('')||empty('没有匹配的学生','请核对当前学期和账号范围。','search');
  }
  list.onclick=e=>{const a=e.target.closest('[data-found-id]');if(a){ctx.classId='';ctx.go('student',{id:a.dataset.foundId});}};
  f.oninput=show;f.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return;
    const choices=$$('button',list);
    if(e.key==='Enter'){
      e.preventDefault();
      if(choices.length===1)choices[0].click();
      else choices[0]?.focus();
    }else if(e.key==='ArrowDown'){e.preventDefault();choices[0]?.focus();}
  };show();f.focus();
}
function termDialog(ctx){
  const d=modal('课程与历史档案','<div data-picker></div>');
  picker(ctx,$('[data-picker]',d),ctx.state.term,async id=>{await ctx.switchTerm(id);d.close();});
}
function settings(ctx){
  const {me,term}=ctx.state,key='notify.'+me.id;
  const item=(k,ico,label,detail='')=>`<button type="button" data-set="${k}">${icon(ico)}<span>${E(label)}${detail?`<small>${E(detail)}</small>`:''}</span>${icon('chevron-right',16)}</button>`;
  const d=modal('设置',`<div class="settings-person">${avatar(me.name)}<div><strong>${E(me.name)}</strong><p>${E(me.username)} · ${ROLE[me.role]}</p></div>${ctx.config.demo?tag('本机体验'):''}</div>
   <section class="appearance"><h3>外观</h3><div class="schemes">${[['linen','米色'],['ocean','海蓝'],['night','夜间']].map(([k,v])=>`<button type="button" data-theme-pick="${k}" aria-pressed="${document.documentElement.dataset.theme===k}"><span class="sample"></span>${v}</button>`).join('')}</div></section>
   <div class="settings-list">
   ${item('term','calendar-days','课程与历史档案',termFull(term)+(term?.archived?' · 已封存':''))}
   ${item('password','key-round','修改密码')}
   ${item('notify','bell-ring','桌面消息提醒',stored.get(key)==='yes'?'已开启，工作台运行时提醒':'仅工作台内提醒')}
   ${teacherTab()?'':item('connect','network','连接机构',ctx.config.demo?'当前为本机体验':ctx.config.meeting?'同网演示':ctx.config.cloudCode?'已连接机构':['127.0.0.1','localhost','[::1]'].includes(location.hostname)?'仅限本机练习':location.host)}
   ${embedded&&!teacherTab()&&new URLSearchParams(location.search).has('institution')?item('local','monitor',ctx.config.meeting?'退出同网演示':'返回本机工作台'):''}
   ${canOpenAssistant(ctx)?item('copilot','sparkles','智能助手','打开所在仓库的 Copilot'):''}
   ${item('help','book-open','使用说明')}
   ${item('release','package-open','软件更新','当前版本 v'+(embedded&&new URLSearchParams(location.search).get('client')||VERSION))}
   ${item('logout','log-out','退出登录')}
   </div>`,{side:true});
  d.addEventListener('click',async ev=>{
    const theme=ev.target.closest('[data-theme-pick]')?.dataset.themePick;
    if(theme){
      document.documentElement.dataset.theme=theme;stored.set('theme',theme);
      for(const t of $$('[data-theme-pick]',d)) t.setAttribute('aria-pressed',String(t.dataset.themePick===theme));
      hostCommand('theme',{theme});return;
    }
    const a=ev.target.closest('[data-set]')?.dataset.set;if(!a)return;
    if(a==='help')return visit('/manual/');
    if(a==='release'){d.close();if(!hostCommand('release'))visit('/manual/#changelog');return;}
    d.close();
    if(a==='logout')return ctx.signOut();
    if(a==='copilot')return copilot(ctx);
    if(a==='connect')return connection();
    if(a==='local')return hostCommand('local');
    if(a==='term')return termDialog(ctx);
    if(a==='password'){
      const change=modal('修改密码',
        `<input hidden type="text" autocomplete="username" name="username" readonly value="${E(me.username||'')}">`+
        passwordField('currentPassword','当前密码','required autocomplete="current-password"')+
        passwordField('password','新密码','required minlength="10" maxlength="128" autocomplete="new-password" placeholder="至少 10 个字符"')+
        passwordField('again','确认新密码','required minlength="10" maxlength="128" autocomplete="new-password"'),
        {submit:'保存密码',onSubmit:async ({currentPassword,password},form)=>{
          if(password!==form.elements.again.value)throw new Error('两次输入的密码不一致');
          await ctx.api('/api/password',{currentPassword,password});
          form.reset();
          try{await ctx.forgetLogin?.();}
          catch{return toast('密码已修改，未能清除这台电脑保存的登录信息。请退出后重新登录。');}
          toast('密码已修改，其他设备需要重新登录。');
        }});
      setupPasswordFields(change);
      return;
    }
    if(a==='notify'){
      const was=stored.get(key)==='yes';
      if(!was&&!embedded&&(!window.Notification||await Notification.requestPermission()!=='granted'))return toast('浏览器未允许通知，工作台内仍会提醒。');
      stored.set(key,was?'no':'yes');toast(was?'已关闭桌面提醒':'工作台运行时，将提醒新消息和任务。');
      if(was)ctx.settings.alerts?.clearAttention();
    }
  });
}
function copilot(ctx){
  if(!canOpenAssistant(ctx))return;
  if(!hostCommand('copilot')){
    const d=modal('智能助手',`<p class="note">请用 Obsidian 打开双提教师端，在当前仓库启用 Copilot。网页预览可以独立使用收集和同步功能。</p>${btn('book-open','查看使用说明','data-help')}`);
    $('[data-help]',d).onclick=()=>visit('/manual/');
  }
}
export function installShell(ctx,signal){
  const desk=$('#desk');
  if(ctx.role!=='admin')ctx.settings.alerts??=createAlerts(ctx);
  showMessageCount(ctx);
  const narrow=matchMedia('(max-width: 900px)');
  const toggle=$('[data-trigger=rail]',desk);
  const show=v=>{
    const was=desk.classList.contains('open');
    desk.classList.toggle('open',v);
    $('#content',desk).inert=v;
    toggle.setAttribute('aria-expanded',String(v||!narrow.matches&&!desk.classList.contains('collapsed')));
    if(v)$('#rail [data-trigger=hide-rail]',desk).focus();
    else if(was)toggle.focus();
  };
  toggle.setAttribute('aria-controls','rail');show(false);
  narrow.addEventListener('change',()=>show(false),{signal});
  const filter=$('#class-filter');
  if(filter)filter.onchange=()=>{ctx.classId=filter.value;ctx.go(ctx.view==='student'?'students':ctx.view,{});};
  desk.addEventListener('click',async e=>{
    const el=e.target.closest('button,a');if(!el)return;
    if(el.dataset.nav){ctx.go(el.dataset.nav);return;}
    if(desk.classList.contains('open')&&el.closest('#rail'))show(false);
    if(el.dataset.addLink){editLink(ctx,el.dataset.addLink);return;}
    if(el.dataset.link){const l=ctx.state.links.find(x=>x.id===el.dataset.link);if(l)visit(l.url);return;}
    switch(el.dataset.trigger){
      case 'search':findStudent(ctx);break;
      case 'task-alert':ctx.go('tasks');break;
      case 'hide-rail':show(false);break;
      case 'rail':
        if(matchMedia('(max-width: 900px)').matches)show(!desk.classList.contains('open'));
        else {stored.set('collapse',desk.classList.toggle('collapsed')?'yes':'no');show(false);}break;
      case 'settings':settings(ctx);break;
      case 'term':termDialog(ctx);break;
      case 'copilot':copilot(ctx);break;
      case 'refresh':
        el.disabled=true;
        try{
          const composing=!!$('dialog[open],#page [data-editing]');
          if(await ctx.refresh(!composing))toast(composing?'已同步，保留当前编辑内容。':'已是最新内容');
        }catch(err){toast(err.message);}
        finally{el.disabled=false;}break;
    }
  },{signal});
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!$('dialog[open]'))show(false);
    if(desk.classList.contains('open')&&e.key==='Tab'){
      const options=$$('#rail button:not(:disabled)').filter(el=>el.getClientRects().length);
      const edge=e.shiftKey?options[0]:options.at(-1);
      if(document.activeElement===edge){e.preventDefault();(e.shiftKey?options.at(-1):options[0]).focus();}
    }
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!$('dialog[open]')){
      e.preventDefault();findStudent(ctx);
    }
  },{signal});
}
export function renderShared(ctx,page){
  if(ctx.view==='tasks')return renderTasks(ctx,page);
  if(ctx.view==='messages')return renderMessages(ctx,page);
  if(ctx.view==='links')return renderLinks(ctx,page);
}
