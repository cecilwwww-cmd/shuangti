'use strict';
// Spawned by Obsidian using the portable runtime inside this distribution.
// IPC (not command-line URL parameters or log files) carries the first-use code.
const {start} = require('./server/index.cjs');
const path = require('node:path');
const fs = require('node:fs');
const flavor=JSON.parse(fs.readFileSync(path.join(__dirname,'flavor.json'),'utf8'));
if(!process.send||!['teacher','control'].includes(flavor.edition))process.exit(1);
const demo=flavor.edition==='teacher';
let service,stopping=false;
async function stop() {
  if(stopping)return;
  stopping=true;
  if(!service)return;
  await service.close();
  if(process.connected)process.disconnect();
}
process.once('disconnect',stop);
process.on('message',message=>{if(message==='stop')void stop();});
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,stop);
(async()=>{
  service=await start({port:0,host:'127.0.0.1',publicURL:'',demo,
    dataDir:path.join(process.cwd(),'.shuangti'),refreshUnclaimed:!demo});
  if(stopping||!process.connected){await service.close();if(process.connected)process.disconnect();return;}
  process.send({type:'ready',url:service.url,firstCode:service.initialInvite?.code||''});
})().catch(()=>{
  if(process.connected)process.send({type:'failed'},()=>process.disconnect());
  process.exitCode=1;
});
