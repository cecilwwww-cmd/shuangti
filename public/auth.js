import {$,$$,E,ROLE,isAdminApp,brand,icon,btn,tag,formField,option,runForm,connection,embedded,hostCommand,visit,stored,toast} from './base.js';
import {accountName,invitationCode,invitationTarget,sameTarget,verifiedInvitation,teacherRoles} from './invitation.js';

const steps = ['选择身份','账号登录','确认课程'];
let currentEntry;
function clearCredentials(){
  $('#credentials')?.reset();
  const filled=$('.entry [data-filled]');
  if(filled)filled.hidden=true;
  for(const field of $$('.entry input,.entry textarea'))if(!field.readOnly)field.value='';
}
export function passwordField(name,label,attributes){
  const id='st-password-'+E(name);
  return `<div class="field"><label for="${id}">${E(label)}</label><div class="password-control">
    <input id="${id}" type="password" name="${E(name)}" spellcheck="false" autocapitalize="none" autocorrect="off" ${attributes}>
    <button type="button" data-password-toggle="${E(name)}" aria-controls="${id}" aria-label="显示密码">${icon('eye',18)}</button>
  </div></div>`;
}
export function setupPasswordFields(root){
  const form=root.matches('form')?root:$('form',root);
  for(const button of $$('[data-password-toggle]',form)){
    const input=form.elements[button.dataset.passwordToggle];
    const label=input.labels[0].textContent.replace('再次输入','确认').replace('设置','新');
    const display=visible=>{
      input.type=visible?'text':'password';
      button.title=(visible?'隐藏':'显示')+label;
      button.setAttribute('aria-label',button.title);
      button.setAttribute('aria-pressed',String(visible));
      button.innerHTML=icon(visible?'eye-off':'eye',18);
    };
    display(false);
    button.onclick=()=>display(input.type==='password');
    const hide=()=>{if(input.type!=='password')display(false);};
    form.addEventListener('reset',hide);
    form.addEventListener('submit',hide);
  }
  if(root.matches('dialog'))root.addEventListener('close',()=>form.reset(),{once:true});
}
function entry(ctx,step,title,html,wide=false) {
  currentEntry?.abort();
  clearCredentials();
  currentEntry=new AbortController();
  const {signal}=currentEntry;
  window.addEventListener('pagehide',()=>{clearCredentials();ctx.firstCode=null;},{signal});
  const {config}=ctx,back=step===0?'':btn('chevron-left','返回','data-return','text');
  const localGate=isAdminApp&&step===0&&embedded&&!config.demo&&invitationTarget(config).mode==='local';
  const visibleConnect=localGate||config.demo&&step<2;
  const connectHint=visibleConnect&&!isAdminApp&&(embedded?
    '已有账号先填机构连接码，再用原密码登录。首次注册粘贴完整邀请。':
    '先填机构 HTTPS 地址。已有账号用原密码登录，首次注册再粘贴完整邀请。');
  const network=config.demo?'仅含虚拟师生，资料保存在本机':config.meeting?'同网演示 · 请只用临时密码和虚拟资料':config.cloudCode?'已连接机构':
    ['localhost','127.0.0.1','[::1]'].includes(location.hostname)?(localGate?'尚未连接机构':'仅限本机练习'):location.host;
  $('#app').innerHTML=`<main class="entry"><div class="entry-brand">${brand(isAdminApp?'账号与课程管理':'教师端')}<div class="inline">${config.demo?tag('本机体验'):''}${btn('help-circle','使用说明','data-help','text')}</div></div>
  <section class="login-pane ${wide?'wide':''}">
  ${isAdminApp?'':`<ol class="steps">${steps.map((s,i)=>`<li class="${step===i?'current':step>i?'past':''}" ${i===step?'aria-current="step"':''}><span>${step>i?icon('check',15):i+1}</span>${s}</li>`).join('')}</ol>`}
  <h1>${E(title)}</h1>${html}
  ${visibleConnect?`<div class="entry-connect">${btn('network','连接机构','data-connect','primary')}${localGate?btn('monitor','仅在本机练习','data-local-practice','text'):''}</div>`:''}
  ${connectHint?`<p class="hint">${E(connectHint)}</p>`:''}
  </section>
  <div class="entry-footer">${isAdminApp?'':back}${embedded&&new URLSearchParams(location.search).has('institution')?btn('monitor',config.meeting?'退出演示':'返回本机','data-local','text'):''}<span>${E(network)}</span>${visibleConnect?'':btn('network','连接机构','data-connect',stored.get('institution')?'':'text')}${embedded&&(isAdminApp||step===0)?btn('package-open','软件更新','data-release','text'):''}</div></main>`;
  $('[data-help]').onclick=()=>visit('/manual/');
  $('[data-connect]').onclick=()=>{
    clearCredentials();
    if(!hostCommand('connect',{url:''}))connection();
  };
  if($('[data-release]'))$('[data-release]').onclick=()=>hostCommand('release');
  if($('[data-local]'))$('[data-local]').onclick=()=>{clearCredentials();hostCommand('local');};
  if($('[data-return]'))$('[data-return]').onclick=step===2?()=>ctx.signOut():()=>chooseRole(ctx);
  return signal;
}

function pasteControl(label='粘贴完整邀请'){
  return `<details class="invite-paste"><summary>${icon('clipboard-paste',16)}${E(label)}</summary>
    <textarea rows="4" aria-label="完整邀请" autocomplete="off" spellcheck="false" autocapitalize="none"
      placeholder="把管理员私发的整条邀请粘贴到这里，自动填入账号和邀请码。"></textarea>
    <div class="error" role="alert" hidden></div>
    ${btn('','取消粘贴','data-cancel-paste','text')}</details>`;
}

function setupPaste(target,accept,role=''){
  const box=$('.invite-paste'),area=$('textarea',box),error=$('.error',box);
  const fields=$('[data-fields]'),form=$('#credentials');
  function close(){
    area.value='';
    error.hidden=true;
    box.open=false;
    if(fields)fields.hidden=fields.disabled=false;
  }
  box.ontoggle=()=>{
    if(!box.open){close();return;}
    if(fields){
      form.reset();fields.hidden=fields.disabled=true;
      $('[data-error]',form).hidden=true;
      $('[data-filled]',form).hidden=true;
    }
    area.focus();
  };
  $('[data-cancel-paste]',box).onclick=()=>{close();$('summary',box).focus();};
  area.oninput=()=>{
    error.hidden=true;
    if(!area.value.trim())return;
    try {
      const invite=verifiedInvitation(area.value,target,role);
      if(fields)close();
      accept(invite);
    }catch(err){error.textContent=err.message;error.hidden=false;}
  };
}

export function chooseRole(ctx){
  const target=invitationTarget(ctx.config);
  if(isAdminApp){
    if(embedded&&target.mode==='local'&&!ctx.localPractice){
      entry(ctx,0,'连接你的机构',`<p class="hint">要邀请其他电脑上的老师，请先填入机构连接码，用机构管理员账号登录。</p>
        <p class="hint">查看这台电脑上原有的资料，或试用主控台，可选择本机练习。资料不会自动上传。</p>`);
      $('[data-local-practice]').onclick=()=>{
        ctx.localPractice=true;
        login(ctx,'admin');
      };
      return;
    }
    return login(ctx,'admin');
  }
  const leader=teacherRoles(ctx.config).includes('leader') && (!ctx.config.demo || ctx.config.accounts?.some(u=>u.role==='leader'));
  const signal=entry(ctx,0,ctx.config.demo?'选择体验身份':'选择身份登录',`<div class="roles${leader?' with-leader':''}">
    <button data-role="assistant"><span class="entry-symbol">${icon('user-round',31)}</span><strong>联席老师</strong><p>收小黑板，记录答疑</p></button>
    <button data-role="lead"><span class="entry-symbol lead">${icon('presentation',31)}</span><strong>主讲老师</strong><p>看班级学情，安排任务</p></button>
    ${leader?`<button data-role="leader"><span class="entry-symbol leader">${icon('users-round',31)}</span><strong>组长</strong><p>分配学生、任务和资料</p></button>`:''}
    </div>${ctx.config.demo?'':pasteControl('首次注册或重置密码，粘贴完整邀请')}`,true);
  for(const b of $$('[data-role]'))b.onclick=()=>login(ctx,b.dataset.role);
  if(ctx.config.demo){
    if(leader&&embedded&&!new URLSearchParams(location.search).has('teacherTab')){
      const box=$('.entry-connect');
      box.insertAdjacentHTML('beforeend',btn('panels-top-left','三人演练','data-practice title="同时打开组长、主讲和联席的独立标签，使用同一个示例班"','text'));
      $('[data-practice]',box).onclick=()=>hostCommand('practice');
    }
    return;
  }
  const open=invite=>{
    if(!teacherRoles(ctx.config).includes(invite.role))throw new Error('当前机构尚未开通组长身份，请联系管理员。');
    login(ctx,invite.role,true,'',invite);
  };
  setupPaste(target,open);
  if(embedded){
    window.addEventListener('st-invitation',event=>{
      try{open(verifiedInvitation(event.detail?.text,target));event.preventDefault();}
      catch(err){toast(err.message);}
    },{once:true,signal});
    hostCommand('invitation-ready',{ack:1});
  }
}

// Only the account selected from the disposable demonstration list can sign
// in here. No invitation or personal password field is present in this mode.
function demoLogin(ctx,role,notice) {
  ctx.firstCode=null;
  const list=(ctx.config.accounts||[]).filter(a=>a.role===role);
  entry(ctx,1,ROLE[role]+'体验',`<form id="credentials" method="post" class="entry-demo">
    ${notice?`<p class="hint">${E(notice)}</p>`:''}
    <p>点名字直接体验。${isAdminApp?'正式账号请先连接机构。':''}</p>
    <div class="demobar">${list.map((x,i)=>btn('user-round',x.name,`data-demo="${i}"`)).join('')}</div>
    <div data-error class="error" role="alert" hidden></div></form>`);
  const form=$('#credentials');
  form.onsubmit=e=>e.preventDefault();
  for(const b of $$('[data-demo]'))b.onclick=()=>runForm(form,async()=>{
    const user=list[b.dataset.demo];
    if(!ctx.config.demo || user?.role!==role)return;
    const buttons=$$('.entry button');
    for(const button of buttons)button.disabled=true;
    try{
      const {me}=await ctx.api('/api/login',{username:user.username,password:user.password,role});
      await ctx.afterLogin(me);
    }finally{for(const button of buttons)button.disabled=false;}
  });
}

export function login(ctx,role,activate=Boolean(ctx.firstCode),notice='',invite=null){
  if(isAdminApp?role!=='admin':!teacherRoles(ctx.config).includes(role))return chooseRole(ctx);
  ctx.role=role;
  const config=ctx.config,target=invitationTarget(config);
  if(target.mode==='demo')return demoLogin(ctx,role,notice);
  const bootstrap=isAdminApp&&activate&&!!ctx.firstCode,teacherInvite=activate&&!isAdminApp;
  const canRemember=ctx.canRemember===true&&embedded&&!isAdminApp&&!config.meeting&&
    target.mode==='cloud'&&target.cloudCode.startsWith('STC1-');
  const title=activate?(isAdminApp?'开通主控台':ROLE[role]+'注册'):ROLE[role]+'登录';
  const setLabel=activate?'激活并登录':'登录';
  const signal=entry(ctx,1,title,`<form id="credentials" method="post" autocomplete="off">
    ${bootstrap?'<p class="hint">这是本机练习库，账号和邀请只在这台电脑上有效。请设置本机管理员密码。</p>':''}
    ${notice?`<p class="hint" role="status">${E(notice)}</p>`:''}
    ${teacherInvite?pasteControl()+'<p class="hint" data-filled role="status" hidden>已填入账号和邀请码，请设置自己的密码。</p>':''}
    <fieldset data-fields>
    ${formField('username','账号',bootstrap?'admin':'',(bootstrap?'readonly ':'')+'required minlength="2" maxlength="48" placeholder="机构分配的账号" autocomplete="username" autocapitalize="none" spellcheck="false"')}
    ${activate&&!bootstrap?formField('code','一次性邀请码','','required autocomplete="one-time-code" spellcheck="false" autocapitalize="none" placeholder="管理员提供的 30 位邀请码"','password'):''}
    ${passwordField('password',activate?'设置密码':'密码',activate?'required minlength="10" maxlength="128" placeholder="10 至 128 个字符" autocomplete="new-password"':'required autocomplete="current-password" placeholder="输入密码"')}
    ${activate?passwordField('again','再次输入密码','required autocomplete="new-password" minlength="10" maxlength="128" placeholder="再输入一次新密码"'):''}
    ${canRemember?`<div class="login-remember">
      <label class="tickline"><input type="checkbox" data-remember autocomplete="off" aria-describedby="remember-warning">在这台电脑上保持登录</label>
      <button type="button" data-remember-info aria-expanded="false" aria-controls="remember-info" aria-label="保持登录说明">${icon('info',16)}</button>
      <small id="remember-warning">30 天 · 共用电脑请勿勾选</small>
      <p class="hint" id="remember-info" hidden>勾选后，账号和密码会加密保存在这台电脑上。请确认同一仓库的所有插件都可信。</p>
    </div>`:''}
    <div data-error class="error" role="alert" hidden></div>
    <button type="submit" class="btn primary login-submit">${setLabel}${icon('arrow-right',17)}</button>
    </fieldset></form>
    <div class="between login-links">${btn('',activate?'已有账号，去登录':isAdminApp?'首次使用或重置密码':'首次注册或重置密码','data-activate','text')}${role!=='admin'?btn('repeat-2','切换身份','data-identity','text'):''}</div>`);
  const form=$('#credentials'),fields=$('[data-fields]',form);
  setupPasswordFields(form);
  // A pagehide or institution change clears the form even before the view detaches.
  let revision=0;
  form.addEventListener('reset',()=>revision++);
  const rememberBox=$('[data-remember]',form);
  if(rememberBox){
    const toggle=$('[data-remember-info]',form),info=$('#remember-info',form);
    toggle.onclick=()=>{
      info.hidden=!info.hidden;
      toggle.setAttribute('aria-expanded',String(!info.hidden));
    };
  }
  $('[data-activate]').onclick=()=>{
    if(signal.aborted||!form.isConnected||ctx.role!==role)return;
    if(!teacherInvite)return login(ctx,role,!activate);
    if(!sameTarget(target,invitationTarget(ctx.config)))return chooseRole(ctx);
    // Only this same-role transition may carry a username into the new form.
    let username;
    try{username=accountName(form.elements.username.value);}catch{}
    login(ctx,role,false);
    const next=$('#credentials');
    if(username&&next?.elements.username){
      next.elements.username.value=username;
      next.elements.password.focus();
    }
  };
  if($('[data-identity]'))$('[data-identity]').onclick=()=>chooseRole(ctx);
  if(teacherInvite){
    const filled=$('[data-filled]',form);
    const fill=data=>{
      if(data.role!==role||!sameTarget(target,data))throw new Error('请核对身份和当前机构，再粘贴邀请。');
      form.elements.username.value=data.username;
      form.elements.code.value=data.code;
      filled.hidden=false;
      form.elements.password.focus();
    };
    setupPaste(target,fill,role);
    form.elements.username.oninput=form.elements.code.oninput=()=>{filled.hidden=true;};
    if(invite){fill(invite);invite=null;}
  }
  form.onsubmit=e=>{
    e.preventDefault();
    if(fields.disabled || $('details[open]',form))return;
    runForm(form,async ({username,password,code})=>{
      username=accountName(username);
      if(activate){
        code=invitationCode(bootstrap?ctx.firstCode||'':code);
        if(password.length<10 || password.length>128 || !password.trim())throw new Error('请设置 10 至 128 个字符的密码，不能全是空格。');
        if(form.elements.again.value!==password)throw new Error('两次输入的密码不一致。请再输入一次新密码。');
      }
      const submit=$('[type=submit]',form),buttons=$$('.entry button:not([type=submit])');
      const remember=!!rememberBox?.checked;
      const started=revision;
      const current=()=>revision===started&&!signal.aborted&&form.isConnected&&ctx.role===role;
      const previous=submit.innerHTML;
      fields.disabled=true;
      for(const button of buttons)button.disabled=true;
      submit.textContent=activate?'正在激活…':'正在登录…';
      try{
        // A local port may be reused by a different institution or the demo
        // after restart. Confirm its identity before sending any secret.
        const live=await ctx.api('/api/config'),latest=invitationTarget(live);
        if(!current())return;
        if(role==='leader'&&!teacherRoles(live).includes(role))throw new Error('当前机构未开通组长身份，请联系管理员。');
        if(!sameTarget(latest,target)||latest.mode==='demo'||(rememberBox&&live.meeting)){
          clearCredentials();
          throw new Error('当前机构已切换。请重新连接后再登录。');
        }
        const {me}=await ctx.api(activate?'/api/activate':'/api/login',{username,password,role,...(activate?{code}:{})});
        if(!current())return;
        if(rememberBox&&ctx.canRemember===true&&ctx.rememberLogin){
          if(!me?.id||me.role!==role||(me.username!=null&&String(me.username).toLowerCase()!==username)||
            ctx.config!==config||config.meeting||!sameTarget(target,invitationTarget(config))){
            clearCredentials();
            throw new Error('机构或登录身份已切换，请重新连接后再登录。');
          }
          try{await ctx.rememberLogin?.({role,username,password,remember,userId:me.id});}
          catch{toast('未能更新这台电脑的登录设置。');}
          if(!current())return;
        }
        if(bootstrap)hostCommand('activated');
        ctx.firstCode=null;
        form.reset();
        try{await ctx.afterLogin(me);}
        catch{
          login(ctx,role,false,activate?'已设置密码，课程暂未载入。请用新密码登录。':'课程暂未载入，请检查网络后重新登录。');
        }
      }catch(err){
        if(err.code==='invalid_invite'&&teacherInvite)throw new Error('邀请可能已用过或已过期。已设置过密码？请点「已有账号，去登录」，用原密码登录。首次注册或重置密码时，请核对身份、账号和邀请码，必要时再请管理员重新签发。');
        if(err.code==='invalid_invite')throw new Error('请核对身份、账号和邀请码。已用过或已过期的邀请，请联系管理员重新签发。');
        if(err.status===429)throw new Error('尝试次数较多，请稍后再试。');
        if(!err.status && err.message.includes('尚未确认'))throw new Error(activate?'未能确认激活结果。恢复连接后，请先用新密码登录。':'未能连接到机构，请检查网络后再登录。');
        throw err;
      }finally{
        submit.innerHTML=previous;
        fields.disabled=false;
        for(const button of buttons)button.disabled=false;
      }
    });
  };
  if(embedded && isAdminApp && target.mode==='local' && !activate && !ctx.firstCode && !notice){
    window.addEventListener('st-bootstrap',event=>{
      const code=event.detail?.code;
      if(form.dataset.busy || typeof code!=='string' || !/^[0-9a-f]{30}$/i.test(code))return;
      ctx.firstCode=code;
      login(ctx,'admin',true);
    },{once:true,signal});
    hostCommand('bootstrap-ready');
  }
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
