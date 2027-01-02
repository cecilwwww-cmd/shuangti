'use strict';
(() => {
  const $=s=>document.querySelector(s), body=document.body;
  const setup=$('#intro'),live=$('#live'),done=$('#done'),start=$('#start');
  const manual=$('#manual'),text=manual.querySelector('textarea'),confirm=$('#confirm');
  const issues={
    ADDRESS:'这个网络连接已经变化。请点击「重新检测」，再次选择当前网络。',
    CERTIFICATE:'无法创建本场临时证书。请在装好 Git 的主持电脑上启动，或改用教师端的「三人演练」。',
    SEED:'虚拟课堂未准备好，请重新开始。',
    ROLE:'这份邀请已不可用，请先查看老师的注册状态。',
    ENDED:'此场演示已结束，请重新打开启动文件。',
    BUSY:'演示已在准备中，请稍等。',
    CLEANUP:'连接已关闭。临时文件未能全部清理，请关闭演示程序后再检查系统临时目录。',
    UNKNOWN:'暂时无法连接主持程序。请确认启动窗口仍然打开。'
  };
  let stage='',until=0,activeRequest=0,poll,notice,manualRole='',retries=0;
  const delivered=new Map();
  function issue(code=''){
    const box=$('#issue');
    box.hidden=!code;
    box.textContent=code?(issues[code]||issues.UNKNOWN):'';
  }
  async function call(route,body={}){
    const r=await fetch('/present/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Shuangti-Control':'1'},
      body:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(25000)});
    const result=await r.json();
    if(!r.ok)throw Error(result.error);
    return result;
  }
  function toast(message){
    clearTimeout(notice);
    const note=$('#toast');note.textContent=message;note.hidden=false;
    notice=setTimeout(()=>{note.hidden=true;},2500);
  }
  function screen(next,initial=false){
    if(stage===next)return;
    stage=next;
    $('#loading').hidden=true;
    setup.hidden=!['setup','starting'].includes(next);
    live.hidden=next!=='active';
    done.hidden=next!=='ended';
    $('#help').hidden=!done.hidden;
    if(!initial)$('main section:not([hidden]) h1')?.focus({preventScroll:true});
  }
  function networks(options){
    const field=$('#adapters');
    field.replaceChildren();
    start.disabled=true;
    $('#nonetwork').hidden=!!options.length;
    field.hidden=!options.length;
    for(const row of options){
      const label=document.createElement('label');
      label.className='network';
      label.innerHTML='<input type="radio" name="address" required><svg class="icon" aria-hidden="true"><use href="#wifi"/></svg><span><b></b><small></small></span><span class="check" aria-hidden="true"></span>';
      const input=label.querySelector('input');
      input.value=row.address;
      input.onchange=()=>{start.disabled=false;issue();};
      label.querySelector('b').textContent=row.name;
      label.querySelector('small').textContent=row.address;
      field.append(label);
    }
  }
  function preparing(wait){
    start.disabled=wait||!$('#adapters input:checked');
    start.setAttribute('aria-busy',String(wait));
    $('#start span').textContent=wait?'正在准备虚拟课堂…':'开始同网演示';
    $('#start use').setAttribute('href',wait?'#refresh':'#arrow');
    $('#adapters').disabled=wait;
    $('#refresh').disabled=wait;
  }
  function timer(){
    if(stage!=='active')return;
    const seconds=Math.ceil((until-Date.now())/1000);
    if(seconds<=0){
      finish('本场演示已到时。邀请失效，可以关闭此页。');
      return;
    }
    const mins=Math.ceil(seconds/60);
    $('#remaining').textContent='还剩 '+(seconds<=60?seconds+' 秒':mins+' 分钟');
  }
  function dismiss(){
    text.value='';
    manualRole='';
    if(manual.open)manual.close();
  }
  manual.addEventListener('close',dismiss);
  function manualCopy(value,who){
    manualRole=who.activated?'':who.role;
    text.value=value;
    $('#copy-title').textContent='复制'+who.label+(who.activated?'连接码':'邀请');
    manual.showModal();
    text.focus();text.select();
  }
  async function copy(who,button){
    button.disabled=true;
    const label=button.querySelector('span'),icon=button.querySelector('use');
    try{
      const result=await call('invitation',{role:who.role});
      if(stage!=='active')return;
      try{
        await navigator.clipboard.writeText(result.text);
        if(stage!=='active')return;
        const noun=result.activated?'连接码':'邀请';
        toast(who.label+noun+'已复制');
        label.textContent='已复制';icon.setAttribute('href','#check');
        clearTimeout(delivered.get(who.role));
        delivered.set(who.role,setTimeout(()=>{
          label.textContent=button.dataset.mode==='registered'?'复制连接码':'复制邀请';
          icon.setAttribute('href','#copy');
          delivered.delete(who.role);
        },2200));
      }catch{manualCopy(result.text,{...who,activated:result.activated});}
    }catch(e){issue(e.message);}
    finally{button.disabled=false;}
  }
  function teachers(users){
    const rows=$('#rows');
    const count=users.filter(u=>u.activated).length;
    const total='已注册 '+count+' / '+users.length;
    if($('#total').textContent!==total){
      $('#total').textContent=total;
      if(count===users.length){
        $('#live h1').textContent='三人已注册';
        $('#live .small').textContent='换电脑时只需复制连接码，选好身份后用自己的账号登录。';
      }
    }
    for(const who of users){
      const {role,activated,name,label}=who;
      let row=document.getElementById('t-'+role);
      if(!row){
        row=$('#teacher').content.firstElementChild.cloneNode(true);
        row.id='t-'+role;
        row.querySelector('.avatar').textContent=name.slice(0,1);
        row.querySelector('.name strong').textContent=label;
        row.querySelector('.name span').textContent=name+' · '+who.username;
        rows.append(row);
      }
      row.classList.toggle('joined',activated);
      row.querySelector('.status').textContent=activated?'已注册':'待注册';
      if(activated&&manualRole===role)dismiss();
      const button=row.querySelector('button');
      button.dataset.mode=activated?'registered':'invite';
      const what=activated?'复制连接码':'复制邀请';
      if(!delivered.has(role))button.querySelector('span').textContent=what;
      button.setAttribute('aria-label','为'+label+name+what);
      button.onclick=()=>copy(who,button);
    }
  }
  function update(result){
    $('#network').textContent='演示中　/　'+result.address;
    teachers(result.users);until=result.until;timer();
    const {leader,assistant}=result.responses;
    const sent=result.tasks,finished=leader.finished&&assistant.finished;
    const allRegistered=result.users.every(x=>x.activated);
    const reply=r=>r.finished?'已完成':r.replied?'待标记完成':r.sent?'待写反馈':'待主讲布置';
    const marking='把小问编号旁的『未判』改成『错误』，填写讲评与建议，保存。';
    const pending=[!leader.finished?'组长点「任务与反馈 → 收到的」':'',!assistant.finished?'联席点「收到的任务」':''].filter(Boolean).join('，');
    const steps=[
      ['assign',result.assigned,
        result.assigned?'予安已分给陆知夏。':'把予安 A103 分给陆知夏。',
        '请组长打开「联席分配」，把予安 A103 分给陆知夏，再到联席端核对名单。也可点老师卡片上的「发任务」直接安排跟进。'],
      ['tasks',sent,
        sent?'已发给组长和联席。':leader.sent?'还需发给联席。':assistant.sent?'还需发给组长。':'点「同时发给多人」，选组长和联席。',
        leader.sent||assistant.sent?'请主讲再给'+(leader.sent?'联席':'组长')+'发一项任务。':
          '请主讲打开「任务与反馈」，点「发任务」，同时发给组长和联席。'],
      ['feedback',finished,
        finished?'两人都已提交文字反馈并标记完成。':
        !leader.sent&&!assistant.sent?'组长和联席各写一份反馈，勾选「标记完成」。':'组长'+reply(leader)+'　·　联席'+reply(assistant),
        pending+'。写下反馈，勾选「标记完成」并点「提交反馈」。'],
      ['boards',result.reviewed,
        result.reviewed?'讲评已保存，请主讲在档案中核对。':
        !result.boards?'拖入予安的小黑板，再点「编辑讲评」。':
        result.commented&&result.judged?'请在同一张小黑板上保存判定和讲评。':
        result.commented?'已写讲评，请补选小问的判定。':
        result.judged?'已保存判定，请补写讲评与建议。':'已归档，请点「编辑讲评」。',
        result.judged&&!result.commented?'请联席打开已判的小黑板，点「编辑讲评」，填写讲评与建议，保存。':
        '请联席'+(!result.boards?'拖入予安的小黑板，':'打开予安的小黑板，')+'点「编辑讲评」。'+marking],
      ['links',result.linked,
        result.linked?'同一条链接已分发给主讲和联席。':'选中主讲和联席，一次分发同一条链接。',
        '请主讲核对予安的原图和讲评。组长打开「资料分发」，点「分发链接」，全选后点「分发到侧栏」。']
    ];
    const next=steps.find(([,ok])=>!ok);
    if(allRegistered){
      const hint=next?next[3]:'请主讲核对两份反馈和予安的讲评。主讲和联席分别在自己的侧栏确认飞书链接。';
      const heading=next?'三人已注册':'五步已完成';
      if($('#live h1').textContent!==heading)$('#live h1').textContent=heading;
      if($('#live .lead').textContent!==hint)$('#live .lead').textContent=hint;
    }
    const total=steps.filter(([,ok])=>ok).length+' / '+steps.length+' 项';
    if($('#progress-total').textContent!==total)$('#progress-total').textContent=total;
    for(const [id,ok,message] of steps){
      const el=$('#'+id);
      el.classList.toggle('complete',ok);
      if(allRegistered&&next?.[0]===id)el.setAttribute('aria-current','step');
      else el.removeAttribute('aria-current');
      if(el.querySelector('p').textContent!==message)el.querySelector('p').textContent=message;
    }
  }
  function finish(message){
    activeRequest++;clearTimeout(poll);
    clearTimeout(notice);
    $('#toast').hidden=true;
    dismiss();if(confirm.open)confirm.close();
    for(const timer of delivered.values())clearTimeout(timer);
    delivered.clear();$('#rows').replaceChildren();$('#adapters').replaceChildren();
    issue();screen('ended');
    if(message)$('#closed').textContent=message;
  }
  function refreshSoon(delay=1800){
    clearTimeout(poll);
    if(stage!=='ended')poll=setTimeout(refresh,delay);
  }
  function paint(result){
    const initial=!stage;
    retries=0;
    issue();
    if(result.stage==='ended'){finish(issues[result.reason]);return;}
    screen(result.stage,initial);
    if(stage==='setup'){
      preparing(false);networks(result.networks);return;
    }
    if(stage==='starting')preparing(true);
    if(stage==='active')update(result);
    refreshSoon();
  }
  async function refresh(){
    if(stage==='ended'||confirm.open)return;
    const seq=++activeRequest;
    try{
      const result=await call('status');
      if(seq===activeRequest)paint(result);
    }catch(e){
      if(seq!==activeRequest)return;
      if(++retries>2){dismiss();issue(e.message);}
      refreshSoon(3000);
    }
  }
  start.onclick=async()=>{
    const choice=$('#adapters input:checked');
    if(!choice||start.disabled)return;
    const seq=++activeRequest;
    issue();preparing(true);
    try{const result=await call('start',{address:choice.value});if(seq===activeRequest)paint(result);}
    catch(e){if(seq===activeRequest){issue(e.message);preparing(false);}}
  };
  $('#refresh').onclick=async()=>{
    $('#refresh').disabled=true;
    await refresh();
    $('#refresh').disabled=false;
  };
  $('#stop').onclick=()=>confirm.showModal();
  $('#select').onclick=()=>text.select();
  for(const b of document.querySelectorAll('[data-dismiss]'))b.onclick=()=>b.closest('dialog').close();
  confirm.onclose=()=>{if(stage==='active')refreshSoon(100);};
  $('#end').onclick=async()=>{
    const button=$('#end');button.disabled=true;clearTimeout(poll);activeRequest++;
    try{
      const result=await call('end');
      finish(issues[result.reason]);
    }catch(e){confirm.close();issue(e.message);button.disabled=false;}
  };
  window.addEventListener('pagehide',dismiss);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&stage==='active')refresh();});
  setInterval(timer,1000);
  refresh();
})();
