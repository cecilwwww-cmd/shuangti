'use strict';
// Desktop host only. The vault, webview and network never supply download URLs,
// executable names, versions or digests. Only our own cache is writable.
const fs = require('node:fs');
const io = fs.promises;
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const {createHash} = require('node:crypto');
const {createGunzip} = require('node:zlib');
const {pipeline} = require('node:stream/promises');
const {execFile} = require('node:child_process');
const {version,platforms} = require('./assistant-assets.cjs');
const MiB = 1024*1024;
const registry = 'https://registry.npmjs.org';
const mirror = 'https://registry.npmmirror.com';
const messages = {
  ST_ASSISTANT_PLATFORM:'智能助手支持 Windows x64、Intel Mac 和 Apple 芯片 Mac。',
  ST_ASSISTANT_NETWORK:'助手组件下载失败，请检查网络后重试。',
  ST_ASSISTANT_VERIFY:'助手组件校验未通过，请重新准备。',
  ST_ASSISTANT_WRITE:'无法保存助手组件，请检查个人文件夹权限和剩余空间。',
  ABORT_ERR:'已取消准备智能助手。'
};
function problem(code) {
  const error = new Error(messages[code]);
  error.code = code;
  if (code==='ABORT_ERR') error.name='AbortError';
  return error;
}
function check(signal) { if (signal?.aborted) throw problem('ABORT_ERR'); }
function verify(ok) { if (!ok) throw problem('ST_ASSISTANT_VERIFY'); }

function target() {
  const platform = os.platform(), arch = os.arch();
  if (!(platform==='win32' && arch==='x64' || platform==='darwin' && ['x64','arm64'].includes(arch))) {
    throw problem('ST_ASSISTANT_PLATFORM');
  }
  const name = platform==='win32' ? 'opencode.exe' : 'opencode';
  const key = platform==='win32' ? 'windows-x64' : 'darwin-'+arch;
  // Baseline also runs on modern x64 machines. No shell or CPU model heuristics.
  const keys = arch==='x64' ? [key+'-baseline',key] : [key];
  verify(/^\d+\.\d+\.\d+$/.test(version));
  const assets = keys.map(id=>{
    const item = platforms[id], pkg = 'cli-'+id;
    verify(item?.url===registry+'/@opencode/'+pkg+'/-/'+pkg+'-'+version+'.tgz' &&
      item.member==='package/bin/'+name && [item.sha256,item.binarySha256].every(s=>/^[a-f0-9]{64}$/.test(s)) &&
      [item.bytes,item.binaryBytes].every(n=>Number.isSafeInteger(n) && n>0 && n<=384*MiB));
    return {...item,id};
  });
  return {name,assets};
}

const cache = id=>['.shuangti','opencode',version,id];
function isOwnPath(file,folder) {
  if (typeof file!=='string' || !path.isAbsolute(file)) return false;
  try {
    const {name,assets}=target();
    const same = expected=>path.relative(expected,file)==='';
    return (typeof folder==='string' && path.isAbsolute(folder) && same(path.join(folder,'runtime',name))) ||
      assets.some(a=>same(path.join(os.homedir(),...cache(a.id),name)));
  } catch { return false; }
}

// Walk one level at a time. Never create children under a symlink or junction.
async function directory(root,parts,create=false) {
  let dir = root;
  for (const part of parts) {
    dir=path.join(dir,part);
    if (create) {
      try { await io.mkdir(dir,{mode:0o700}); }
      catch (e) { if (e.code!=='EEXIST') throw e; }
    }
    if (!(await io.lstat(dir)).isDirectory()) throw problem('ST_ASSISTANT_WRITE');
  }
  return dir;
}

const read = (file,signal)=>fs.createReadStream(file,{highWaterMark:256*1024,signal});
const write = file=>fs.createWriteStream(file,{flags:'wx',mode:0o600,flush:true});
async function local(root,parts,{name,assets},signal) {
  try {
    const file=path.join(await directory(root,parts),name);
    const stat=await io.lstat(file);
    if (!stat.isFile() || !assets.some(a=>a.binaryBytes===stat.size)) return;
    const hash=createHash('sha256');
    let bytes=0;
    for await (const chunk of read(file,signal)) {
      if ((bytes+=chunk.length)>stat.size) return;
      hash.update(chunk);
    }
    const digest=hash.digest('hex');
    const asset=assets.find(a=>a.binaryBytes===bytes && a.binarySha256===digest);
    if (!asset) return;
    const executable = name==='opencode.exe' || await io.access(file,fs.constants.X_OK).then(()=>true,()=>false);
    // Another installer may have replaced a candidate while we were reading it.
    const now=await io.lstat(file);
    if (!now.isFile() || ['dev','ino','size','mtimeMs','ctimeMs'].some(k=>now[k]!==stat[k])) return;
    return {file,asset,executable};
  } catch { check(signal); } // Missing, inaccessible or invalid. Never repair a third-party installation.
}

// Only an already verified, non-baseline x64 binary needs a compatibility probe.
// Limit both the command and its environment, including when launched by Electron.
async function compatible(file,asset,signal) {
  if (!asset.id.endsWith('-x64')) return true;
  check(signal);
  const env={OPENCODE_DISABLE_AUTOUPDATE:'1'};
  for (const key of ['SystemRoot','TEMP','TMP','TMPDIR']) if (process.env[key]) env[key]=process.env[key];
  const ok=await new Promise(resolve=>{
    execFile(file,['--version'],{cwd:path.dirname(file),env,signal,timeout:8000,killSignal:'SIGKILL',
      maxBuffer:4096,windowsHide:true,shell:false},(error,stdout)=>{
      if (error) return resolve(false);
      const line=stdout.replace(/\r?\n$/,'');
      resolve(line===version || line==='opencode v'+version);
    });
  });
  check(signal);
  return ok;
}

async function* verified(source,total,digest,progress) {
  const hash=createHash('sha256');
  let received=0,last=0;
  for await (const chunk of source) {
    received+=chunk.length;
    verify(received<=total);
    hash.update(chunk);
    if (received-last>=MiB || received===total) {
      progress(received,total);
      last=received;
    }
    yield chunk;
  }
  verify(received===total && hash.digest('hex')===digest);
}

async function fetchArchive(url,file,asset,signal,progress) {
  let request,connect,deadline;
  const timeout=()=>request.destroy(problem('ST_ASSISTANT_NETWORK'));
  progress(0,asset.bytes);
  try {
    const response=await new Promise((resolve,reject)=>{
      request=https.get(url,{signal,agent:false,rejectUnauthorized:true,headers:{'Accept-Encoding':'identity'}},resolve);
      request.once('error',reject);
      request.setTimeout(30000,timeout);
      connect=setTimeout(timeout,15000);
      deadline=setTimeout(timeout,10*60*1000);
    });
    clearTimeout(connect);
    // Do not follow redirects, including redirects to a third-party CDN.
    if (response.statusCode!==200) throw problem('ST_ASSISTANT_NETWORK');
    const length=response.headers['content-length'];
    verify(length===undefined || length===String(asset.bytes));
    await pipeline(response,source=>verified(source,asset.bytes,asset.sha256,progress),write(file),{signal});
  } catch (e) {
    check(signal);
    if (e.code==='ST_ASSISTANT_VERIFY') throw e;
    if (e.syscall && ['open','write','fsync','close'].includes(e.syscall)) throw problem('ST_ASSISTANT_WRITE');
    throw problem('ST_ASSISTANT_NETWORK');
  } finally {
    clearTimeout(connect);
    clearTimeout(deadline);
    request?.destroy();
  }
}

async function download(tmp,asset,signal,progress) {
  const file=path.join(tmp,'official.tgz');
  try {
    await fetchArchive(asset.url,file,asset,signal,progress);
    return file;
  } catch (e) {
    if (e.code!=='ST_ASSISTANT_NETWORK') throw e;
    check(signal);
    const retry=path.join(tmp,'mirror.tgz');
    await fetchArchive(mirror+asset.url.slice(registry.length),retry,asset,signal,progress);
    return retry;
  }
}

// Only read the four-member npm format of these pinned packages. No archive
// pathname is ever used on disk. Reject links, prefixes and duplicate binaries.
async function* binary(source,asset) {
  const header=Buffer.alloc(512);
  let used=0,skip=0,left=0,size=0,zeros=0,found=false;
  for await (let data of source) {
    size+=data.length;
    verify(size<=asset.binaryBytes+MiB);
    while (data.length) {
      if (left || skip) {
        const n=Math.min(data.length,left||skip);
        if (left) { yield data.subarray(0,n); left-=n; }
        else skip-=n;
        data=data.subarray(n);
        continue;
      }
      const n=Math.min(512-used,data.length);
      data.copy(header,used,0,n);
      data=data.subarray(n);
      used+=n;
      if (used<512) continue;
      used=0;
      if (header.every(x=>x===0)) { zeros++; continue; }
      verify(!zeros && header[345]===0);
      const name=header.toString('utf8',0,100).split('\0')[0], type=header[156];
      const field=header.toString('latin1',124,136).replace(/[\0 ]+$/,'');
      verify(/^[0-7]{1,12}$/.test(field));
      const length=parseInt(field,8);
      if (type===53) {
        verify((name==='package/' || name==='package/bin/') && !length);
        continue;
      }
      verify(type===0 || type===48);
      if (name===asset.member) {
        verify(!found && length===asset.binaryBytes);
        found=true;
        left=length;
      } else verify(name==='package/package.json' && length<=65536);
      skip=Math.ceil(length/512)*512-left;
    }
  }
  verify(found && !left && !skip && !used && zeros>=2);
}

async function checkDestination(dest) {
  const old=await io.lstat(dest).catch(e=>{ if (e.code!=='ENOENT') throw e; });
  if (old && (!old.isFile() || old.nlink!==1)) throw problem('ST_ASSISTANT_WRITE');
}

async function install(home,info,copy,signal,progress) {
  check(signal);
  const asset=copy?.asset ?? info.assets[0];
  const dir=await directory(home,cache(asset.id),true);
  const dest=path.join(dir,info.name);
  await checkDestination(dest);
  const tmp=await io.mkdtemp(path.join(dir,'.prepare-'));
  try {
    const stage=path.join(tmp,info.name);
    const input=copy?.file ?? await download(tmp,asset,signal,progress('download'));
    const report=progress('verify');
    report(0,asset.binaryBytes);
    const streams=[read(input,signal)];
    if (!copy) streams.push(createGunzip({chunkSize:256*1024}),source=>binary(source,asset));
    await pipeline(...streams,source=>verified(source,asset.binaryBytes,asset.binarySha256,report),
      write(stage),{signal});
    if (info.name==='opencode') await io.chmod(stage,0o700);
    if (!await compatible(stage,asset,signal)) return;
    await checkDestination(dest);
    check(signal);
    await io.rename(stage,dest);
    return {file:dest,asset};
  } finally {
    await io.rm(tmp,{recursive:true,force:true,maxRetries:3});
  }
}

async function ensureRuntime({folder,signal,onProgress}) {
  const progress=phase=>(received,total)=>{
    check(signal);
    onProgress?.({phase,received,total});
    check(signal);
  };
  try {
    progress('check')(0,0);
    const info=target(), home=os.homedir();
    verify(path.isAbsolute(folder) && path.isAbsolute(home));
    const candidates=[
      [folder,['runtime']],
      [home,['.obsidian-copilot','opencode',version,'bin']],
      ...info.assets.map(a=>[home,cache(a.id)])
    ];
    let result,copy;
    for (const [root,parts] of candidates) {
      check(signal);
      const found=await local(root,parts,info,signal);
      if (!found) continue;
      // Some ZIP tools lose the execute bit. Copy a verified binary privately
      // instead of modifying the bundle or someone else's Copilot installation.
      if (!found.executable) { copy??=found; continue; }
      if (await compatible(found.file,found.asset,signal)) { result=found; break; }
    }
    if (!result && copy) result=await install(home,info,copy,signal,progress);
    if (!result) result=await install(home,info,null,signal,progress);
    progress('ready')(result.asset.binaryBytes,result.asset.binaryBytes);
    return {path:result.file,version};
  } catch (e) {
    check(signal);
    if (Object.hasOwn(messages,e.code)) throw e;
    throw problem(e.code?.startsWith('Z_')?'ST_ASSISTANT_VERIFY':'ST_ASSISTANT_WRITE');
  }
}
module.exports={ensureRuntime,isOwnPath};
