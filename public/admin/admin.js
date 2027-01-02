import { invitationTarget, formatInvitation, accountName, sameTarget, teacherRoles } from '../invitation.js';
import { $, $$, E, ROLE, icon, btn, ibtn, tag, option, empty, modal, ask, embedded, hostCommand, connection,
  formField, termFull, termName, className, personName, relevant, safeId, toast } from '../base.js';
import { sendMessage, sendTask, editLink } from '../sharing.js';

const button = (action,label,id='',symbol='',kind='text') =>
  btn(symbol,label,`data-ad="${action}" data-key="${E(id)}"`,kind);
const nav = (view,label,symbol='',kind='text') => btn(symbol,label,`data-nav="${view}"`,kind);
const select = (name,label,options,selected='',required=false) =>
  `<label class="field">${E(label)}<select name="${name}" ${required?'required':''}>
   ${options.map(([value,title])=>option(value,title,selected)).join('')}</select></label>`;
const heading = (title,controls='',note='') => `<div class="page-heading">
  <div><h1>${E(title)}</h1>${note?`<p class="ad-sub">${E(note)}</p>`:''}</div>
  <div class="inline wrap">${controls}</div></div>`;
const isAdvisor = u=>u.role==='assistant'||u.role==='leader';
const roleChoices = ctx=>teacherRoles(ctx.config).map(role=>[role,ROLE[role]]);
const advisorLabel = u=>(u.role==='leader'?'组长 · ':'')+u.name;
const userLabel = u=>advisorLabel(u)+' · '+u.username+(u.active?'':'（停用）');
const staff = s=>s.users.filter(u=>u.role!=='admin');
const teacherChoices = (s,role,assigned='')=>[['','暂不分配'],...s.users
  .filter(u=>(role==='assistant'?isAdvisor(u):u.role===role)&&(u.active || u.id===assigned)).map(u=>[u.id,userLabel(u)])];
const classChoices = s=>s.classes.map(c=>[c.id,c.name]);
const status = u=>!u.active ? tag('已停用','quiet') : u.activated ? tag('已激活','green') : tag('待激活','amber');
const userAt = (s,id)=>s.users.find(u=>u.id===id);
const missing = (s,id)=>!userAt(s,id)?.active;
const ownersOf=st=>[st.assistantId,st.secondaryAssistantId].filter(Boolean);
const unassigned = (s,student)=>!ownersOf(student).some(id=>!missing(s,id));
const ownerBadges=(s,st)=>badge(s,st.assistantId)+(st.secondaryAssistantId?'、'+badge(s,st.secondaryAssistantId)+' '+tag('共带','quiet'):'');
const leadBadges=(s,c)=>badge(s,c?.leadId)+(c?.secondaryLeadId?'、'+badge(s,c.secondaryLeadId):'');
const importStars=()=>button('stars','导入打星星榜','','file-spreadsheet','');
const importArchive=()=>button('legacy-setup','从旧档案建班','','folder-input','');
const mainButton = (action,label,symbol='plus')=>button(action,label,'',symbol,'primary');
const stamp = time=>time?new Date(time).toLocaleString('zh-CN',{hour12:false}):'';
const field = (k,label,v,len=60,more='')=>formField(k,label,v,`required maxlength="${len}" ${more}`);
const badge = (s,id)=>id?E(personName(s,id))+(missing(s,id)?' '+tag('已停用','quiet'):''):tag('待分配','amber');
const stats = cards=>`<section class="card ad-stats">${cards.map(([label,n,unit,symbol,target])=>`
  <button type="button" data-nav="${target}"><span>${icon(symbol,18)}${label}</span>
  <strong>${n}</strong><small>${unit}</small></button>`).join('')}</section>`;

function home(ctx) {
  const s=ctx.state, term=s.term, all=relevant(s), users=staff(s);
  const missingAssistants=all.filter(p=>unassigned(s,p)).length;
  const missingLeads=s.classes.filter(c=>missing(s,c.leadId)).length;
  const invites=users.filter(u=>u.active&&!u.activated).length;
  const todo=s.tasks.filter(t=>!t.done).length;
  const start=!term || (!term.archived && !all.length);
  const action=ctx.canSend&&users.some(u=>u.active)?
    button('message','发消息','','send','')+button('roster','分配学生','','user-plus','primary'):'';
  const opening=heading('主控台',(ctx.canSend?importStars():!term?importArchive():'')+action,termFull(term))+
    stats([['老师账号',users.length,'个','contact-round','staff'],['班级',s.classes.length,'个','school','classes'],
      ['在读学生',all.length,'人','users','roster'],['学情记录',s.recordCount??s.records.length,'条','book-open','students']]);
  if(start) {
    const steps=[
      ['terms','开设课程','选年份、季节和期次',!!term,'term'],
      ['staff','邀请老师',invitationTarget(ctx.config).mode==='local'?'先连接机构，再邀请其他电脑上的老师':'开通老师账号，私发邀请',users.some(u=>u.active),'invite'],
      ['classes','建立班级','指定班级与主讲关系',!!s.classes.length,'class'],
      ['roster','加入学生','粘贴名单并选择负责老师',false,'batch']
    ];
    return opening+`<section class="card ad-panel"><h2>准备新学期</h2>
      ${steps.map(([view,title,sub,done,act],i)=>{
        const available=(i<2||!!term)&&(i!==3||!!s.classes.length);
        return `<div class="ad-step"><span class="ad-dot ${done?'ok':''}">${done?icon('check'):i+1}</span>
          <div><strong>${title}</strong><small>${sub}</small></div><span class="spacer"></span>
          ${done?nav(view,'查看'):available?button(act,title,'','arrow-right'):''}</div>`;
      }).join('')}</section>`;
  }
  const line=(target,label,count,pending=false)=>`<button type="button" class="ad-line"
    ${pending?'data-ad="pending"':`data-ad="focus" data-key="${target}"`}><span>${label}</span>
    <b class="${count?'ad-alert':''}">${count}</b>${icon('chevron-right',16)}</button>`;
  const groups=s.classes.map(c=>{
    const students=all.filter(p=>p.classId===c.id),n=students.length;
    const assigned=n-students.filter(st=>unassigned(s,st)).length;
    return {...c,n,assigned};
  }).sort((a,b)=>(b.n-b.assigned)-(a.n-a.assigned)||b.n-a.n);
  const kinds={board:'小黑板',qa:'答疑',checkin:'打卡',family:'家校沟通',assessment:'测评',correction:'订正'};
  const roster=new Map(s.students.map(st=>[st.id,st]));
  const latest=s.records.slice(0,4).map(r=>`<button type="button" class="ad-line ad-recent" data-ad="inspect"
    data-key="${E(r.studentId)}" data-record="${E(r.id)}">
    ${tag(kinds[r.type]||'记录','quiet')}<strong>${E(roster.get(r.studentId)?.name)}</strong>
    <span>${E(r.title)}</span><small>${E(r.date.slice(5).replace('-','/'))}</small>${icon('chevron-right',15)}</button>`).join('');
  return opening+`<div class="ad-split"><div class="ad-main"><div class="card ad-panel">
    <div class="between"><h2>班级分工</h2>${nav('classes','全部班级','arrow-right')}</div>
    <p class="ad-sub">${all.length-missingAssistants} 位学生已有负责老师</p>
    ${groups.slice(0,4).map(c=>`<button type="button" class="ad-class" data-ad="roster" data-key="${E(c.id)}">
      <span><strong>${E(c.name)}</strong><small>主讲　${badge(s,c.leadId)}</small></span>
      <span class="ad-load"><span>${c.assigned} / ${c.n} 人已分配</span>
      <progress aria-label="已有负责老师" max="${c.n||1}" value="${c.assigned}"></progress></span>${icon('chevron-right',16)}</button>`).join('')||empty('没有班级')}
    </div><section class="card ad-panel"><div class="between"><h2>最近归档</h2>${nav('students','学生档案','arrow-right')}</div>
    ${latest||empty('暂时没有教学记录','老师保存后将自动显示。')}</section></div>
    <div class="ad-column"><section class="card ad-panel"><h2>需要关注</h2>
      ${line('roster','学生待分配老师',missingAssistants,true)}${line('classes','班级缺少主讲',missingLeads)}
      ${line('staff','老师尚未激活',invites)}${line('tasks','任务待反馈',todo)}
    </section><section class="card ad-panel"><h2>机构协作</h2><div class="ad-shortcuts">
      ${ctx.canSend?button('task','发任务','','list-checks')+button('publish','分发资料','','link-2'):
        nav('tasks','查看任务','list-checks')+nav('links','查看资料','link-2')}
      ${nav('audit','备份与操作记录','archive')}</div></section></div></div>`;
}

function terms(ctx) {
  const s=ctx.state;
  return heading('课程与学期',mainButton('term','新建学期'))+
    `<section class="card ad-panel">${s.terms.map(t=>`<div class="ad-row">
      <span class="ad-dot">${icon(t.archived?'archive':'calendar-days')}</span>
      <div class="ad-name"><strong>${E(termName(t))}</strong><small>${E(t.subject)}</small></div>
      <div class="inline wrap">${t.id===s.term?.id?tag('当前'):''}${t.archived?tag('已封存','quiet'):''}</div>
      <div class="inline ad-end">${s.term?.id===t.id?'':button('switch',t.archived?'查看档案':'切换学期',t.id)}
      ${button('archive',t.archived?'重新开放':'封存',t.id,t.archived?'archive-restore':'archive')}</div></div>`).join('')
      ||empty('先创建第一个学期','同一季节可设多个期次，名单和成绩分别保存。','calendar-days')}</section>`;
}

function newTerm(ctx) {
  modal('新建学期',`<div class="ad-pair">${formField('year','年份',new Date().getFullYear(),'required min="1900" max="2199"','number')}
    ${select('season','季节',['春','暑','秋','寒'].map(v=>[v,v]),'秋',true)}</div>
    ${field('subject','学科','高中物理')+formField('phase','期次（可选）','','maxlength="40" placeholder="例如 寒假一期"')}
    <p class="ad-hint">新学期的名单和记录独立保存。统一课程的老师可以同时带多个年级。</p>`,
    {submit:'创建并进入',onSubmit:async values=>{
      const {term}=await ctx.api('/api/terms',{...values,year:Number(values.year)});
      await ctx.switchTerm(term.id);
      toast('已进入 '+termFull(term));
    }});
}

function toggleTerm(ctx,id) {
  const term=ctx.state.terms.find(t=>t.id===id);
  if(!term)return;
  const action=term.archived?'重新开放':'封存';
  ask(action+'学期',termFull(term)+(term.archived?' 将允许老师继续提交本期资料。':
    ' 的名单、任务和学习记录将转为只读。老师仍能从设置查看历史档案。'),action,async()=>{
    await ctx.api('/api/terms/'+safeId(id),{archived:!term.archived},'PATCH');
    await ctx.refresh();
    toast('学期已'+action);
  });
}

function practiceCard({user,code}) {
  const d=modal('本机练习账号',`<p class="note">仅限本机，请勿转发。练习码只显示这一次。</p>
    <dl class="ad-local-invite" data-local-invite>
      <dt>身份</dt><dd data-local-role></dd>
      <dt>账号</dt><dd data-local-username></dd>
      <dt>一次性码</dt><dd data-local-code></dd>
    </dl>
    <p class="ad-hint">点「打开教师端」，选择上面的身份，再点「首次注册或重置密码」。填入账号和一次性码，设置练习密码。</p>`,
    {foot:btn('','完成','data-dismiss')+btn('external-link','打开教师端','data-local-teacher','primary'),onClose:clear});
  const open=$('[data-local-teacher]',d);
  $('[data-local-role]',d).textContent=ROLE[user.role];
  $('[data-local-username]',d).textContent=user.username;
  $('[data-local-code]',d).textContent=code;
  open.onclick=()=>{
    if(!hostCommand('teacher-window'))window.open('/','_blank','noopener,noreferrer');
  };
  function clear(){
    for(const field of $$('[data-local-invite] dd',d))field.textContent='';
    open.onclick=null;
    window.removeEventListener('pagehide',clear);
  }
  window.addEventListener('pagehide',clear,{once:true});
}

function issueCard(target,result) {
  if(target.mode==='local')return practiceCard(result);
  const {user}=result;
  const demo=target.mode==='demo';
  const note=demo?'仅供本机演示，不能加入正式机构。':
    '请单独发给'+user.name+'。对方设置密码后，邀请码即失效。';
  const d=modal(user.name+'的邀请',`<p>${E(note)}</p>
    <textarea readonly class="ad-invite" rows="10" aria-label="邀请内容" autocomplete="off" spellcheck="false"></textarea>
    <p class="ad-hint" role="status" data-copy-result>关闭后无法再查看，可到「老师账号」重新签发。</p>`,
    {foot:btn('','完成','data-dismiss')+btn('copy','复制邀请','data-copy','primary'),onClose:clear});
  const area=$('.ad-invite',d),copy=$('[data-copy]',d),status=$('[data-copy-result]',d);
  area.value=formatInvitation(target,result);
  function clear(){
    area.value='';
    copy.onclick=null;
    window.removeEventListener('pagehide',clear);
  }
  window.addEventListener('pagehide',clear,{once:true});
  copy.onclick=async()=>{
    copy.disabled=true;
    try {
      await navigator.clipboard.writeText(area.value);
      status.textContent=demo?'已复制。仅供本机使用。':'已复制邀请，请单独发给本人。';
    } catch {
      if(!d.open)return;
      area.focus();area.select();
      status.textContent='已选中，请按 Ctrl + C 或 ⌘ + C 复制。';
    }finally{copy.disabled=false;}
  };
}

async function issue(ctx,target,dialog,path,values) {
  const config=await ctx.api('/api/config');
  if(!dialog.open)return;
  if(values.role&&!teacherRoles(config).includes(values.role))throw new Error('当前机构未开通这一身份，请重新选择。');
  if(!sameTarget(target,invitationTarget(ctx.config))||!sameTarget(target,invitationTarget(config))){
    throw new Error('当前机构已切换。请重新登录后再签发。');
  }
  const result=await ctx.api(path,values);
  issueCard(target,result);
  // The write has succeeded. A failed refresh must not leave another issue
  // action behind the single-use invitation.
  void ctx.refresh().catch(()=>toast(target.mode==='local'?'本机练习码已生成，请稍后刷新名单。':
    '邀请已生成，名单暂未刷新。请先复制邀请，稍后再刷新名单。'));
}

function invite(ctx,user) {
  const target=invitationTarget(ctx.config);
  if(target.mode!=='local')return issueForm(ctx,user,target);
  const d=modal('当前未连接机构',`<p class="note">要邀请其他电脑上的老师，请先连接机构，核对课程和账号。</p>
    <p class="ad-hint">练习账号仅限本机，资料不会同步到机构。</p>`,
    {foot:btn('','取消','data-dismiss','text')+btn('','仅在本机练习','data-invite-practice')+
      btn('network','连接机构','data-invite-connect','primary')});
  $('[data-invite-connect]',d).onclick=()=>{d.close();connection();};
  $('[data-invite-practice]',d).onclick=()=>{d.close();issueForm(ctx,user,target);};
}

function issueForm(ctx,user,target) {
  const local=target.mode==='local';
  if(user) {
    return ask(local?'重新签发本机练习码':'重新签发邀请码','确认给'+user.name+'（'+ROLE[user.role]+' · '+user.username+'）重新签发？旧密码和原邀请码会立即失效，已登录的设备也会退出。','重新签发',
      (_values,_form,d)=>issue(ctx,target,d,'/api/users/'+safeId(user.id)+'/invite',{}));
  }
  const note=target.mode==='demo'?'当前是本机体验，请只用虚构姓名和账号。':local?
    '仅在本机练习，请使用虚构姓名和账号。':
    '只需私发邀请，老师会自行设置密码。';
  modal(local?'新建本机练习账号':'邀请老师',field('name','姓名','',60,'autocomplete="off" autofocus')+
    select('role','身份',roleChoices(ctx),'assistant',true)+
    field('username','登录账号','',48,'minlength="2" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="例如 lu.teacher"')+
    '<p class="ad-hint">账号可用字母、数字和 . _ @ -。'+note+'</p>',
    {submit:local?'生成本机练习码':'生成邀请码',onSubmit:(values,_form,d)=>issue(ctx,target,d,'/api/users',{...values,username:accountName(values.username)})});
}

function editStaff(ctx,u) {
  const active=relevant(ctx.state);
  const affected=u.role==='lead'?ctx.state.classes.filter(c=>c.leadId===u.id||c.secondaryLeadId===u.id).length:active.filter(s=>ownersOf(s).includes(u.id)).length;
  const builtIn=ctx.config.accounts?.some(a=>a.username===u.username);
  const d=modal('管理老师账号',`<p class="metadata">${ROLE[u.role]} · ${E(u.username)} ${status(u)}</p>
    ${field('name','姓名',u.name)}
    <div class="ad-account">${u.active&&!builtIn?button('reissue','重新签发邀请码','','key-round'):''}
      ${button('disable',u.active?'停用账号':'重新启用','',u.active?'user-round-minus':'user-round-check',u.active?'text danger':'text')}</div>`,
    {submit:'保存姓名',onSubmit:async ({name})=>{
      await ctx.api('/api/users/'+safeId(u.id),{name},'PATCH');
      await ctx.refresh();toast('已保存姓名');
    }});
  d.onclick=e=>{
    const target=e.target.closest('[data-ad]');
    if(!target)return;
    d.close();
    if(target.dataset.ad==='reissue')return invite(ctx,u);
    const action=u.active?'停用':'启用';
    ask(action+'账号',u.active?`确定停用 ${u.name} 的账号？所有学期的登录权限立即收回。本期关联 ${affected} ${u.role==='lead'?'个班级':'名学生'}，分工和记录仍保留，请及时转交。`:
      `确定重新启用 ${u.name}？原有分工将恢复可见。若未激活，请再签发邀请码。`,action,async()=>{
        await ctx.api('/api/users/'+safeId(u.id),{active:!u.active},'PATCH');
        await ctx.refresh();toast('账号已'+action);
      });
  };
}

function classroom(ctx,c) {
  const s=ctx.state,termId=s.term.id;
  modal(c?'编辑班级':'新建班级',field('name','班级名称',c?.name||'',100,'placeholder="例如 高二物理 A 班" autofocus')+
    select('leadId','主讲老师',teacherChoices(s,'lead',c?.leadId),c?.leadId??'')+
    (s.features?.multiLead?select('secondaryLeadId','共同主讲（可选）',teacherChoices(s,'lead',c?.secondaryLeadId),c?.secondaryLeadId??'')+
      '<p class="ad-hint">两位主讲都能查看本班学情、布置任务。同一份档案只保存一次。</p>':'')+
    `<p class="ad-hint">${c?'更换主讲后，新主讲可只读查看本班档案，原主讲不再看到本班。':'可以先创建班级，再到老师账号邀请主讲。'}</p>`,
    {submit:c?'保存班级':'创建班级',onSubmit:async values=>{
      if(s.features?.multiLead){
        if(values.secondaryLeadId&&(!values.leadId||values.leadId===values.secondaryLeadId))
          throw new Error('请先选一位主讲，再为共同授课的班级选择另一位老师。');
        values.secondaryLeadId=values.secondaryLeadId||null;
        if(c)values.previousSecondaryLeadId=c.secondaryLeadId??null;
      }
      await ctx.api('/api/classes'+(c?'/'+safeId(c.id):''),{...values,termId},c?'PATCH':'POST');
      await ctx.refresh();toast(c?'班级已更新':'班级已创建');
    }});
}
function editStudent(ctx,student) {
  const s=ctx.state,termId=s.term.id, old=student;
  const selectedClass=student?.classId||ctx.params.classId||s.classes[0]?.id;
  const d=modal(old?'编辑与转交':'新增学生',`<div class="ad-pair">${field('name','学生姓名',old?.name||'',60,'autofocus')}
    ${field('code','学号',old?.code||'',60,'placeholder="保留前导零"')}</div>
    ${select('classId','班级',classChoices(s),selectedClass,true)}
    ${select('assistantId','负责老师',teacherChoices(s,'assistant',old?.assistantId),old?.assistantId||'')}
    ${s.features?.multiAssistant?select('secondaryAssistantId','共带老师（可选）',teacherChoices(s,'assistant',old?.secondaryAssistantId),old?.secondaryAssistantId||''):''}
    ${formField('aliases','别名（可选）',old?.aliases?.join('、')||'','placeholder="ClassIn 昵称或其他称呼，用顿号分隔"')}
    <p data-change class="ad-hint" role="status"></p>`,
    {submit:old?'保存分配':'确认新增',onSubmit:async values=>{
      if(s.features?.multiAssistant){
        if(values.secondaryAssistantId&&(!values.assistantId||values.assistantId===values.secondaryAssistantId))
          throw new Error('共带时需选择两位不同的负责老师。');
        values.secondaryAssistantId=values.secondaryAssistantId||null;
      }
      const aliases=values.aliases.split(/[、,，;；|]/).map(v=>v.trim()).filter(Boolean);
      await ctx.api('/api/students'+(old?'/'+safeId(old.id):''),{...values,termId,aliases,
        ...(old?{epoch:old.epoch}:{})},old?'PATCH':'POST');
      await ctx.refresh();toast(old?'分工和学生资料已保存':'学生已加入');
    }});
  function hint(){
    const form=$('form',d).elements;
    const c=s.classes.find(c=>c.id===form.classId.value),lead=[c?.leadId,c?.secondaryLeadId].filter(Boolean).map(id=>personName(s,id)).join('、')||'待分配';
    const changed=old&&(old.classId!==form.classId.value||(old.assistantId||'')!==form.assistantId.value||(old.secondaryAssistantId||'')!==(form.secondaryAssistantId?.value||''));
    $('[data-change]',d).textContent='主讲　'+lead+'。'+(form.secondaryAssistantId?.value?'两位负责老师共用一份档案，跟课单独确认。':'')+
      (changed?'确认后按新分工同步。原图、讲评和作者都会保留。':'同一学期内学号唯一，同名学生请仔细核对。');
  }
  d.addEventListener('change',hint);hint();
}

function toggleStudent(ctx,student) {
  const termId=ctx.state.term.id;
  const action=student.active?'办理退出':'恢复在读';
  ask(action,student.name+'（'+student.code+'）'+(student.active?
    '退出本学期后，负责老师和主讲都将无法访问该档案。主控台保留全部历史，可恢复在读。':
    '将恢复到原班级和负责老师名下，档案会对相关老师重新开放。'),action,async()=>{
    await ctx.api('/api/students/'+safeId(student.id),{termId,epoch:student.epoch,active:!student.active},'PATCH');
    await ctx.refresh();toast(student.active?'学生已退出，历史记录仍保留':'已恢复在读');
  });
}

function parseList(source,students) {
  const incoming=[], seen=new Set(students.map(x=>x.code.normalize('NFKC').toLowerCase()));
  const lines=source.split(/\r?\n/);
  for(const [i,line] of lines.entries()){
    if(!line.trim())continue;
    const parts=(line.includes('\t')?line.split('\t'):line.trim().split(/[,，]|\s+/)).map(x=>x.trim());
    if(i===0&&['学号','编号'].includes(parts[0])&&parts[1]==='姓名')continue;
    const [code,name,alias]=parts;
    if(!code||!name||parts.length>3)throw new Error('第 '+(i+1)+' 行需要「学号、姓名」，第三列可填别名。');
    const key=code.normalize('NFKC').toLowerCase();
    if(seen.has(key))throw new Error('第 '+(i+1)+' 行学号 '+code+' 重复，请检查名单或已退出的学生。');
    seen.add(key);
    incoming.push({code,name,aliases:alias?alias.split(/[、;；|]/).map(s=>s.trim()).filter(Boolean):[]});
  }
  if(incoming.length>1500)throw new Error('一次最多导入 1500 人，请分批粘贴。');
  return incoming;
}

function batch(ctx) {
  const s=ctx.state,termId=s.term.id;
  const d=modal('批量加入学生',select('classId','加入班级',classChoices(s),ctx.params.classId||s.classes[0]?.id,true)+
    select('assistantId','负责老师',teacherChoices(s,'assistant'),ctx.params.assistantId||'')+
    formField('rows','粘贴名单','','rows="6" required placeholder="学号&#9;姓名&#9;别名（可选）&#10;A001&#9;小禾&#10;A002&#9;沐川"','textarea')+
    `<p class="ad-hint" role="status" data-preview></p>`,
    {submit:'确认加入',onSubmit:async ({classId,assistantId,rows})=>{
      const students=parseList(rows,s.students).map(r=>({...r,classId,assistantId}));
      if(!students.length)throw new Error('请至少粘贴一位学生。');
      await ctx.api('/api/students/batch',{termId,students});
      await ctx.refresh();toast('已加入 '+students.length+' 位学生');
    }});
  const entry=$('textarea',d),submit=$('[type=submit]',d),preview=$('[data-preview]',d);
  function update(){
    submit.disabled=true;
    try{
      const rows=parseList(entry.value,s.students);
      preview.textContent=rows.length?`共 ${rows.length} 人，${rows.slice(0,3).map(r=>r.name).join('、')}${rows.length>3?'等':''}。请确认班级与负责老师。`:
        '从表格复制学号和姓名两列，每行一人。学号重复时整批保留原状。';
      submit.disabled=!rows.length;
    }catch(error){preview.textContent=error.message;}
  }
  entry.oninput=update;update();
}

function transfer(ctx,rows) {
  const s=ctx.state,termId=s.term.id;
  const sample=rows.slice(0,4).map(st=>st.name+'（'+st.code+'）').join('、');
  modal('批量转交学生',`<p>${E(sample)}${rows.length>4?'等':''}，共 ${rows.length} 人。</p>
    ${select('assistantId','接手老师',[['','选择负责老师'],...teacherChoices(s,'assistant').slice(1)],'',true)}
    ${rows.some(r=>r.secondaryAssistantId)?'<p class="ad-hint">共带学生保留另一位老师。若接手人已是共带老师，只交换两人的顺序。</p>':''}
    <p class="ad-hint">原图和历史记录随学生转交。若名单已变化，整批暂不调整。</p>`,
    {submit:'确认转交',onSubmit:async ({assistantId})=>{
      const students=rows.map(({id,epoch,assistantId:previous,secondaryAssistantId:other})=>({id,epoch,
        ...(other?{secondaryAssistantId:other===assistantId?previous:other}:{})}));
      await ctx.api('/api/students/transfer',{termId,students,assistantId});
      await ctx.refresh();toast('已更新 '+rows.length+' 位学生的分工');
    }});
}

const filter=(title,key,values,active)=>`<select aria-label="${title}" data-filter="${key}">${
  values.map(([value,label])=>option(value,label,active||'')).join('')}</select>`;
const cell=(value,label='',cls='')=>`<td class="${cls}" data-label="${label}">${value}</td>`;
const pair=(name,sub)=>`<strong>${E(name)}</strong><small>${E(sub)}</small>`;
const grid=(cols,body)=>`<table class="ad-table"><thead><tr>${cols.map(c=>`<th scope="col">${c}</th>`).join('')}</tr>
  </thead><tbody>${body}</tbody></table>`;
const row=(...cells)=>`<tr>${cells.join('')}</tr>`;

function directory(ctx,page){
  const s=ctx.state,editing=ctx.canSend, q=ctx.params, size=40;
  const staffList=staff(s), active=relevant(s), adults=s.users;
  const search=`<label class="ad-query">${icon('search',16)}<input type="search" data-filter="q" value="${E(q.q||'')}"
    placeholder="搜索姓名、班级或编号" aria-label="搜索"></label>`;
  let title,controls='',filters='',columns,rows,format,none;
  const match=(...words)=>words.join(' ').toLowerCase().includes((q.q||'').trim().toLowerCase());
  const pick=ctx.view==='roster'&&editing;
  const selected=new Set();
  let shown=[];
  if(ctx.view==='staff'){
    title='老师账号';
    controls=(embedded&&!ctx.config.demo?button('teacher-window','打开教师端','','external-link'):'')+
      mainButton('invite','邀请老师','user-plus');
    filters=filter('身份','role',[['','所有身份'],...roleChoices(ctx)],q.role)+
      filter('激活状态','status',[['','全部状态'],['pending','待激活'],['on','已激活'],['off','已停用']],q.status);
    columns=['老师 · 账号','身份','本期分工','状态','操作'];
    none='还没有老师账号';
    rows=()=>staffList.filter(u=>match(u.name,u.username)&&(!q.role||u.role===q.role)&&
      (!q.status||q.status===(!u.active?'off':u.activated?'on':'pending')));
    format=u=>row(cell(pair(u.name,u.username)),cell(ROLE[u.role],'身份'),
      cell(u.role==='lead'?s.classes.filter(c=>c.leadId===u.id||c.secondaryLeadId===u.id).length+' 个班级':
        active.filter(st=>ownersOf(st).includes(u.id)).length+' 位学生','本期分工'),cell(status(u),'状态'),
      cell(button('staff','管理',u.id,'settings-2'),'','ad-actions'));
  }else if(ctx.view==='classes'){
    title='班级与主讲';controls=editing?mainButton('class','新建班级'):'';
    filters=filter('主讲','leadId',[['','全部主讲'],['pending','待分配'],...adults.filter(u=>u.role==='lead').map(u=>[u.id,u.name])],q.leadId);
    columns=['班级','主讲','负责老师','学生','操作'];none='本期还没有班级';
    rows=()=>s.classes.filter(c=>match(c.name,personName(s,c.leadId),personName(s,c.secondaryLeadId))&&
      (!q.leadId||(q.leadId==='pending'?missing(s,c.leadId):q.leadId===c.leadId||q.leadId===c.secondaryLeadId)));
    format=c=>{
      const list=active.filter(st=>st.classId===c.id);
      const names=new Set(list.flatMap(ownersOf).filter(id=>!missing(s,id)));
      return row(cell(`<strong>${E(c.name)}</strong>`),cell(leadBadges(s,c),'主讲'),cell(names.size+' 人','负责老师'),
        cell(list.length+' 人','学生'),cell(button('roster','名单',c.id)+(names.size?button('duties','跟课分工',c.id):'')+(editing?button('class','编辑',c.id):''),'','ad-actions'));
    };
  }else{
    title='学生分配';
    controls=editing?(s.classes.length?button('batch','批量加入','','clipboard-list','')+mainButton('student','新增学生','user-plus'):
      nav('classes','先建班级','school','primary')):'';
    if(!s.term?.archived)controls=(editing?importStars():'')+importArchive()+
      (editing&&s.features?.institutionalHandoff&&s.classes.length?button('handoff','交接历史记录','','history',''):'')+controls;
    filters=filter('班级','classId',[['','全部班级'],...classChoices(s)],q.classId)+
      filter('负责老师','assistantId',[['','全部负责老师'],...adults.filter(isAdvisor).map(u=>[u.id,advisorLabel(u)])],q.assistantId)+
      filter('学生状态','status',[['','在读学生'],['pending','待分配老师'],['off','已退出']],q.status);
    columns=[...(pick?['<input type="checkbox" aria-label="全选本页" data-all>']:[]),'学生 · 学号','班级','主讲','负责老师','操作'];
    none='本期还没有学生';
    rows=()=>s.students.filter(st=>(q.status==='off'?!st.active:st.active&&(q.status!=='pending'||unassigned(s,st)))&&
      (!q.classId||st.classId===q.classId)&&(!q.assistantId||ownersOf(st).includes(q.assistantId))&&
      match(st.code,st.name,...st.aliases,className(s,st.classId),...ownersOf(st).map(id=>personName(s,id))));
    format=st=>{
      const c=s.classes.find(c=>c.id===st.classId);
      return row(...(pick?[cell(st.active?`<input type="checkbox" data-pick="${E(st.id)}" aria-label="选择${E(st.name)}" ${selected.has(st.id)?'checked':''}>`:'','','ad-check')]:[]),
        cell(`<button type="button" class="ad-person" data-ad="profile" data-key="${E(st.id)}">${pair(st.name,st.code)}</button>`),
        cell(E(c?.name),'班级'),cell(leadBadges(s,c),'主讲'),cell(ownerBadges(s,st),'负责老师'),
        cell(editing?((st.active?button('student','编辑与转交',st.id):'')+button('exit',st.active?'退出':'恢复',st.id,'',st.active?'text danger':'text')):
          (st.active?button('profile','查看',st.id):tag('已退出','quiet')),'','ad-actions'));
    };
  }
  page.innerHTML=heading(title,controls,ctx.view==='staff'?'账号在所有学期通用':termFull(s.term))+
    `<section class="card ad-panel"><div class="ad-controls">${search}${filters}</div>
      <div data-list></div></section>`;
  if(ctx.view==='staff')$('[type=search]',page).placeholder='搜索姓名或登录账号';
  if(ctx.view==='classes')$('[type=search]',page).placeholder='搜索班级或主讲';
  const root=$('[data-list]',page);
  function marked(){
    const all=$('[data-all]',root),visible=shown.filter(st=>st.active);
    const count=visible.filter(st=>selected.has(st.id)).length;
    if(all){all.disabled=!visible.length;all.checked=count>0&&count===visible.length;all.indeterminate=count>0&&count<visible.length;}
    const block=$('[data-selected]',root);
    if(block) {
      block.hidden=!selected.size;
      block.innerHTML=`<span>已选 ${selected.size} 人</span>${button('clear','取消选择')}${button('transfer','转交学生','','arrow-right-left','primary')}`;
    }
  }
  function render(){
    const items=rows(),max=Math.max(1,Math.ceil(items.length/size));
    q.index=Math.max(0,Math.min(max-1,q.index||0));
    shown=items.slice(q.index*size,(q.index+1)*size);
    root.innerHTML=`<div class="ad-result"><small>共 ${items.length} ${ctx.view==='classes'?'个班级':'人'}</small>
      <div class="inline wrap" data-selected hidden></div>${max>1?`<div class="inline">
        ${ibtn('chevron-left','上一页','data-page="-1" '+(!q.index?'disabled':''))}
        <small>${q.index+1} / ${max}</small>${ibtn('chevron-right','下一页','data-page="1" '+(q.index+1>=max?'disabled':''))}</div>`:''}</div>`+
      (items.length?grid(columns,shown.map(format).join('')):empty(q.q||filters&&Object.keys(q).some(k=>k!=='index'&&q[k])?'未找到符合条件的内容':none));
    marked();
  }
  for(const el of $$('[data-filter]',page)){
    el.oninput=()=>{q[el.dataset.filter]=el.value;q.index=0;selected.clear();render();};
  }
  root.onchange=e=>{
    const t=e.target;
    for(const item of (t.hasAttribute('data-all')?$$('[data-pick]',root):t.hasAttribute('data-pick')?[t]:[])){
      item.checked=t.checked;
      if(item.checked)selected.add(item.dataset.pick);else selected.delete(item.dataset.pick);
    }
    marked();
  };
  root.onclick=e=>{
    const hit=e.target.closest('button');
    if(!hit)return;
    if(hit.dataset.page){q.index+=Number(hit.dataset.page);render();}
    if(hit.dataset.ad==='clear'){selected.clear();render();}
    if(hit.dataset.ad==='transfer')transfer(ctx,active.filter(st=>selected.has(st.id)));
  };
  render();
}

const actions={
  'admin.init':'开通主控台','admin.refresh':'更新初次开通码','admin.reset':'重签管理员邀请','demo.seed':'建立体验学期',
  'user.create':'新增老师','user.invite':'重新签发','user.update':'修改姓名',
  'user.enable':'启用账号','user.disable':'停用账号',activate:'激活账号',password:'更换密码',
  'term.create':'创建学期','term.open':'重新开放','term.archive':'封存学期',
  'class.create':'新建班级','class.update':'更新班级','student.create':'新增学生',
  'student.transfer':'转交学生','student.update':'更新学生','student.exit':'学生退出',
  'student.restore':'恢复在读','record.create':'归档记录','record.update':'修订记录',
  'task.create':'发出任务','task.feedback':'反馈任务','message.send':'发送消息',
  'link.publish':'更新资料','backup.create':'创建快照'
};
const bytes=n=>n<1048576?Math.ceil(n/1024)+' KB':(n/1048576).toFixed(1)+' MB';

function logs(ctx,page) {
  const s=ctx.state;
  function line(event) {
    const target=event.targetId, extra=event.detail||{}, k=event.action;
    const term=s.terms.find(t=>t.id===event.termId);
    const student=s.students.find(a=>a.id===(extra.studentId||target));
    let name=student?student.name+' · '+student.code:'';
    if(k==='student.transfer'){
      const changedClass=extra.previousClass!==extra.classId;
      const desc=changedClass?className(s,extra.previousClass,'原班级')+' → '+className(s,extra.classId,'新班级'):
        personName(s,extra.previousAssistant)+' → '+personName(s,extra.assistantId);
      name=(name?name+'　':'')+desc;
    }else if(k.startsWith('user.'))name=personName(s,target,'');
    else if(k.startsWith('class.'))name=className(s,target);
    else if(k==='message.send')name=extra.count+' 位老师';
    else if(k==='task.create')name=personName(s,extra.toId);
    else if(k==='backup.create')name='手动快照';
    const label=[name,term?termFull(term):''].filter(Boolean).join(' · ');
    return row(cell(pair(actions[k]||'更新记录',label)),cell(E(personName(s,event.actorId,'系统')),'操作人'),
      cell(E(stamp(event.createdAt)),'时间'));
  }
  page.innerHTML=heading('备份与操作记录',mainButton('snapshot','创建快照','archive'))+
   `<section class="card ad-panel"><h2>数据快照</h2>
    <p class="ad-sub">${ctx.config.demo?'体验库提供手动及升级前快照。':'每天自动保存，保留最近 14 份。手动及升级前快照单独留存。'}快照保存在服务端，包含全部学期及原图。</p>
    <div data-copies aria-live="polite"><p class="ad-hint">正在读取…</p></div></section>
    <section class="card ad-panel ad-history"><div class="between wrap"><h2>操作记录</h2>
    <small>全机构 · 最近 ${s.audit?.length||0} 条</small></div>
    ${s.audit?.length?grid(['操作与对象','操作人','时间'],s.audit.map(line).join('')):empty('暂无操作记录')}</section>`;
  const output=$('[data-copies]',page);
  ctx.api('/api/backups').then(({backups})=>{
    if(!output.isConnected)return;
    const item=b=>`<div class="ad-copy"><span>${tag(b.name.startsWith('auto-')?'自动':b.name.startsWith('upgrade-')?'升级前':'手动','quiet')}
      ${E(stamp(b.createdAt))} · ${E(bytes(b.size))}</span><small>${E(b.name)}</small></div>`;
    output.innerHTML=backups.slice(0,3).map(item).join('')+(backups.length>3?
      `<details><summary>另外 ${backups.length-3} 份快照</summary>${backups.slice(3).map(item).join('')}</details>`:'')
      ||'<p class="ad-hint">尚无快照，可点击右上角创建第一份。</p>';
  }).catch(error=>{output.textContent=error.message;});
}

export function renderAdmin(ctx,page) {
  const s=ctx.state, view=ctx.view;
  if(s.me?.role!=='admin'){page.innerHTML=empty('请使用管理员账号登录');return;}
  page.classList.add('st-admin');
  if(view==='terms')page.innerHTML=terms(ctx);
  else if(['staff','classes','roster'].includes(view))directory(ctx,page);
  else if(view==='audit')logs(ctx,page);
  else page.innerHTML=home(ctx);
  page.onclick=async e=>{
    const el=e.target.closest('[data-ad]');
    if(!el)return;
    const id=el.dataset.key,act=el.dataset.ad;
    const st=s.students.find(p=>p.id===id);
    try {
      switch(act) {
        case 'term': return newTerm(ctx);
        case 'archive': return toggleTerm(ctx,id);
        case 'switch': await ctx.switchTerm(id);return;
        case 'teacher-window': if(embedded&&!ctx.config.demo)hostCommand('teacher-window');return;
        case 'invite': return invite(ctx);
        case 'staff': return editStaff(ctx,userAt(s,id));
        case 'class': return classroom(ctx,s.classes.find(c=>c.id===id));
        case 'roster': return ctx.go('roster',id?{classId:id}:{});
        case 'pending': return ctx.go('roster',{status:'pending'});
        case 'focus': return ctx.go(id,id==='staff'?{status:'pending'}:id==='classes'?{leadId:'pending'}:{});
        case 'inspect': return ctx.go('student',{id,recordId:el.dataset.record});
        case 'profile': return ctx.go('student',{id});
        case 'student': return editStudent(ctx,st);
        case 'exit': return toggleStudent(ctx,st);
        case 'batch': return batch(ctx);
        case 'handoff': {
          const termId=s.term?.id,adminId=s.me?.id;
          if(!ctx.canSend||!s.features?.institutionalHandoff)return;
          el.disabled=true;
          const {openHandoff}=await import('./handoff.js');
          if(el.isConnected&&ctx.state.me?.id===adminId&&ctx.state.term?.id===termId)await openHandoff(ctx);
          return;
        }
        case 'legacy-setup': {
          el.disabled=true;
          const {openLegacySetup}=await import('./legacy-setup.js');
          if(el.isConnected&&ctx.state.me?.id===s.me.id)await openLegacySetup(ctx);
          return;
        }
        case 'duties': {
          el.disabled=true;
          const {showDuties}=await import('./duties.js');
          if(el.isConnected&&ctx.state.me?.id===s.me.id)showDuties(ctx,id);
          return;
        }
        case 'stars': {
          const termId=s.term?.id,adminId=s.me?.id;
          el.disabled=true;
          const [{openRoster},{commitRoster}]=await Promise.all([import('./roster-ui.js'),import('./roster-submit.js')]);
          if(!el.isConnected||!ctx.canSend||ctx.state.me?.id!==adminId||ctx.state.term?.id!==termId)return;
          const preview={...ctx.state},config=ctx.config;
          openRoster({...ctx,get config(){return ctx.config;},state:preview,
            commitRoster:(plan,progress)=>commitRoster(ctx,plan,progress,preview,config),
            showRosterInvite:issueCard});
          return;
        }
        case 'message': return sendMessage(ctx);
        case 'publish': return editLink(ctx,'feishu');
        case 'task': return sendTask(ctx);
        case 'snapshot':
          el.disabled=true;
          await ctx.api('/api/backups',{});
          await ctx.refresh();toast('已在服务端创建快照');return;
      }
    }catch(error){toast(error.message);}
    finally{el.disabled=false;}
  };
  return ()=>{page.onclick=null;};
}
