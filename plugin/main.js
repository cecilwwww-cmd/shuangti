'use strict';
const {Plugin,ItemView,Modal,Notice,PluginSettingTab,Setting,setIcon,requestUrl}=require('obsidian');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {shell}=require('electron');
const ID='shuangti-sync';
const HOMEPAGE='https://cecilwwww-cmd.github.io/shuangti/';
const RELEASES='https://github.com/cecilwwww-cmd/shuangti/releases';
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
const updateProblem=error=>({
  ST_HASH:'校验没有通过，请从双提官网下载完整的新版本重试。',
  ST_PATH:'发现异常文件或链接，未继续。请使用完整解压的官方教师端。',
  ST_EDITION:'请选择双提同步版的教师端仓库。',
  ST_RUNTIME:'此版本需要新的运行环境，请按更新说明下载与你的设备匹配的完整包。',
  ST_FORMAT:'更新包内容不完整。请重新下载，或查看软件更新说明。',
  ST_VERSION:'只能更新比这个安装包更早的同步试用版教师端。请核对版本。',
  ST_TARGET:'请选择能看到「00 从这里开始.md」的原教师端文件夹。直连 2.0 请单独保留。',
  ST_SELF:'这是正在使用的仓库。请选择已关闭的旧仓库。',
  ST_DEVICE:'两份教师端的系统或芯片类型不同，请下载对应设备版本。',
  ST_BUSY:'另一项更新正在进行，或文件正被其他程序修改。请稍后再试。',
  ST_WRITE:'写入未完成，程序已恢复。请检查磁盘空间和文件权限。',
  ST_RECOVERY:'部分文件需要恢复。请保留原仓库和备份，联系管理员后再使用。',
  ENOENT:'未找到教师端程序。请检查是否已完整解压并选中正确的文件夹。',
  EACCES:'无法写入此文件夹。请检查权限后重试。',
  EPERM:'文件正被占用，或当前文件夹没有写入权限。',
  ENOSPC:'磁盘空间不足，请清理空间后再试。'
})[error?.code]||'暂时不能更新。请检查网络或使用官网下载的新教师端升级旧仓库。';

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
    if(!host.control)button(prefs,'升级旧仓库',()=>{this.close();host.oldVault();},'st-link');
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
    identity.createEl('small',{text:(p.control?'':'联席与主讲共用 · ')+'当前 v'+p.manifest.version});
    const status=box.createEl('h3');
    if(p.updated) {
      status.setText('已安装 v'+p.updated);
      box.createEl('p',{text:'正在重新载入工作台，稍后请重新登录。若没有自动载入，可点下方按钮。'});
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
      box.createEl('p',{text:!p.control&&found.patch?'约 '+(found.patch.bytes/1048576).toFixed(1)+' MB。仅替换程序，保留档案和设置。请先保存工作，更新后将自动重新载入。':'请查看安装说明，先保留原仓库和数据。'});
    } else if(!p.checking&&!p.failedAt) {
      box.createEl('p',{text:p.prefs.automaticUpdates?'有新功能时会在工作台提醒你。':'自动检查已关闭，你可以随时手动检查。'});
    }
    const controls=box.createDiv({cls:'st-update-actions'});
    const action=button(controls,'重新检查',()=>p.check(true));
    action.disabled=!!p.checking;
    if(found&&!p.checking&&!p.control&&found.patch){
      button(controls,'更新',()=>this.apply(found),'mod-cta');
    }else if((found||p.failedAt)&&!p.checking){
      button(controls,'查看下载',()=>shell.openExternal(HOMEPAGE+'download/'),'mod-cta');
    }else button(controls,'关闭',()=>this.close(),'mod-cta');
  }
  async apply(found){
    const p=this.host,box=this.info;
    if(p.installing||p.updated||p.control||found!==p.offer||!found.patch)return;
    this.waiting=p.installing=true;
    box.empty();
    const msg=box.createEl('p',{text:'正在下载更新并核对文件…'});
    try {
      const bytes=await p.releases.download(requestUrl,found.patch);
      if(this.closed||p.ended)return;
      msg.setText('正在保存上一版程序，请保持仓库打开…');
      await new Promise(done=>setTimeout(done,45));
      if(this.closed||p.ended)return;
      const installed=p.upgrade.install({folder:p.folder,version:found.version,sha256:found.patch.sha256,bytes});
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
    box.createEl('p',{text:'先保存并关闭旧教师端，再选择原来的仓库文件夹。也可以把文件夹拖到下方。'});
    const pick=box.createDiv({cls:'st-old-target'});
    const input=pick.createEl('input',{attr:{type:'text',placeholder:'请选择旧教师端文件夹','aria-label':'旧教师端仓库路径',autocomplete:'off',readonly:''}});
    const file=pick.createEl('input',{attr:{type:'file',accept:'.md'}});
    file.hidden=true;
    const choose=async()=>{
      const dialog=require('electron').remote?.dialog;
      if(!dialog?.showOpenDialog)return file.click();
      try{
        const selection=await dialog.showOpenDialog({title:'选择已关闭的双提教师端仓库',properties:['openDirectory'],buttonLabel:'选择这个仓库'});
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
      return p.releases.targetFolder(root,p.folder,p.platform,p.manifest.version);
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
        const bundle=p.releases.localBundle(p.folder,p.manifest.version);
        p.upgrade.install({folder:chosen.folder,...bundle});
        box.empty();
        box.createEl('h3',{text:'原仓库已升级到 v'+p.manifest.version});
        box.createEl('p',{text:'现在可以关闭这个新仓库，重新打开原来的教师端。首次打开会先备份本机数据。'});
        box.createEl('p',{cls:'st-old-location',text:path.dirname(path.dirname(path.dirname(chosen.folder)))});
        button(box,'完成',()=>this.close(),'mod-cta');
      }catch(error){
        detail.setText(updateProblem(error));
        if(error.backup)button(actions,'打开备份文件夹',()=>shell.openPath(error.backup));
        run.disabled=false;
      }finally{p.installing=false;}
    },'mod-cta');
    run.disabled=true;
    detail.setText('仅支持 v2.1.0-beta.1 及之后的同步试用版教师端。');
    input.oninput=()=>{
      try{
        const old=identify();
        detail.setText('双提教师端 v'+old.version+' → v'+p.manifest.version+'。仅替换程序，保留原档案和设置。');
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

class WorkPage extends ItemView {
  constructor(leaf,plugin){super(leaf);this.host=plugin;this.generation=0;}
  getViewType(){return ID;}
  getDisplayText(){return this.host.control?'双提主控台':'双提工作台';}
  getIcon(){return this.host.control?'panels-top-left':'book-open-check';}
  async onOpen(){void this.loadPage();}
  async onClose(){this.generation++;this.web=null;this.contentEl.empty();this.host.chrome();}
  message(title,caption,retry=false){
    this.web=null;
    this.contentEl.empty();
    const box=this.contentEl.createDiv({cls:'st-sync-launch'});
    setIcon(box.createSpan(),this.getIcon());
    box.createEl('h2',{text:title});
    box.createEl('p',{text:caption});
    if(retry){
      box.createEl('button',{text:'重试',cls:'mod-cta'}).onclick=()=>this.loadPage();
      box.createEl('button',{text:'连接机构'}).onclick=()=>this.host.address();
      if(this.host.prefs.origin)box.createEl('button',{text:'返回本机'}).onclick=()=>this.host.change('');
      box.createEl('button',{text:'查看安装说明'}).onclick=()=>shell.openExternal(HOMEPAGE+'guide/');
    }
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
    this.message(this.getDisplayText(),'正在打开工作台…');
    const waiting=setTimeout(()=>{
      if(gen===this.generation&&!this.web&&!p.ended&&!p.prefs.origin)
        this.message(this.getDisplayText(),'首次升级会先备份原档案。原图较多时可能需要几分钟，请保持仓库打开。');
    },4500);
    try{
      const origin=p.prefs.origin||await p.local();
      if(gen!==this.generation||p.ended)return;
      const url=new URL(p.control?'/admin/':'/',origin);
      url.searchParams.set('obsidian','1');
      url.searchParams.set('client',p.manifest.version);
      url.searchParams.set('theme',p.prefs.theme);
      if(p.prefs.origin)url.searchParams.set('institution','1');
      if(p.control&&!p.prefs.origin&&p.firstCode)url.hash=new URLSearchParams({activate:p.firstCode}).toString();
      const doc=this.contentEl.ownerDocument;
      const web=doc.createElement('webview');
      web.className='st-sync-web';
      web.setAttribute('partition',p.partition);
      web.setAttribute('webpreferences','contextIsolation=yes,sandbox=yes,nodeIntegration=no,webSecurity=yes');
      web.setAttribute('title',this.getDisplayText());
      const current=()=>web===this.web&&gen===this.generation&&!p.ended;
      const failed=()=>{
        if(current())this.message('暂时无法打开工作台',p.prefs.origin?'请检查网络或机构地址 '+origin:'请确认已解压整个仓库，并选择了匹配的设备版本。',true);
      };
      const trusted=value=>{try{const u=new URL(value);return u.origin===origin&&u.pathname===url.pathname;}catch{return false;}};
      for(const event of ['did-navigate','will-navigate','did-redirect-navigation'])web.addEventListener(event,e=>{
        if(current()&&e.isMainFrame!==false&&e.url&&!trusted(e.url)){e.preventDefault();failed();}
      });
      web.addEventListener('dom-ready',()=>{if(current()){this.badgeKey=null;p.markUpdate();}});
      web.addEventListener('did-fail-load',e=>{
        if(e.isMainFrame!==false&&e.errorCode!==-3)failed();
      });
      web.addEventListener('render-process-gone',failed);
      web.addEventListener('console-message',e=>{
        if(!current()||!e.message?.startsWith('shuangti-host:')||e.message.length>5000)return;
        try{
          if(!trusted(web.getURL()))return;
          const cmd=JSON.parse(e.message.slice('shuangti-host:'.length));
          if(cmd&&typeof cmd.action==='string')void p.handle(cmd,origin).catch(()=>new Notice('没有完成该操作，请重试。'));
        }catch{/* ignore text or messages from other frames */}
      });
      this.contentEl.empty();this.web=web;
      web.setAttribute('src',url.href);this.contentEl.appendChild(web);
      if(typeof web.getURL!=='function')failed();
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
    new Setting(el).setName('工作台').setDesc(p.prefs.origin|| (p.control?'本机独立主控台':'本机示例班'))
      .addButton(b=>b.setButtonText('连接机构').onClick(()=>p.address()));
    if(p.prefs.origin)new Setting(el).setName('返回本机').setDesc('不会把机构数据复制到本机体验库。')
      .addButton(b=>b.setButtonText('返回本机').onClick(()=>p.change('')));
    if(p.control&&!p.prefs.origin)new Setting(el).setName('本机联调').setDesc('只在同一台电脑上试用。把地址填入教师端的「连接机构」。重开主控台后请重新复制。')
      .addButton(b=>b.setButtonText('复制地址').onClick(()=>p.copyLocal()));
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
    this.releases=require(path.join(this.folder,'updates.cjs'));
    this.upgrade=require(path.join(this.folder,'upgrade.cjs'));
    this.partition='shuangti-'+randomUUID();
    this.firstCode='';
    const saved=await this.loadData()||{};
    this.prefs={...saved,origin:'',theme:['ocean','night'].includes(saved.theme)?saved.theme:'linen',...this.releases.preferences(saved,!this.control)};
    this.prefs.origin=remember(saved.origin);
    const title=this.control?'打开双提主控台':'打开双提工作台';
    this.registerView(ID,leaf=>new WorkPage(leaf,this));
    this.addCommand({id:'open',name:title,callback:()=>this.show()});
    this.addCommand({id:'updates',name:'软件更新',callback:()=>this.check(true)});
    if(!this.control)this.addCommand({id:'upgrade-old-vault',name:'升级旧仓库',callback:()=>this.oldVault()});
    this.addCommand({id:'connect',name:'连接机构',callback:()=>this.address()});
    if(this.control)this.addCommand({id:'local-address',name:'复制本机联调地址',callback:()=>this.copyLocal()});
    this.addRibbonIcon('book-open-check',title,()=>this.show());
    this.tab=new ConfigTab(this);this.addSettingTab(this.tab);
    this.registerEvent(this.app.workspace.on('active-leaf-change',()=>this.chrome()));
    this.registerEvent(this.app.workspace.on('layout-change',()=>this.chrome()));
    this.app.workspace.onLayoutReady(()=>{
      if(this.ended)return;
      void this.show();
      this.registerInterval(window.setInterval(()=>{void this.check();},5*60*1000));
      this.registerDomEvent(window,'online',()=>{if(this.failedAt)void this.check(false,true);});
      this.registerDomEvent(window,'focus',()=>{void this.check();});
      void this.check(false,true);
    });
  }
  chrome(){
    const w=this.app.workspace,view=w.activeLeaf?.view;
    const here=view?.getViewType?.()===ID;
    const inSide=w.activeLeaf?.getRoot?.()===w.rightSplit||w.activeLeaf?.getRoot?.()===w.leftSplit;
    const shown=this.pages().some(p=>p.containerEl?.getClientRects?.().length>0);
    const active=!this.ended&&!!(here||inSide&&shown);
    document.body.classList.toggle('st-sync-active',active);
    if(active)document.body.dataset.stSyncTheme=this.prefs.theme;
    else delete document.body.dataset.stSyncTheme;
  }
  pages(){return this.app.workspace.getLeavesOfType(ID).map(l=>l.view).filter(v=>v instanceof WorkPage);}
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
  save(){return this.saveData({...this.prefs,origin:remember(this.prefs.origin)});}
  async local(){
    if(this.ended)throw Error('closed');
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
        if(ready&&!this.ended&&!this.prefs.origin)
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
    if(this.prefs.origin)return new Notice('已连接机构，请使用机构提供的正式地址。');
    try{await navigator.clipboard.writeText(await this.local());new Notice('已复制。仅本机可用，重开主控台后请重新复制。');}
    catch{new Notice('未能复制本机地址，请确认主控台已打开。');}
  }
  address(url=''){
    const show=url?root(url):this.prefs.origin;
    new Question(this,'连接机构',url?'请核对机构地址，确认后才会跳转登录。':'填写管理员提供的机构地址，确认后再登录。','连接',
      async value=>this.change(root(value)),show).open();
  }
  async change(origin){
    this.prefs.origin=origin;
    this.partition='shuangti-'+randomUUID();
    await this.save();
    this.tab.display();
    for(const v of this.pages())void v.loadPage();
  }
  async persistCheck(){
    try{await this.save();}
    catch{if(!this.ended)new Notice('更新偏好暂时无法保存，请检查仓库写入权限。');}
  }
  async toggleChecks(value){
    this.prefs.automaticUpdates=!!value;
    this.prefs.check=!!value;
    await this.persistCheck();
    if(value)void this.check(false,true);
  }
  markUpdate(){
    const visible=this.releases.valid(this.prefs.available)&&this.releases.compare(this.prefs.available,this.manifest.version)>0;
    for(const page of this.pages())void page.mark(visible);
  }
  oldVault(){
    if(!this.control&&!this.installing&&!this.updated)new PreviousVault(this).open();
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
    if(!this.control&&result.patch){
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
    if(this.ended||this.installing)return;
    if(this.checking||this.updated){
      if(manual)this.updateInfo();
      return;
    }
    if(!manual&&(!p.automaticUpdates||(!force&&!this.releases.due(p,Date.now(),this.failedAt))))return;
    this.checking=true;
    if(manual)this.updateInfo();
    this.updatesDialog?.paint();
    try{
      const result=await this.releases.latest(requestUrl,this.manifest.version);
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
  async handle(cmd,origin){
    if(this.ended)return;
    switch(cmd.action){
      case 'theme':
        if(!['linen','ocean','night'].includes(cmd.theme))return;
        this.prefs.theme=cmd.theme;this.chrome();await this.save();break;
      case 'connect':if(typeof cmd.url==='string')this.address(cmd.url);break;
      case 'local':
        if(this.prefs.origin)new Question(this,'返回本机','本次机构会话将关闭。已保存的课程和档案仍保留在机构服务中。','返回本机',()=>this.change('')).open();
        break;
      case 'activated':if(!this.prefs.origin)this.firstCode='';break;
      case 'notify':
        if(typeof cmd.text==='string'&&/^\d+ [条项](?:新消息|新任务|任务有反馈)(，\d+ [条项](?:新消息|新任务|任务有反馈)){0,2}$/.test(cmd.text)){
          try{new Notification('双提工作台',{body:cmd.text,tag:ID});}catch{new Notice(cmd.text);}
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
        if(this.control)return;
        let cp=this.app.plugins?.plugins?.copilot;
        if(!cp&&this.app.plugins?.enabledPlugins?.has('copilot')){
          if(this.waitingForCopilot)return;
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
        if(typeof cp.activateAgentView==='function'&&cp.canUseAgentView?.()!==false)await cp.activateAgentView(true);
        else if(typeof cp.activateView==='function')await cp.activateView(true);
        else if(!this.app.commands.executeCommandById('copilot:agent-chat-open-window'))new Notice('请在 Copilot 设置中完成首次配置。');
        this.chrome();
        break;
      }
    }
  }
  onunload(){
    this.ended=true;this.firstCode='';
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
