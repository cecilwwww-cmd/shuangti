'use strict';
const path=require('node:path');
const {panel}=require('./panel.cjs');
async function main(){
  if(!process.argv[2]||process.argv.length!==3||Number(process.versions.node.split('.')[0])<24)throw Error();
  for(const field of ['ST_AI_URL','ST_AI_KEY','ST_AI_MODEL','ST_HOST','ST_PUBLIC_URL','ST_DATA_DIR','PORT'])delete process.env[field];
  const plugin=path.resolve(process.argv[2]);
  for(const file of ['server/index.cjs','server/meeting-profile.cjs','public/book.svg']){
    if(!require('node:fs').statSync(path.join(plugin,file)).isFile())throw Error();
  }
  const controls=await panel(plugin);
  for(const event of ['SIGINT','SIGTERM','SIGBREAK','SIGHUP'])process.once(event,()=>void controls.close());
  console.log('双提工作台  /  同网演示');
  console.log('请保持这个窗口打开，演示结束后点「结束演示」。');
  console.log('如浏览器未打开，请在本机访问 '+controls.url+'/');
  console.log('请勿把这个本机地址发给其他老师，开始后请使用各自的邀请。');
  if(process.platform==='win32'){
    const windows=process.env.SystemRoot||process.env.WINDIR||'';
    if(!path.win32.isAbsolute(windows))return;
    const launcher=path.join(windows,'explorer.exe');
    require('node:child_process').execFile(launcher,[controls.url+'/'],{windowsHide:true,shell:false,timeout:15000},()=>{});
  }
}
if(require.main===module)main().catch(()=>{
  console.error('主持页未能打开。请保留完整的双提教师端和同网演示文件夹，用原来的启动文件重试。');
  process.exitCode=1;
});
