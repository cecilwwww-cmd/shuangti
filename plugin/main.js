'use strict';
const {Plugin,ItemView,Modal,Notice,PluginSettingTab,Setting,setIcon,requestUrl,requireApiVersion}=require('obsidian');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {shell}=require('electron');
const ID='shuangti-sync', TEACHER_VIEW=ID+'-teacher';
const HOMEPAGE='https://cecilwwww-cmd.github.io/shuangti/';
const RELEASES='https://github.com/cecilwwww-cmd/shuangti/releases';
const LAST_SCHOOL=ID+':teacher:last-verified:v1';
function root(value) {
  const u=new URL(value);
  if(u.username||u.password||u.search||u.hash||u.pathname!=='/'||
    !(u.protocol==='https:'||(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname))))throw Error('地址无效');
  return u.origin;
}
function remember(value){
  // Local development servers may receive a different port on every launch.
  if(!value)return '';
  try {
    const origin=root(value);
    return ['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname)?'':origin;
  }catch{return '';}
}
function newest(candidates,installed) {
  function parts(v){
    const match=/^v?(\d+)\.(\d+)\.(\d+)(?:-(beta|rc)\.(\d+))?$/.exec(v);
    if(!match)return [];
    return [+match[1],+match[2],+match[3],match[4]==='beta'?1:match[4]==='rc'?2:3,Number(match[5]||0)];
  }
  return candidates.reduce((best,tag)=>{
    const a=parts(tag),b=parts(best);
    const i=a.findIndex((n,i)=>n!==b[i]);
    return i>=0&&a[i]>b[i]?tag:best;
  },installed);
}
class Question extends Modal {
  constructor(plugin,title,body,label,onConfirm,address=null){
    super(plugin.app);
    Object.assign(this,{heading:title,body,label,onConfirm,address});
  }
  onOpen(){
    this.modalEl.classList.add('st-sync-confirm');
    this.titleEl.setText(this.heading);
    const box=this.contentEl;
    box.createEl('p',{text:this.body});
    const input=this.address!==null?box.createEl('input',{attr:{'aria-label':'机构地址',placeholder:'https://school.example.org',type:'url',autocomplete:'off'}}):null;
    if(input)input.value=this.address;
    const controls=box.createDiv({cls:'modal-button-container'});
    const cancel=controls.createEl('button',{text:'取消'});
    const ok=controls.createEl('button',{cls:'mod-cta',text:this.label});
    cancel.onclick=()=>this.close();
    ok.onclick=async()=>{
      if(ok.disabled)return;
      ok.disabled=true;
      try{await this.onConfirm(input?.value.trim());this.close();}
      catch{new Notice(input?'请核对机构的 HTTPS 根地址。':'操作未完成，请稍后重试。');ok.disabled=false;}
    };
    if(input)input.onkeydown=e=>{if(e.key==='Enter')ok.click();};
    (input||cancel).focus();
  }
  onClose(){this.contentEl.empty();}
}

function button(box,label,action,cls='') {
  const b=box.createEl('button',{text:label,cls,attr:{type:'button'}});
  b.onclick=action;
  return b;
}
const assistantMessages={
  ST_ASSISTANT_PLATFORM:'请核对教师端安装包是否适合这台电脑。',
  ST_ASSISTANT_NETWORK:'助手组件暂时没下载完。请检查网络后重试。',
  ST_ASSISTANT_VERIFY:'组件校验未通过，已停止安装。请重新获取。',
  ST_ASSISTANT_WRITE:'无法保存助手组件。请检查磁盘空间和文件夹权限。',
  ST_AI_PROFILE:'无法读取本机 Copilot 配置。请检查插件设置后重试。',
  ST_AI_CUSTOM:'你选择的 OpenCode 路径已失效。请在 Copilot 设置中检查，原配置已保留。',
  ST_AI_CHANGED:'准备期间配置有变化。请重新打开智能助手。',
  ST_AI_AUTH_FAILED:'密钥未通过验证。请确认服务商、密钥和账号权限。',
  ST_AI_NETWORK:'暂时无法连接模型服务。请检查网络后重试。',
  ST_AI_MODELS:'这个账号暂时没有可用的对话模型。请检查服务商设置。',
  ST_AI_RATE:'模型服务暂时限制了请求次数，请稍后重试。',
  ST_AI_CONFIG:'模型还没有启用。请在 Copilot 设置中查看可用模型。',
  ST_AI_STARTUP:'Copilot 暂时没有启动完成。请稍后重试。',
  ST_AI_EXISTING:'已有同一服务商或自定义配置。为保留你的设置，请在 Copilot 中核对密钥和模型。'
};
class AssistantDialog extends Modal {
  constructor(host,cp,api){
    super(host.app);
    this.host=host;this.api=api;
    this.controller=new AbortController();
    this.ctx={cp,app:host.app,folder:host.folder,signal:this.controller.signal,
      writeRaw:(plugin,data)=>Plugin.prototype.saveData.call(plugin,data),
      onProgress:event=>this.progress(event)};
    this.provider='deepseek';
  }
  live(){return !this.host.ended&&this.host.assistantDialog===this&&!this.controller.signal.aborted;}
  onOpen(){
    this.shown=true;
    this.modalEl.classList.add('st-sync-confirm','st-assistant-setup');
    this.draw();
  }
  display(){
    clearTimeout(this.showTimer);
    if(!this.live())return;
    if(!this.shown)this.open();
    else this.draw();
  }
  draw(){
    const box=this.contentEl;
    box.empty();
    this.titleEl.setText(this.ask?'连接智能助手':'智能助手');
    this.key=null;
    if(this.ask){
      const tabs=box.createDiv({cls:'st-ai-providers',attr:{role:'group','aria-label':'模型服务'}});
      const group=Object.entries(this.api.providers).map(([id,spec])=>{
        const tab=button(tabs,spec.displayName,()=>{
          if(this.busy||id===this.provider)return;
          this.provider=id;this.key.value='';
          this.draw();
        });
        tab.setAttribute('aria-pressed',String(id===this.provider));
        return tab;
      });
      const label=box.createDiv({cls:'st-ai-label'});
      const spec=this.api.providers[this.provider];
      label.createEl('label',{text:spec.displayName+' API 密钥',attr:{for:'st-ai-key'}});
      const link=button(label,'获取密钥',()=>void shell.openExternal(spec.keys),'st-ai-link');
      setIcon(link.createSpan(),'arrow-up-right');
      this.key=box.createEl('input',{attr:{id:'st-ai-key',type:'password',name:'apiKey',autocomplete:'off',
        placeholder:'粘贴你的 API 密钥',autocapitalize:'off',spellcheck:'false',maxlength:'1024','aria-describedby':'st-ai-info'}});
      box.createEl('p',{text:'密钥由本机 Copilot 保管，验证时仅连接所选服务商。模型用量按你的账号计费。',cls:'st-ai-hint',attr:{id:'st-ai-info'}});
      this.tabs=group;
    }
    this.info=box.createDiv({cls:'st-ai-state',attr:{role:'status','aria-live':'polite'}});
    this.bar=box.createEl('progress',{attr:{max:'100','aria-label':'准备助手组件'}});
    this.bar.hidden=true;
    const controls=box.createDiv({cls:'st-update-actions'});
    this.more=button(controls,'Copilot 设置',()=>{
      if(this.busy)return;
      this.close();
      this.app.setting.open();this.app.setting.openTabById('copilot');
    },'st-ai-link');
    button(controls,this.ask&&!this.busy?'稍后':'取消',()=>this.close(),'st-ai-cancel');
    this.go=button(controls,this.ask?'连接并打开':'重试',()=>{
      if(this.busy)return;
      if(this.ask)void this.connect(this.provider,this.key.value.trim());
      else void this.begin();
    },'mod-cta');
    if(this.key){
      this.key.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();this.go.click();}};
      this.key.oninput=()=>{this.info.setText('');this.key.removeAttribute('aria-invalid');};
      this.key.focus();
    }
    this.setBusy(this.busy);
    if(this.last)this.progress(this.last);
  }
  setBusy(value){
    this.busy=!!value;
    for(const item of [this.key,this.go,this.more,...(this.tabs||[])])if(item)item.disabled=this.busy;
    if(this.go)this.go.hidden=!this.ask&&this.busy;
    if(!value&&this.bar)this.bar.hidden=true;
  }
  progress(event){
    if(!this.live())return;
    const {phase,total,received}=event;
    this.last=event;
    if(!this.shown&&phase==='download'){this.display();return;}
    if(!this.shown||!this.info)return;
    const percent=Math.min(100,Math.floor(100*(received||0)/(total||1)));
    const message={startup:'正在启动 Copilot…',check:'正在检查本机组件…',key:'正在验证密钥…',
      download:'首次使用，正在准备助手组件'+(total?' · '+percent+'%':'…'),verify:'正在核验组件…',
      ready:'正在启用助手…',setup:'正在连接 Copilot…',chat:'正在打开对话…'}[phase];
    this.info.classList.remove('is-error');
    this.info.setText(message||'正在准备…');
    this.bar.hidden=phase!=='download'||!total;
    if(!this.bar.hidden)this.bar.value=percent;
  }
  fail(error){
    if(!this.live())return;
    if(error?.code==='ABORT_ERR')return this.dismiss();
    this.last=null;
    this.setBusy(false);
    this.display();
    this.info.classList.add('is-error');
    this.info.setText(assistantMessages[error?.code]||'智能助手暂时没能打开。请重试，或在 Copilot 设置中检查连接。');
    if(this.key&&error?.code==='ST_AI_AUTH_FAILED')this.key.setAttribute('aria-invalid','true');
    this.key?.focus();
  }
  async begin(){
    if(this.busy||!this.live())return;
    this.setBusy(true);this.progress({phase:'startup'});
    if(!this.shown)this.showTimer=setTimeout(()=>this.display(),700);
    try{
      const next=await this.api.prepare(this.ctx);
      if(!this.live())return;
      if(next==='key'){
        this.ask=true;this.last=null;this.setBusy(false);this.display();return;
      }
      if(next==='runtime')await this.api.connect(this.ctx);
      else await this.api.open(this.ctx);
      this.dismiss();
    }catch(error){this.fail(error);}
  }
  async connect(id,key){
    if(this.busy||!this.live()||!this.ask)return;
    if(!key){this.key.focus();this.info.setText('请先填写 API 密钥。');return;}
    this.key.value='';this.setBusy(true);
    try{await this.api.connect(this.ctx,id,key);this.dismiss();}
    catch(error){this.fail(error);}
    finally{key='';}
  }
  dismiss(){if(this.shown)this.close();else this.onClose();}
  onClose(){
    clearTimeout(this.showTimer);this.controller.abort();this.shown=false;
    if(this.key)this.key.value='';
    if(this.host.assistantDialog===this)this.host.assistantDialog=null;
    this.contentEl.empty();
    if(!this.host.ended)this.host.chrome();
  }
}

const updateProblem=error=>({
  ST_HASH:'校验没有通过，请从双提官网下载完整的新版本重试。',
  ST_PATH:'发现异常文件或链接，未继续。请使用完整解压的官方安装包。',
  ST_EDITION:'请核对仓库类型。主控台和教师端只能各自升级。',
  ST_RUNTIME:'此版本需要新的运行环境，请按更新说明下载与你的设备匹配的完整包。',
  ST_FORMAT:'更新包内容不完整。请重新下载，或查看软件更新说明。',
  ST_VERSION:'只能更新较早版本的同步工作台。请核对版本。',
  ST_TARGET:'请选择能看到「00 从这里开始.md」的原仓库文件夹。直连 2.0 请单独保留。',
  ST_SELF:'这是正在使用的仓库。请选择已关闭的旧仓库。',
  ST_DEVICE:'两份程序的系统或芯片类型不同，请下载对应设备版本。',
  ST_BUSY:'另一项更新正在进行，或文件正被其他程序修改。请稍后再试。',
  ST_WRITE:'写入未完成，程序已恢复。请检查磁盘空间和文件权限。',
  ST_RECOVERY:'部分文件需要恢复。请保留原仓库和备份，联系管理员后再使用。',
  ENOENT:'未找到双提程序。请检查是否已完整解压并选中正确的文件夹。',
  EACCES:'无法写入此文件夹。请检查权限后重试。',
  EPERM:'文件正被占用，或当前文件夹没有写入权限。',
  ENOSPC:'磁盘空间不足，请清理空间后再试。'
})[error?.code]||'暂时不能更新。请检查网络或从官网下载同类型新版升级旧仓库。';

// Keep invitation contents in this modal and the verified teacher tab only.
// No credentials in the Obsidian data file, command line, URLs, or storage.
class JoinInstitution extends Modal {
  constructor(plugin,initial='',development=false){
    super(plugin.app);
    this.host=plugin;this.initial=initial;this.development=development;
  }
  onOpen(){
    const h=this.host,box=this.contentEl;
    this.modalEl.classList.add('st-sync-confirm','st-connect');
    const dev=this.development;
    this.titleEl.setText(dev?'仅限本机联调':'连接机构');
    const label=dev?'本机联调地址':h.control?'机构连接码或 HTTPS 地址':'老师邀请、机构连接码或 HTTPS 地址';
    box.createEl('p',{text:dev?'仅供开发联调。只接受同一台电脑上的主控台临时地址，不能加入老师所在的机构。':h.control?'请使用机构管理员保管的连接信息。连接成功后，使用本机构的管理员账号登录。':
      '已有账号？只填机构连接码或地址，再用原密码登录。首次注册或重置密码请粘贴完整邀请。'});
    const input=this.input=box.createEl('textarea',{attr:{rows:4,placeholder:dev?'粘贴本机联调地址':h.control?'粘贴机构连接码或输入地址':'粘贴机构连接码、地址或完整邀请',maxlength:'4096',
      'aria-label':label,autocomplete:'off',spellcheck:'false',autocapitalize:'off'}});
    input.value=this.initial;
    this.initial='';
    const hint=box.createEl('div',{cls:'st-connect-result',attr:{role:'status','aria-live':'polite'}});
    const controls=box.createDiv({cls:'st-update-actions'});
    button(controls,'取消',()=>this.close());
    const go=button(controls,'确认连接',async()=>{
      if(go.disabled||h.ended)return;
      go.disabled=true;
      try{
        const dest=resolve();
        await h.change(dest.origin||'',dest.code||'',dest.invitation);
        this.close();
      }catch{
        hint.setText('暂时无法连接，请核对机构信息或检查仓库的写入权限。');
        hint.dataset.error='true';
        go.disabled=false;
      }
    },'mod-cta');
    const resolve=()=>{
      if(dev)return {origin:h.profiles.developmentOrigin(input.value)};
      const dest=h.profiles.destination(input.value);
      if(h.control&&dest.meeting)throw Error('这是同网演示邀请。请在双提教师端连接。');
      if(h.control&&dest.invitation)throw Error('这是教师邀请。请用双提教师端打开，或在老师账号中点「打开教师端」。');
      return dest;
    };
    const check=()=>{
      hint.dataset.error='false';go.disabled=true;
      if(!input.value.trim()){
        hint.setText(dev?'这里只接收本机地址，请勿粘贴邀请。':'仅使用可信来源的邀请。请勿在这里输入自己的密码。');return;
      }
      try{
        const d=resolve();
        hint.setText(dev?'只在本机打开临时联调服务，关闭后不会记住地址。':d.meeting?'同网演示 · 仅限虚拟资料。请使用临时密码。关闭演示后恢复原连接。':(d.invitation?'已识别注册或重置邀请。':'')+(d.code?
          '机构标识 '+d.fingerprint.slice(0,6)+' · '+d.fingerprint.slice(-6)+'，连接后将核对服务器身份。':
          '请确认机构地址 '+d.origin)+(h.prefs.origin?' 当前登录将结束。':''));
        go.disabled=false;
      }catch(e){
        hint.dataset.error='true';
        hint.setText(e.name==='TypeError'?'请粘贴完整的机构连接码或正确的机构地址。':e.message);
      }
    };
    input.oninput=check;
    input.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();go.click();}};
    check();input.focus();
  }
  onClose(){
    if(this.input)this.input.value='';
    this.input=null;
    this.contentEl.empty();
    if(this.host.joinDialog===this)this.host.joinDialog=null;
  }
}

function deliverToPage(web,pageURL,name,detail,ack=true){
  // Only static event types are accepted. JSON data never becomes program text.
  const u=new URL(pageURL);
  const data=JSON.stringify([u.origin,u.pathname,name,detail,ack]).replace(/</g,'\\u003c')
    .replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  return web.executeJavaScript(`(([o,p,t,d,ack])=>{
    if(location.origin!==o||location.pathname!==p)return false;
    const event=new CustomEvent(t,{detail:d,cancelable:t==='st-notification'||(t==='st-invitation'&&ack)});
    window.dispatchEvent(event);
    return !event.cancelable||event.defaultPrevented;
  })(${data})`);
}

// A webview has no Node or secret-store access. Keep credentials out of
// host commands, navigation, notices and the generated JavaScript itself.
// A fresh invocation is valid only for the verified channel that opened it.
function deviceBridge(p,web,url,channel,code,partition,current){
  // The startup script consumes the one-use theme preference via replaceState.
  const clean=new URL(url.href);clean.searchParams.delete('theme');
  const origin=url.origin;
  const live=()=>current()&&!p.changing&&!p.control&&!p.meetingReturn&&
    p.partition===partition&&p.channel===channel&&channel.state==='ready'&&
    p.prefs.cloudCode===code&&p.prefs.origin===origin&&web.getURL()===clean.href;
  let canResume=true;
  return async cmd=>{
    const {id,op}=cmd;
    if(typeof id!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)||
       !['resume','save','forget'].includes(op)||!live())return;
    const reply=data=>live()&&deliverToPage(web,url.href,'st-device-result',{id,...data},false);
    if(op==='resume'&&!canResume)return reply({ok:false});
    canResume=false;
    // End before the guest abandons its 4.5 s wait. A late IPC response
    // must never re-enable a login after a timeout, logout or vault change.
    const started=Date.now(),request=p.loginRequest={};
    const valid=()=>{
      const age=Date.now()-started;
      return age>=0&&age<4000&&p.loginRequest===request&&live();
    };
    try{
      if(op==='resume'){
        if(p.pending&&p.pending.expires>Date.now())return reply({ok:true});
        const saved=p.loginStore.read(code);
        if(!saved)return reply({ok:true});
        void p.rememberSchool?.(origin);
        const ticket=await channel.stageLogin(saved);
        if(!valid())return reply({ok:false});
        return reply({ok:true,ticket,userId:saved.userId,role:saved.role,termId:saved.termId||''});
      }
      if(op==='save'){
        // Only the matching, still-open form can complete this one-use handoff.
        const record=await web.executeJavaScript(`(()=>{
          if(location.href!==${JSON.stringify(clean.href)})return null;
          const detail={id:${JSON.stringify(id)}};
          window.dispatchEvent(new CustomEvent('st-device-collect',{detail}));
          return detail.value||null;
        })()`);
        if(!valid()||record?.remember!==true)return reply({ok:false});
        const {role,username,password,userId}=record;
        p.loginStore.save(code,{role,username,password,userId},true);
      }else p.loginStore.clear();
      return reply({ok:true});
    }catch{return reply({ok:false});}
  };
}

class UpdateCenter extends Modal {
  constructor(host){
    super(host.app);
    this.host=host;
  }
  onOpen(){
    this.modalEl.classList.add('st-sync-confirm','st-update');
    this.titleEl.setText('软件更新');
    const box=this.contentEl,host=this.host;
    this.info=box.createDiv({cls:'st-update-body',attr:{'aria-live':'polite'}});
    const prefs=box.createDiv({cls:'st-update-prefs'});
    const label=prefs.createEl('label');
    const sw=label.createEl('input',{attr:{type:'checkbox'}});
    sw.checked=host.prefs.automaticUpdates;
    sw.onchange=()=>host.toggleChecks(sw.checked);
    label.createSpan({text:'自动检查更新'});
    button(prefs,'查看更新日志',()=>shell.openExternal(HOMEPAGE+'guide/#changelog'),'st-link');
    button(prefs,'升级旧仓库',()=>{this.close();host.oldVault();},'st-link');
    this.paint();
  }
  paint(){
    const p=this.host, box=this.info, found=p.offer;
    if(!box||this.waiting)return;
    box.empty();
    const badge=box.createDiv({cls:'st-update-version'});
    setIcon(badge.createSpan({cls:'st-update-icon'}),p.updated?'check-check':found?'package-open':'book-open-check');
    const identity=badge.createDiv();
    identity.createEl('strong',{text:p.control?'双提主控台':'双提教师端'});
    identity.createEl('small',{text:(p.control?'':'联席、主讲和组长共用 · ')+'当前 v'+p.manifest.version});
    const status=box.createEl('h3');
    if(p.updated) {
      status.setText('已安装 v'+p.updated);
      box.createEl('p',{text:'正在重新载入工作台。若没有自动载入，可点下方按钮。'});
      button(box,'重新载入',()=>p.reloadAfterUpdate(),'mod-cta');
      return;
    }
    if(p.checking)status.setText('正在检查新版本…');
    else if(found)status.setText('可更新到 v'+found.version);
    else if(p.failedAt)status.setText('暂时无法检查更新');
    else status.setText('已是最新版本');
    if(p.failedAt&&!p.checking)box.createEl('p',{text:'未能连接版本服务。'+(p.prefs.automaticUpdates?'联网后会重试。':'请稍后再试。')});
    if(found&&!p.checking) {
      if(found.items.length){
        const list=box.createEl('ul');
        for(const item of found.items){
          const row=list.createEl('li');
          row.createSpan({text:item.type,cls:'st-update-kind'});
          row.createSpan({text:item.text});
        }
      }
      box.createEl('p',{text:found.patch?'约 '+(found.patch.bytes/1048576).toFixed(1)+' MB。仅替换程序，保留档案和设置。请先保存工作，更新后将自动重新载入。':'请查看安装说明，先保留原仓库和数据。'});
    } else if(!p.checking&&!p.failedAt) {
      box.createEl('p',{text:p.prefs.automaticUpdates?'有新功能时会在工作台提醒你。':'自动检查已关闭，你可以随时手动检查。'});
    }
    const controls=box.createDiv({cls:'st-update-actions'});
    const action=button(controls,'重新检查',()=>p.check(true));
    action.disabled=!!p.checking;
    if(found&&!p.checking&&found.patch){
      button(controls,'更新',()=>this.apply(found),'mod-cta');
    }else if((found||p.failedAt)&&!p.checking){
      button(controls,'查看下载',()=>shell.openExternal(HOMEPAGE+'download/'),'mod-cta');
    }else button(controls,'关闭',()=>this.close(),'mod-cta');
  }
  async apply(found){
    const p=this.host,box=this.info;
    if(p.changing||p.installing||p.updated||found!==p.offer||!found.patch)return;
    this.waiting=p.installing=true;
    box.empty();
    const msg=box.createEl('p',{text:'正在下载更新并核对文件…'});
    try {
      const bytes=await p.releases.download(requestUrl,found.patch,p.control?'control':'teacher');
      if(this.closed||p.ended)return;
      msg.setText('正在保存上一版程序，请保持仓库打开…');
      await new Promise(done=>setTimeout(done,45));
      if(this.closed||p.ended)return;
      const installed=p.upgrade.install({folder:p.folder,version:found.version,sha256:found.patch.sha256,bytes,edition:p.control?'control':'teacher'});
      p.updated=installed.version;
      p.prefs.available='';
      p.offer=null;
      p.markUpdate();
      this.waiting=false;
      this.paint();
      await p.persistCheck();
      window.setTimeout(()=>p.reloadAfterUpdate(),850);
    }catch(error){
      if(!this.closed){
        msg.setText(updateProblem(error));
        if(error.backup)button(box,'打开备份文件夹',()=>shell.openPath(error.backup));
        button(box,'返回',()=>{this.waiting=false;this.paint();});
      }
    }finally{
      p.installing=false;
    }
  }
  onClose(){
    this.closed=true;this.contentEl.empty();
    if(this.host.updatesDialog===this)this.host.updatesDialog=null;
  }
}

class PreviousVault extends Modal {
  constructor(host){super(host.app);this.host=host;}
  onOpen(){
    this.modalEl.classList.add('st-sync-confirm','st-update');
    this.titleEl.setText('升级旧仓库');
    const p=this.host,box=this.contentEl;
    box.createEl('p',{text:'先保存并关闭旧仓库，再选择原来的仓库文件夹。也可以把文件夹拖到下方。'});
    const pick=box.createDiv({cls:'st-old-target'});
    const input=pick.createEl('input',{attr:{type:'text',placeholder:'请选择旧仓库文件夹','aria-label':'旧仓库路径',autocomplete:'off',readonly:''}});
    const file=pick.createEl('input',{attr:{type:'file',accept:'.md'}});
    file.hidden=true;
    const choose=async()=>{
      const dialog=require('electron').remote?.dialog;
      if(!dialog?.showOpenDialog)return file.click();
      try{
        const selection=await dialog.showOpenDialog({title:'选择已关闭的'+(p.control?'双提主控台':'双提教师端')+'仓库',properties:['openDirectory'],buttonLabel:'选择这个仓库'});
        if(!selection.canceled&&selection.filePaths?.[0]){
          input.value=selection.filePaths[0];
          input.oninput();
        }
      }catch{file.click();}
    };
    const picker=button(pick,'选择文件夹',choose,'st-link');
    input.onclick=choose;
    button(pick,'选择「00 从这里开始.md」',()=>file.click(),'st-link');
    const detail=box.createEl('p',{attr:{role:'status'}});
    const actions=box.createDiv({cls:'st-update-actions'});
    button(actions,'取消',()=>this.close());
    const identify=()=>{
      const root=input.value.trim().replace(/^"(.*)"$/,'$1');
      return p.releases.targetFolder(root,p.folder,p.platform,p.manifest.version,p.control?'control':'teacher');
    };
    const run=button(actions,'已关闭旧仓库，确认升级',async()=>{
      if(run.disabled||p.installing)return;
      p.installing=true;run.disabled=true;
      try{
        const chosen=identify();
        detail.setText('正在备份旧程序并核对新文件…');
        await new Promise(done=>setTimeout(done,55));
        if(!this.modalEl.isConnected||p.ended)return;
        const now=identify();
        if(chosen.folder!==now.folder||chosen.version!==now.version)throw {code:'ST_TARGET'};
        const bundle=p.releases.localBundle(p.folder,p.manifest.version,p.control?'control':'teacher');
        p.upgrade.install({folder:chosen.folder,...bundle});
        box.empty();
        box.createEl('h3',{text:'原仓库已升级到 v'+p.manifest.version});
        box.createEl('p',{text:'现在可以关闭这个新仓库，重新打开原来的仓库。首次打开会先备份本机数据。'});
        box.createEl('p',{cls:'st-old-location',text:path.dirname(path.dirname(path.dirname(chosen.folder)))});
        button(box,'完成',()=>this.close(),'mod-cta');
      }catch(error){
        detail.setText(updateProblem(error));
        if(error.backup)button(actions,'打开备份文件夹',()=>shell.openPath(error.backup));
        run.disabled=false;
      }finally{p.installing=false;}
    },'mod-cta');
    run.disabled=true;
    detail.setText('只升级相同系统、芯片和用途的旧仓库。请勿选择个人直连版。');
    input.oninput=()=>{
      try{
        const old=identify();
        detail.setText((p.control?'双提主控台':'双提教师端')+' v'+old.version+' → v'+p.manifest.version+'。仅替换程序，保留原档案和设置。');
        run.disabled=false;
      }catch(error){detail.setText(updateProblem(error));run.disabled=true;}
    };
    const receive=f=>{
      if(!f)return;
      let location;
      try{location=require('electron').webUtils?.getPathForFile(f)||f.path;}catch{location=f.path;}
      if(!location){detail.setText('无法读取路径，请点「选择文件夹」重试。');return;}
      input.value=location.endsWith('.md')?path.dirname(location):location;
      input.oninput();
    };
    pick.ondragover=e=>{e.preventDefault();pick.classList.add('over');};
    pick.ondragleave=()=>pick.classList.remove('over');
    pick.ondrop=e=>{e.preventDefault();e.stopPropagation();pick.classList.remove('over');receive(e.dataTransfer.files[0]);};
    file.onchange=()=>receive(file.files[0]);
    picker.focus();
  }
  onClose(){this.contentEl.empty();}
}

const practiceRoles=Object.freeze({leader:'组长',lead:'主讲',assistant:'联席'});
// Obsidian exposes Electron on the host side only. A pop-out belongs to its
// own window. Never look up whichever window happens to be in the foreground.
function optionalAlert(run){
  try{return run();}catch{/* The window closed or this desktop lacks the API. */}
}
function alertWindow(owner){
  const electron=optionalAlert(()=>owner?.electron??(owner===globalThis.window?require('electron'):owner?.require?.('electron')));
  const remote=optionalAlert(()=>electron?.remote);
  const win=optionalAlert(()=>owner?.electronWindow??remote?.getCurrentWindow?.());
  return {electron,remote,win};
}
function taskbarDot(owner,electron,win,reduce,cleanup){
  if(!win?.setOverlayIcon||!electron?.nativeImage)return;
  const canvas=owner.document.createElement('canvas');
  canvas.width=canvas.height=16;
  const ctx=canvas.getContext('2d');
  ctx.beginPath();ctx.arc(8,8,7,0,Math.PI*2);
  ctx.fillStyle='#ea243d';ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=1.5;ctx.stroke();
  const dot=electron.nativeImage.createFromDataURL(canvas.toDataURL('image/png'));
  if(!dot||dot.isEmpty?.())return;
  const paint=show=>win.setOverlayIcon(show?dot:null,show?'双提工作台有新任务或消息':'');
  paint(true);
  // Windows chooses its own frame colour. Pulse our red overlay briefly,
  // then leave it still until the user returns. No permanent polling timer.
  let timer,steps=6;
  const pulse=()=>{
    optionalAlert(()=>paint(--steps%2===0));
    if(steps)timer=setTimeout(pulse,600);
  };
  cleanup.push(()=>{clearTimeout(timer);paint(false);});
  if(!reduce)timer=setTimeout(pulse,600);
}
function signalWindow(owner,api,cleanup,host){
  const {win,remote,electron}=api;
  const reduce=optionalAlert(()=>owner.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const platform=globalThis.process?.platform;
  if(platform==='win32')optionalAlert(()=>taskbarDot(owner,electron,win,reduce,cleanup));
  if(platform==='darwin'){
    const dock=optionalAlert(()=>remote?.app?.dock);
    // The Dock is shared. Leave any existing or subsequently changed badge alone.
    if(!host.clearDockDot&&optionalAlert(()=>dock?.getBadge())==='')optionalAlert(()=>{
      dock.setBadge('•');
      host.clearDockDot=()=>{if(dock.getBadge()==='•')dock.setBadge('');};
    });
    if(!reduce&&dock?.cancelBounce){
      const id=optionalAlert(()=>dock.bounce('critical'));
      if(Number.isInteger(id)&&id>=0){cleanup.push(()=>dock.cancelBounce(id));return;}
    }
  }
  if(!reduce)optionalAlert(()=>{
    win.flashFrame(true);
    cleanup.push(()=>win.flashFrame(false));
  });
}
// A single attention request per Obsidian window, even with several teacher
// tabs. A page may only dismiss its own request. Window focus dismisses all.
function pageAttention(view,active){
  if(!active){view.dismissAttention?.();return;}
  const host=view.host,owner=view.contentEl.ownerDocument.defaultView;
  if(!owner||host.ended)return;
  const groups=host.attentionWindows??=new Map();
  let group=groups.get(owner);
  if(view.dismissAttention&&!group?.pages.has(view))view.dismissAttention();
  if(group?.pages.has(view)&&group.signalled)return;
  const api=alertWindow(owner);
  const focused=optionalAlert(()=>api.win?.isFocused())??optionalAlert(()=>owner.document.hasFocus());
  if(focused&&host.app.workspace.activeLeaf===view.leaf){view.dismissAttention?.();return;}
  if(!group){
    const pages=new Set(),cleanup=[];
    const clear=()=>{for(const page of pages)page.dismissAttention?.();};
    group={pages,cleanup,clear};
    groups.set(owner,group);
    for(const name of ['focus','pagehide']){
      owner.addEventListener(name,clear);
      cleanup.push(()=>owner.removeEventListener(name,clear));
    }
    // The guest webview can receive keyboard focus before the host document.
    optionalAlert(()=>{
      if(!api.win?.removeListener)return;
      api.win.on('focus',clear);
      cleanup.push(()=>api.win.removeListener('focus',clear));
    });
  }
  group.pages.add(view);
  host.attentionRibbon?.classList.add('st-sync-attention');
  view.leaf.tabHeaderEl?.classList.add('st-sync-attention');
  view.dismissAttention=()=>{
    view.dismissAttention=null;
    view.leaf.tabHeaderEl?.classList.remove('st-sync-attention');
    group.pages.delete(view);
    if(group.pages.size)return;
    groups.delete(owner);
    if(!groups.size)host.attentionRibbon?.classList.remove('st-sync-attention');
    if(host.clearDockDot&&![...groups.values()].some(g=>g.signalled)){
      optionalAlert(host.clearDockDot);host.clearDockDot=null;
    }
    for(const stop of group.cleanup)optionalAlert(stop);
  };
  if(!focused&&!group.signalled){
    group.signalled=true;
    optionalAlert(()=>signalWindow(owner,api,group.cleanup,host));
  }
}

class WorkPage extends ItemView {
  constructor(leaf,plugin,teacherTab=false){
    super(leaf);this.host=plugin;this.generation=0;
    this.practice=plugin.practiceLeaves?.get(leaf)||'';
    this.teacherTab=teacherTab;this.admin=plugin.control&&!teacherTab;
    this.teacherSession='shuangti-'+randomUUID();
  }
  getViewType(){return this.teacherTab?TEACHER_VIEW:ID;}
  get web(){return this.guest;}
  set web(next){
    // The connection screen also replaces this guest directly on reconnect.
    if(next!==this.guest)this.dismissAttention?.();
    this.guest=next;
  }
  getState(){return this.practice?{practice:this.practice}:{};}
  async setState(state){
    const p=this.host,role=state?.practice;
    if(!this.teacherTab||p.control||p.channel||p.invalidProfile||p.prefs.origin)return;
    if(typeof role!=='string'||!Object.hasOwn(practiceRoles,role)||role===this.practice)return;
    this.practice=role;
    // Obsidian restores layout state after constructing the view. Replace the
    // initial, unassigned view even when its local server is still starting.
    if(this.generation)void this.loadPage();
  }
  getDisplayText(){return this.practice?'演练 · '+practiceRoles[this.practice]:this.admin?'双提主控台':this.teacherTab?'双提教师端':'双提工作台';}
  getIcon(){return this.host.control?'panels-top-left':'book-open-check';}
  async onOpen(){void this.loadPage();}
  async onClose(){this.generation++;clearTimeout(this.retryTimer);this.connectionFailed=null;this.web=null;this.contentEl.empty();this.host.chrome();}
  message(title,caption,retry=false,recover=null){
    this.web=null;
    this.contentEl.empty();
    const box=this.contentEl.createDiv({cls:'st-sync-launch'});
    setIcon(box.createSpan(),this.getIcon());
    box.createEl('h2',{text:title});
    box.createEl('p',{text:caption});
    if(retry){
      box.createEl('button',{text:recover?'重新连接':'重试',cls:'mod-cta'}).onclick=recover||(()=>this.loadPage());
      box.createEl('button',{text:'软件更新'}).onclick=()=>this.host.check(true);
      box.createEl('button',{text:'连接机构'}).onclick=()=>this.host.address();
      if(this.host.prefs.origin||this.host.channel||this.host.invalidProfile)
        box.createEl('button',{text:this.host.meetingReturn?'退出同网演示':'返回本机'}).onclick=()=>this.host.handle({action:'local'});
      box.createEl('button',{text:'查看安装说明'}).onclick=()=>shell.openExternal(HOMEPAGE+'guide/');
    }
    return box;
  }
  resumeConnection(channel){
    if(!this.host.ended&&channel===this.host.channel&&channel===this.connectionFailed&&
      channel.state==='ready'&&!this.web)void this.loadPage();
  }
  failedPage(origin,kind,code){
    const p=this.host,gen=this.generation,channel=p.channel;
    const local=/^http:\/\/127\.0\.0\.1:\d+$/.test(origin);
    const managed=local&&channel&&channel.state==='ready'&&p.prefs.origin===origin;
    const detail=Number.isInteger(code)?'（加载错误 '+code+'）':'';
    const blocked=kind==='navigation',unsupported=kind==='component';
    const message=blocked?'为保护账号，已停止打开不属于当前工作台的页面。':
      unsupported?'此版本的 Obsidian 无法显示工作台。请更新 Obsidian 桌面安装程序后重试。':
      kind==='renderer'?'工作台页面意外关闭。请重新打开，再核对最后一次保存。':
      managed?'这台电脑未能加载机构登录页。请点「重新连接」，无需重新注册。'+detail:
      p.prefs.origin?(local?'本机联调地址只在原电脑上有效。已有账号请点「连接机构」，填机构连接码后用原密码登录。':
        '请检查网络或机构地址 '+origin+detail):'请确认已解压整个仓库，并选择了匹配的设备版本。';
    if(!managed||blocked||unsupported){
      this.connectionFailed=null;
      this.message('暂时无法打开工作台',message,true);
      return;
    }
    this.web=null;
    this.connectionFailed=channel;
    const current=()=>!p.ended&&this.generation===gen&&channel===p.channel&&
      channel.state==='ready'&&origin===p.prefs.origin&&this.connectionFailed===channel&&!this.web;
    const rebuild=()=>!p.pages().some(v=>v!==this&&v.web)&&channel.reconnect?.()===true;
    // Only retry a document load. Never replay registration, passwords or a save.
    if(!this.retriedPage){
      this.retriedPage=true;
      this.message(this.getDisplayText(),'正在重新打开工作台…');
      this.retryTimer=setTimeout(()=>{if(current())void this.loadPage();},650);
      return;
    }
    const transport=kind==='load'&&[-2,-7,-21,-100,-101,-102,-103,-104,-105,-106,-109,-111,-118,-324].includes(code);
    if(transport&&!this.rebuiltBridge){
      this.rebuiltBridge=true;
      if(rebuild())return;
    }
    this.message('暂时无法打开工作台',message,true,()=>{
      if(!current())return;
      this.retriedPage=false;
      this.rebuiltBridge=true;
      if(!transport||!rebuild())void this.loadPage();
    });
  }
  async mark(visible){
    const web=this.web;
    if(!web||typeof web.insertCSS!=='function')return;
    const css='.rail-foot [data-trigger="settings"],[data-set="release"]{position:relative}.rail-foot [data-trigger="settings"]::after,[data-set="release"]::after{position:absolute;content:"";right:3px;top:3px;width:8px;height:8px;border-radius:50%;background:#1669dc;box-shadow:0 0 0 2px var(--surface,#fff)}';
    // The webview receives only a presentation hint, never a code or file callback.
    const turn=this.badgeTurn=(this.badgeTurn||0)+1;
    try{
      const old=this.badgeKey;
      this.badgeKey=null;
      if(old)await web.removeInsertedCSS(old);
      if(!visible||web!==this.web||turn!==this.badgeTurn)return;
      const key=await web.insertCSS(css);
      if(turn!==this.badgeTurn||web!==this.web)await web.removeInsertedCSS(key);
      else this.badgeKey=key;
    }catch{/* the page may have closed */}
  }
  async loadPage(){
    const gen=++this.generation,p=this.host;
    clearTimeout(this.retryTimer);
    this.connectionFailed=null;
    if(this.loadingChannel!==p.channel||this.recoveryCode!==p.prefs.cloudCode){
      this.retriedPage=false;this.rebuiltBridge=false;
      this.loadingChannel=p.channel;this.recoveryCode=p.prefs.cloudCode;
    }
    if(p.unreadableSettings){
      this.message('工作台设置暂时无法读取','原设置已保留。请检查仓库中的 data.json，恢复可读后重新打开仓库。无需重置密码。');return;
    }
    if(p.previousSchool){
      const offer=p.previousSchool;
      const box=this.message('重新连接上次的机构','这份仓库没有保存当前连接。上次核对的机构标识为 '+offer.label+'。连接后用原账号和密码登录。');
      const go=box.createEl('button',{text:'连接上次的机构',cls:'mod-cta'});
      go.onclick=async()=>{
        if(go.disabled||p.ended||gen!==this.generation||offer!==p.previousSchool)return;
        go.disabled=true;
        try{await p.change('',offer.code);}
        catch{go.disabled=false;new Notice('连接设置未能保存，请检查仓库写入权限。');}
      };
      box.createEl('button',{text:'更换机构'}).onclick=()=>p.address();
      box.createEl('button',{text:'返回本机'}).onclick=()=>p.handle({action:'local'});
      return;
    }
    if(p.invalidProfile){this.message('机构信息不完整','请用机构连接码重新连接。已有账号使用原密码，无需新的邀请码。',true);return;}
    if(p.channel&&p.channel.state!=='ready'){p.channel.render(this);return;}
    if((p.prefs.cloudCode||p.channel)&&!p.prefs.origin){
      this.message('尚未连上机构','请重新连接，已有账号无需再次注册。',true);return;
    }
    this.message(this.getDisplayText(),'正在打开工作台…');
    const waiting=setTimeout(()=>{
      if(gen===this.generation&&!this.web&&!p.ended&&!p.prefs.origin)
        this.message(this.getDisplayText(),'首次升级会先备份原档案。原图较多时可能需要几分钟，请保持仓库打开。');
    },4500);
    try{
      const origin=p.prefs.origin||await p.local();
      if(gen!==this.generation||p.ended)return;
      const url=new URL(this.admin?'/admin/':'/',origin);
      url.searchParams.set('obsidian','1');
      url.searchParams.set('client',p.manifest.version);
      url.searchParams.set('theme',p.prefs.theme);
      if(p.prefs.origin)url.searchParams.set('institution','1');
      if(p.meetingReturn)url.searchParams.set('meeting','1');
      if(this.teacherTab)url.searchParams.set('teacherTab','1');
      const device=!this.teacherTab&&!this.admin&&!p.control&&!p.meetingReturn&&
        p.channel?.state==='ready'&&typeof p.channel.stageLogin==='function'&&
        p.prefs.origin===origin&&/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)&&
        /^STC1-[\w-]{56}$/.test(p.prefs.cloudCode)&&p.loginStore?.available;
      if(device)url.searchParams.set('deviceLogin','1');
      if(this.practice&&!p.control&&!p.channel&&!p.prefs.origin)url.searchParams.set('practice',this.practice);
      const doc=this.contentEl.ownerDocument;
      const web=doc.createElement('webview');
      web.className='st-sync-web';
      web.setAttribute('partition',this.teacherTab?this.teacherSession:p.partition);
      web.setAttribute('webpreferences','contextIsolation=yes,sandbox=yes,nodeIntegration=no,webSecurity=yes');
      web.setAttribute('title',this.getDisplayText());
      const current=()=>web===this.web&&gen===this.generation&&!p.ended;
      const deviceRequest=device?deviceBridge(p,web,url,p.channel,p.prefs.cloudCode,p.partition,current):null;
      let committed=false;
      const failed=(kind,code)=>{if(current())this.failedPage(origin,kind,code);};
      const trusted=value=>{try{const u=new URL(value);return u.origin===origin&&u.pathname===url.pathname;}catch{return false;}};
      const openNotice=async key=>{
        if(!current()||!trusted(web.getURL()))return;
        // Only reveal this exact tab if its current login still accepts the click.
        const accepted=await deliverToPage(web,url.href,'st-notification',key);
        if(accepted&&current()&&trusted(web.getURL())){
          this.dismissAttention?.();
          await p.app.workspace.revealLeaf(this.leaf);
          if(!current()||!trusted(web.getURL()))return;
          const owner=this.contentEl.ownerDocument.defaultView;
          const {win}=alertWindow(owner);
          optionalAlert(()=>{if(win?.isMinimized())win.restore();});
          optionalAlert(()=>win?.focus());
          owner?.focus();
        }
      };
      for(const event of ['did-navigate','will-navigate','did-redirect-navigation'])web.addEventListener(event,e=>{
        if(!current()||e.isMainFrame===false||!e.url)return;
        // A fresh guest may report its initial empty document before loading our URL.
        if(!committed&&event==='did-navigate'&&e.url==='about:blank')return;
        if(!trusted(e.url)){e.preventDefault();failed('navigation');return;}
        if(event==='did-navigate'){this.dismissAttention?.();committed=true;}
      });
      web.addEventListener('dom-ready',()=>{
        if(!current()||!trusted(web.getURL()))return;
        committed=true;this.badgeKey=null;p.markUpdate();
        // A crash loop immediately after dom-ready must still respect the retry budget.
        this.retryTimer=setTimeout(()=>{if(current()){this.retriedPage=false;this.rebuiltBridge=false;}},30000);
      });
      web.addEventListener('did-fail-load',e=>{
        if(e.isMainFrame!==false&&e.errorCode!==-3)failed('load',e.errorCode);
      });
      web.addEventListener('render-process-gone',()=>failed('renderer'));
      web.addEventListener('console-message',e=>{
        if(!current()||!e.message?.startsWith('shuangti-host:')||e.message.length>5000)return;
        try{
          if(!trusted(web.getURL()))return;
          const cmd=JSON.parse(e.message.slice('shuangti-host:'.length));
          if(!cmd||typeof cmd.action!=='string')return;
          if(cmd.action==='attention'){
            if(e.isMainFrame===false||e.sourceId&&new URL(e.sourceId).origin!==origin)return;
            if(typeof cmd.active==='boolean'&&Object.keys(cmd).length===2)pageAttention(this,cmd.active);
            return;
          }
          if(cmd.action==='device-login'){
            if(deviceRequest)void deviceRequest(cmd).catch(()=>{});
            return;
          }
          if(cmd.action==='bootstrap-ready'){
            if(this.admin&&!p.prefs.origin&&!p.channel&&p.firstCode){
              void deliverToPage(web,url.href,'st-bootstrap',{code:p.firstCode}).catch(()=>{
                if(current())this.message('请重新打开主控台','首次开通信息未能读取，请重试。',true);
              });
            }
            return;
          }
          if(cmd.action==='invitation-ready'){
            // The embedded login has loaded its authenticated institution config.
            if(!this.teacherTab&&!this.admin)void p.rememberSchool?.(origin);
            const pending=p.pending;
            if(!this.admin&&!this.teacherTab&&pending&&pending.expires>Date.now()&&
              pending.partition===p.partition&&pending.code===(p.prefs.cloudCode||'')&&
              (pending.code?p.channel?.state==='ready'&&p.prefs.origin===origin:pending.origin===origin)){
              if(pending.delivery===web)return;
              pending.delivery=web;
              const live=()=>current()&&p.pending===pending&&pending.delivery===web&&
                pending.partition===p.partition&&pending.code===(p.prefs.cloudCode||'')&&p.prefs.origin===origin;
              void Promise.resolve().then(()=>{
                if(!live()||pending.expires<=Date.now())return false;
                // Servers through 2.1.2 receive this event but have no receipt support.
                return deliverToPage(web,url.href,'st-invitation',{text:pending.invitation},cmd.ack===1);
              }).then(accepted=>{
                if(!live())return;
                if(accepted)p.clearInvitation();
                else new Notice('邀请尚未送达，请在首次注册页粘贴完整邀请。');
              }).catch(()=>{if(live())new Notice('邀请尚未送达，请重新打开工作台或粘贴完整邀请。');});
            }
            return;
          }
          if(cmd.action==='practice'){
            if(!p.control&&!this.teacherTab&&!p.prefs.origin&&!p.channel&&p.worker)void p.rehearse();
            return;
          }
          if(cmd.action==='teacher-window'){
            if(this.admin)void p.teacherWindow();
            return;
          }
          if(this.teacherTab&&['local','connect','activated','copilot'].includes(cmd.action)){
            new Notice(p.control?'这是主控台中的独立教师标签。连接设置请回主控台，智能助手请打开双提教师端。':'演练仅使用虚拟班级。连接机构或使用助手，请回到双提工作台标签。');
            return;
          }
          void p.handle(cmd,origin,openNotice).catch(()=>new Notice('没有完成该操作，请重试。'));
        }catch{/* ignore text or messages from other frames */}
      });
      this.contentEl.empty();this.web=web;
      web.setAttribute('src',url.href);this.contentEl.appendChild(web);
      if(typeof web.getURL!=='function')failed('component');
      p.chrome();
    }catch{
      if(gen===this.generation&&!p.ended)this.message('工作台未能启动','请保留原仓库，检查磁盘空间和写入权限，并确认安装包与设备匹配。升级前备份失败时，工作台会停止启动以保护原档案。',true);
    }finally{clearTimeout(waiting);}
  }
}
class ConfigTab extends PluginSettingTab {
  constructor(p){super(p.app,p);this.p=p;}
  display(){
    const el=this.containerEl,p=this.p;
    el.empty();
    new Setting(el).setName('工作台').setDesc(p.channel?p.channel.info():p.prefs.origin|| (p.control?'本机独立主控台':'本机示例班'))
      .addButton(b=>b.setButtonText('连接机构').onClick(()=>p.address()));
    if(p.prefs.origin||p.channel){
      const back=p.meetingReturn?'退出同网演示':'返回本机';
      new Setting(el).setName(back).setDesc(p.meetingReturn?'退出后恢复演示前的连接，演示资料不会带入原工作台。':'不会把机构数据复制到本机体验库。')
        .addButton(b=>b.setButtonText(back).onClick(()=>p.handle({action:'local'})));
    }
    if(p.control&&!p.prefs.origin&&!p.channel)new Setting(el).setName('本机练习').setDesc('查看这台电脑上的资料，或用独立标签练习登录。跨电脑协作请先连接机构。')
      .addButton(b=>b.setButtonText('打开教师端').onClick(()=>p.teacherWindow()));
    if(!p.control&&p.loginStore?.hasSaved){
      new Setting(el).setName('保持登录').setDesc('清除后，下次打开这个仓库需输入账号和密码。不会删除档案。')
        .addButton(b=>b.setButtonText('清除保持登录').onClick(()=>{
          p.loginRequest=null;
          try{p.loginStore.clear();new Notice('已清除这台电脑保存的登录。');this.display();}
          catch{new Notice('未能确认清除，请检查 Obsidian 的凭据存储后重试。');}
        }));
    }
    new Setting(el).setName('接收更新提醒').setDesc('启动时检查，运行时每 6 小时检查。只读取公开的版本信息。')
      .addToggle(t=>t.setValue(p.prefs.automaticUpdates).onChange(value=>p.toggleChecks(value)));
    new Setting(el).setName('当前版本 v'+p.manifest.version).addButton(b=>b.setButtonText('检查更新').onClick(()=>p.check(true)));
  }
}

module.exports=class Shuangti extends Plugin {
  async onload(){
    this.ended=false;
    this.vaultRoot=this.app.vault.adapter.getBasePath();
    this.folder=path.join(this.vaultRoot,this.app.vault.configDir,'plugins',ID);
    const spec=JSON.parse(fs.readFileSync(path.join(this.folder,'flavor.json'),'utf8'));
    this.control=spec.edition==='control';
    this.platform=spec.platform;
    this.loginStore=null;
    if(!this.control&&typeof requireApiVersion==='function'){
      try{
        this.loginStore=require(path.join(this.folder,'server','device-login.cjs')).createLoginStore({
          app:this.app,requireApiVersion,platform:process.platform,vaultRoot:this.vaultRoot
        });
      }catch{/* Without the desktop secret store, sign in manually as before. */}
    }
    this.releases=require(path.join(this.folder,'updates.cjs'));
    this.upgrade=require(path.join(this.folder,'upgrade.cjs'));
    this.partition='shuangti-'+randomUUID();
    this.profiles=require(path.join(this.folder,'server','cloud-profile.cjs'));
    this.channelFactory=require(path.join(this.folder,'server','cloud.cjs'));
    this.firstCode='';
    let saved;
    try{saved=await this.readSettings()||{};}
    catch{saved={};this.unreadableSettings=true;this.invalidProfile=true;}
    this.prefs={...saved,origin:'',theme:['ocean','night'].includes(saved.theme)?saved.theme:'linen',...this.releases.preferences(saved,!this.control)};
    this.prefs.origin=remember(saved.origin);
    // Existing installations can bind the previously approved device once.
    // No machine address, key or account is distributed with the package.
    if(!this.invalidProfile&&!saved.cloudCode&&!saved.origin&&!saved.authorizedProfile&&!saved.localOnly){
      const prior=path.join(this.folder,'pilot','host.txt');
      const stat=fs.lstatSync(prior,{throwIfNoEntry:false});
      if(stat?.isFile()&&stat.size<1024){
        try {
          this.prefs.cloudCode=this.profiles.fromHost(fs.readFileSync(prior,'utf8'));
          this.prefs.authorizedProfile=this.prefs.cloudCode;
          this.migratingPilot=this.prefs.cloudCode;
        }catch{this.invalidProfile=true;}
      }
    }
    if(saved.localOnly===true){
      this.prefs.cloudCode='';this.prefs.origin='';
    }
    if(!this.control&&!this.invalidProfile){
      if(saved.localOnly||this.prefs.origin)this.clearSchool();
      else if(!this.prefs.cloudCode){
        // Never infer an institution from a sibling vault or a device key.
        // Reconnecting an otherwise empty installation requires one explicit click.
        this.previousSchool=this.lastSchool();
        if(this.previousSchool||saved.origin||saved.authorizedProfile)this.invalidProfile=true;
      }
    }
    if(this.prefs.cloudCode){
      this.prefs.origin='';
      try{this.channel=this.makeChannel(this.prefs.cloudCode);}
      catch{this.invalidProfile=true;}
    }
    const title=this.control?'打开双提主控台':'打开双提工作台';
    this.registerView(ID,leaf=>new WorkPage(leaf,this));
    this.practiceLeaves=new WeakMap();
    this.registerView(TEACHER_VIEW,leaf=>new WorkPage(leaf,this,true));
    if(this.control){
      this.addCommand({id:'teacher-window',name:'打开教师端',callback:()=>this.teacherWindow()});
    }
    this.addCommand({id:'open',name:title,callback:()=>this.show()});
    if(!this.control)this.addCommand({id:'assistant',name:'打开智能助手',checkCallback:checking=>{
      const current=this.app.workspace.activeLeaf?.view;
      if(!current||current.getViewType?.()!==ID||current.teacherTab||this.ended)return false;
      if(!checking)void this.handle({action:'copilot'}).catch(()=>new Notice('智能助手暂时无法打开，请稍后重试。'));
      return true;
    }});
    this.addCommand({id:'updates',name:'软件更新',callback:()=>this.check(true)});
    this.addCommand({id:'upgrade-old-vault',name:'升级旧仓库',callback:()=>this.oldVault()});
    this.addCommand({id:'connect',name:'连接机构',callback:()=>this.address()});
    if(this.control)this.addCommand({id:'local-address',name:'开发者：复制本机联调地址',callback:()=>this.copyLocal()});
    else this.addCommand({id:'development',name:'开发者：连接本机联调地址',callback:()=>{
      if(this.joinDialog||this.ended)return;
      this.joinDialog=new JoinInstitution(this,'',true);this.joinDialog.open();
    }});
    this.attentionRibbon=this.addRibbonIcon('book-open-check',title,()=>this.show());
    this.tab=new ConfigTab(this);this.addSettingTab(this.tab);
    this.registerEvent(this.app.workspace.on('active-leaf-change',leaf=>{
      if(leaf?.view instanceof WorkPage&&leaf.view.contentEl.ownerDocument.hasFocus?.())leaf.view.dismissAttention?.();
      this.chrome();
    }));
    this.registerEvent(this.app.workspace.on('layout-change',()=>this.chrome()));
    this.app.workspace.onLayoutReady(()=>{
      if(this.ended)return;
      this.channel?.begin();
      void this.show();
      this.registerInterval(window.setInterval(()=>{void this.check();},5*60*1000));
      this.registerDomEvent(window,'online',()=>{if(this.failedAt)void this.check(false,true);});
      this.registerDomEvent(window,'focus',()=>{void this.check();});
      void this.check(false,true);
    });
  }
  chrome(){
    const w=this.app.workspace,view=w.activeLeaf?.view;
    const here=[ID,TEACHER_VIEW].includes(view?.getViewType?.());
    const inSide=w.activeLeaf?.getRoot?.()===w.rightSplit||w.activeLeaf?.getRoot?.()===w.leftSplit;
    const shown=this.pages().some(p=>p.containerEl?.getClientRects?.().length>0);
    const active=!this.ended&&!!(here||inSide&&shown);
    document.body.classList.toggle('st-sync-active',active);
    if(active)document.body.dataset.stSyncTheme=this.prefs.theme;
    else delete document.body.dataset.stSyncTheme;
  }
  pages(){return [ID,TEACHER_VIEW].flatMap(id=>this.app.workspace.getLeavesOfType(id)).map(l=>l.view).filter(v=>v instanceof WorkPage);}
  async rehearse(){
    if(this.openingPractice||this.control||this.prefs.origin||this.channel||this.invalidProfile||this.ended)return;
    this.openingPractice=true;
    const w=this.app.workspace;
    try{
      const existing=w.getLeavesOfType(TEACHER_VIEW);
      const practiceOf=leaf=>leaf.view?.practice||leaf.getViewState?.()?.state?.practice;
      if(existing.filter(l=>!practiceOf(l)).length>3){new Notice('请先关闭不使用的教师标签。');return;}
      let leader;
      for(const role of Object.keys(practiceRoles)){
        if(this.ended||this.prefs.origin||this.channel)return;
        let leaf=existing.find(l=>practiceOf(l)===role);
        if(!leaf){
          leaf=w.getLeaf('tab');
          this.practiceLeaves.set(leaf,role);
          await leaf.setViewState({type:TEACHER_VIEW,state:{practice:role},active:true});
        }
        if(leaf.isDeferred&&typeof leaf.loadIfDeferred==='function')await leaf.loadIfDeferred();
        if(role==='leader')leader=leaf;
      }
      if(leader)await w.revealLeaf(leader);
      this.chrome();
    }catch{new Notice('演练标签未全部打开，请再点一次「三人演练」。');}
    finally{this.openingPractice=false;}
  }
  async teacherWindow(){
    if(!this.control||this.ended||this.invalidProfile||this.channel&&this.channel.state!=='ready')return;
    // Distinct session partitions make it possible to work side-by-side
    // without sharing the administrator's session or other teachers' cookies.
    const w=this.app.workspace;
    if(w.getLeavesOfType(TEACHER_VIEW).length>=6){new Notice('请先关闭不使用的教师标签。');return;}
    try {
      const leaf=w.getLeaf('tab');
      await leaf.setViewState({type:TEACHER_VIEW,active:true});
      await w.revealLeaf(leaf);this.chrome();
    }catch{new Notice('请在命令面板选择「打开教师端」重试。');}
  }
  makeChannel(code){
    const legacy=this.prefs.authorizedProfile===code;
    return this.channelFactory(this,{Notice,setIcon,clipboard:require('electron').clipboard},code,legacy);
  }
  clearInvitation(){
    this.pending=null;
    clearTimeout(this.invitationTimer);
  }
  async show(){
    const w=this.app.workspace;
    let leaf=w.getLeavesOfType(ID)[0];
    if(!leaf){
      leaf=w.getLeaf(false);
      if(leaf.view?.getViewType?.()!=='empty')leaf=w.getLeaf('tab');
      await leaf.setViewState({type:ID,active:true});
    }
    await w.revealLeaf(leaf);this.chrome();
  }
  // This vault-local bookmark contains only the institution locator. Any
  // opt-in login uses a separate encrypted record and a device-bound key.
  lastSchool(){
    try{
      const code=this.app.loadLocalStorage?.(LAST_SCHOOL);
      if(typeof code!=='string'||!code.startsWith('STC1-'))return null;
      const {fingerprint}=this.profiles.decode(code);
      return {code,label:fingerprint.slice(0,6)+' · '+fingerprint.slice(-6)};
    }catch{return null;}
  }
  clearSchool(){
    this.previousSchool=null;
    try{this.app?.saveLocalStorage?.(LAST_SCHOOL,null);}catch{/* data.json remains authoritative */}
  }
  async rememberSchool(origin){
    const {cloudCode}=this.prefs,channel=this.channel;
    if(this.control||this.ended||this.changing||!this.app?.saveLocalStorage||
       !cloudCode?.startsWith('STC1-')||channel?.state!=='ready'||this.prefs.origin!==origin)return;
    try{
      this.profiles.decode(cloudCode);
      const stored=await this.readSettings();
      if(this.ended||this.changing||this.channel!==channel||channel.state!=='ready'||
         this.prefs.origin!==origin||stored?.cloudCode!==cloudCode||stored.localOnly)return;
      this.app.saveLocalStorage(LAST_SCHOOL,cloudCode);
    }catch{/* Cannot cache an unverified or unreadable connection. */}
  }
  async readSettings(){
    const data=await this.loadData();
    if(data==null){
      // Some hosts also return null for a file they could not parse. Never
      // replace one of those files with empty defaults during an update.
      if(fs.lstatSync?.(path.join(this.folder,'data.json'),{throwIfNoEntry:false}))throw Error('settings');
      return null;
    }
    if(typeof data!=='object'||Array.isArray(data))throw Error('settings');
    return data;
  }
  snapshot(){
    const saved={...this.prefs,origin:remember(this.prefs.origin)};
    // An ephemeral session never becomes the next launch's destination.
    if(this.meetingReturn&&saved.cloudCode?.startsWith('STL1-'))
      Object.assign(saved,this.meetingReturn,{origin:remember(this.meetingReturn.origin)});
    return saved;
  }
  save(changes){
    // Commit only the fields owned by this operation. The plugin can have
    // stale in-memory settings when a different window changed the school.
    // A queue stops a late update check racing with a user-initiated switch.
    const write=async()=>{
      if(this.ended||this.unreadableSettings)throw Error('settings');
      const current=this.loadData?await this.readSettings():null;
      if(this.ended)throw Error('closed');
      const snapshot=this.snapshot();
      const next={...(current??snapshot),...(changes??snapshot)};
      if(this.migratingPilot&&snapshot.cloudCode===this.migratingPilot&&
         !next.cloudCode&&!next.origin&&!next.localOnly&&!Object.hasOwn(changes||{},'cloudCode')){
        next.cloudCode=this.migratingPilot;
        next.authorizedProfile=this.migratingPilot;
      }
      if(next.localOnly===true){
        next.cloudCode='';next.origin='';
      }
      if('origin' in next)next.origin=remember(next.origin);
      await this.saveData(next);
    };
    const pending=(this.writing||Promise.resolve()).then(write);
    this.writing=pending.catch(()=>{});
    return pending;
  }
  async local(){
    if(this.ended||this.channel||this.prefs.cloudCode||this.invalidProfile)throw Error('closed');
    if(this.starting)return this.starting;
    const win=process.platform==='win32';
    if(!['win32','darwin'].includes(process.platform))throw Error('platform');
    const bin=path.join(this.folder,'runtime',win?'node.exe':'node');
    if(!win) {
      const stat=fs.statSync(bin);
      if(!(stat.mode&0o100))fs.chmodSync(bin,stat.mode|0o100);
    }
    const env={};
    for(const k of ['SystemRoot','WINDIR','TEMP','TMP','TMPDIR','LANG','TZ'])if(process.env[k])env[k]=process.env[k];
    const worker=spawn(bin,[path.join(this.folder,'start.cjs')],{
      cwd:this.vaultRoot,windowsHide:true,shell:false,env,stdio:['ignore','ignore','ignore','ipc']
    });
    this.worker=worker;
    this.starting=new Promise((resolve,reject)=>{
      let ready=false;
      const finish=()=>{
        clearTimeout(timer);
        if(worker!==this.worker)return;
        this.worker=null;this.starting=null;this.firstCode='';
        if(!ready)reject(Error('not ready'));
        if(ready&&!this.ended&&!this.prefs.origin&&!this.channel&&!this.invalidProfile)
          for(const v of this.pages())v.message('本机服务已停止','请重新打开本机工作台。',true);
      };
      const timer=setTimeout(()=>{finish();worker.kill();},300000);
      worker.once('error',finish);worker.once('exit',finish);
      worker.once('message',msg=>{
        if(worker!==this.worker||this.ended)return;
        if(msg?.type!=='ready'||!/^http:\/\/127\.0\.0\.1:\d+$/.test(msg.url))return finish();
        clearTimeout(timer);
        ready=true;
        this.firstCode=msg.firstCode||'';
        resolve(msg.url);
      });
    });
    return this.starting;
  }
  async copyLocal(){
    if(this.prefs.origin||this.channel||this.invalidProfile)return new Notice('请使用主控台「老师账号」的邀请功能。');
    try{await navigator.clipboard.writeText(await this.local());new Notice('仅限本机。在同一台电脑的教师端命令面板里选「开发者：连接本机联调地址」。');}
    catch{new Notice('未能复制本机地址，请确认主控台已打开。');}
  }
  address(url=''){
    if(this.joinDialog||this.ended)return;
    this.joinDialog=new JoinInstitution(this,url?root(url):'');
    this.joinDialog.open();
  }
  async change(origin,cloudCode='',invitation=''){
    if(this.changing||this.ended||this.installing||this.updated||this.unreadableSettings)throw Error('busy');
    if(origin)origin=root(origin);
    const next=cloudCode?this.makeChannel(cloudCode):null;
    const before=this.prefs,prior=this.meetingReturn;
    const meeting=cloudCode.startsWith('STL1-');
    const development=!!origin&&!remember(origin);
    const meetingReturn=meeting?(prior||{origin:before.cloudCode?'':before.origin||'',
      cloudCode:before.cloudCode||'',localOnly:!!before.localOnly}):null;
    const returning=prior&&prior.origin===origin&&prior.cloudCode===cloudCode;
    const target={origin:cloudCode?'':origin,cloudCode,localOnly:returning?prior.localOnly:!origin&&!cloudCode};
    // Leave the last real destination on disk during a temporary LAN
    // rehearsal or loopback test. Do not expose a partially switched session.
    const transient=meeting||development||returning;
    this.changing=true;
    try{
      await this.save(transient?{}:target);
      if(this.ended)throw Error('closed');
    }catch(err){next?.shutdown();throw err;}
    finally{this.changing=false;}
    this.channel?.shutdown();
    this.meetingReturn=meetingReturn;
    this.loginRequest=null;
    if(this.loginStore&&!transient&&(invitation||!cloudCode||cloudCode!==(prior?.cloudCode||before.cloudCode))&&this.loginStore.hasSaved){
      try{this.loginStore.clear();}
      catch{new Notice('请在 Obsidian 的双提设置中检查并清除旧登录。');}
    }
    Object.assign(this.prefs,target);
    if(!transient){
      this.migratingPilot=null;
      if(!this.control&&(!cloudCode||this.lastSchool()?.code!==cloudCode))this.clearSchool();
    }
    this.previousSchool=null;
    if(!this.control)for(const pane of this.pages())if(pane.teacherTab)pane.leaf.detach();
    this.channel=next;this.invalidProfile=false;
    this.clearInvitation();
    this.partition='shuangti-'+randomUUID();
    for(const page of this.pages())page.teacherSession='shuangti-'+randomUUID();
    if(invitation&&!this.control){
      this.pending={partition:this.partition,origin,code:cloudCode,invitation,expires:Date.now()+600000};
      this.invitationTimer=setTimeout(()=>this.clearInvitation(),600000);
    }
    if(this.tab?.containerEl?.isConnected)this.tab.display();
    if(this.channel)this.channel.begin();
    else for(const v of this.pages())void v.loadPage();
  }
  async persistCheck(toggle=false){
    const {checkedAt,available,announced,remindedAt,automaticUpdates,check}=this.prefs;
    try{await this.save(toggle?{automaticUpdates,check}:{checkedAt,available,announced,remindedAt});}
    catch{if(!this.ended)new Notice('更新偏好暂时无法保存，请检查仓库写入权限。');}
  }
  async toggleChecks(value){
    this.prefs.automaticUpdates=!!value;
    this.prefs.check=!!value;
    await this.persistCheck(true);
    if(value)void this.check(false,true);
  }
  markUpdate(){
    const visible=this.releases.valid(this.prefs.available)&&this.releases.compare(this.prefs.available,this.manifest.version)>0;
    for(const page of this.pages())void page.mark(visible);
  }
  oldVault(){
    if(!this.installing&&!this.updated)new PreviousVault(this).open();
    else if(this.updated)new Notice('请重新打开当前仓库后再升级其他仓库。');
  }
  updateInfo(){
    if(this.updatesDialog||this.ended)return;
    this.updatesDialog=new UpdateCenter(this);
    this.updatesDialog.open();
  }
  reloadAfterUpdate(){
    if(this.ended||!this.updated||this.reloading)return;
    this.reloading=true;
    // Obsidian reloads this window and re-reads the installed plugin manifest.
    // The replacement webview uses a fresh, non-persistent session partition.
    try {
      if(this.app.commands.executeCommandById('app:reload'))return;
    }catch{}
    try{window.location.reload();}catch{
      this.reloading=false;
      new Notice('已完成更新，请保存工作后重新打开原仓库。');
    }
  }
  announce(result){
    if(this.ended||this.updatesDialog)return;
    const frag=document.createDocumentFragment();
    const bar=document.createElement('div');
    bar.className='st-release-notice';
    const heading=document.createElement('strong');
    heading.textContent='双提有新版本 v'+result.version;
    bar.append(heading);
    if(result.items[0]){
      const lead=document.createElement('span');
      lead.textContent=result.items[0].text;
      bar.append(lead);
    }
    const actions=document.createElement('div');
    if(result.patch){
      const note=document.createElement('small');
      note.textContent='请先保存工作。更新后将自动重新载入。';
      bar.append(note);
      const apply=document.createElement('button');
      apply.type='button';
      apply.textContent='更新';
      apply.addEventListener('click',()=>{
        notice.hide();
        if(this.ended||this.installing||this.updated)return;
        this.updateInfo();
        if(result===this.offer)void this.updatesDialog?.apply(result);
      });
      actions.append(apply);
    }
    const more=document.createElement('button');
    more.textContent='查看本次更新';
    more.type='button';
    more.addEventListener('click',()=>{notice.hide();this.updateInfo();});
    actions.append(more);
    bar.append(actions);
    frag.append(bar);
    const notice=new Notice(frag,18000);
  }
  async check(manual=false,force=false){
    const p=this.prefs;
    if(this.ended||this.installing||this.unreadableSettings)return;
    if(this.checking||this.updated){
      if(manual)this.updateInfo();
      return;
    }
    if(!manual&&(!p.automaticUpdates||(!force&&!this.releases.due(p,Date.now(),this.failedAt))))return;
    this.checking=true;
    if(manual)this.updateInfo();
    this.updatesDialog?.paint();
    try{
      const result=await this.releases.latest(requestUrl,this.manifest.version,this.control?'control':'teacher');
      if(this.ended||(!manual&&!p.automaticUpdates))return;
      this.offer=result;
      this.failedAt=0;
      p.checkedAt=Date.now();
      p.available=result?.version||'';
      this.markUpdate();
      if(result&&(manual||this.releases.remind(p,result.version,p.checkedAt))){
        if(!manual)this.announce(result);
        p.remindedAt=p.checkedAt;
        p.announced=result.version;
      }
      await this.persistCheck();
    }catch{
      if(!this.ended)this.failedAt=Date.now();
    }finally{
      this.checking=false;
      if(!this.ended&&!this.updatesDialog?.closed)this.updatesDialog?.paint();
    }
  }
  async handle(cmd,origin,openNotice){
    if(this.ended)return;
    switch(cmd.action){
      case 'theme':
        if(!['linen','ocean','night'].includes(cmd.theme))return;
        this.prefs.theme=cmd.theme;this.chrome();await this.save({theme:cmd.theme});break;
      case 'connect':if(typeof cmd.url==='string')this.address(cmd.url);break;
      case 'local':
        if(this.meetingReturn){
          const prior=this.meetingReturn,current=this.channel;
          new Question(this,'退出同网演示','这台电脑将离开本次演示，恢复演示前的连接。请先保存未提交的内容。','退出演示',()=>{
            if(this.ended||this.meetingReturn!==prior||this.channel!==current)return;
            return this.change(prior.origin,prior.cloudCode);
          }).open();
          break;
        }
        if(this.prefs.origin||this.channel||this.invalidProfile)new Question(this,'返回本机','本次机构会话将关闭。已保存的课程和档案仍保留在机构服务中。','返回本机',()=>this.change('')).open();
        break;
      case 'activated':if(!this.prefs.origin)this.firstCode='';break;
      case 'notify':
        if(typeof cmd.text==='string'&&/^\d{1,8} (?:条新消息|项新任务|项任务有反馈|位新学生|份新资料)(?:，\d{1,8} (?:条新消息|项新任务|项任务有反馈|位新学生|份新资料)){0,4}$/.test(cmd.text)){
          const match=typeof cmd.key==='string'&&/^(in|out|other)\.[0-9a-f-]{36}$/.exec(cmd.key);
          if(cmd.key!==undefined&&!match)break;
          try{
            const options={body:cmd.text,tag:match?ID+'-'+match[1]:ID};
            if(cmd.silent===true)options.silent=true;
            const notice=new Notification('双提工作台',options);
            if(match&&openNotice)notice.onclick=event=>{
              event?.preventDefault();
              return openNotice(cmd.key).catch(()=>{});
            };
          }catch{new Notice(cmd.text);}
        }break;
      case 'release':void this.check(true);break;
      case 'external':{
        const url=new URL(cmd.url);
        if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return;
        const manual=url.origin===origin&&url.pathname==='/manual/'&&['','?theme=light','?theme=dark'].includes(url.search)&&!url.hash;
        const open=()=>shell.openExternal(url.href);
        if(manual||url.href===RELEASES)await open();
        else new Question(this,'打开外部网站',url.href,'在浏览器打开',open).open();
        break;
      }
      case 'copilot':{
        if(this.control||this.assistantDialog||this.waitingForCopilot)return;
        let cp=this.app.plugins?.plugins?.copilot;
        if(!cp&&this.app.plugins?.enabledPlugins?.has('copilot')){
          this.waitingForCopilot=true;
          try{
            new Notice('Copilot 首次启动稍慢，准备好后自动打开。');
            for(let i=0;i<80&&!this.ended&&!cp;i++){
              await new Promise(done=>setTimeout(done,400));cp=this.app.plugins?.plugins?.copilot;
            }
          }finally{this.waitingForCopilot=false;}
          if(this.ended||!document.body.classList.contains('st-sync-active'))return;
        }
        if(!cp){
          new Question(this,'启用 Copilot','教师仓库附有独立的 Copilot 插件。在第三方插件中启用后，再打开智能助手。','打开插件设置',()=>{
            this.app.setting.open();this.app.setting.openTabById('community-plugins');
          }).open();return;
        }
        if(typeof cp.activateAgentView==='function'&&typeof cp.loadData==='function'&&
           typeof cp.loadSettings==='function'&&(cp.whenStarted||cp.agentSessionManager)){
          try{
            const api=require(path.join(this.folder,'server','assistant.cjs'));
            this.assistantDialog=new AssistantDialog(this,cp,api);
            await this.assistantDialog.begin();
          }catch{
            this.assistantDialog?.dismiss();
            new Notice('助手组件加载失败。请在软件更新中检查当前版本。');
          }
        }
        else if(typeof cp.activateAgentView==='function'&&cp.canUseAgentView?.()!==false)await cp.activateAgentView(true);
        else if(typeof cp.activateView==='function')await cp.activateView(true);
        else if(!this.app.commands.executeCommandById('copilot:agent-chat-open-window'))new Notice('请在 Copilot 设置中完成首次配置。');
        this.chrome();
        break;
      }
    }
  }
  onunload(){
    for(const group of this.attentionWindows?.values()||[])group.clear();
    this.ended=true;this.firstCode='';this.clearInvitation();this.channel?.shutdown();this.joinDialog?.close();
    this.assistantDialog?.dismiss();
    this.updatesDialog?.close();
    document.body.classList.remove('st-sync-active');delete document.body.dataset.stSyncTheme;
    const worker=this.worker;
    if(worker?.connected)worker.send('stop',()=>{});
    if(worker){
      const kill=setTimeout(()=>{if(worker.exitCode==null&&!worker.killed)worker.kill();},5000);
      worker.once('exit',()=>clearTimeout(kill));
    }
  }
};
