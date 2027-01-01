import {$,$$,E,APP,ROLE,isAdminApp,brand,icon,termName,termFull,btn,tag,formField,option,runForm,connection,embedded,hostCommand,visit,stored,toast} from './base.js';

const steps = ['选择身份','账号登录','确认课程'];
function entry(ctx,step,title,html,wide=false) {
  const {config}=ctx, back=step===0?'':btn('chevron-left','返回','data-return','text');
  $('#app').innerHTML=`<main class="entry"><div class="entry-brand">${brand(isAdminApp?'账号与课程管理':'教师端')}<div class="inline">${config.demo?tag('本机体验'):''}${btn('help-circle','使用说明','data-help','text')}</div></div>
  <section class="login-pane ${wide?'wide':''}">
  ${isAdminApp?'':`<ol class="steps">${steps.map((s,i)=>`<li class="${step===i?'current':step>i?'past':''}" ${i===step?'aria-current="step"':''}><span>${step>i?icon('check',15):i+1}</span>${s}</li>`).join('')}</ol>`}
  <h1>${E(title)}</h1>${html}
  </section>
  <div class="entry-footer">${isAdminApp?'':back}${embedded&&new URLSearchParams(location.search).has('institution')?btn('monitor','返回本机','data-local','text'):''}${config.demo?'<span>仅含虚拟师生，资料保存在本机</span>':`<span>${E(location.host)}</span>`}${btn('network','连接机构','data-connect','text')}${embedded&&!isAdminApp&&step===0?btn('package-open','软件更新','data-release','text'):''}</div></main>`;
  $('[data-help]').onclick=()=>visit('/manual/');
  $('[data-connect]').onclick=connection;
  if($('[data-release]'))$('[data-release]').onclick=()=>hostCommand('release');
  if($('[data-local]'))$('[data-local]').onclick=()=>hostCommand('local');
  if($('[data-return]'))$('[data-return]').onclick=step===2?()=>ctx.signOut():()=>chooseRole(ctx);
}
export function chooseRole(ctx){
  if(isAdminApp)return login(ctx,'admin');
  entry(ctx,0,'选择你的身份',`<div class="roles">
    <button data-role="assistant"><span class="entry-symbol">${icon('user-round',31)}</span><strong>联席老师</strong><p>收小黑板，记录答疑</p></button>
    <button data-role="lead"><span class="entry-symbol lead">${icon('presentation',31)}</span><strong>主讲老师</strong><p>看班级学情，安排任务</p></button>
    </div>`,true);
  for(const btn of $$('[data-role]'))btn.onclick=()=>login(ctx,btn.dataset.role);
}
export function login(ctx,role,activate=Boolean(ctx.firstCode),notice=''){
  ctx.role=role;
  const accounts=(ctx.config.accounts||[]).filter(a=>a.role===role);
  entry(ctx,1,activate?(role==='admin'?'开通主控台':'激活教师账号'):ROLE[role]+'登录',
    `<form id="credentials">
    ${activate&&ctx.firstCode?'<p class="hint">已确认本机身份。请为管理员账号设置密码。</p>':''}
    ${notice?`<p class="hint">${E(notice)}</p>`:''}
    ${formField('username','账号',activate&&ctx.firstCode?'admin':'',(activate&&ctx.firstCode?'readonly ':'')+'required minlength="2" maxlength="48" placeholder="机构分配的账号" autocomplete="username" autocapitalize="none" spellcheck="false"')}
    ${activate&&!ctx.firstCode?formField('code','一次性邀请码','','required autocomplete="one-time-code" placeholder="由管理员提供"'):''}
    ${formField('password',activate?'设置密码':'密码','',activate?'required minlength="10" maxlength="128" placeholder="至少 10 个字符" autocomplete="new-password"':'required autocomplete="current-password" placeholder="输入密码"','password')}
    ${activate?formField('again','再次输入密码','','required autocomplete="new-password" minlength="10" maxlength="128"','password'):''}
    <div data-error class="error" role="alert" hidden></div>
    <button type="submit" class="btn primary login-submit">${activate?'激活并登录':'登录'}${icon('arrow-right',17)}</button></form>
    <div class="between login-links">${btn('',activate?'已有账号，去登录':'首次使用或重置密码','data-activate','text')}${role!=='admin'?btn('repeat-2','切换身份','data-identity','text'):''}</div>
    ${!activate&&accounts.length?`<div class="demobar"><span>直接体验</span>${accounts.map((x,i)=>btn('user-round',x.name,`data-demo="${i}"`)).join('')}</div>`:''}`);
  $('[data-activate]').onclick=()=>login(ctx,role,!activate);
  if($('[data-identity]'))$('[data-identity]').onclick=()=>chooseRole(ctx);
  const form=$('#credentials');
  form.onsubmit=e=>{
    e.preventDefault();
    runForm(form,async ({username,password,code,again})=>{
      if(activate&&again!==password)throw new Error('两次输入的密码不一致。');
      const {me}=await ctx.api(activate?'/api/activate':'/api/login',{username,password,role,...(activate?{code:ctx.firstCode||code}:{})});
      if(ctx.firstCode)hostCommand('activated');
      ctx.firstCode=null;form.reset();await ctx.afterLogin(me);
    });
  };
  for(const d of $$('[data-demo]'))d.onclick=()=>{
    const u=accounts[d.dataset.demo];form.elements.username.value=u.username;form.elements.password.value=u.password;form.requestSubmit();
  };
}
const unique=xs=>[...new Set(xs)];
export function picker(ctx,el,initial,save){
  const {terms}=ctx.state;
  if(!terms.length){
    el.innerHTML='<p class="note">当前账号还没有课程，分配后会自动显示。</p><button type="button" class="btn primary login-submit">进入工作台</button>';
    $('button',el).onclick=()=>save(null);return;
  }
  let current=initial||terms.find(t=>!t.archived)||terms[0];
  function paint(){
    const years=unique(terms.map(t=>t.year)).sort((a,b)=>b-a);
    const year=terms.filter(t=>t.year===current.year);
    const seasonal=year.filter(t=>t.season===current.season);
    const phases=unique(seasonal.map(t=>t.phase||''));
    const set=seasonal.filter(t=>(t.phase||'')===(current.phase||''));
    el.innerHTML=`<label class="field">年份<select data-year>${years.map(y=>option(y,y+' 年',current.year)).join('')}</select></label>
      <fieldset class="season"><legend>学期</legend><div>${['春','暑','秋','寒'].map(s=>{
        const on=year.some(t=>t.season===s);
        return `<button type="button" data-season="${s}" aria-pressed="${s===current.season}" ${on?'':'disabled title="该学期尚未开设课程"'}>${s}</button>`;
      }).join('')}</div></fieldset>
      ${phases.length>1||phases[0]?`<label class="field">期次<select data-phase>${phases.map(p=>option(p,p||'常规班',current.phase||'')).join('')}</select></label>`:''}
      <label class="field">学科<select data-subject>${set.map(t=>option(t.id,t.subject,current.id)).join('')}</select></label>
      <div class="course-hint">${current.archived?icon('archive',16)+' 已封存，保留原有档案，只能查看。':icon('layers',16)+' 包含你负责的所有年级和班级'}</div>
      <button type="button" class="btn primary login-submit" data-pick>${current.archived?'查看历史档案':initial?'切换到所选课程':'进入工作台'}${icon('arrow-right',17)}</button>`;
    const select=t=>{if(!t)return;current=t;paint();};
    $('[data-year]',el).onchange=e=>select(terms.filter(t=>String(t.year)===e.target.value).sort((a,b)=>Number(a.archived)-Number(b.archived))[0]);
    for(const b of $$('[data-season]',el))b.onclick=()=>select(year.find(t=>t.season===b.dataset.season));
    if($('[data-phase]',el))$('[data-phase]',el).onchange=e=>select(seasonal.find(t=>(t.phase||'')===e.target.value));
    $('[data-subject]',el).onchange=e=>select(set.find(t=>t.id===e.target.value));
    $('[data-pick]',el).onclick=async e=>{e.currentTarget.disabled=true;
      try{await save(current.id);}catch(err){toast(err.message);paint();}
    };
  }
  paint();
}
export function confirmCourse(ctx){
  entry(ctx,2,'确认课程','<div id="course-picker"></div>');
  picker(ctx,$('#course-picker'),null,ctx.switchTerm);
}
