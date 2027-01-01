'use strict';
// A disposable classroom for an offline presentation. Never open a production
// data directory and never bind an address visible to another computer.
const path=require('node:path');
const fs=require('node:fs');
const {execFile}=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');
const labels={leader:'组长',lead:'主讲',assistant:'联席'};
async function classroom(folder){
  const {start}=require(path.resolve(folder,'server/index.cjs'));
  const temp=fs.mkdtempDisposableSync(path.join(require('node:os').tmpdir(),'st-practice-'));
  let service,closing;
  try{
    service=await start({demo:true,dataDir:temp.path,host:'127.0.0.1',port:0,publicURL:''});
  }catch(error){temp.remove();throw error;}
  const tabs={};
  for(const role of Object.keys(labels)){
    const url=new URL('/',service.url);
    url.search=new URLSearchParams({theme:'linen',teacherTab:'1',practice:role});
    tabs[role]=url.href;
  }
  return {tabs,close(){
    return closing??=(async()=>{await service.close();temp.remove();})();
  }};
}
async function main(){
  if(process.argv.length!==3||!process.argv[2])throw Error();
  const room=await classroom(process.argv[2]);
  const expires=setTimeout(stop,2*60*60*1000);
  let stopped=false;
  function stop(){
    stopped=true;clearTimeout(expires);
    void room.close().catch(()=>{process.exitCode=1;});
  }
  for(const signal of ['SIGINT','SIGTERM','SIGBREAK','SIGHUP'])process.once(signal,stop);
  console.log('双提工作台  /  单机演练\n');
  console.log('这是虚构班级。请保留此窗口，演练结束后按 Ctrl + C。两小时后自动结束。');
  console.log('如标签页未打开，可在本机逐个打开以下地址。请勿发给其他电脑。\n');
  for(const role of Object.keys(labels))console.log(labels[role]+'   '+room.tabs[role]);
  console.log('\n从「组长」开始，搜索 A103，转交给陆知夏。');
  const windows=process.env.SystemRoot||process.env.WINDIR||'';
  if(process.platform==='win32'&&!path.win32.isAbsolute(windows))return;
  const opener=process.platform==='win32'?path.join(windows,'explorer.exe'):process.platform==='darwin'?'/usr/bin/open':null;
  if(!opener)return;
  for(const role of ['lead','assistant','leader']){
    if(stopped)break;
    execFile(opener,[room.tabs[role]],{shell:false,windowsHide:true,timeout:15000},()=>{});
    await wait(660);
  }
}
if(require.main===module)main().catch(()=>{
  console.error('演练启动失败。请检查教师端是否完整解压，或在 Obsidian 中点「三人演练」。');
  process.exitCode=1;
});
module.exports={classroom};
