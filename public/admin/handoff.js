
import {$, E, btn, modal, showError, tag, termFull, toast} from '../base.js';
import {accountName, invitationTarget, sameTarget} from '../invitation.js';
import {classLeadIds, studentAssistantIds} from '../class-leads.js';
import {readLegacyFolder} from '../learning/legacy.js';
import {asDataURL} from '../learning/files.js';
import {bodyOf} from '../learning/ui.js';
import {types} from '../learning/model.js';

const ensure=(test,message)=>{if(!test)throw new Error(message);};
const encoder=new TextEncoder();
const knownTypes={...types,homework:'课后作业',note:'教学记录'};
const changed='管理员、机构、学期或学生分工有变化，请重新核对。';
const labels={ready:'待交接',saved:'已交接',duplicate:'已存在',blocked:'未交接',unknown:'待确认'};
const title=user=>user.name+'（'+user.username+'）';
const sameTerm=(a,b)=>a && ['year','season','phase','subject'].every(k=>a[k]===b[k]);
const weekKey=(sid,r)=>r?.type==='assessment' && r.stage==='三关'?sid+'|'+r.date:'';
const byId=rows=>new Map(rows.map(r=>[r.id,r]));
function uniqueBy(rows,key) {
  const index=new Map();
  for(const row of rows)index.set(row[key],index.has(row[key])?null:row);
  return index;
}
const bytes=value=>encoder.encode(JSON.stringify(value)).length;

function validatePack(pack) {
  ensure(pack?.institutionalHandoff===true && !pack.privateOnly,'交接只接受机构交接包，个人迁移包请走原入口。');
  const t=pack.term;
  // A normal semester can use its season label as the phase. This stays an
  // exact four-field match: e.g. 秋季 and 正式 never alias each other.
  ensure(t?.subject && (t.phase==='正式' || (['春','暑','秋','寒'].includes(t.season) && t.phase===t.season+'季')),
    '交接包须指定完整课程和正式期次。');
  ensure(pack.ownerUsername && pack.ownerName,'交接包须写明原作者的姓名和账号。');
  accountName(pack.ownerUsername);
  const codes=new Set();
  for(const [i,s] of pack.students.entries()) {
    ensure(s.name && s.code && s.className && s.targetUsername,
      '第 '+(i+1)+' 位学生缺少姓名、学号、班级或现任老师账号。');
    accountName(s.targetUsername);
    ensure(!codes.has(s.code),'交接包中有重复学号，请先核对名单。');
    codes.add(s.code);
  }
}
export async function readHandoffFolder(files,{progress,signal}={}) {
  const pack=await readLegacyFolder(files,{handoff:true,progress,signal});
  validatePack(pack);
  return pack;
}

function checkAdmin(state) {
  ensure(state?.me?.active && state.me.role==='admin' && state.me.id,'交接历史记录只对主控台管理员开放。');
  ensure(state.features?.institutionalHandoff===true,'当前机构服务尚未支持历史交接，请先升级服务。');
}
function sessionFor(ctx) {
  checkAdmin(ctx.state);
  ensure(ctx.role==='admin','请重新进入主控台。');
  return {id:ctx.state.me.id,username:ctx.state.me.username,termId:ctx.state.term?.id,target:invitationTarget(ctx.config)};
}
function checkSession(ctx,session) {
  const now=sessionFor(ctx);
  ensure(now.id===session.id && now.username===session.username && now.termId===session.termId &&
    sameTarget(now.target,session.target),changed);
}

async function current(ctx,session,termId,pack,compact) {
  checkSession(ctx,session);
  const config=await ctx.api('/api/config');
  ensure(sameTarget(invitationTarget(config),session.target),changed);
  checkSession(ctx,session);
  const state=await ctx.api('/api/state?termId='+encodeURIComponent(termId)+(compact?'&compact=1':''));
  checkSession(ctx,session);
  checkAdmin(state);
  ensure(state.me.id===session.id && state.me.username===session.username &&
    state.term?.id===termId && !state.term.archived && sameTerm(state.term,pack.term),changed);
  ensure(compact || (!state.compact && Array.isArray(state.records)),'记录未完整载入，请重新核对。');
  return state;
}

// 只接受精确学号、姓名和班名，不使用别名、尾号、模糊查询或清单中的数据库 id。
function matchRoster(pack,state) {
  const people=byId(state.users),classes=byId(state.classes);
  const accounts=uniqueBy(state.users,'username');
  const students=uniqueBy(state.students.filter(s=>s.termId===state.term.id),'code');
  const account=username=>accounts.get(accountName(username));
  const author=account(pack.ownerUsername);
  ensure(author?.role==='leader' && author.active && author.name===pack.ownerName,
    '原作者的组长身份、账号或姓名不符，请核对交接包。');
  const groups=pack.students.map((source,index)=>{
    const row={source,index,items:[]};
    const student=students.get(source.code);
    if(!student?.active || student.name!==source.name || !Number.isInteger(student.epoch))
      return {...row,error:'学号、姓名或在读状态不符'};
    const room=classes.get(student.classId);
    if(!room || room.termId!==state.term.id || room.name!==source.className)
      return {...row,error:'班级不符'};
    const target=account(source.targetUsername),owners=studentAssistantIds(state,student);
    if(!target?.active || !['assistant','leader'].includes(target.role) || !owners.includes(target.id))
      return {...row,error:'现任联席或组长账号不符'};
    const names=ids=>ids.map(id=>people.has(id)?title(people.get(id)):'待核对');
    const leadIds=classLeadIds(state,room);
    const identity={studentId:student.id,epoch:student.epoch,studentCode:student.code,studentName:student.name,
      classId:room.id,className:room.name,targetId:target.id,targetUsername:target.username,
      authorId:author.id,ownerUsername:author.username,authorName:author.name};
    return {...row,identity,owners:names(owners),leads:names(leadIds),target:title(target),ownerIds:owners,leadIds};
  });
  const stamp=JSON.stringify(groups.map(g=>[g.identity,g.target,g.ownerIds,g.owners,g.leadIds,g.leads,g.error]));
  return {author,groups,stamp};
}

function prepareRecords(plan,state) {
  const known=new Map(),weeks=new Set(),pending=new Map();
  for(const r of state.records) {
    if(r.termId!==state.term.id)continue;
    const sourceId=r.extra?.legacySourceId;
    if(sourceId)known.set(sourceId,known.has(sourceId)?null:r);
    const week=weekKey(r.studentId,r);
    if(week)weeks.add(week);
  }
  for(const group of plan.groups) {
    const {source,identity}=group;
    for(const entry of source.records) {
      const item={...entry,identity,index:plan.items.length,status:'ready',reason:''};
      const fail=reason=>Object.assign(item,{status:'blocked',reason});
      if(group.error || entry.error)fail(group.error || entry.error);
      else {
        const sourceId=entry.values.extra.legacySourceId,old=known.get(sourceId);
        const week=weekKey(identity.studentId,entry.values);
        if(known.has(sourceId)) {
          if(old?.studentId===identity.studentId && old.authorId===identity.authorId)item.status='duplicate';
          else fail('来源编号已在其他学生或作者名下，请核对。');
        } else if(week && weeks.has(week))fail('本周已有三关测评，保留原记录。');
        else if(week && pending.has(week)) {
          const reason='交接包中有多份同周测评，请核对。';
          fail(reason);Object.assign(pending.get(week),{status:'blocked',reason});
        } else if(week)pending.set(week,item);
      }
      group.items.push(item);
      plan.items.push(item);
    }
  }
}

export async function previewHandoff(ctx,pack,session=sessionFor(ctx)) {
  validatePack(pack);
  checkSession(ctx,session);
  const terms=ctx.state.terms.filter(t=>sameTerm(t,pack.term));
  ensure(terms.length===1 && !terms[0].archived,'未找到对应的开放正式学期，请先核对课程与学生名单。');
  const state=await current(ctx,session,terms[0].id,pack,false);
  const plan={...matchRoster(pack,state),session,term:state.term,pack,items:[]};
  prepareRecords(plan,state);
  return plan;
}


function count(items) {
  const values={ready:0,saved:0,duplicate:0,blocked:0,unknown:0};
  for(const item of items)values[item.status]++;
  return values;
}
function header(plan) {
  return {termId:plan.term.id,term:plan.pack.term};
}
async function requestKey(payload) {
  ensure(globalThis.crypto?.subtle,'请通过本机工作台或机构 HTTPS 地址打开。');
  const hash=await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify(payload)));
  return 'handoff.'+Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

// 按 UTF-8 和图片转码后的长度计量。内存中只保留正在处理的一批图片。
// 每批最多 40 条、5 MiB。较大的单张原图走同一接口的单条模式。
function* chunks(plan,queue) {
  const fixed=bytes({...header(plan),records:[]});
  let batch=[],size=fixed;
  for(const item of queue) {
    const n=bytes({...item.values,...item.identity})+1+(item.file?4*Math.ceil(item.file.size/3)+80:0);
    if(batch.length && (batch.length>=40 || size+n>5*1024*1024)) {
      yield batch;
      batch=[];size=fixed;
    }
    batch.push(item);size+=n;
  }
  if(batch.length)yield batch;
}

export async function commitHandoff(ctx,plan,{confirmed=false,progress=()=>{},paused=()=>false,signal}={}) {
  validatePack(plan.pack);
  ensure(confirmed===true && !plan.groups.some(g=>g.error),'请先核对学生、原作者和接手老师并确认交接。');
  const {session,pack}=plan;
  const queue=plan.items.filter(i=>i.status==='ready');
  let done=0;
  const report=label=>progress({label,done,total:queue.length});
  const guard=()=>{
    signal?.throwIfAborted();
    checkSession(ctx,session);
  };
  const recheck=async()=>{
    guard();
    const latest=await current(ctx,session,plan.term.id,pack,true);
    guard();
    ensure(matchRoster(pack,latest).stamp===plan.stamp,changed);
  };
  const remaining='已暂停，已交接的记录会保留。重新核对后可继续。';
  guard();
  if(!queue.length)return '';
  report('正在核对原作者、学生和现任老师');
  await recheck();
  if(paused())return remaining;
  report('正在创建服务端备份');
  const result=await ctx.api('/api/backups',{},'POST',{},180000);
  ensure(result?.backup?.name,'没有收到备份回执，已停止交接。');
  plan.backedUp=true;
  await recheck();
  // 以上是固定次数的读请求。之后直接校验每批回执，由服务端在写入事务里再查当前归属。
  report('正在交接');
  for(const batch of chunks(plan,queue)) {
    const rows=[];
    for(const item of batch) {
      guard();
      if(paused())return remaining;
      const row={...item.values,...item.identity};
      if(item.file)row.image=await asDataURL(item.file);
      rows.push(row);
    }
    while(batch.length) {
      const single=batch.length===1;
      const body={...header(plan),...(single?rows[0]:{records:rows})};
      const key=await requestKey(body);
      guard();
      if(paused())return remaining;
      try {
        const response=await ctx.api('/api/records/handoff',body,'POST',{'Idempotency-Key':key},120000);
        guard();
        const results=single?[response]:response.results;
        ensure(Array.isArray(results) && results.length===batch.length &&
          results.every((reply,i)=>{
            const r=reply?.record;
            return r?.id && r.studentId===rows[i].studentId && r.termId===plan.term.id &&
              r.authorId===rows[i].authorId && (reply.duplicate===true ||
                (r.extra?.legacySourceId===rows[i].extra.legacySourceId && (!rows[i].image || r.fileId)));
          }),'交接回执不完整。');
        results.forEach((reply,i)=>{batch[i].status=reply.duplicate?'duplicate':'saved';});
        done+=results.length;
        report('正在交接');
        break;
      } catch(error) {
        signal?.throwIfAborted();
        const n=single?0:Number(/^第 (\d+) 条，/.exec(error.message)?.[1])-1;
        // 仅跳过服务明确标出的来源、图片或同周测评冲突。整批已回滚，再提交其余记录。
        if(error.status===409 && error.code==='handoff_conflict' && batch[n]) {
          const [blocked]=batch.splice(n,1);
          rows.splice(n,1);
          blocked.status='blocked';
          blocked.reason=error.message.replace(/^第 \d+ 条，/,'');
          done++;
          report('已跳过冲突，正在交接其余记录');
          continue;
        }
        if(!error.status || error.status>=500 || error.status===408) {
          for(const item of batch)item.status='unknown';
        }
        return (error.message || '暂时无法确认写入结果。')+' 已停止后续交接，请重新核对后继续。';
      }
    }
  }
  return '';
}


function badges(items) {
  return Object.entries(count(items)).filter(([,n])=>n).map(([status,n])=>
    tag(labels[status]+' '+n,({saved:'green',blocked:'amber',unknown:'amber',duplicate:'quiet'})[status])).join('');
}
function overview(plan) {
  const {session,groups,author,term}=plan;
  const place={demo:'本机演示 · 仅限虚构资料',local:'本机工作台',cloud:'当前云端机构',https:session.target.address}[session.target.mode];
  return `<section class="ad-ho-target">
    <small>${E(place)} · 管理员 ${E(session.username)}</small>
    <strong>${E(termFull(term))}</strong><p>原作者　${E(title(author))} · 组长</p></section>
    <div class="ad-ho-counts" data-handoff-counts>
      <strong>${groups.length} 位学生 · ${plan.items.length} 条</strong>${badges(plan.items)}</div>`;
}
function statusRow(item) {
  const {values:v,index,reason}=item;
  const text=v?[v.date,knownTypes[v.type],v.title].join(' · '):'第 '+(index+1)+' 条';
  return `<div class="ad-ho-item">
    ${badges([item])}<div>${E(text)}${reason?`<small class="ad-alert">${E(reason)}</small>`:''}</div>
    ${v?btn(item.file?'image':'','查看',`data-handoff-record="${index}"`,'text'):''}</div>`;
}
function showRecord(item) {
  const {values:v,file}=item;
  const url=file?URL.createObjectURL(file):'';
  const info=[v.date,v.lesson && '第'+v.lesson+'讲',v.stage,v.question].filter(Boolean).join(' · ');
  modal('交接记录预览',`<div class="ly ad-ho-preview"><strong>${E(v.title)}</strong><small>${E(info)}</small>
    ${url?`<img src="${E(url)}" alt="本机原图">`:''}${bodyOf(v)}</div>`,{wide:true,
    foot:btn('','返回核对','data-dismiss'),onClose:()=>{if(url)URL.revokeObjectURL(url);}});
}
function groupRow(g) {
  const {source:s,items}=g;
  return `<details data-handoff-group="${g.index}">
    <summary><strong>${E(s.name)} · ${E(s.code)}</strong>　${E(s.className)}
      <span class="ad-ho-receiver">${g.error?`<b class="ad-alert">${E(g.error)} · 交接包指定 ${E(s.targetUsername)}</b>`:
        `现任负责老师　${E(g.target)}${g.owners.length>1?' · 两位老师共带':''}`}</span>
      <span class="ad-ho-counts">${badges(items)}</span></summary>
    ${g.error?'':`<p class="ad-hint">负责老师　${E(g.owners.join('、'))}<br>
      主讲　${E(g.leads.join('、') || '未分配')}</p>`}
    <div data-handoff-rows></div></details>`;
}

export async function openHandoff(ctx) {
  const session=sessionFor(ctx),controller=new AbortController(),{signal}=controller;
  let plan,pack,busy=false,pause=false,submitted=false,notice='',offset=0;
  const cancel=label=>btn('',label,'data-dismiss');
  const action=(key,label,primary=false)=>btn('',label,`data-handoff="${key}"`,primary?'primary':'');
  const panel=modal('交接历史记录',`<input type="file" hidden webkitdirectory multiple data-handoff-folder aria-label="机构交接包文件夹">
    <div data-handoff-view></div>`,{wide:true,foot:cancel('取消'),onClose:()=>{
      controller.abort();
      if(!submitted)return;
      try {checkSession(ctx,session);}
      catch {return;}
      ctx.refresh().catch(()=>toast('请刷新主控台查看交接结果。'));
    }});
  panel.classList.add('ad-handoff');
  const at=s=>$(s,panel),folder=at('[data-handoff-folder]'),footer=at('footer');
  const screen=(html,buttons='',scroll=0)=>{
    at('[data-error]').hidden=true;
    at('[data-handoff-view]').innerHTML=html;
    footer.hidden=!buttons;
    footer.innerHTML=buttons;
    at('.sheet-body').scrollTop=scroll;
  };
  const button=key=>at('[data-handoff="'+key+'"]');
  function choose() {
    screen(`<section class="ad-ho-target"><strong>把原组长的旧记录交给现任老师</strong>
      <p>选择直接包含 manifest.json 和图片的机构交接包文件夹。先在本机核对，确认后再备份和写入。</p></section>
      <p>只追加到正式学期中已经分配的学生档案。保留原作者，现任联席和主讲按已有权限查看。不会新建账号、学生或改变分工。</p>
      <small>个人迁移包不能用于交接。请保留原件，勿公开分享交接包。</small>`,
      cancel('取消')+action('pick','选择交接包文件夹',true));
  }
  function preview(finished=false,scroll=0) {
    const n=count(plan.items),invalid=plan.groups.filter(g=>g.error).length;
    const canSubmit=!finished && !invalid && n.ready>0;
    screen(`<h3>${finished?'本次交接结果':'核对原作者、学生和现任老师'}</h3>
      ${overview(plan)}
      ${invalid?`<p class="error" role="alert">有 ${invalid} 位学生的身份或分工不符。请先核对名单或重新生成交接包，本次不会写入。</p>`:''}
      ${notice?`<p class="error" role="alert">${E(notice)}</p>`:''}
      ${finished?`<p role="status">${plan.backedUp?'已在服务端完成备份。':''}重新核对会跳过已交接的记录。</p>`:''}
      <p class="ad-hint">展开学生可查看主讲、负责老师、原图和每条记录。已存在的记录会保留，标为“未交接”的内容将跳过。</p>
      <div class="ad-ho-groups">${plan.groups.map(groupRow).join('')}</div>`,
      action('pick','换文件夹')+action('reload',finished && (n.unknown || n.ready)?'核对并重试':'重新核对')+
      (canSubmit?action('review','下一步 · 核对 '+n.ready+' 条',true):cancel('完成')),scroll);
    for(const node of panel.querySelectorAll('[data-handoff-group]'))node.ontoggle=()=>{
      if(!node.open || node.dataset.shown)return;
      const group=plan.groups[Number(node.dataset.handoffGroup)];
      $('[data-handoff-rows]',node).innerHTML=group.items.map(statusRow).join('') || '<p>没有记录。</p>';
      node.dataset.shown='yes';
    };
  }
  function review() {
    const included=plan.groups.filter(g=>g.items.some(item=>item.status==='ready'));
    const n=count(plan.items),photos=plan.items.filter(item=>item.status==='ready' && item.file).length;
    screen(`<h3>确认历史交接</h3>${overview(plan)}
      <p>本次将为 <strong>${included.length} 位学生</strong> 追加 <strong>${n.ready} 条记录</strong>，其中含 ${photos} 张原图。</p>
      <p>现任联席、主讲和管理员可按现有权限查看。记录保留原作者，交接不会授予原作者新的档案访问权限。</p>
      <label class="tickline"><input type="checkbox" data-handoff-confirm>
        <span>我已核对机构、正式学期、原作者、学生的姓名与学号、班级和现任负责老师，确认交接这些资料。</span></label>`,
      action('back','返回核对')+action('submit','备份并交接',true));
    button('submit').disabled=true;
  }
  function meter(label,buttons='') {
    screen(`<strong role="status">${E(label)}</strong><progress aria-label="${E(label)}"></progress>
      <p class="ad-hint">请保持窗口打开。重新选择同一交接包后可继续未完成的记录。</p>`,buttons);
    return ({label,done,total})=>{
      if(!panel.open)return;
      const bar=at('progress');
      bar.max=total || 1;bar.value=done;
      at('[role=status]').textContent=label+' · '+done+' / '+total+' 条';
    };
  }
  async function load(files) {
    const label='正在核对交接包和名单',update=meter(label);
    try {
      if(files)pack=await readHandoffFolder(files,{signal,progress:(done,total)=>{
        if(done===total || done%20===0)update({label,done,total});
      }});
      if(!panel.open)return;
      plan=await previewHandoff(ctx,pack,session);
      if(!panel.open)return;
      notice='';preview();
    } catch(error) {
      if(!panel.open)return;
      if(!files && plan)preview(true);
      else choose();
      showError(panel,error);
    }
  }
  async function submit() {
    if(busy || !at('[data-handoff-confirm]')?.checked)return;
    submitted=true;busy=true;pause=false;
    at('header [data-dismiss]').disabled=true;
    const progress=meter('正在核对',action('pause','暂停'));
    try {
      notice=await commitHandoff(ctx,plan,{confirmed:true,progress,paused:()=>pause,signal});
    } catch(error) {notice=error.message || '交接已停止，请重新核对。';}
    finally {busy=false;}
    if(panel.open){at('header [data-dismiss]').disabled=false;preview(true);}
  }
  panel.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  panel.addEventListener('click',event=>{
    if(busy && (event.target===panel || event.target.closest('[data-dismiss]'))) {
      event.preventDefault();event.stopImmediatePropagation();
    }
  },true);
  panel.addEventListener('click',event=>{
    const el=event.target.closest('button');
    if(!el)return;
    const {handoff,handoffRecord}=el.dataset;
    if(handoffRecord!=null){showRecord(plan.items[Number(handoffRecord)]);return;}
    if(handoff==='pick')folder.click();
    if(handoff==='reload')load();
    if(handoff==='review'){offset=at('.sheet-body').scrollTop;review();}
    if(handoff==='back')preview(false,offset);
    if(handoff==='submit')submit();
    if(handoff==='pause'){pause=true;el.disabled=true;el.textContent='正在暂停…';}
  });
  panel.onchange=event=>{
    if(event.target===folder) {
      const files=Array.from(folder.files);
      folder.value='';
      if(files.length)load(files);
    } else if(event.target.hasAttribute('data-handoff-confirm'))button('submit').disabled=!event.target.checked;
  };
  choose();
  return panel;
}
