import {addDays, dateKey, isWrong, lessonOf, infoOf, shortDate, titleOf, topicsOf, unique,
  types, verdictOf, partsOf, problem, monday} from './model.js';
import {button, chip, dialog, empty, e, iconButton, recordRows, recordSummary, richText, tabs, select} from './ui.js';
import {dimensions, enrolledGrade, lessonIndex, syllabus, thisEdition, topicLinks} from './syllabus.js';
import {fourWeeks, weekOf} from './assessment.js';

const lenses=[['skills','解题'],['chapters','章节'],['change','变化'],['scene','场景']];
const facets=[['month','近30天'],['lesson','本讲'],['all','全部']];
const solved = new Map([
  ['正确',['#258866','✓']],['错误',['#d76847','×']],['部分正确',['#d76847','×']],
  ['未判',['#efbd54','?']],['',['#e4eff6','–']]
]);

function sixMap(ui,list) {
  const cx=209,cy=129;
  function at(deg,r) {
    const t=deg*Math.PI/180;
    return [cx+r*Math.cos(t),cy+r*Math.sin(t)].map(n=>Number(n.toFixed(1)));
  }
  const observed=dimensions.map(name=>list.find(r=>solved.has(r.extra?.dimensions?.[name])&&r.extra.dimensions[name]));
  const count=observed.filter(Boolean).length;
  const chart=dimensions.map((name,i)=>{
    const value=observed[i]?.extra.dimensions[name] || '';
    const [color,label]=solved.get(value);
    const deg=-90+i*60;
    const points=[at(deg-30,101),at(deg+30,101),at(deg+30,46),at(deg-30,46)].map(q=>q.join(',')).join(' ');
    const [x,y]=at(deg,64);
    const [ax,ay]=at(deg,94);
    const [bx,by]=at(deg,112);
    const side=i%3===0?0:i<3?1:-1;
    const colorInk=value?color:'#526c87';
    const tip=value||'未观察';
    return `<g data-skill="${i}" role="button" tabindex="0" aria-label="${name} · ${tip}">
      <title>${name} · ${tip}</title>
      <polygon points="${points}" fill="${color}" stroke="white" stroke-width="3"/>
      <text x="${x}" y="${y+7}" fill="${value==='未判'?'#754006':value?'white':'#829bb1'}" font-size="21" text-anchor="middle" font-weight="700">${label}</text>
      ${side?`<path d="M${ax},${ay} L${bx},${by} h${side*12}" stroke="#b8d0e3" stroke-width="1" fill="none"/>`:''}
      <text x="${bx+side*17}" y="${by+4}" font-size="13" text-anchor="${side===0?'middle':side===1?'start':'end'}" fill="${colorInk}" font-weight="${value?650:450}">${name}</text>
    </g>`;
  }).join('');
  return `<svg viewBox="0 0 418 258" role="group" aria-label="解题六维图" class="ly-hex">
    ${chart}<text x="209" y="130" font-size="20" font-weight="700" fill="#173b59" text-anchor="middle">${count} 项</text>
    <text x="209" y="147" font-size="11" fill="#506f86" text-anchor="middle">有依据</text>
  </svg><div class="ly-legend ly-row ly-center">${chip('✓ 步骤正确','ok')}${chip('× 明确错答','bad')}${chip('? 待验证','amber')}${chip('− 未观察')}</div>`;
}

function changes(ui,records) {
  const base=monday(records[0]?.date||dateKey());
  const rows=[-21,-14,-7,0].map(n=>{
    const date=addDays(base,n);
    const list=records.filter(r=>monday(r.date)===date);
    return {date,count:list.length,wrong:list.filter(isWrong).length};
  });
  const max=Math.max(1,...rows.map(row=>row.count));
  return `<div class="ly-meters">${rows.map(({date,count,wrong})=>`<div>
    <small>${shortDate(date)}</small>
    <progress max="${max}" value="${count}"></progress>
    <span>${count} 条 · 错题 ${wrong}</span>
  </div>`).join('')}</div><small>按有记录的最近一周往前看四周，仅统计已归档记录。</small>`;
}

function scenes(ui,records) {
  const categories=unique(records.map(r=>r.stage||types[r.type]));
  return categories.length?`<div class="ly-scene-list">${categories.map(k=>{
    const list=records.filter(r=>(r.stage||types[r.type])===k);
    return button(ui,'scene-list',`${k} · ${list.length} 条`,'list-filter','ly-link',{value:k});
  }).join('')}</div>`:empty(ui,'该范围暂无记录','','book-open');
}

function chapterPane(ui,s,grade,index,records) {
  const own=enrolledGrade(ui,s), known=thisEdition(ui.state.term);
  const groups=syllabus[grade];
  const links=records.map(r=>({r,items:topicLinks(r)}));
  const linked=(number,idx) => known?links.filter(({r,items})=>
    (grade===own && lessonIndex(r)===number)||items.some(m=>m.grade===grade&&m.idx===idx&&m.number===number)
  ).map(x=>x.r):[];
  const nav=`<div class="ly-row ly-spread"><h3>双提${grade}物理</h3>
    ${select('grade',['高一','高二'],grade,'讲义年级')}</div>
    <div class="ly-row ly-spread ly-meta"><small>2026 秋季讲义</small><small>已关联 / 讲次</small></div>
    <div class="ly-chapters">${groups.map(([title,lessons],j)=>{
      const flags=lessons.map(([n])=>linked(n,j));
      return `<button data-chapter="${j}" aria-pressed="${j===index}">
        <strong>${e(title)}</strong>
        <span class="ly-segments">${flags.map(list=>`<i class="${!list.length?'':list.some(isWrong)?'ly-issue':'ly-linked'}"></i>`).join('')}</span>
        <small>${flags.filter(list=>list.length).length} / ${flags.length}</small>${ui.icon('chevron-right',15)}</button>`;
    }).join('')}</div>
    <small class="ly-meta">${!known?'本期尚无专属目录，仅供回看 2026 秋季讲义。':grade===own?'按已收录的讲义编排，点击章节可查页码。':'回看其他年级的讲义，学生所在班级不变。'}</small>`;
  const [title,lessons]=groups[index] || groups[0];
  const references=[];
  const blocks=lessons.map(([n,label,items])=>{
    const list=linked(n,index);
    for(const r of list) {
      for(const found of topicLinks(r)) {
        if(found.grade!==grade || found.idx!==index) references.push(found);
      }
    }
    return `<section class="ly-chapter-block">
      <h3>第 ${n} 讲　${e(label)}</h3>
      ${items.map(([name,page])=>`<div class="ly-row ly-spread"><span>${e(name)}</span><small>讲义 P${e(page)}</small></div>`).join('')}
      ${list.length ? `<details class="ly-detail" open><summary>关联记录 · ${list.length} 条</summary>${recordRows(ui,list,false)}</details>`:''}
    </section>`;
  }).join('');
  const refs=Array.from(new Map(references.map(item=>[item.grade+item.page,item])).values());
  const detail=`<div class="ly-row ly-spread"><h2>${e(title)}</h2><small>${grade}物理 · ${lessons.length} 讲</small></div>
    ${blocks}
    ${refs.length?`<div class="ly-stack ly-review-cross"><small>本讲关联的复习知识</small>
      ${refs.map(item=>`<button class="ly-link" data-cross="${item.grade}" data-chapter="${item.idx}">
        ${ui.icon('book-open',16)}${e(item.part)} · ${item.grade}第 ${item.number} 讲 · P${e(item.page)} ${ui.icon('arrow-up-right',15)}</button>`).join('')}</div>`:''}`;
  return [nav,detail];
}

function recentPane(ui,s,records,cursor) {
  const r=records[cursor];
  const parts=r?partsOf(r):[];
  const part=parts.find(p=>problem.has(p.status))||parts[0];
  const x=r?.extra;
  const intro=r?`<div class="ly-row ly-spread"><h2>最近在学</h2>
    ${records.length>1?`<div class="ly-row">${iconButton(ui,'previous','上一条','chevron-left')}
      <small>${cursor+1} / ${records.length}</small>${iconButton(ui,'next','下一条','chevron-right')}</div>`:''}</div>
    <button class="ly-topic" data-la="open" data-id="${e(r.id)}">${richText(titleOf(r))} ${ui.icon('arrow-up-right',17)}</button>
    <div class="ly-row ly-meta"><span>${e(infoOf(r))} · ${e(types[r.type])}</span>
      ${r.fileId?button(ui,'photo','看原图','image','ly-link',{id:r.id}):''}</div>
    <dl class="ly-pairs ly-recap">${[
      [x.questionText?'提问':part?'作答':'记录',x.questionText||part?.response||recordSummary(r)||'查看原图了解详情'],
      [part?.reason?'错因':'提示',part?.reason||x.hint],['订正',x.correction],
      ['建议',part && !x.hint?r.body:'']
    ].filter(([,v])=>v).map(([k,v])=>`<dt>${k}</dt><dd>${richText(v)}</dd>`).join('')}</dl>`:
    empty(ui,'还没有学习记录','收取小黑板或保存答疑后，在这里查看。','notebook-text');
  return `<section class="ly-recent">${intro}</section><section class="ly-weekly">
    <div class="ly-row ly-spread"><h2>四周过关</h2>${button(ui,'profile','期末测评','arrow-up-right','ly-link',{id:s.id,tab:'assessment'})}</div>
    ${fourWeeks(ui,s,weekOf(ui,s))}
  </section>`;
}

export function overview(ui,s,records,mount) {
  const study=records.filter(r=>!['family','assessment'].includes(r.type));
  const current=enrolledGrade(ui,s);
  // 实时更新后继续看手中的章节或场景，不跳回默认的六维图。
  const prior=ui.params.lensState || {};
  let grade=prior.grade||current||'高二',active=prior.active||'skills',range=prior.range||'month';
  let cursor=Math.max(0,study.findIndex(r=>r.id===prior.recordId));
  let currentChapter=prior.chapter ?? Math.max(0,syllabus[grade].findIndex(([,rows])=>rows.some(([n])=>n===lessonIndex(study[0]||{}))));
  function entries() {
    if(range==='all') return study;
    if(range==='lesson') return study.filter(r=>r.lesson && r.lesson===study[0]?.lesson);
    const anchor=ui.state.term?.archived?study[0]?.date||dateKey():dateKey();
    return study.filter(r=>r.date<=anchor && r.date>=addDays(anchor,-29));
  }
  function draw() {
    ui.params.lensState={grade,active,range,chapter:currentChapter,recordId:cursor>0?study[cursor]?.id:''};
    let left,right;
    if(active==='chapters') {
      [left,right]=chapterPane(ui,s,grade,currentChapter,study);
    } else {
      const list=entries();
      const label=active==='skills'?'解题六维图':active==='scene'?'按学习场景':'近四周变化';
      left=`<div class="ly-row ly-spread"><h3>${label}</h3>${active!=='change'?tabs(ui,'range',facets,range,true):''}</div>
        ${active==='skills'?sixMap(ui,list):active==='scene'?scenes(ui,list):changes(ui,study)}`;
      right=recentPane(ui,s,study,cursor);
    }
    mount.innerHTML=`<section class="card ly-overview">
      <div class="ly-pane ly-left">
        <div class="ly-row ly-spread ly-lenses">${tabs(ui,'lens',lenses,active,true)}</div>
        ${left}
      </div>
      <div class="ly-pane ly-right">${right}</div>
    </section>
    <details class="ly-detail ly-timeline"><summary>学习时间线　${records.length} 条</summary>
      <div class="card ly-panel">${recordRows(ui,records,false)}</div></details>`;
  }
  function skill(el) {
    const name=dimensions[Number(el.dataset.skill)];
    const list=entries().filter(r=>solved.has(r.extra?.dimensions?.[name])&&r.extra.dimensions[name]);
    dialog(ui,name,`<section class="ly-modal-body">
      ${list.length?list.map(r=>`<div class="ly-row">${chip(r.extra.dimensions[name])}
        ${button(ui,'open',titleOf(r),'arrow-up-right','ly-link',{id:r.id})}<small>${e(infoOf(r))}</small></div>`).join(''):
        empty(ui,'还没有这项观察',ui.writable?'在“编辑讲评”的解题观察中记录。':'有明确依据后会显示记录。','scan-eye')}
      </section>`);
  }
  mount.onclick=evt=>{
    const el=evt.target.closest('[data-skill],[data-chapter],[data-la]');
    if (!el) return;
    const {la,value,chapter,cross}=el.dataset;
    if (el.hasAttribute('data-skill')) {skill(el);return;}
    if (la==='lens') active=value;
    else if (la==='range') range=value;
    else if (chapter!==undefined) {if(cross) grade=cross;currentChapter=Number(chapter);}
    else if (la==='previous'||la==='next') cursor=(cursor+(la==='next'?1:-1)+study.length)%study.length;
    else if(la==='scene-list') {
      const list=entries().filter(r=>(r.stage||types[r.type])===value);
      dialog(ui,value,`<div class="ly-modal-body">${recordRows(ui,list,false)}</div>`);return;
    } else return;
    draw();
  };
  mount.onkeydown=evt=>{
    if(['Enter',' '].includes(evt.key) && evt.target.hasAttribute('data-skill')) {evt.preventDefault();skill(evt.target);}
  };
  mount.onchange=evt=>{if(evt.target.name==='grade'){grade=evt.target.value;currentChapter=0;draw();}};
  draw();
}
