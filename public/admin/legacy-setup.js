
import {$, E, btn, modal, option, showError, tag, termFull, toast} from '../base.js';
import {invitationTarget, sameTarget, accountName} from '../invitation.js';
import {readLegacyFolder} from '../learning/legacy.js';
import {fold} from '../learning/model.js';

const ensure=(ok,message)=>{if(!ok)throw new Error(message);};
const compact=value=>fold(value).replace(/\s+/g,'');
const sameCourse=(a,b)=>a && ['year','season','phase','subject'].every(k=>a[k]===b[k]);
const changed='机构、账号、课程或名单已变动，请重新核对后再建档。';
const fields=o=>[o.name,o.code,o.className];
const validLeader=u=>u.role==='leader' && u.active;
const teacherLabel=u=>u.name+' · '+u.username+(u.activated===false?'（待激活）':'');

async function generatedCode(s) {
  if(/^student-[a-f0-9]{24}$/.test(s.legacyStudentId))return 'LG-'+s.legacyStudentId.slice(8).toUpperCase();
  // 通用迁移包没有旧学号时，用固定的班级和姓名生成可重复核对的编号。
  ensure(globalThis.crypto?.subtle,'请通过本机工作台或机构 HTTPS 地址打开。');
  const data=new TextEncoder().encode(JSON.stringify([compact(s.className),compact(s.name)]));
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  return 'LG-'+Array.from(bytes.slice(0,12),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
}

export async function readSetupFolder(files) {
  const pack=await readLegacyFolder(files,{rosterOnly:true});
  ensure(pack.term?.subject,'建档需要清单写明年份、季节和学科。');
  ensure(!pack.term.phase || pack.term.phase==='正式','仅支持正式期次，不能从实验或其他期次建档。');
  const term={...pack.term,phase:'正式'};
  const students=[];
  for(const [i,s] of pack.students.entries()) {
    ensure(s.className,'第 '+(i+1)+' 位学生缺少班级，请先补齐班名。');
    const code=s.code?s.code.normalize('NFKC'):await generatedCode(s);
    ensure(code.length<=60 && !fields(s).some(value=>/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(value)),
      '第 '+(i+1)+' 位学生的学号、姓名或班级格式不正确。');
    students.push({name:s.name,className:s.className,code,generated:!s.code});
  }
  return {term,students,ownerName:pack.ownerName,ownerUsername:pack.ownerUsername?accountName(pack.ownerUsername):''};
}

function sessionFor(ctx) {
  const me=ctx.state?.me;
  ensure(me?.id && me.role==='admin' && me.active && ctx.role==='admin','请使用主控台管理员账号。');
  return {id:me.id,username:me.username,target:invitationTarget(ctx.config)};
}
function checkSession(ctx,session) {
  const current=sessionFor(ctx);
  ensure(current.id===session.id && current.username===session.username && sameTarget(current.target,session.target),changed);
}
async function currentState(ctx,pack,session,termId) {
  checkSession(ctx,session);
  const config=await ctx.api('/api/config');
  ensure(sameTarget(invitationTarget(config),session.target),changed);
  const fetchState=async id=>{
    checkSession(ctx,session);
    const state=await ctx.api('/api/state?compact=1'+(id?'&termId='+encodeURIComponent(id):''));
    checkSession(ctx,session);
    const me=state.me;
    ensure(me?.active && me.role==='admin' && me.id===session.id && me.username===session.username,changed);
    return state;
  };
  let state=await fetchState(termId);
  const terms=state.terms.filter(t=>sameCourse(t,pack.term));
  ensure(terms.length<2,'存在多个相同学期，请先核对课程。');
  const term=terms[0];
  if(!term)return {term:null,classes:[],students:[],users:state.users};
  ensure(!term.archived,'对应的正式学期已封存，请先到课程与学期核对。');
  if(state.term?.id!==term.id)state=await fetchState(term.id);
  ensure(state.term?.id===term.id && !state.term.archived && sameCourse(state.term,pack.term) &&
    state.students.every(s=>s.termId===term.id) && state.classes.every(c=>c.termId===term.id),changed);
  return state;
}

function rosterPlan(pack,state,session,chosen='') {
  const leaders=state.users.filter(u=>validLeader(u) && (!pack.ownerUsername || u.username===pack.ownerUsername)
    && (!pack.ownerName || u.name===pack.ownerName));
  ensure(leaders.length,pack.ownerName || pack.ownerUsername?'找不到迁移包指定的在岗组长，请先核对账号和姓名。':
    '还没有在岗组长，请先到老师账号开通或启用组长。');
  const leader=chosen?leaders.find(u=>u.id===chosen):leaders.length===1?leaders[0]:null;
  if(chosen)ensure(leader,changed);
  const term={...pack.term,id:state.term?.id || ''};
  const plan={pack,session,term,leaders,leader,rooms:[],rows:[],errors:[]};
  if(!leader)return plan;
  const rooms=new Map(),sourceNames=new Set(),sourceCodes=new Set(),roomNames=new Set();
  for(const s of pack.students) {
    const name=compact(s.name),code=fold(s.code),key=JSON.stringify([compact(s.className),name]);
    if(sourceNames.has(key))plan.errors.push(s.className+' · '+s.name+' 在旧包内同班重名，请核对。');
    if(sourceCodes.has(code))plan.errors.push(s.name+' 的学号在旧包中重复。');
    sourceNames.add(key);sourceCodes.add(code);
    if(!rooms.has(s.className)) {
      const matches=state.classes.filter(c=>compact(c.name)===compact(s.className));
      const room=matches[0];
      if(roomNames.has(compact(s.className)) || matches.length>1 || (room && room.name!==s.className)) {
        plan.errors.push(s.className+' 有近似班名，请先核对。');
      } else if(room?.leadId || room?.secondaryLeadId)plan.errors.push(s.className+' 已安排主讲，不能导入个人档案。');
      else if(room && state.students.some(st=>st.classId===room.id && st.active && (st.assistantId!==leader.id || st.secondaryAssistantId))) {
        plan.errors.push(s.className+' 有其他老师负责或未分配的学生，不能复用为私有班级。');
      }
      const value={id:room?.id || '',name:s.className};
      rooms.set(s.className,value);
      roomNames.add(compact(s.className));
      plan.rooms.push(value);
    }
    const room=rooms.get(s.className);
    const coded=state.students.filter(st=>fold(st.code)===code);
    const named=room.id?state.students.filter(st=>st.classId===room.id &&
      [st.name,...(st.aliases || [])].some(n=>compact(n)===name)):[];
    const prior=coded[0] || named[0];
    if(coded.length>1 || named.length>1 || (prior && (prior.classId!==room.id || prior.name!==s.name ||
      !prior.active || prior.assistantId!==leader.id || prior.secondaryAssistantId || (!s.generated && !coded.length)))) {
      plan.errors.push(s.className+' · '+s.name+' 与已有学号、姓名、在读状态或分工冲突，不会覆盖。');
    }
    plan.rows.push({id:prior?.id || '',epoch:prior?.epoch || 0,className:s.className,
      name:s.name,code:prior?.code || s.code,generated:s.generated && !prior});
  }
  return plan;
}

// 使用独立状态快照，不切换主控台当前课程。没有学期也可以预览。
export async function previewLegacySetup(ctx,pack,{session=sessionFor(ctx),chosen='',termId=''}={}) {
  ensure(pack.term.phase==='正式','建档只允许使用正式期次。');
  const state=await currentState(ctx,pack,session,termId);
  return rosterPlan(pack,state,session,chosen);
}
function snapshot(plan) {
  const {term,leader,rooms,rows}=plan;
  return {term:{...term},leader:[leader.id,leader.username,leader.name],rooms:rooms.map(r=>({...r})),
    rows:rows.map(({id,epoch,className,name,code})=>({id,epoch,className,name,code}))};
}

export async function commitLegacySetup(ctx,plan,{confirmed=false,progress=()=>{}}={}) {
  ensure(confirmed===true && plan.leader && !plan.errors.length,'请核对组长、课程和名单，并确认后再建档。');
  const expected=snapshot(plan),{pack,session,leader}=plan;
  const additions=expected.rows.filter(r=>!r.id);
  const rooms=expected.rooms.filter(r=>!r.id);
  const result={created:additions.length,classes:rooms.length,reused:plan.rows.length-additions.length,backup:false};
  async function recheck() {
    const next=await previewLegacySetup(ctx,pack,{session,chosen:leader.id,termId:expected.term.id});
    ensure(!next.errors.length && JSON.stringify(snapshot(next))===JSON.stringify(expected),changed);
  }
  async function post(path,body,timeout) {
    checkSession(ctx,session);
    const value=await ctx.api(path,body,'POST',{},timeout);
    checkSession(ctx,session);
    return value;
  }
  progress('正在核对机构、管理员和名单');
  await recheck();
  if(!additions.length)return result;
  progress('正在创建服务端备份');
  const backup=await post('/api/backups',{},180000);
  ensure(backup?.backup?.name,'备份未完成，已停止建档。');
  result.backup=true;
  await recheck();
  if(!expected.term.id) {
    progress('正在开设正式学期');
    const {term}=await post('/api/terms',{...pack.term,archived:false});
    ensure(term?.id && sameCourse(term,pack.term) && !term.archived,changed);
    expected.term.id=term.id;
    await recheck();
  }
  const termId=expected.term.id;
  for(const [i,room] of rooms.entries()) {
    progress('正在建立无主讲班级 '+(i+1)+' / '+rooms.length);
    if(i)await recheck();
    const response=await post('/api/classes',{termId,name:room.name,leadId:null});
    const created=response.class;
    ensure(created?.id && created.termId===termId && created.name===room.name && !created.leadId && !created.secondaryLeadId,changed);
    room.id=created.id;
  }
  const ids=new Map(expected.rooms.map(c=>[c.name,c.id]));
  for(let start=0;start<additions.length;start+=1500) {
    const slice=additions.slice(start,start+1500);
    progress('正在写入学生名单 '+(start+slice.length)+' / '+additions.length);
    // 不复用预览时的主讲信息。每批提交前重查班级、学生状态、权限和分工。
    await recheck();
    const students=slice.map(({name,code,className})=>({name,code,classId:ids.get(className),assistantId:leader.id}));
    const response=await post('/api/students/batch',{termId,students});
    ensure(response.students?.length===students.length,changed);
    for(const [i,saved] of response.students.entries()) {
      const row=slice[i];
      ensure(saved.id && saved.termId===termId && saved.name===row.name && saved.code===row.code &&
        saved.classId===students[i].classId && saved.assistantId===leader.id && !saved.secondaryAssistantId && saved.active,changed);
      row.id=saved.id;
      row.epoch=saved.epoch;
    }
  }
  progress('正在复核学期、班级和学生归属');
  await recheck();
  return result;
}


function environment({target,username}) {
  const place={demo:'本机演示 · 只用虚构资料',local:'本机工作台',cloud:'当前云端机构',https:target.address}[target.mode];
  return `<small class="ad-hint">${E(place)} · 管理员 ${E(username)}</small>`;
}
function previewHTML(plan) {
  const {term,leader,leaders,pack,errors,rooms,rows}=plan;
  const selected=leader?.id || '';
  const select=`<label class="field">接收档案的组长
    <select data-legacy-leader>${option('','请选择组长',selected)}
      ${leaders.map(u=>option(u.id,teacherLabel(u),selected)).join('')}
    </select></label>`;
  const destination=`<section class="ad-legacy-course">${environment(plan.session)}
    <strong>${E(termFull(term))} ${tag(term.id?'沿用学期':'新建学期')}</strong>
    <span>只使用这个正式学期，其他期次不变。</span></section>`;
  if(!leader)return destination+select+`<p>这份迁移包有 ${pack.students.length} 位学生。请选择接收名单的组长，再核对班级和学号。</p>`;
  const add=rows.filter(r=>!r.id).length;
  const conflicts=errors.length?`<div class="error" role="alert">
    <strong>请先核对以下冲突。本次不会写入。</strong><ul>${errors.map(msg=>`<li>${E(msg)}</li>`).join('')}</ul>
  </div>`:'';
  const roomList=rooms.map(room=>{
    const members=rows.filter(s=>s.className===room.name);
    return `<details><summary>${E(room.name)} · ${members.length} 人 ${tag(room.id?'已有班级':'新建班级','quiet')}</summary>
      ${members.map(s=>`<div class="ad-legacy-person">
        <strong>${E(s.name)}</strong><span>${E(s.code)}</span>
        ${tag(s.id?'保留原档':s.generated?'分配学号':'新建',s.id?'quiet':'')}</div>`).join('')}</details>`;
  }).join('');
  return destination+select+conflicts+`<section class="ad-legacy-classes">
    <h3>${rooms.length} 个班级 · 新增 ${add} 人 · 保留 ${rows.length-add} 人</h3>
    <p class="ad-hint">展开班级可以逐位核对。缺学号时会生成固定编号，已有学号保留。</p>
    ${roomList}</section>`+(errors.length?'':add?`
    <label class="tickline ad-legacy-consent"><input type="checkbox" data-legacy-ack>
      <span>我已核对课程和名单，同意先备份，再为组长 ${E(teacherLabel(leader))} 建立无主讲的学生档案。</span>
    </label>`:instructions(plan));
}
function instructions(plan) {
  return `<p class="ad-legacy-next">请用组长账号 <strong>${E(plan.leader.username)}</strong> 登录教师端，进入
    ${E(termFull(plan.term))}，打开「学生档案 → 导入旧档案」，选择同一文件夹并确认导入记录与原图。</p>
    <p class="ad-hint">请保管好迁移包。以后为这些班级分配主讲或转交学生时，接手老师将能按权限查看档案。</p>`;
}

export async function openLegacySetup(ctx) {
  const session=sessionFor(ctx);
  let pack,plan,writing=false,dirty=false;
  const dismiss=label=>btn('',label,'data-dismiss');
  const panel=modal('从旧档案建班',`<input type="file" hidden webkitdirectory multiple data-setup-folder aria-label="旧档案迁移包文件夹">
    <div data-setup-step></div>`,{wide:true,foot:dismiss('取消'),onClose:()=>{
      if(dirty && !writing)ctx.refresh().catch(()=>toast('请刷新主控台核对最新名单。'));
    }});
  panel.classList.add('ad-legacy');
  const at=selector=>$(selector,panel);
  const folder=at('[data-setup-folder]'),area=at('[data-setup-step]'),footer=at('footer');
  const pick=btn('folder-open','选择迁移包文件夹','data-setup-pick','primary');
  function show(content,buttons='') {
    at('[data-error]').hidden=true;
    area.innerHTML=content;
    footer.innerHTML=buttons;
    footer.hidden=!buttons;
    at('.sheet-body').scrollTop=0;
  }
  function begin() {
    show(`<div class="ad-legacy-course">${environment(session)}
      <strong>先给组长建立学生名单</strong>
      <span>选择直接含 manifest.json 和图片的迁移包文件夹。主控台只取建档信息，不上传教学记录和图片。</span></div>
      <p>会按迁移包的年份、季节和学科查找或新建「正式」期次。只会建立或复用无主讲、由这位组长单独负责的班级。</p>`,
      dismiss('取消')+pick);
  }
  function preview() {
    const commit=plan.leader && !plan.errors.length && plan.rows.some(s=>!s.id);
    show(previewHTML(plan),btn('','换文件夹','data-setup-pick','text')+
      btn('','重新核对','data-setup-refresh')+(commit?
        btn('archive','备份并建档','data-setup-commit disabled','primary'):dismiss('完成')));
  }
  async function load(files,chosen='') {
    show('<p role="status">正在核对机构、学期和组长账号…</p>');
    try {
      if(files)pack=await readSetupFolder(files);
      if(!panel.open)return;
      plan=await previewLegacySetup(ctx,pack,{session,chosen});
      if(panel.open)preview();
    } catch(error) {
      if(panel.open){begin();showError(panel,error);}
    }
  }
  async function submit() {
    if(writing || !at('[data-legacy-ack]')?.checked)return;
    writing=true;dirty=true;
    at('header [data-dismiss]').disabled=true;
    show('<strong role="status"></strong><progress aria-label="建档进度"></progress><p>正在建档，请保持工作台打开。</p>');
    let content,buttons;
    try {
      const result=await commitLegacySetup(ctx,plan,{confirmed:true,progress:label=>{
        if(panel.open)at('[role=status]').textContent=label;
      }});
      content=`<h3 role="status">名单已准备好</h3>
        <p>已备份并新建 ${result.classes} 个班级、${result.created} 位学生，保留 ${result.reused} 份旧档案。</p>${instructions(plan)}`;
      buttons=dismiss('完成');
    } catch(error) {
      content=`<p class="error" role="alert">${E(error.message)}</p><p>已停止后续写入。已建的班级和学生会保留，重新核对后可继续。</p>`;
      buttons=dismiss('关闭')+btn('','重新核对','data-setup-refresh','primary');
    } finally {writing=false;}
    if(panel.open) {
      at('header [data-dismiss]').disabled=false;
      show(content,buttons);
    } else {
      // 空库首次开学期会触发工作台自动切换，原弹窗随之关闭。仅在原管理员会话内补显结果。
      try {checkSession(ctx,session);}
      catch {return;}
      modal('从旧档案建班',content,{wide:true,foot:dismiss('完成'),
        onClose:()=>ctx.refresh().catch(()=>toast('请刷新主控台核对最新名单。'))});
    }
  }
  panel.addEventListener('cancel',event=>{if(writing)event.preventDefault();});
  panel.addEventListener('click',event=>{
    if(writing && (event.target===panel || event.target.closest('[data-dismiss]'))) {
      event.preventDefault();event.stopImmediatePropagation();
    }
  },true);
  panel.addEventListener('click',event=>{
    if(writing)return;
    const el=event.target.closest('button');
    if(el?.hasAttribute('data-setup-pick'))folder.click();
    if(el?.hasAttribute('data-setup-refresh'))load(null,plan.leader?.id || '');
    if(el?.hasAttribute('data-setup-commit'))submit();
  });
  panel.onchange=event=>{
    if(writing)return;
    const el=event.target;
    if(el===folder) {
      const files=Array.from(folder.files);
      folder.value='';
      if(files.length)load(files);
    } else if(el.hasAttribute('data-legacy-leader'))load(null,el.value);
    else if(el.hasAttribute('data-legacy-ack'))at('[data-setup-commit]').disabled=!el.checked;
  };
  begin();
  return panel;
}
