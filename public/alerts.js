import {$,$$,hostCommand} from './base.js';

// One soft tap with a short attack and a falling pitch. Never queue a sound
// on a suspended context: a later click must not play an old notification.
function makeSound(signal){
  const Audio=window.AudioContext||window.webkitAudioContext;
  let audio,last=-Infinity;
  function prepare(gesture){
    if(!Audio||signal.aborted)return;
    try{
      if(!audio||audio.state==='closed')audio=new Audio();
      if(gesture&&audio.state!=='running')audio.resume().catch(()=>{});
    }catch{/* Visual alerts stay available even when audio is unavailable. */}
  }
  function unlock(event){
    if(event.isTrusted&&!event.repeat&&audio?.state!=='running')prepare(true);
  }
  for(const name of ['pointerup','keydown','click']){
    document.addEventListener(name,unlock,{capture:true,signal});
  }
  if(navigator.userActivation?.hasBeenActive)prepare(true);
  function close(){
    try{audio?.close().catch(()=>{});}catch{}
    audio=null;
  }
  window.addEventListener('pagehide',close,{signal});
  signal.addEventListener('abort',close,{once:true});
  return ()=>{
    if(performance.now()-last<1800)return;
    prepare(false);
    if(audio?.state!=='running')return;
    try{
      const tone=audio.createOscillator(),level=audio.createGain(),now=audio.currentTime;
      tone.type='sine';
      tone.frequency.setValueAtTime(930,now);
      tone.frequency.exponentialRampToValueAtTime(790,now+.115);
      level.gain.setValueAtTime(0,now);
      level.gain.linearRampToValueAtTime(.065,now+.012);
      level.gain.exponentialRampToValueAtTime(.0001,now+.295);
      tone.connect(level);level.connect(audio.destination);
      tone.onended=()=>{tone.disconnect();level.disconnect();};
      tone.start(now);tone.stop(now+.31);
      last=performance.now();
    }catch{/* An audio error must not interrupt state synchronisation. */}
  };
}

// A single instance lives across shell redraws, until sign-out or a new term.
// A task has no server-side read flag in v2.1.0. Keep just its new-item dot
// here. The normal open-task count and message read receipts stay authoritative.
export function createAlerts(ctx){
  const controller=new AbortController(),{signal}=controller;
  const sound=makeSound(signal);
  const recent={tasks:new Set(),messages:new Set()};
  const since={tasks:-Infinity,messages:-Infinity};
  let attention=false,unread=0;

  function clearAttention(){
    if(attention)hostCommand('attention',{active:false});
    attention=false;
  }
  function receive(tasks,messages){
    if(signal.aborted||(!tasks.length&&!messages.length))return;
    for(const [kind,ids] of Object.entries({tasks,messages})){
      if(!ids.length)continue;
      for(const id of ids)recent[kind].add(id);
      since[kind]=performance.now();
    }
    sound();
    attention=hostCommand('attention',{active:true});
  }
  function paint(count=unread){
    unread=count;
    const {me,tasks,messages}=ctx.state;
    for(const [kind,rows] of Object.entries({tasks,messages})){
      if(!recent[kind].size)continue;
      const available=new Set(rows.filter(r=>r.toId===me.id&&!r.read&&!r.done).map(r=>r.id));
      for(const id of recent[kind])if(!available.has(id))recent[kind].delete(id);
    }
    if(!recent.messages.size&&!recent.tasks.size)clearAttention();
    const now=performance.now();
    for(const dot of $$('[data-live-dot]')){
      const kind=dot.dataset.liveDot,isTask=kind==='tasks';
      const n=isTask?recent.tasks.size:unread;
      dot.hidden=!n;
      const button=dot.closest('button');
      if(button.classList.contains('task-alert'))button.hidden=!n;
      if(n){
        const detail=isTask?n+' 项新任务':n+' 条未读消息';
        button.setAttribute('aria-description',detail);
        button.title=detail;
      }else{
        button.removeAttribute('aria-description');
        button.removeAttribute('title');
      }
      // Preserve the elapsed time over a shell redraw. Ordinary refreshes
      // and the initial snapshot never start a fresh pulse.
      const elapsed=now-since[kind];
      if(!recent[kind].size||elapsed>=4050)dot.classList.remove('pulsing');
      else if(dot.dataset.pulse!==String(since[kind])){
        dot.dataset.pulse=String(since[kind]);
        if(dot.classList.contains('pulsing')){
          dot.classList.remove('pulsing');
          void dot.offsetWidth;
        }
        dot.style.animationDelay=-elapsed+'ms';
        dot.classList.add('pulsing');
      }
    }
  }
  function viewed(){
    if(!recent.tasks.size||document.hidden||!document.hasFocus())return;
    const before=recent.tasks.size;
    const dialog=$('dialog[open]');
    if(dialog)recent.tasks.delete(dialog.dataset.taskId);
    else if(ctx.view==='tasks'){
      // Only acknowledge the rows actually rendered. An outgoing/completed
      // filter, a hidden tab or an editor with a deferred redraw cannot do it.
      for(const row of $$('#page [data-task]'))recent.tasks.delete(row.dataset.task);
    }
    if(before!==recent.tasks.size)paint();
  }
  function focus(){
    if(document.hidden)return;
    clearAttention();
    viewed();
  }
  window.addEventListener('focus',focus,{signal});
  window.addEventListener('pagehide',clearAttention,{signal});
  document.addEventListener('visibilitychange',focus,{signal});
  document.addEventListener('close',viewed,{capture:true,signal});
  document.addEventListener('click',event=>{
    if(event.target.closest?.('[data-task]'))viewed();
  },{signal});
  return {receive,paint,viewed,clearAttention,dispose(){
    clearAttention();
    controller.abort();
  }};
}
