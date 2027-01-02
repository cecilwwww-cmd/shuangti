import {asList, infoOf, lessonOf, shortDate, titleOf, topicsOf, notesOf, types, assessmentProgress,
  partsOf, statusOf, verdictOf, problem, gatesOf, rounds} from './model.js';
import {dimensions} from './syllabus.js';

const entities = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
export const e = text => String(text ?? '').replace(/[&<>"']/g,c => entities[c]);
const escapeLines = v => e(v).replace(/\r?\n/g,'<br>');
const symbols = {alpha:'α',beta:'β',gamma:'γ',delta:'δ',theta:'θ',mu:'μ',pi:'π',rho:'ρ',phi:'φ',omega:'ω',
  Delta:'Δ',Omega:'Ω',lambda:'λ',tau:'τ',sigma:'σ',times:'×',cdot:'·',le:'≤',ge:'≥',approx:'≈',pm:'±',to:'→',infty:'∞'};
function plainFormula(value) {
  return e(value.replace(/\\([a-zA-Z]+)\b/g, (s,key) => Object.hasOwn(symbols,key) ? symbols[key] : s))
    .replace(/([_^])(?:\{([^{}]+)\}|([a-zA-Z0-9]))/g,(_,op,a,b) =>
      op === '^' ? `<sup>${a || b}</sup>` : `<sub>${a || b}</sub>`);
}
export function richText(value) {
  const raw = String(value ?? '');
  let last = 0, html = '';
  for (const m of raw.matchAll(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)|(?<!\\)\$([^\n$]+?)\$/g)) {
    html += escapeLines(raw.slice(last,m.index));
    last = m.index+m[0].length;
    const expr = (m[1] || m[2] || m[3] || m[4]).trim();
    const block = !!(m[1]||m[2]);
    let math;
    try {
      math = expr.length <= 1400 && globalThis.katex?.renderToString(expr, {
        displayMode:block, throwOnError:true, trust:false, strict:'ignore', maxSize:10, maxExpand:250
      });
    } catch { /* 无法解析的式子仍可按文字阅读和复制。 */ }
    html += math || `<span class="ly-math">${plainFormula(expr)}</span>`;
  }
  return html + escapeLines(raw.slice(last));
}
const attrs = obj => Object.entries(obj).map(([key,value])=> ` data-${key}="${e(value)}"`).join('');
export function button(ui, action, label, icon = '', css = 'btn', data = {}) {
  return `<button type="button" class="${css}" data-la="${action}"${attrs(data)}>${icon ? ui.icon(icon,17) : ''}${e(label)}</button>`;
}
export function iconButton(ui, action, label, name, data={}) {
  return `<button type="button" class="ly-icon" aria-label="${e(label)}" title="${e(label)}" data-la="${action}"${attrs(data)}>${ui.icon(name,17)}</button>`;
}
export const chip = (text, appearance='') => `<span class="ly-chip ${appearance}">${e(text)}</span>`;
export function statusChip(status) {
  return chip(status, status === '正确'||status === '合格' ? 'ok' : problem.has(status)||status === '不合格' ? 'bad' : '');
}
export const field = (label,input,css='') => `<label class="ly-field ${css}"><span>${e(label)}</span>${input}</label>`;
export const input = (name,value='',hint='',max=200,type='text',extra='') =>
  `<input type="${type}" name="${name}" value="${e(value)}" placeholder="${e(hint)}" maxlength="${max}" ${extra}>`;
export const area = (name,value='',hint='',rows=2,limit=3000) =>
  `<textarea name="${name}" rows="${rows}" maxlength="${limit}" placeholder="${e(hint)}">${e(value)}</textarea>`;
export const options = (items,selected) => items.map(x => {
  const [value,label] = Array.isArray(x) ? x : [x,x];
  return `<option value="${e(value)}"${String(value)===String(selected)?' selected':''}>${e(label)}</option>`;
}).join('');
export const select = (name,items,selected,label,extra='') =>
  `<select name="${name}" aria-label="${e(label)}" ${extra}>${options(items,selected)}</select>`;
export const search = (ui,label='搜索姓名、编号或别名',value='') =>
  `<label class="ly-search">${ui.icon('search',17)}${input('search',value,label,100,'search',`aria-label="${e(label)}" autocomplete="off"`)}</label>`;
export function tabs(ui, name, items, active, muted=false) {
  return `<div class="ly-tabs${muted?' quiet':''}">${items.map(([key,label,count,icon]) =>
    `<button type="button" data-la="${name}" data-value="${e(key)}" aria-pressed="${String(active)===String(key)}">${icon ? ui.icon(icon,16) : ''}${e(label)}${count == null?'':`<small>${count}</small>`}</button>`
  ).join('')}</div>`;
}
export const header = (title,extra='') => `<div class="ly-row ly-spread ly-heading"><h1>${e(title)}</h1>${extra}</div>`;
export const empty = (ui,title,hint='',icon='inbox',action='') =>
  `<div class="ly-empty">${ui.icon(icon,29)}<strong>${e(title)}</strong>${hint?`<span>${e(hint)}</span>`:''}${action}</div>`;
export const studentLabel = (ui,s) => [s.name,s.code,ui.classes.get(s.classId)?.name].filter(Boolean).join(' · ');
export const chooseStudent = (ui,value='',hint='请选择学生') => select('studentId',
  [['',hint], ...ui.students.map(s=>[s.id,studentLabel(ui,s)])], value,'学生','required');
export const avatar = student => `<span class="ly-avatar" aria-hidden="true">${e(Array.from(student.name || '生')[0])}</span>`;
export const authorOf = (ui,r) => ui.users.get(r.authorId)?.name || r.authorName || '原任老师';
export const recordSummary = r => r.stage === '三关' ? assessmentProgress(r) :
  r.extra?.questionText || r.body || r.extra?.reason || r.extra?.hint || r.extra?.response || '';
export function recordRows(ui,records,showNames=true) {
  if (!records.length) return empty(ui,'暂无相关记录','','history');
  return `<div class="ly-rows">${records.map(r=> {
    const student = ui.roster.get(r.studentId);
    const text = titleOf(r);
    return `<button type="button" class="ly-record-line" data-la="open" data-id="${e(r.id)}">
      ${chip(types[r.type] || r.type)}${showNames ? `<strong>${e(student?.name)}</strong>` : ''}
      <span class="ly-record-title">${richText(text)}</span>
      ${r.fileId ? ui.icon('image',15) : ''}<time title="${e(r.date)}">${shortDate(r.date)}</time>${ui.icon('chevron-right',15)}
    </button>`;
  }).join('')}</div>`;
}
export const picture = (ui,r,css='') => !r.fileId ? '' :
  `<button type="button" class="ly-picture ${css}" data-la="photo" data-id="${e(r.id)}" aria-label="查看原图">
    <img src="${e(ui.blobUrl(r.fileId))}" alt="${e(titleOf(r))}原图" loading="lazy" draggable="true">
    <span>${ui.icon('expand',16)} 查看原图</span></button>`;
const pair = (label,value,css='') => !value ? '' : `<dt class="${css}">${e(label)}</dt><dd class="${css}">${richText(value)}</dd>`;
export function answerList(r, wrongOnly=false) {
  return partsOf(r).map((p,i,all)=>{
    const status = statusOf(p);
    if (wrongOnly && !problem.has(status)) return '';
    const no = p.no || (all.length > 1 ? `第${i+1}问` : '');
    return `<section class="ly-answer ${problem.has(status)?'mistake':''}">
      <div class="ly-row ly-spread"><strong>${e(no)}</strong>${statusChip(status)}</div>
      <dl class="ly-pairs">
      ${pair('正解',p.answer || '暂未填写','strong')}
      ${pair('作答',status === '未作答' ? '无' : p.response || '暂未填写')}
      ${status==='未作答' ? pair('说明',p.reason) : pair(problem.has(status)?'错因':'说明',p.reason,problem.has(status)?'bad':'')}
      </dl></section>`;
  }).join('');
}
export function bodyOf(r) {
  const x = r.extra || {};
  // 原记录和历史版本都能读到逐项观察，无需进入编辑表单。
  const observed=dimensions.filter(name=>['正确','错误','部分正确','未判'].includes(x.dimensions?.[name]));
  const notes=notesOf(r);
  const labels=({checkin:['转写','反馈','练习'],family:['沟通','回复','安排'],correction:['原答','提示','订正']})[r.type]||['提问','提示','订正'];
  const gates = r.type==='assessment' && r.stage === '三关' ?
    `<div class="ly-row">${gatesOf(r).map((g,i)=>chip(rounds[i]+' '+(g||'未记'),g==='合格'?'ok':g?'bad':'')).join('')}</div>`:'';
  return `${topicsOf(r).length ? `<div class="ly-row">${topicsOf(r).map(x=>chip(x,'blue')).join('')}</div>` : ''}
    ${gates}${answerList(r)}
    ${x.questionText || x.hint || x.correction ? `<dl class="ly-pairs">
      ${pair(labels[0],x.questionText)}${pair(labels[1],x.hint)}${pair(labels[2],x.correction,'ok')}</dl>` : ''}
    ${r.body ? `<div class="ly-prose">${richText(r.body)}</div>` : ''}
    ${notes.length ? `<dl class="ly-pairs">${notes.map(note=>pair('笔记',note)).join('')}</dl>` : ''}
    ${observed.length ? `<div class="ly-row"><small>解题观察</small>${observed.map(name=>{
      const value=x.dimensions[name];
      return chip(name+' · '+(value==='未判'?'待验证':value),value==='正确'?'ok':value==='未判'?'amber':'bad');
    }).join('')}</div>`:''}
    ${x.aiDraft ? chip('AI 初稿','blue') : x.aiEdited ? chip('已由老师修改','ok') : ''}`;
}
export function recordCard(ui,r,{showName=false,showImage=true}={}) {
  const student = ui.roster.get(r.studentId);
  const badge = verdictOf(r);
  return `<article class="ly-record">
    ${showImage?picture(ui,r):''}
    <div class="ly-card-body">
      <div class="ly-row ly-spread"><div class="ly-row">
        ${showName?`<strong>${e(student?.name)}</strong>`:''}
        <strong>${e(r.stage || types[r.type])}</strong><small>${e([lessonOf(r),r.date].filter(Boolean).join(' · '))}</small>
      </div>${r.extra?.grade ? chip(r.extra.grade,'blue') : badge!=='未判'&&!partsOf(r).length?statusChip(badge):''}</div>
      ${r.title && r.title !== r.stage ? `<h3>${richText(r.title)}</h3>` : ''}
      ${bodyOf(r)}
      <div class="ly-row ly-end">
        ${button(ui,'open','查看原记录','arrow-up-right','ly-link',{id:r.id})}
        ${actionForRecord(ui,r)}
      </div>
    </div>
  </article>`;
}
export function actionForRecord(ui,r) {
  return ui.writable && r.stage !== '三关' ? button(ui,'edit',r.type === 'board'?'编辑讲评':'编辑记录','pencil','ly-link',{id:r.id})
    : ui.canFollow?.(ui.roster.get(r.studentId)) ? button(ui,'task','叮嘱跟进','send','ly-link',{sid:r.studentId,id:r.id}) : '';
}
export const metaOf = (ui,r) => [ui.roster.get(r.studentId)?.name,types[r.type],infoOf(r),authorOf(ui,r)].filter(Boolean).join(' · ');
export const aiToggle = ui => ui.aiEnabled ?
  `<label class="ly-check"><input name="autoAi" type="checkbox"> 自动分析</label><small>开启后，作答图和讲评内容会发给机构配置的 AI。</small>` : '';
export function dialog(ui,title,content,{wide=false,editing=false}={}) {
  const panel=document.createElement('dialog');
  panel.className='ly ly-dialog' + (wide?' wide':'');
  panel.setAttribute('aria-label',title);
  if (editing) panel.dataset.editing='true';
  panel.innerHTML=`<div class="ly-modal-head"><h2>${e(title)}</h2>${iconButton(ui,'close','关闭','x')}</div>${content}`;
  ui.root.append(panel);
  panel.addEventListener('close',()=>panel.remove(),{once:true});
  panel.showModal();
  return panel;
}
export function formError(node,msg) {
  const box = node?.querySelector('[role="alert"]');
  if (!box) return;
  box.textContent = String(msg||'');
  box.hidden = !msg;
}
export const warning = '<div class="ly-warning" role="alert" hidden></div>';
export const saveBar = (ui,label='保存',extra='') => `<div class="ly-modal-foot">${warning}${extra}
  ${button(ui,'close','取消')}<button class="btn primary" type="submit">${ui.icon('check',16)}${e(label)}</button></div>`;

// 鼠标右键使用浏览器原生菜单，另外为触控板、键盘提供复制入口。
export async function copyImage(url) {
  if (!navigator.clipboard?.write || !window.ClipboardItem) throw new Error('请右键图片，选择“复制图片”。');
  const png = (async()=>{
    const res = await fetch(url,{cache:'no-store'});
    if (!res.ok) throw new Error('原图暂时无法读取');
    const file = await res.blob();
    if (file.type === 'image/png') return file;
    let bmp;
    try {bmp=await createImageBitmap(file);}
    catch {
      // 部分浏览器不支持从 SVG 直接创建位图。先以图片方式解码演示图。
      bmp=new Image();
      const local=URL.createObjectURL(file);
      try {bmp.src=local;await bmp.decode();}
      finally {URL.revokeObjectURL(local);}
    }
    const canvas = document.createElement('canvas');
    canvas.width=bmp.width; canvas.height=bmp.height;
    canvas.getContext('2d').drawImage(bmp,0,0);
    bmp.close?.();
    return new Promise((resolve,reject)=>canvas.toBlob(x=>x?resolve(x):reject(new Error('转换失败')),'image/png'));
  })();
  await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);
}
