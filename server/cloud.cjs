'use strict';
// Device registration and private per-vault IPC channel. No local database or shared fixed listener.

const fs=require('node:fs');
const path=require('node:path');

const {randomUUID}=require('node:crypto');
const {spawn}=require('node:child_process');
const {decode,devicePath,deviceCode}=require('./cloud-profile.cjs');
const isWin=process.platform==='win32';
const exists=file=>fs.lstatSync(file,{throwIfNoEntry:false});
function env(){
  const out={};
  for(const k of ['SystemRoot','WINDIR','ProgramData','TEMP','TMP','TMPDIR','LANG','TZ','HOME','USERPROFILE',
    'HOMEDRIVE','HOMEPATH','APPDATA','LOCALAPPDATA'])if(process.env[k])out[k]=process.env[k];
  return out;
}
function terminate(child){
  if(!child||child.exitCode!=null||child.signalCode!=null)return;
  if(child.connected){
    try{child.disconnect();}catch{}
    const timer=setTimeout(()=>{
      if(child.exitCode==null&&child.signalCode==null)child.kill();
    },2200);
    child.once('exit',()=>clearTimeout(timer));
  }else if(!child.killed)child.kill();
}
const screens={
  connecting:['cloud','正在连接双提','正在确认机构服务。连接成功后会自动打开工作台。'],
  ready:['cloud-check','已连接机构工作台','这台电脑已通过授权。'],
  create:['key-round','开通这台电脑','这台电脑还没有本机构的设备码。点「生成设备码」，再点「复制设备码」，私发给技术管理员登记。'],
  generating:['key-round','正在生成设备码','请稍候，生成后即可复制。'],
  register:['shield-check','请管理员登记设备','点「复制设备码」，只把设备码私发给技术管理员。请勿发送密码或完整邀请。获批后，回到这里点「已登记，重新连接」。'],
  network:['cloud-off','暂时连不上机构','请检查网络后点「重新连接」。如果仍连不上，请管理员确认机构服务是否正常。已保存的档案仍在机构服务器上。'],
  mismatch:['shield-alert','机构身份核验失败','请先向技术管理员核对机构连接码，确认后再点「更换机构」。暂时不要输入账号或密码。'],
  runtime:['package-open','连接程序未能启动','请完整解压与你的电脑匹配的安装包，并确认系统能使用 OpenSSH。'],
  keys:['key-round','请检查设备密钥','设备文件不完整或无法使用。请让技术管理员在本机检查用户目录下的 .ssh 文件夹和访问权限。请勿删除或发送密钥文件。']
};

module.exports=function bridge(host,{Notice,setIcon,clipboard},code,legacy=false){
  const meeting=code.startsWith('STL1-');
  const teacher=!meeting&&!host.control;
  const profile=meeting?require('./meeting-profile.cjs').decode(code):decode(code);
  if(meeting&&host.control)throw Error('同网演示请用教师端打开。');
  return new Channel(host);
  function Channel(h){
    // A rejected legacy device must not keep prompting for SSH on each retry.
    // Keep this preference in this channel only, never in the saved institution.
    let teacherLogin=false;
    this.host=h;
    this.folder=path.join(h.folder,'server');
    this.key=meeting?'':devicePath(code,legacy);
    this.state='connecting';
    this.stopped=false;
    this.info=()=>meeting&&this.state==='ready'?'同网演示 · 仅用虚构资料':screens[this.state][1];
    this.begin=()=>{
      if(!this.stopped&&!this.child&&!this.keygen&&this.state==='connecting')this.start();
    };
    this.set=state=>{
      if(this.stopped||h.ended)return;
      if(teacher&&['keys','register','runtime'].includes(state))state='network';
      this.state=state;
      if(state!=='ready')h.prefs.origin='';
      h.chrome?.();
      if(h.tab?.containerEl?.isConnected)h.tab.display();
      for(const v of h.pages()){
        if(state==='ready')void v.loadPage();
        else this.render(v);
      }
    };
    this.open=()=>{
      if(this.stopped)return;
      void this.host.show();
      if(!this.child&&!this.keygen&&this.state!=='ready')this.start();
    };
    this.reconnect=()=>{
      if(this.stopped||h.ended||h.channel!==this||this.state!=='ready'||!this.child||this.keygen||
        h.pages().some(v=>v.web))return false;
      // Retire this listener before disconnecting it. Only a new authenticated
      // child may publish another port, and start() clears the old origin.
      const child=this.child;
      this.child=null;
      clearTimeout(this.deadline);
      terminate(child);
      this.start();
      return true;
    };
    this.render=view=>{
      // Cancel stale local loads (including their backup timer) before replacing the pane.
      view.generation++;view.web=null;view.contentEl.empty();
      const wrap=view.contentEl.createDiv({cls:'st-org',attr:{'data-state':this.state}});
      const box=wrap.createDiv({cls:'st-org-box'});
      const [icon,title,caption]=screens[this.state];
      setIcon(box.createSpan({cls:'st-org-icon'}),icon);
      box.createEl('h2',{text:title});
      const note=meeting&&['network','mismatch'].includes(this.state)?
        '请确认你和主持人在同一局域网，演示仍在进行。演示结束后，点「退出同网演示」恢复原连接。':
        teacher&&this.state==='network'?'机构教师登录暂未开通或无法连接。请重试，或请管理员检查机构服务。无需发送设备码。':caption;
      box.createEl('p',{text:note,attr:{role:'status','aria-live':'polite'}});
      const actions=box.createDiv({cls:'st-org-actions'});
      const btn=(label,fn,cta=false)=>{
        const b=actions.createEl('button',{text:label,cls:cta?'mod-cta':'',attr:{type:'button'}});
        b.onclick=fn;
      };
      if(this.state==='create')btn('生成设备码',()=>this.generate(),true);
      else if(this.state==='register'){
        btn('复制设备码',()=>this.copy(),true);
        btn('已登记，重新连接',()=>this.start());
      }else if(['generating','connecting'].includes(this.state)){
        actions.createSpan({cls:'st-org-progress',attr:{'aria-hidden':'true'}});
      }else btn('重新连接',()=>this.start(),true);
      if(this.state!=='generating'){
        const footer=box.createDiv({cls:'st-org-footer'});
        const change=footer.createEl('button',{text:'更换机构',attr:{type:'button'}});
        change.onclick=()=>h.address();
        const back=footer.createEl('button',{text:meeting?'退出同网演示':'返回本机',attr:{type:'button'}});
        back.onclick=()=>h.handle({action:'local'});
        if(typeof h.check==='function'){
          const generation=view.generation;
          const update=footer.createEl('button',{text:'软件更新',attr:{type:'button'}});
          update.onclick=async()=>{
            if(this.stopped||h.ended||h.channel!==this||generation!==view.generation||this.checkingUpdate)return;
            this.checkingUpdate=true;update.disabled=true;
            try{await h.check(true);}
            catch{if(!this.stopped&&!h.ended)new Notice('暂时无法检查更新，请稍后重试。');}
            finally{this.checkingUpdate=false;update.disabled=false;}
          };
        }
      }
    };
    this.copy=()=>{
      if(!h.control||this.stopped||this.state!=='register')return;
      try{clipboard.writeText(deviceCode(this.key+'.pub'));new Notice('设备码已复制。请只私发给技术管理员。');}
      catch{new Notice('设备码复制失败，请检查剪贴板权限，或请技术管理员在本机核对设备文件。');}
    };
    this.generate=()=>{
    if(!h.control||this.stopped||this.state!=='create'||this.keygen)return;
    try{
      const dir=path.dirname(this.key);
      fs.mkdirSync(dir,{recursive:true,mode:0o700});
      if(!exists(dir)?.isDirectory()||exists(this.key)||exists(this.key+'.pub'))return this.set('keys');
      this.set('generating');
      const windows=process.env.SystemRoot||process.env.WINDIR||'';
      if(isWin&&!path.win32.isAbsolute(windows))throw Error('找不到系统目录，请检查 Windows 安装。');
      const exe=isWin?path.join(windows,'System32','OpenSSH','ssh-keygen.exe'):'/usr/bin/ssh-keygen';
      const child=this.keygen=spawn(exe,['-q','-t','ed25519','-N','','-C','shuangti-device','-f',this.key],
        {env:env(),stdio:'ignore',windowsHide:true,shell:false,timeout:15000});
      const end=code=>{
        if(this.keygen!==child)return;
        this.keygen=null;
        if(this.stopped)return;
        try{
          if(code!==0||!exists(this.key)?.isFile())return this.set('runtime');
          deviceCode(this.key+'.pub');
          this.set('register');
        }catch{this.set('keys');}
      };
      child.once('error',()=>end(-1));child.once('close',end);
    }catch{this.set('runtime');}
    };
    this.start=()=>{
      if(this.stopped||h.ended||this.child||this.keygen)return;
      this.set('connecting');
      try{
        if(!meeting&&!teacherLogin){
          const key=exists(this.key);
          if(!key&&teacher)teacherLogin=true;
          else if(!key)return this.set(legacy||exists(this.key+'.pub')?'keys':'create');
          else if(!key.isFile())return this.set('keys');
        }
        const bin=path.join(h.folder,'runtime',isWin?'node.exe':'node');
        const entry=path.join(this.folder,meeting?'meeting-transport.cjs':teacherLogin?'teacher-transport.cjs':'cloud-transport.cjs');
        const runtime=exists(bin);
        if(!runtime?.isFile()||!exists(entry)?.isFile()||!['cloud-transport.cjs','cloud-profile.cjs'].every(name=>exists(path.join(this.folder,name))?.isFile()))
          return this.set('runtime');
        if(!isWin&&!(runtime.mode&0o100))fs.chmodSync(bin,runtime.mode|0o100);
        const child=this.child=spawn(bin,[entry],{cwd:this.folder,shell:false,windowsHide:true,env:env(),stdio:['ignore','ignore','pipe','ipc']});
        let state='network',lost=false,activePort=null;
        const stale=()=>this.stopped||h.ended||this.child!==child;
        const end=err=>{
          if(stale())return;
          clearTimeout(this.deadline);this.child=null;
          if(err)return this.set('runtime');
          if(state==='register'){
            // Only an explicit pre-login device refusal can switch an SSH
            // attempt to the separately authenticated teacher endpoint.
            if(teacher&&!teacherLogin&&!activePort){
              teacherLogin=true;
              return this.start();
            }
            if(teacher)return this.set('network');
            try{deviceCode(this.key+'.pub');}
            catch{state='keys';}
          }
          this.set(state);
        };
        const mismatch=()=>{
          if(stale())return;
          state='mismatch';end(false);terminate(child);
        };
        this.deadline=setTimeout(()=>{
          if(stale())return;
          end(false);terminate(child);
        },75000);
        child.stderr?.setEncoding('utf8');
        child.stderr?.on('data',line=>{
          if(/身份|host\.txt/.test(line))return mismatch();
          if(/OpenSSH|未找到有效|目录含特殊/.test(line))state='runtime';
          else if(/设备密钥/.test(line))state='register';
        });
        child.on('message',msg=>{
          if(stale())return;
          if(msg?.type==='connected'&&Number.isInteger(msg.port)&&msg.port>1023&&msg.port<65536){
            if(state==='register')return;
            if(activePort){
              if(msg.port!==activePort)return mismatch();
              if(!lost)return;
              lost=false;
              // The active page owns a single delayed status indicator and
              // confirms recovery with /api/state. Do not stack host pop-ups.
              // Keep working tabs and unsaved edits intact on a transport retry.
              for(const v of h.pages()){
                if(v.connectionFailed===this&&!v.web)v.resumeConnection?.(this);
              }
              return;
            }
            clearTimeout(this.deadline);activePort=msg.port;
            // A freshly selected institution already owns a new, in-memory
            // partition. Keep it while registering the invited device.
            if(!h.pending||h.pending.partition!==h.partition||h.pending.code!==code)
              h.partition='shuangti-'+randomUUID();
            h.prefs.origin='http://127.0.0.1:'+activePort;
            this.set('ready');
          }else if(msg?.type==='error'){
            if(msg.reason==='mismatch')return mismatch();
            if(teacher&&msg.reason==='device')state='register';
            else if(['keys','network','runtime','register'].includes(msg.reason))state=msg.reason;
          }else if(msg?.type==='reconnecting'&&activePort&&!lost){
            lost=true;
            // Preserve the working page, including unsent messages and drafts.
          }
        });
        child.once('error',()=>end(true));
        child.once('close',()=>end(false));
        const input={code:profile.code,legacy};
        if(teacher&&h.loginStore?.available&&!teacherLogin)input.teacher=true;
        child.send(input,err=>{if(err){end(true);terminate(child);}});
      }catch{this.set('runtime');}
    };
    this.stageLogin=async record=>{
      const child=this.child;
      if(!teacher||h.channel!==this||this.stopped||h.ended||this.state!=='ready'||!child?.connected||
         !h.loginStore?.available||h.prefs.cloudCode!==profile.code)throw Error('closed');
      const ticket=await require('./login-ticket.cjs').stage(child,profile.code,record);
      if(this.child!==child||this.stopped||h.channel!==this||h.ended)throw Error('closed');
      return ticket;
    };
    this.shutdown=()=>{
      if(this.stopped)return;
      this.stopped=true;clearTimeout(this.deadline);
      terminate(this.child);this.child=null;
      if(this.keygen){this.keygen.kill();this.keygen=null;}
    };
  }
};
