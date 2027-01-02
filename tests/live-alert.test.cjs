'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {setImmediate:tick}=require('node:timers/promises');
const source=file=>readFileSync(require.resolve('../public/'+file+'.js'),'utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
const code=source('alerts')+'\nfunction installShell(ctx){ctx.settings.alerts??=createAlerts(ctx);bind(ctx);}\n'+source('main');
const noop=()=>{};
const item=(id,extra={})=>({id,toId:'self',fromId:'other',...extra});

// Real login restore and accepted-state loop with in-memory events, DOM,
// notifications and Web Audio. No network, microphone or audio device.
async function fixture({audio='running',desktop=false}={}){
  const window=new EventTarget(),document=new EventTarget(),ui={focus:noop};
  const page={clock:0,audio,sounds:[],commands:[],notes:[],closed:0,focus:true,rows:[],window,document};
  const state=page.state={me:{id:'self',role:'leader'},term:{id:'summer'},version:1,
    messages:[item('old-letter')],tasks:[item('old-task')],classes:[],links:[],students:[]};
  const parameter={setValueAtTime:noop,linearRampToValueAtTime:noop,exponentialRampToValueAtTime:noop};
  if(audio!=='unavailable')window.AudioContext=class{
    constructor(){if(audio==='denied')throw Error('disabled');this.currentTime=20;}
    get state(){return page.audio;}
    async close(){page.closed++;}
    async resume(){throw Error('blocked');}
    createGain(){return {gain:parameter,connect:noop};}
    createOscillator(){
      if(audio==='broken')throw Error('unavailable');
      return {frequency:parameter,connect:noop,start:time=>page.sounds.push({time}),
        stop:stop=>{page.sounds.at(-1).stop=stop;}};
    }
  };
  document.documentElement={dataset:{}};
  document.hasFocus=()=>page.focus;
  const dot=(kind)=>{
    const classes=new Set(),button={classList:{contains:s=>s==='task-alert'&&kind==='tasks'},
      setAttribute:noop,removeAttribute:noop};
    return {dataset:{liveDot:kind},style:{},closest:()=>button,button,
      classList:{contains:k=>classes.has(k),add:k=>classes.add(k),remove:k=>classes.delete(k)}};
  };
  page.tasks=dot('tasks');page.messages=dot('messages');
  const paint=ctx=>ctx.settings.alerts.paint(ctx.state.messages.filter(r=>!r.read&&r.toId==='self'&&r.fromId!=='self').length);
  vm.runInNewContext(code,{
    URL,URLSearchParams,AbortController,Event,crypto,console,window,document,navigator:{},
    performance:{now:()=>page.clock},setTimeout,clearTimeout,setInterval:noop,clearInterval:noop,
    location:new URL('https://fixture.invalid/'),APP:'fixture',isAdminApp:false,embedded:true,
    sessionStorage:{getItem:()=>JSON.stringify({role:'leader',who:'self',term:'summer'}),setItem:noop,removeItem:noop},
    stored:{get:key=>desktop&&key==='notify.self'?'yes':null},EventSource:class{close(){}},
    fetch:async path=>{
      if(path==='/api/config')return {ok:true,json:async()=>({roles:['leader']})};
      if(path==='/api/logout')return {ok:true,json:async()=>({})};
      const query=new URL(path,'https://fixture.invalid').searchParams;
      state.term.id=query.get('termId');
      const unchanged=String(state.version)===query.get('knownVersion');
      return {ok:true,json:async()=>unchanged?{unchanged:true}:structuredClone(state)};
    },
    hostCommand:(action,data)=>{page.commands.push({action,...data});return true;},
    $:s=>['#app','#page','#scroll'].includes(s)?ui:s.startsWith('dialog[open]')&&page.dialog,
    $$:s=>s==='[data-live-dot]'?[page.tasks,page.messages]:s==='#page [data-task]'?page.rows:[],
    toast:text=>page.notes.push(text),clearQueuedMessages:noop,hasQueuedMessages:()=>false,closeDialogs:noop,
    shell:()=>'',showMessageCount:paint,renderDesk:noop,renderShared:noop,chooseRole:noop,login:noop,
    icon:noop,E:noop,nav:()=>[['home'],['tasks'],['messages']],
    bind:ctx=>{page.ctx=ctx;paint(ctx);}
  });
  await tick();
  assert.equal(page.ctx?.state.me.id,'self');
  page.next=async (patch={},ms=2000)=>{
    Object.assign(state,patch);state.version++;page.clock+=ms;
    window.dispatchEvent(new Event('online'));
    await tick();
  };
  return page;
}

test('首次只显示已有未读消息，合批新任务和新消息只轻响一声，系统弹窗静音且不含正文',async()=>{
  const p=await fixture({desktop:true});
  assert.ok(p.tasks.hidden&&!p.messages.hidden&&!p.messages.classList.contains('pulsing'));
  assert.equal(p.sounds.length+p.commands.length,0);
  await p.next({tasks:[item('a'),item('b')],messages:[item('c',{body:'private-text'})]});
  assert.equal(p.sounds.length,1);
  assert.ok(p.sounds[0].stop-p.sounds[0].time<.4);
  assert.ok(p.tasks.classList.contains('pulsing')&&p.messages.classList.contains('pulsing'));
  assert.deepEqual(p.commands[0],{action:'attention',active:true});
  assert.deepEqual(p.commands.slice(1).map(n=>n.silent),[true,true]);
  assert.doesNotMatch(JSON.stringify(p.commands),/private-text|self|summer/);
  await p.next({messages:[item('d')]},200);
  assert.equal(p.sounds.length,1);
  await p.next({tasks:[item('e')]});
  assert.equal(p.sounds.length,2);
});

test('重连、重复快照、暂时离开再回到名单、自己的发件和已处理条目不重响',async()=>{
  const p=await fixture();
  await p.next({tasks:[item('a')]});
  p.window.dispatchEvent(new Event('online'));await tick();
  await p.next({});
  await p.next({tasks:[],messages:[]});
  await p.next({tasks:[item('a'),item('old-task'),item('done',{done:true}),item('self-task',{fromId:'self'})],
    messages:[item('old-letter'),item('read',{read:true}),item('sent',{fromId:'self',toId:'other'}),item('self',{fromId:'self'})]});
  assert.equal(p.sounds.length,1);
  assert.deepEqual(p.notes,['1 项新任务']);
  assert.ok(p.tasks.hidden);
  assert.ok(!p.messages.hidden&&!p.messages.classList.contains('pulsing'));
});

test('编辑时保留新任务，打开某一项只消除该项，后台、已完成和已发列表不冒充已查看',async()=>{
  const p=await fixture();
  p.dialog={dataset:{}};
  await p.next({tasks:[item('a'),item('b')],messages:[item('letter')]});
  assert.equal(p.tasks.button.title,'2 项新任务');
  p.dialog.dataset.taskId='a';
  p.ctx.settings.alerts.viewed();
  assert.equal(p.tasks.button.title,'1 项新任务');
  p.dialog=null;
  await p.ctx.go('tasks',{direction:'out'});
  await p.ctx.go('tasks',{tab:'done'});
  assert.equal(p.tasks.hidden,false);
  p.focus=false;p.rows=[{dataset:{task:'b'}}];
  await p.ctx.go('tasks');
  assert.equal(p.tasks.hidden,false);
  p.focus=true;p.window.dispatchEvent(new Event('focus'));
  assert.ok(p.tasks.hidden&&p.tasks.button.hidden&&!p.messages.hidden);
  assert.equal(p.ctx.state.tasks.filter(t=>!t.done).length,2);
  await p.ctx.go('messages');
  assert.ok(!p.messages.hidden);
  await p.next({messages:[item('letter',{read:true})]});
  assert.ok(p.messages.hidden);
  assert.deepEqual(p.commands.at(-1),{action:'attention',active:false});
});

test('切课、切号、退出和封存都清理旧提醒，首帧不补响',async()=>{
  for(const end of ['switch','account','logout','archive']){
    const p=await fixture();
    await p.next({tasks:[item('new')]});
    if(end==='switch'){
      p.state.tasks=[item('next-term')];
      await p.ctx.switchTerm('winter');
      assert.ok(p.tasks.hidden);
    }else if(end==='logout')await p.ctx.signOut();
    else if(end==='account')await p.next({me:{id:'other',role:'leader'}});
    else await p.next({term:{id:'summer',archived:true},tasks:[item('archived')]});
    assert.equal(p.sounds.length,1,end);
    assert.equal(p.closed,1,end);
    assert.deepEqual(p.commands.at(-1),{action:'attention',active:false});
  }
});

test('声音受限也能收消息，取得播放权限后只响后来的新消息',async()=>{
  for(const audio of ['unavailable','denied','suspended','broken']){
    const p=await fixture({audio});
    await p.next({tasks:[item('a')],messages:[item('b')]});
    assert.equal(p.sounds.length,0,audio);
    assert.ok(!p.tasks.hidden&&!p.messages.hidden,audio);
    assert.equal(p.ctx.state.version,2);
    if(audio==='suspended'){
      p.audio='running';
      await p.ctx.refresh();
      assert.equal(p.sounds.length,0);
      await p.next({messages:[item('c')]});
      assert.equal(p.sounds.length,1);
    }
  }
});
