import { $, E, ROLE, btn, icon, modal, option, showError, tag, termFull } from '../base.js';
import { invitationTarget, sameTarget } from '../invitation.js';
import { readSheets, parseTable } from './sheets.js';
import { changedDuties } from './duty-changes.js';
import { ROSTER_FIELDS, detectSheets, inspectSheet, planRoster } from './roster-model.js';

const PAGE=25;
const kindLabel={follow:'跟课',qa:'仅答疑',review:'待核对'};
const dict=()=>Object.create(null);
const editing=()=>({teacherIds:dict(),usernames:dict(),followKinds:dict(),leadKeys:dict(),jointLeads:dict(),assistantKeys:dict(),handoverKeys:dict(),sharedAssistants:dict(),sharedRows:dict()});
const columnName=index=>{
  let letters='';
  for(let n=index+1;n;n=Math.floor((n-1)/26))letters=String.fromCharCode(65+(n-1)%26)+letters;
  return letters;
};
const dismiss=label=>btn('',label,'data-dismiss');
const notice=mode=>mode==='local'?'当前仅在本机练习，老师账号不能在其他电脑使用。':
  mode==='demo'?'本机体验只用虚构资料，邀请不能用于正式机构。':'';
const metric=(label,value)=>`<span>${E(label)}<strong>${E(value)}</strong></span>`;

function csv(filename,rows) {
  // Export only selected fields. Prevent spreadsheet apps from evaluating cell formulas.
  const cell=v=>{
    const value=String(v??'');
    const safe=/^[\s\x00-\x1f]*[=+\-@]/.test(value.normalize('NFKC'))?"'"+value:value;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  const text=rows.map(row=>row.map(cell).join(',')).join('\r\n');
  const link=document.createElement('a');
  link.download=filename;
  link.href=URL.createObjectURL(new Blob(['\ufeff',text,'\r\n'],{type:'text/csv;charset=utf-8'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}

const template=()=>csv('打星星榜导入模板.csv',[
  ['年级','班级','主讲老师','联席老师','跟课','学生姓名','学号','主讲账号','联席账号']
]);
const pendingRows=rows=>rows.filter(r=>r.status==='error').map(r=>
  [r.sheet,r.line,r.className,r.lead,r.assistant,r.name,r.generated?'':r.code,r.message]);
const downloadPending=rows=>csv('打星星榜待核对.csv',[
  ['工作表','原行号','班级','主讲老师','联席老师','学生姓名','学号','待核对原因'],...rows
]);

function classPicker(plan,choices) {
  const available=plan.classOptions,all=!choices.classKeys;
  const selected=new Set(choices.classKeys);
  const count=all?available.length:available.filter(c=>selected.has(c.key)).length;
  return `<summary>选择班级 · 已选 ${count} / ${available.length}</summary>
    <div class="between"><small>可先选几个班试导。</small><span>
      ${btn('','全选','data-roster-all','text')}${btn('','清空','data-roster-none','text')}</span></div>
    <div class="ad-roster-sheets">${available.map((c,i)=>`<label class="tickline">
      <input type="checkbox" data-roster-class="${i}" ${all||selected.has(c.key)?'checked':''}>${E(c.name)}</label>`).join('')}</div>`;
}

function messages(items,title,error=false) {
  if(!items.length)return '';
  return `<details class="ad-roster-messages${error?' ad-alert':''}" open>
    <summary>${E(title)}（${items.length}）</summary>
    <ul>${items.map(t=>`<li>${E(t)}</li>`).join('')}</ul></details>`;
}

function mappingPanel(sheets,configs,index) {
  const cfg=configs[index],rows=sheets[index].rows;
  const titles=rows[cfg.header]||[];
  // Do not generate one <option> per empty column of a sparsely formatted sheet.
  const columns=new Set();
  for(const row of rows)row.forEach((value,i)=>{if(value)columns.add(i);});
  const labels=[...columns].sort((a,b)=>a-b).map(i=>[i,columnName(i)+' · '+(String(titles[i]||'').trim().slice(0,48)||'无标题')]);
  const fields=ROSTER_FIELDS.map(([key,label])=>`<label class="field">${E(label)}
    <select data-roster-field="${E(key)}">${option(-1,'不使用',cfg.mapping[key])}
    ${labels.map(([i,title])=>option(i,title,cfg.mapping[key])).join('')}</select></label>`).join('');
  const switcher=sheets.length>1?`<label class="field">调整工作表<select data-roster-sheet>
    ${configs.map((c,i)=>option(i,c.name+(c.enabled?'':'（未选）'),index)).join('')}</select></label>`:'';
  return `<div class="ad-roster-grid">${switcher}<label class="field">表头行
      <input type="number" data-roster-header min="1" max="${rows.length||1}" value="${cfg.header+1}"></label></div>
    <div class="ad-roster-grid">${fields}</div>
    <p class="ad-hint">选学生姓名、联席老师和班级。可用年级、班型和时间组成班名。没有学号会自动生成。</p>`;
}

function teacherRows(teachers,state) {
  const users=new Map(state.users.map(u=>[u.id,u]));
  const unresolved=teachers.filter(t=>t.error).length;
  const counts=new Map();
  for(const t of teachers)counts.set(t.name,(counts.get(t.name)||0)+1);
  const list=teachers.map((t,i)=>{
    const u=users.get(t.id);
    const label=u?(u.name===t.name?'':u.name+' · ')+u.username:t.username;
    const role=counts.get(t.name)>1?ROLE[t.role]:'';
    return `<div class="ad-row"><div class="ad-name"><strong>${E(t.name)}</strong>
      <small>${E(ROLE[t.role])}${label?' · '+E(label):''}</small>
      ${t.error?`<small class="ad-alert">${E(t.error)}</small>`:''}</div>
      ${t.error?tag('待核对','amber'):t.create?tag('新建'):tag('沿用','quiet')}
      ${t.existingOnly?'':btn('',t.create&&t.error?'设置账号':u||t.create?'调整':'匹配',
        `data-roster-teacher="${i}" data-account-role="${E(t.role)}" aria-label="核对${E(t.name)}的${E(role)}账号"`,'text')}</div>`;
  }).join('');
  return `<summary>老师账号 · ${teachers.length} 位${unresolved?'，待核对 '+unresolved+' 位':''}</summary>
    <p class="ad-hint">已有账号继续使用原密码。新账号可改登录名，导入后再逐位查看邀请。</p>${list}`;
}

function adjustTeacher(teacher,users,choices,apply) {
  const {key,name,role,create}=teacher;
  const candidates=users.filter(u=>u.active&&(role==='lead'?u.role==='lead':['assistant','leader'].includes(u.role)));
  const allowNew=create||choices.usernames[key]!=null;
  const current=choices.teacherIds[key]||'';
  const conflict=teacher.create&&!teacher.namedAccount&&teacher.error?.includes('同名');
  const loginName=choices.usernames[key]??(conflict?'':teacher.username);
  const d=modal('核对老师账号',`<p>${E(name)} · ${E(ROLE[role])}</p>
    <label class="field">匹配到<select name="account">
      ${option('',allowNew?'新建账号':'按表格自动匹配',current)}
      ${candidates.map(u=>option(u.id,`${u.name} · ${ROLE[u.role]} · ${u.username}`,current)).join('')}
    </select></label>
    ${allowNew?`<label class="field" data-login>登录账号<input name="username" required minlength="2" maxlength="48"
      value="${E(loginName)}" placeholder="${E(teacher.username)}" autocomplete="off" autocapitalize="none" spellcheck="false"></label>`:''}
    ${conflict?'<p class="ad-hint">同一人兼任主讲和联席时，两种身份各用一个不同的登录账号。</p>':''}
    <p class="ad-hint">本次导入中，这位老师名下的所有班级和学生都将用所选账号。</p>`,
    {submit:'应用',onSubmit:({account,username})=>{
      if(create&&account)choices.usernames[key]=teacher.username;
      if(account)choices.teacherIds[key]=account;
      else delete choices.teacherIds[key];
      if(allowNew&&!account)choices.usernames[key]=username;
      apply();
    }});
  const login=$('[data-login]',d);
  if(login){
    const select=$('[name=account]',d);
    select.onchange=()=>{login.hidden=$('input',login).disabled=!!select.value;};
    select.onchange();
  }
}

function teacherOptions(list,selected) {
  return list.map(t=>{
    const duplicate=list.some(x=>x.key!==t.key&&x.name===t.name);
    return option(t.key,t.name+(duplicate&&t.username?' · '+t.username:''),selected);
  }).join('');
}

function leadPanel(groups,choices,supported) {
  if(!groups.length)return '';
  const eligible=groups.filter(c=>!c.jointExisting&&c.leadChoices.length===2&&!choices.leadKeys[c.key]);
  const all=eligible.length>0&&eligible.every(c=>choices.jointLeads[c.key]);
  const controls=supported&&eligible.length>1?btn('',all?'撤销共同授课确认':'全部确认共同授课',
    `data-roster-joint="${all?'undo':'all'}"`,'text'):'';
  const info=supported?'确认共同授课后，两位主讲都能查看本班全部学生。单独选定一位的班级保持不变。':
    '当前机构服务每班只能选一位主讲。共同授课需升级服务，可先留空并勾选「只导入已核对项」跳过。';
  return `<summary>多位主讲 · ${groups.length} 个班</summary>
    <p class="ad-hint">${info}</p>${controls}
    ${groups.map((c,i)=>{
      const both=c.jointExisting||choices.jointLeads[c.key];
      const value=both?'joint':choices.leadKeys[c.key]||'';
      const pair=supported&&c.leadChoices.length===2;
      return `<label class="between ad-roster-duty ad-roster-class"><span><strong>${E(c.name)}</strong>
        <small>${E(c.leadChoices.map(t=>t.name).join('、'))}</small></span>
        <select data-roster-lead="${i}" ${c.jointExisting?'disabled':''}>
          ${option('','请核对主讲',value)}
          ${pair?option('joint',c.jointExisting?'原班共同授课':'确认共同授课',value):''}
          ${teacherOptions(c.leadChoices,value)}</select></label>`;
    }).join('')}`;
}

const canShare=g=>g.choices.length===2&&g.existingCount!==g.count;

function handoverPanel(groups,choices,supported) {
  if(!groups.length)return '';
  const pairs=groups.filter(canShare),eligible=pairs.filter(g=>!choices.handoverKeys[g.key]);
  const all=eligible.length&&eligible.every(g=>choices.sharedAssistants[g.key]);
  const bulk=supported&&pairs.length>1&&eligible.length?btn('',all?'撤销批量共带':'全部确认共带',
    `data-roster-share="${all?'undo':'all'}"`,'text'):'';
  const hint=supported?'共带时，两位联席都能查看这名学生，跟课另行核对。批量确认保留已选的交接老师和个人选择。':
    '当前机构服务每人只能选一位联席。共带需升级服务，可先留空并勾选「只导入已核对项」跳过。';
  return `<summary>${supported?'联席交接与共带':'联席交接'} · ${groups.length} 组</summary>
    <p class="ad-hint">${hint}</p>${bulk}
    ${groups.map((g,i)=>{
      const existing=g.existingCount===g.count;
      const selected=choices.handoverKeys[g.key]||(choices.sharedAssistants[g.key]?'shared':'');
      const pair=supported&&g.choices.length===2;
      return `<label class="between ad-roster-duty ad-roster-class"><span><strong>${E(g.className)} · ${g.count} 行</strong>
        <small>${E(g.choices.map(t=>t.name).join('、'))}${g.existingCount?' · 已有 '+g.existingCount+' 人共带':''}</small></span>
        <select data-roster-handover="${i}" ${existing?'disabled':''}>
          ${option('',existing?'保留原共带':pair?'选择接手或共带':'选择接手老师',selected)}
          ${pair?option('shared','确认共带',selected):''}${teacherOptions(g.choices,selected)}</select></label>`;
    }).join('')}`;
}

function duties(plan,choices,state) {
  const inactive=new Set(state.users.filter(u=>u.active===false).map(u=>u.id));
  const disabled=new Set(plan.teachers.filter(t=>inactive.has(t.id)).map(t=>t.key));
  const occurrences=new Map();
  for(const t of plan.teachers)occurrences.set(t.name,(occurrences.get(t.name)||0)+1);
  const names=new Map(plan.teachers.map(t=>[t.key,occurrences.get(t.name)>1?t.name+' · '+t.username:t.name]));
  const counts={follow:0,qa:0,review:0};
  const groups=plan.classes.map((c,ci)=>{
    const list=c.staff.map((member,mi)=>{
      const {key,kind,count,explicit}=member;
      counts[kind]++;
      const selected=choices.followKinds[c.key]?.[key]||'';
      return `<div class="between ad-roster-duty"><span>${E(names.get(key))} <small>${count} 人</small></span>
        <select aria-label="${E(c.name+' · '+names.get(key)+'的分工')}" data-roster-duty="${ci}" data-member="${mi}"
          ${disabled.has(key)?'disabled':''}>
          ${option('',disabled.has(key)?'账号已停用':selected?'恢复原判断':kindLabel[kind]+(explicit?'':' · 推断'),selected)}
          ${option('follow','指定跟课',selected)}${option('qa','指定仅答疑',selected)}${option('review','指定待核对',selected)}
        </select></div>`;
    }).join('');
    const scheduled=c.meta?.scheduled?`<small>排课主联席 · ${E(c.meta.scheduled)}</small>`:'';
    const size=c.studentCount?`<small> · ${c.studentCount} 人</small>`:'';
    const lead=c.meta?.scheduledLead?`<small>班级汇总主讲 · ${E(c.meta.scheduledLead)}
      ${c.meta.leadDifferences?' · '+c.meta.leadDifferences+' 行明细不同':''}</small>`:'';
    return `<div class="ad-roster-class"><strong>${E(c.name)}${size}</strong>${lead}${scheduled}${list}</div>`;
  }).join('');
  const shared=plan.classes.some(c=>c.staff.reduce((sum,t)=>sum+t.count,0)>c.studentCount);
  return `<summary>分工 · 跟课 ${counts.follow} · 仅答疑 ${counts.qa} · 待核对 ${counts.review}</summary>
    <p class="ad-hint">调整跟课或答疑不会转交学生。待核对的老师暂不计入跟课。${shared?'共带学生在全班只算一人，在两位联席名下各算一人。':''}</p>${groups}`;
}

function rosterTable(rows,currentPage,choices,leads,supported) {
  const pageCount=Math.ceil(rows.length/PAGE);
  if(!rows.length)return '<p class="ad-hint">没有符合条件的学生。</p>';
  const body=rows.slice(currentPage*PAGE,(currentPage+1)*PAGE).map(r=>{
    const selected=choices.assistantKeys[r.key]||(choices.sharedRows[r.key]?'shared':'');
    const group=choices.handoverKeys[r.handoverKey],inherited=group&&r.assistantChoices.find(t=>t.key===group);
    const fallback=inherited?'随本组 · '+inherited.name:choices.sharedAssistants[r.handoverKey]?'随本组 · 共带':
      r.sharedExisting?'保留原共带':'请选择联席';
    const shared=supported&&r.assistantChoices.length===2;
    const assistant=r.assistantChoices.length>1?`<select data-roster-assistant="${E(r.key)}"
      aria-label="${E(r.name)}的负责联席">${option('',fallback,selected)}
      ${shared?option('shared','确认共带',selected):''}${teacherOptions(r.assistantChoices,selected)}</select>
      ${r.secondaryAssistantKey?`<small>${E(r.assistantChoices.map(t=>t.name).join('、'))}</small>`:''}`:E(r.assistant||'—');
    const status=r.status==='new'?tag('新增','green'):r.status==='skip'?tag('跳过','quiet'):tag('待核对','amber');
    return `<tr><td><strong>${E(r.name||'未填姓名')}</strong><small>${E(r.code)}</small></td>
      <td data-label="班级">${E(r.className||'—')}</td><td data-label="主讲">${E(leads.get(r.classKey)||r.lead||'—')}</td>
      <td data-label="联席">${assistant}</td>
      <td>${status}<small>${E(r.sheet)} · 第 ${r.line} 行</small>${r.message?`<small>${E(r.message)}</small>`:''}</td></tr>`;
  }).join('');
  const page=(n,label)=>btn('',label,`data-roster-page="${n}" ${n<0||n>=pageCount?'disabled':''}`,'text');
  return `<table class="ad-table" aria-label="学生预览"><thead><tr><th>姓名和学号</th><th>年级与班级</th>
      <th>主讲</th><th>联席</th><th>导入结果预览</th></tr></thead><tbody>${body}</tbody></table>
    ${pageCount>1?`<div class="between">${page(currentPage-1,'上一页')}<small>${currentPage+1} / ${pageCount}</small>
      ${page(currentPage+1,'下一页')}</div>`:''}`;
}

export function openRoster(ctx) {
  const {state}=ctx,term=state.term;
  if(!term||term.archived)return modal('导入打星星榜','<p>请先进入一个开放的学期。</p>',{foot:dismiss('知道了')});
  const termId=term.id,target=invitationTarget(ctx.config),local=target.mode==='local';
  const dialog=modal('导入打星星榜','<div class="ad-roster-body"></div>',{wide:true,foot:dismiss('取消'),onClose:clear});
  dialog.classList.add('ad-roster');
  const main=$('.ad-roster-body',dialog),foot=$('footer',dialog),close=$('header [data-dismiss]',dialog);
  const at=selector=>$(selector,dialog);
  const error=at('[data-error]');
  let sheets=[],configs=[],choices=editing(),source='',index=0,page=0,plan=null,invites=[];
  let busy=false,reading=false,disposed=false,canSave=false;
  function clear() {
    if(disposed)return;
    disposed=true;
    if(dialog.open)dialog.close();
    plan=null;
    sheets=[];configs=[];choices=editing();invites=[];source='';
    dialog.onpaste=dialog.ondrop=null;
    error.textContent='';
    main.replaceChildren();foot.replaceChildren();
    window.removeEventListener('pagehide',clear);
  }
  window.addEventListener('pagehide',clear,{once:true});
  dialog.addEventListener('cancel',ev=>{if(busy)ev.preventDefault();});
  dialog.addEventListener('click',ev=>{if(busy&&ev.target===dialog)ev.stopImmediatePropagation();},true);
  function draw(stage,html,actions) {
    dialog.dataset.stage=stage;
    error.hidden=true;error.textContent='';
    main.innerHTML=html;
    foot.innerHTML=actions;
    at('.sheet-body').scrollTop=0;
  }
  function choose() {
    plan=null;sheets=[];configs=[];choices=editing();
    draw('source',`<div class="between"><span class="muted">${E(termFull(term))}</span>
        ${btn('download','下载模板','data-roster-template','text')}</div>
      ${notice(target.mode)?`<p class="ad-hint">${notice(target.mode)}</p>`:''}
      <input type="file" hidden data-roster-file accept=".xlsx,.csv,.tsv,.txt">
      <button class="ad-roster-drop" type="button" data-roster-pick>${icon('file-spreadsheet',28)}
        <strong>选择表格，或拖到这里</strong><small>支持 XLSX、CSV、TSV 和 TXT</small></button>
      <label class="field">也可从表格复制，连同表头一起粘贴
        <textarea data-roster-paste rows="4" spellcheck="false" autocomplete="off"
          placeholder="年级　班级　主讲老师　联席老师　跟课　学生姓名　学号"></textarea></label>
      <p class="ad-hint" role="status" data-reading>先预览，再确认导入。跟课列可填“是”或“否”，学号可留空。</p>`,
      dismiss('取消')+btn('','预览名单','data-roster-preview disabled','primary'));
    const file=at('[data-roster-file]'),pick=at('[data-roster-pick]'),paste=at('[data-roster-paste]');
    const preview=at('[data-roster-preview]'),status=at('[data-reading]'),hint=status.textContent;
    paste.value=source;
    preview.disabled=!source.trim();
    async function load(files) {
      if(reading)return;
      reading=pick.disabled=paste.disabled=preview.disabled=true;
      error.hidden=true;
      status.textContent='正在读取表格…';
      try{
        if(files&&files.length!==1)throw new Error('请一次选择一个表格文件。');
        // A native drag's FileList is readable only during the drop event.
        const picked=files?.[0];
        source=picked?'':paste.value;
        sheets=picked?await readSheets(picked):[{name:'粘贴名单',rows:parseTable(source)}];
        if(disposed||!dialog.open)return;
        if(!sheets.some(s=>s.rows.some(row=>row.some(v=>String(v).trim()))))throw new Error('表格是空的，请换一份名单。');
        configs=detectSheets(sheets);
        index=configs.findIndex(c=>c.enabled);
        if(index<0){
          index=sheets.findIndex(s=>s.rows.length);
          configs[index].enabled=true;
        }
        review(picked?.name||'粘贴名单');
      }catch(e){
        if(disposed||!dialog.open)return;
        file.value='';
        status.textContent=hint;
        pick.disabled=paste.disabled=false;
        preview.disabled=!paste.value.trim();
        showError(dialog,e);
      }finally{reading=false;}
    }
    pick.onclick=()=>file.click();
    file.onchange=()=>{if(file.files.length)void load(file.files);};
    paste.oninput=()=>{preview.disabled=!paste.value.trim();};
    dialog.onpaste=e=>{
      if(reading||e.target===paste)return;
      const text=e.clipboardData?.getData('text/plain');
      if(!text)return;
      e.preventDefault();
      paste.value=text;paste.focus();paste.oninput();
    };
    paste.onkeydown=e=>{
      if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();preview.click();}
    };
    preview.onclick=()=>void load();
    at('[data-roster-template]').onclick=template;
    dialog.ondragover=e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();};
    dialog.ondrop=e=>{
      if(!e.dataTransfer.types.includes('Files'))return;
      e.preventDefault();
      if(dialog.dataset.stage==='source')void load(e.dataTransfer.files);
    };
    pick.ondragover=e=>{e.preventDefault();pick.classList.add('over');};
    pick.ondragleave=()=>pick.classList.remove('over');
    pick.ondrop=()=>pick.classList.remove('over');
    (source?paste:pick).focus();
  }
  function review(filename) {
    dialog.onpaste=null;
    dialog.ondrop=e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();};
    const multi=sheets.length>1;
    const hasDetail=configs.some(c=>c.name.replace(/\s/g,'')==='学生明细');
    const schedule=configs.some(c=>c.name.replace(/\s/g,'')==='班级汇总'&&c.mapping.className>=0&&
      (c.mapping.schedule>=0||c.mapping.lead>=0));
    const sheetHint=hasDetail?'建议只选「学生明细」，避免重复。'+(schedule?'「班级汇总」会自动提供排课参考，无需勾选。':''):
      '默认只选一张表。需要合并时，可勾选其他工作表。';
    const sheetChoices=multi?`<div class="ad-roster-sheets" role="group" aria-label="选择工作表">
      ${configs.map((c,i)=>`<label class="tickline"><input type="checkbox" data-roster-include="${i}"
        ${c.enabled?'checked':''}>${E(c.name)}</label>`).join('')}</div>
      <p class="ad-hint">${sheetHint}</p>`:'';
    draw('review',`<div class="between wrap"><strong tabindex="-1" data-roster-term>${E(termFull(term))}</strong>
        <small>${E(filename)}</small></div>
      <div class="ad-roster-summary" role="status" data-roster-summary></div>
      ${sheetChoices}
      <details data-roster-columns><summary>列匹配</summary><div data-roster-mapping></div></details>
      <details data-roster-classes></details>
      <details data-roster-accounts></details>
      <details data-roster-leads></details>
      <details data-roster-handovers></details>
      <details data-roster-duties></details>
      <div class="ad-roster-actions" hidden data-roster-exceptions>
        <label class="tickline"><input type="checkbox" data-roster-ready><span></span></label>
        ${btn('download','另存待核对名单','data-roster-download','text')}</div>
      <div data-roster-notices></div>
      <details data-roster-rows open><summary>学生名单</summary>
        <div class="ad-controls" data-roster-search hidden>
          <label class="ad-query">${icon('search',16)}<input type="search" maxlength="120" placeholder="姓名、学号、班级或老师"
            aria-label="筛选学生" data-roster-query autocomplete="off"></label>
          <label class="tickline"><input type="checkbox" data-roster-pending>只看待核对</label>
          <small role="status" data-roster-matches></small></div>
        <div data-roster-table></div></details>
      <p class="ad-hint">${notice(target.mode)}导入前会备份。跳过的学生保留原档案和负责老师。</p>`,
      btn('arrow-left','重选表格','data-roster-back','text')+
      '<label class="tickline" hidden data-roster-check><input type="checkbox" data-roster-ack><span></span></label>'+
      btn('','确认导入','data-roster-commit disabled','primary'));
    at('[data-roster-back]').onclick=choose;
    at('[data-roster-ack]').onchange=validate;
    at('[data-roster-commit]').onclick=commit;
    const cols=at('[data-roster-columns]'),mapping=at('[data-roster-mapping]');
    const teachers=at('[data-roster-accounts]'),dutiesPanel=at('[data-roster-duties]');
    const classes=at('[data-roster-classes]'),exceptions=at('[data-roster-exceptions]');
    const handovers=at('[data-roster-handovers]'),multiAssistant=state.features?.multiAssistant===true;
    const leads=at('[data-roster-leads]'),leadNames=new Map();
    let groups=[],leadGroups=[];
    const table=at('[data-roster-table]'),rows=at('[data-roster-rows]');
    const search=at('[data-roster-search]'),query=at('[data-roster-query]'),pending=at('[data-roster-pending]');
    function showStudents(stay=false) {
      const key=query.value.trim().normalize('NFKC').toLowerCase();
      const visible=plan.rows.filter(r=>(!pending.checked||r.status==='error')&&(!key||
        [r.name,r.code,r.className,r.lead,r.assistant].some(t=>t.normalize('NFKC').toLowerCase().includes(key))));
      search.hidden=plan.rows.length<=PAGE&&!plan.summary.excluded&&!key&&!pending.checked;
      at('[data-roster-matches]').textContent=visible.length+' 行';
      page=stay?Math.min(page,Math.max(0,Math.ceil(visible.length/PAGE)-1)):0;
      table.innerHTML=rosterTable(visible,page,choices,leadNames,multiAssistant);
    }
    query.oninput=pending.onchange=()=>showStudents();
    const map=()=>{mapping.innerHTML=cols.open?mappingPanel(sheets,configs,index):'';};
    cols.ontoggle=()=>{if(cols.open&&!mapping.childElementCount)map();};
    function update(stay=false) {
      const selected=configs.filter(c=>c.enabled);
      $('summary',cols).textContent=multi?'列匹配 · 已选 '+selected.length+' / '+sheets.length+' 张表':'列匹配 · '+configs[index].name;
      at('[data-roster-ack]').checked=false;
      error.hidden=true;
      try{
        plan=planRoster(sheets,state,configs,choices);
        const {summary:s}=plan;
        const changes=changedDuties(state,plan);
        const supported=Array.isArray(state.classDuties);
        const onlyDuties=!s.students&&!!changes.length;
        canSave=!!(s.students||(supported&&changes.length));
        classes.hidden=plan.classOptions.length<2&&!choices.classKeys;
        const scroll=$('.ad-roster-sheets',classes)?.scrollTop||0;
        classes.innerHTML=classPicker(plan,choices);
        $('.ad-roster-sheets',classes).scrollTop=scroll;
        exceptions.hidden=!s.excluded&&!choices.readyOnly;
        at('[data-roster-ready]').checked=!!choices.readyOnly;
        $('span',exceptions).textContent='只导入已核对项，暂不导入 '+s.excluded+' 行';
        at('[data-roster-download]').hidden=!s.excluded;
        at('[data-roster-summary]').innerHTML=metric('新增学生',s.students)+(s.shared?metric('其中共带',s.shared):'')+metric('新建班级',s.classes)+
          metric('新建老师账号',s.teachers)+metric('跳过',s.skipped)+
          (supported&&changes.length?metric('保存分工',changes.length):'');
        leadGroups=plan.leadGroups||plan.classes.filter(c=>c.leadChoices.length>1);
        leads.hidden=!leadGroups.length;
        leads.innerHTML=leadPanel(leadGroups,choices,state.features?.multiLead===true);
        if(leadGroups.some(c=>!c.jointExisting&&!choices.jointLeads[c.key]&&!choices.leadKeys[c.key]))leads.open=true;
        leadNames.clear();
        const names=new Map(plan.teachers.map(t=>[t.key,t.name]));
        for(const c of plan.classes)leadNames.set(c.key,[names.get(c.leadKey),names.get(c.secondaryLeadKey)].filter(Boolean).join('、'));
        groups=plan.handovers||[];
        handovers.hidden=!groups.length;
        handovers.innerHTML=handoverPanel(groups,choices,multiAssistant);
        if(groups.some(g=>g.existingCount!==g.count&&!choices.handoverKeys[g.key]&&!choices.sharedAssistants[g.key]))handovers.open=true;
        teachers.hidden=!plan.teachers.length;
        teachers.innerHTML=teacherRows(plan.teachers,state);
        dutiesPanel.hidden=!plan.classes.length;
        dutiesPanel.innerHTML=duties(plan,choices,state);
        const missing=!plan.errors.length&&!canSave&&!onlyDuties;
        const warnings=plan.warnings.slice();
        if(changes.length&&!supported)warnings.push(onlyDuties?'当前机构服务无法单独保存跟课分工，请联系管理员更新服务。':
          '当前机构服务可导入名单，但无法保存指定的跟课分工。');
        const partial=!!(choices.readyOnly&&s.excluded);
        at('[data-roster-notices]').innerHTML=messages(plan.errors,'请先修正',true)+messages(warnings,'请核对')+
          (missing?'<p class="ad-hint">没有可新增的内容。</p>':'');
        const check=at('[data-roster-check]');
        const subset=choices.classKeys&&choices.classKeys.length<plan.classOptions.length;
        check.hidden=!!plan.errors.length||!canSave||!(warnings.length||local||partial||subset);
        const details=[subset?'仅导入所选班级':'',partial?'暂不导入 '+s.excluded+' 行':'',local?'仅本机练习':''].filter(Boolean);
        $('span',check).textContent=details.length?'确认'+details.join('，'):'已核对以上提示';
        at('[data-roster-commit]').textContent=onlyDuties?'仅保存分工':partial?'仅导入已核对项':'确认导入';
        rows.hidden=!plan.rows.length;
        $('summary',rows).textContent='学生名单 · '+s.rows+' 行'+(s.generated?'，自动生成 '+s.generated+' 个学号':'');
        showStudents(stay);
        if(selected.some(c=>c.mapping.name<0||c.mapping.assistant<0&&c.mapping.assistantUsername<0))cols.open=true;
        if(plan.teachers.some(t=>t.error))teachers.open=true;
      }catch(e){
        plan=null;
        at('[data-roster-summary]').replaceChildren();
        at('[data-roster-notices]').replaceChildren();
        leads.hidden=handovers.hidden=classes.hidden=teachers.hidden=dutiesPanel.hidden=rows.hidden=exceptions.hidden=at('[data-roster-check]').hidden=true;
        showError(dialog,e);
      }
      validate();
    }
    function resetSelection() {
      choices={...editing(),classKeys:choices.classKeys};
      query.value='';pending.checked=false;
      update();
    }
    classes.onclick=e=>{
      if(e.target.closest('[data-roster-all]'))delete choices.classKeys;
      else if(e.target.closest('[data-roster-none]'))choices.classKeys=[];
      else return;
      choices.readyOnly=false;
      update();
      $('summary',classes).focus();
    };
    classes.onchange=({target:input})=>{
      const chosen=[...classes.querySelectorAll('[data-roster-class]:checked')];
      choices.classKeys=chosen.map(box=>plan.classOptions[box.dataset.rosterClass].key);
      if(chosen.length===plan.classOptions.length)delete choices.classKeys;
      choices.readyOnly=false;
      update();
      at(`[data-roster-class="${input.dataset.rosterClass}"]`)?.focus();
    };
    at('[data-roster-ready]').onchange=e=>{choices.readyOnly=e.target.checked;update();};
    at('[data-roster-download]').onclick=()=>downloadPending(pendingRows(plan.rows));
    for(const box of dialog.querySelectorAll('[data-roster-include]'))box.onchange=()=>{
      const i=Number(box.dataset.rosterInclude);
      configs[i].enabled=box.checked;
      if(box.checked)index=i;
      else if(index===i)index=Math.max(0,configs.findIndex(c=>c.enabled));
      map();resetSelection();
    };
    mapping.onchange=({target:input})=>{
      const cfg=configs[index];
      if(input.matches('[data-roster-sheet]')){
        index=Number(input.value);map();at('[data-roster-sheet]').focus();return;
      }
      if(input.matches('[data-roster-header]')){
        if(!input.value||!input.checkValidity()){input.value=cfg.header+1;return;}
        const change=inspectSheet(sheets[index].rows,Number(input.value)-1);
        cfg.header=change.header;cfg.mapping=change.mapping;
        map();at('[data-roster-header]').focus();
      }else if(input.matches('[data-roster-field]'))cfg.mapping[input.dataset.rosterField]=Number(input.value);
      resetSelection();
    };
    teachers.onclick=e=>{
      const action=e.target.closest('[data-roster-teacher]');
      if(!action||!plan)return;
      const i=Number(action.dataset.rosterTeacher);
      adjustTeacher(plan.teachers[i],state.users,choices,()=>{
        update();
        requestAnimationFrame(()=>at(`[data-roster-teacher="${i}"]`)?.focus());
      });
    };
    handovers.onclick=e=>{
      const button=e.target.closest('[data-roster-share]');
      if(!button||!multiAssistant)return;
      for(const g of groups){
        if(!canShare(g)||choices.handoverKeys[g.key])continue;
        if(button.dataset.rosterShare==='all')choices.sharedAssistants[g.key]=true;
        else delete choices.sharedAssistants[g.key];
      }
      update(true);at('[data-roster-share]')?.focus();
    };
    handovers.onchange=({target:input})=>{
      const i=input.dataset.rosterHandover,key=groups[i].key;
      delete choices.handoverKeys[key];delete choices.sharedAssistants[key];
      if(input.value==='shared'&&multiAssistant)choices.sharedAssistants[key]=true;
      else if(input.value)choices.handoverKeys[key]=input.value;
      update(true);
      at(`[data-roster-handover="${i}"]`)?.focus();
    };
    leads.onclick=e=>{
      const button=e.target.closest('[data-roster-joint]');
      if(!button||state.features?.multiLead!==true)return;
      for(const c of leadGroups){
        if(c.jointExisting||c.leadChoices.length!==2||choices.leadKeys[c.key])continue;
        if(button.dataset.rosterJoint==='all')choices.jointLeads[c.key]=true;
        else delete choices.jointLeads[c.key];
      }
      update(true);at('[data-roster-joint]')?.focus();
    };
    leads.onchange=({target:input})=>{
      const i=input.dataset.rosterLead,key=leadGroups[i].key;
      delete choices.leadKeys[key];delete choices.jointLeads[key];
      if(input.value==='joint')choices.jointLeads[key]=true;
      else if(input.value)choices.leadKeys[key]=input.value;
      update(true);at(`[data-roster-lead="${i}"]`)?.focus();
    };
    dutiesPanel.onchange=({target:input})=>{
      const ci=input.dataset.rosterDuty,mi=input.dataset.member;
      const c=plan.classes[ci],key=c.staff[mi].key;
      const byTeacher=choices.followKinds[c.key]??=Object.create(null);
      if(input.value)byTeacher[key]=input.value;else delete byTeacher[key];
      update();at(`[data-roster-duty="${ci}"][data-member="${mi}"]`)?.focus();
    };
    table.onchange=({target:input})=>{
      const key=input.dataset.rosterAssistant;
      delete choices.assistantKeys[key];delete choices.sharedRows[key];
      if(input.value==='shared'&&multiAssistant)choices.sharedRows[key]=true;
      else if(input.value)choices.assistantKeys[key]=input.value;
      update(true);
      (at(`[data-roster-assistant="${CSS.escape(key)}"]`)||$('summary',rows)).focus();
    };
    table.onclick=e=>{
      const action=e.target.closest('[data-roster-page]');
      if(!action||!plan)return;
      page=Number(action.dataset.rosterPage);
      showStudents(true);
      $('summary',rows).focus();
      rows.scrollIntoView({block:'start'});
    };
    map();update();
    at('[data-roster-term]').focus();
  }
  function validate() {
    const s=plan?.summary;
    at('[data-roster-commit]').disabled=busy||!s||!configs.some(c=>c.enabled)||plan.errors.length>0||
      !canSave||(!at('[data-roster-check]').hidden&&!at('[data-roster-ack]').checked);
  }

  async function commit() {
    if(busy||disposed||!dialog.open||at('[data-roster-commit]')?.disabled)return;
    try{
      if(state.term?.id!==termId||state.term?.archived||!sameTarget(target,invitationTarget(ctx.config)))
        throw new Error('课程或机构已变动，请重新打开名单。');
    }catch(e){return showError(dialog,e);}
    busy=close.disabled=true;
    const previous=new Set(state.users.map(u=>u.username));
    const expected=new Set(plan.teachers.filter(t=>t.create).map(t=>t.username));
    draw('importing',`<div class="stack" role="status" tabindex="-1"><strong data-roster-progress>正在核对并备份…</strong>
      <progress aria-label="导入进度"></progress><small>正在写入，请保持窗口打开。</small></div>`,'');
    at('[role=status]').focus();
    const progress=({done,total,label})=>{
      if(disposed||!dialog.open||!busy)return;
      const bar=at('progress');
      if(total>0){bar.max=total;bar.value=done;}
      at('[data-roster-progress]').textContent=label+(total>0?' · '+done+' / '+total:'');
    };
    let result;
    try{result=await ctx.commitRoster(plan,progress);}
    catch(e){result={errors:[e.message||'连接中断，暂时无法确认导入结果。']};}
    finally{busy=close.disabled=false;}
    if(disposed||!dialog.open)return;
    const {created,updated,skipped,newTeachers,newClasses,savedDuties,errors=[],warnings=[]}=result;
    const pending=pendingRows(plan.rows);
    invites=(result.invites||[]).filter(i=>i.user&&expected.has(i.user.username)&&!previous.has(i.user.username));
    const shared=created===plan.summary.students?plan.summary.shared:0;
    const counts=created==null?'':`<div class="ad-roster-summary">${metric('新增学生',created)}
      ${shared?metric('其中共带',shared):''}${metric('新建班级',newClasses)}
      ${metric('新建老师账号',newTeachers)}${metric('跳过',skipped)}
      ${savedDuties?metric('已保存分工',savedDuties):''}${updated?metric('更新学生',updated):''}</div>`;
    const people=invites.map(({user},i)=>`<div class="ad-row">
      <div class="ad-name"><strong>${E(user.name)}</strong><small>${E(ROLE[user.role])} · ${E(user.username)}</small></div>
      ${btn('key-round',local?'查看练习码':'查看邀请',`data-roster-invite="${i}" aria-label="查看${E(user.name)}的${local?'练习码':'邀请'}"`)}
      </div>`).join('');
    const hint=notice(target.mode)||'每份邀请只给老师本人，请单独私发。';
    draw('result',`<h3 data-roster-result tabindex="-1" role="status">${errors.length?'导入未全部完成':'导入完成'}</h3>
      ${counts}
      ${pending.length?`<div class="ad-roster-actions">还有 ${pending.length} 行待核对
        ${btn('download','另存待核对名单','data-roster-download','text')}</div>`:''}
      ${messages(errors,'请刷新名单，核对已有内容后再导入',true)}${messages(warnings,'导入提示')}
      ${people?`<section><h3>本次新建的老师 · ${invites.length} 位</h3>
        <p class="ad-hint">${hint}每份只能查看一次，关闭后可到「老师账号」重新签发。</p>${people}</section>`:''}`,
      btn('','完成','data-dismiss','primary'));
    if(pending.length)at('[data-roster-download]').onclick=()=>downloadPending(pending);
    for(const button of dialog.querySelectorAll('[data-roster-invite]'))button.onclick=()=>{
      const i=Number(button.dataset.rosterInvite);
      if(!invites[i])return;
      try{
        if(!sameTarget(target,invitationTarget(ctx.config)))throw new Error('机构已变动，请重新登录。');
        ctx.showRosterInvite(target,invites[i]);
        invites[i]=null;
        button.disabled=true;
        button.textContent='已查看';
        button.removeAttribute('aria-label');
      }catch(e){showError(dialog,e);}
    };
    plan=null;sheets=[];configs=[];choices=editing();source='';
    at('[data-roster-result]').focus();
  }

  function dismissResults(e) {
    const pending=invites.filter(Boolean).length;
    if(!pending)return;
    e.preventDefault();e.stopImmediatePropagation();
    modal('还有 '+pending+' 位老师未查看'+(local?'练习码':'邀请'),
      '<p>关闭后，本次未查看的内容也会清除。以后可到「老师账号」重新签发。</p>',
      {submit:'确认关闭',close:'返回查看',onSubmit:()=>dialog.close()});
  }
  dialog.addEventListener('cancel',dismissResults);
  dialog.addEventListener('click',e=>{if(e.target===dialog||e.target.closest('[data-dismiss]'))dismissResults(e);},true);
  choose();
  return dialog;
}
