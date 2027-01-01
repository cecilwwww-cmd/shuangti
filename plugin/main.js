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
      box.createEl('button',{text:'查看安装说明'}).onclick=()=>shell.openExternal(HOMEPAGE+'guide.html');
    }
  }
  async loadPage(){
    const gen=++this.generation,p=this.host;
    this.message(this.getDisplayText(),'正在打开工作台…');
    try{
      const origin=p.prefs.origin||await p.local();
      if(gen!==this.generation||p.ended)return;
      const url=new URL(p.control?'/admin/':'/',origin);
      url.searchParams.set('obsidian','1');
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
      if(gen===this.generation&&!p.ended)this.message('工作台未能启动','请先完整解压对应设备的压缩包，确认本机可运行随附的 Node.js 环境。也可以直接连接机构。',true);
    }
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
    new Setting(el).setName('接收更新提醒').setDesc('每日最多检查一次 GitHub 公开版本。只发送版本查询，不上传业务内容。')
      .addToggle(t=>t.setValue(!!p.prefs.check).onChange(async value=>{p.prefs.check=value;await p.save();if(value)void p.check(true);}));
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
    this.partition='shuangti-'+randomUUID();
    this.firstCode='';
    const saved=await this.loadData()||{};
    this.prefs={origin:'',theme:['ocean','night'].includes(saved.theme)?saved.theme:'linen',check:!!saved.check,lastCheck:Number(saved.lastCheck)||0};
    this.prefs.origin=remember(saved.origin);
    const title=this.control?'打开双提主控台':'打开双提工作台';
    this.registerView(ID,leaf=>new WorkPage(leaf,this));
    this.addCommand({id:'open',name:title,callback:()=>this.show()});
    this.addCommand({id:'connect',name:'连接机构',callback:()=>this.address()});
    if(this.control)this.addCommand({id:'local-address',name:'复制本机联调地址',callback:()=>this.copyLocal()});
    this.addRibbonIcon('book-open-check',title,()=>this.show());
    this.tab=new ConfigTab(this);this.addSettingTab(this.tab);
    this.registerEvent(this.app.workspace.on('active-leaf-change',()=>this.chrome()));
    this.registerEvent(this.app.workspace.on('layout-change',()=>this.chrome()));
    this.app.workspace.onLayoutReady(()=>{
      if(this.ended)return;
      void this.show();
      if(this.prefs.check)void this.check(false);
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
      const timer=setTimeout(()=>{finish();worker.kill();},25000);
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
  async check(manual){
    if(this.checking||(!manual&&Date.now()-this.prefs.lastCheck<86400000))return;
    this.checking=true;
    try{
      this.prefs.lastCheck=Date.now();await this.save();
      const api='https://api.github.com/repos/cecilwwww-cmd/shuangti/releases?per_page=20';
      const list=(await requestUrl({url:api,headers:{Accept:'application/vnd.github+json'}})).json;
      const v=this.manifest.version;
      const tag=newest(list.filter(r=>!r.draft).map(r=>r.tag_name),v);
      if(this.ended)return;
      if(tag!==v)new Question(this,'双提有更新',tag+' 可下载。请保留原仓库和资料，按使用说明更新插件。','查看下载',()=>shell.openExternal(HOMEPAGE+'download.html')).open();
      else if(manual)new Notice('双提已是最新版本 v'+v);
    }catch{if(manual)new Question(this,'暂时无法检查版本','可以在发布页查看更新。','打开发布页',()=>shell.openExternal(RELEASES)).open();}
    finally{this.checking=false;}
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
    document.body.classList.remove('st-sync-active');delete document.body.dataset.stSyncTheme;
    const worker=this.worker;
    if(worker?.connected)worker.send('stop',()=>{});
    if(worker){
      const kill=setTimeout(()=>{if(worker.exitCode==null&&!worker.killed)worker.kill();},5000);
      worker.once('exit',()=>clearTimeout(kill));
    }
  }
};
