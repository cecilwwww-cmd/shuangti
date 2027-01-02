'use strict';
// The connection code carries only an institution's IPv4 and public host pin.
// It is not a password, device credential or account grant. Provide it privately.
const {createHash}=require('node:crypto');
const {isIPv4}=require('node:net');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const header=Buffer.from('0000000b7373682d6564323535313900000020','hex');
const invalid=()=>{throw Error('机构连接码无效。请从管理员的邀请中完整复制。');};
const digest=content=>createHash('sha256').update('st-desktop-1:').update(content).digest().subarray(0,6);
function keyData(raw) {
  if(typeof raw!=='string'||!/^[A-Za-z0-9+/]{68}$/.test(raw))invalid();
  const blob=Buffer.from(raw,'base64');
  if(blob.length!==51||!blob.subarray(0,19).equals(header)||blob.subarray(19).every(b=>b===0))invalid();
  return blob;
}
function internet(value){
  if(!isIPv4(value))invalid();
  const [a,b]=value.split('.').map(Number);
  if(!a||a>=224||a===127||a===10||a===169&&b===254||a===172&&b>=16&&b<=31||
     a===192&&b===168||a===100&&b>=64&&b<128||a===198&&[18,19].includes(b))invalid();
  return value;
}
function encode(host,key){
  const bytes=Buffer.concat([Buffer.from(internet(host).split('.').map(Number)),keyData(key).subarray(19)]);
  return 'STC1-'+Buffer.concat([bytes,digest(bytes)]).toString('base64url');
}
function decode(code) {
  if(typeof code!=='string'||!/^STC1-[\w-]{56}$/.test(code))invalid();
  const data=Buffer.from(code.slice(5),'base64url');
  if(data.length!==42||!data.subarray(36).equals(digest(data.subarray(0,36))))invalid();
  const host=internet(data.subarray(0,4).join('.'));
  const blob=Buffer.concat([header,data.subarray(4,36)]),key=blob.toString('base64');
  if(encode(host,key)!==code)invalid();
  const fingerprint=createHash('sha256').update(blob).digest('base64').replace(/=+$/,'');
  return {code,host,key,fingerprint,line:host+' ssh-ed25519 '+key+'\n'};
}
function fromHost(line) {
  const found=/^([0-9.]+)[ \t]+ssh-ed25519[ \t]+([A-Za-z0-9+/]{68})$/.exec(String(line).trim());
  if(!found)invalid();
  return encode(found[1],found[2]);
}
function deviceCode(pub) {
  const stat=fs.lstatSync(pub,{throwIfNoEntry:false});
  if(!stat?.isFile()||stat.size>1024)invalid();
  const row=/^ssh-ed25519[ \t]+([A-Za-z0-9+/]{68})(?:[ \t]+[^\r\n]*)?$/.exec(fs.readFileSync(pub,'utf8').trim());
  if(!row)invalid();
  keyData(row[1]);
  return 'ST1-'+row[1];
}
function devicePath(code,legacy=false,home=os.homedir()){
  decode(code);
  const name=legacy?'shuangti-pilot-device':'shuangti-device-'+createHash('sha256').update(code).digest('hex').slice(0,24);
  return path.join(home,'.ssh',name);
}
const localInvite=()=>{throw Error('本机邀请只能在主控台所在的电脑上使用。请管理员先连接机构，再重新邀请你。');};
const mixedInvite=()=>{throw Error('检测到多条或不完整的连接信息。请一次只粘贴一位老师的完整邀请。');};

// WHATWG URL canonicalizes short, octal and integer IPv4, IDNs and compressed IPv6.
function loopback(value){
  let host;
  try{host=new URL(/^https?:/i.test(value)?value:'http://'+value).hostname.replace(/\.+$/,'');}
  catch{return false;}
  return host==='localhost'||host.endsWith('.localhost')||host==='0.0.0.0'||
    (isIPv4(host)&&host.startsWith('127.'))||host==='[::]'||host==='[::1]'||
    /^\[::(?:ffff:(?:0:)?)?7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host)||host==='[::ffff:0:0]';
}

// Only the separate same-machine test dialog accepts an explicit local URL.
// Validate the original spelling, before URL can normalize an alias or split line.
function developmentOrigin(text){
  const match=typeof text==='string'&&/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})\/?$/.exec(text);
  if(!match||Number(match[1])>65535)throw Error('请只粘贴本机主控台复制的完整地址，包含 http:// 和端口号。');
  return new URL(text).origin;
}

// Parse only explicit institution fields. Never mistake a download link in an
// invitation for the school. Account fields are checked in the selected app.
function destination(text) {
  if(typeof text!=='string'||text.length>4096||/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))invalid();
  const value=text.trim(),lines=value.split(/\r\n?|\n|\u2028|\u2029/).map(s=>s.trim()).filter(Boolean);
  // Inspect *all* lines before selecting a destination, including pasted local
  // invitations followed by a perfectly valid school code.
  const account=/^(?:登录账号|账号|一次性邀请码|邀请码)(?:\s*[:：]\s*|\s+)[a-z0-9_.@-]+$/i;
  for(const line of lines){
    // A numeric username can also be the integer spelling of an IPv4 address.
    if(account.test(line))continue;
    const scan=line.normalize('NFKC').replaceAll('\\','/');
    const prose=scan.replace(/https?:\/\/\S+/gi,'');
    if(/(?:仅供|仅限)(?:本机|本地)|(?:本机|本地|同机)(?:地址|邀请|联调|体验|试用|测试|演示)|此为示例账号/i.test(prose)||
      /(?:^|[\s·])local[- _]+(?:only|address|url|invitation|invite|test|demo)\b/i.test(prose))localInvite();
    const bare=scan.replace(/^(?:机构地址|机构连接码|地址|local|local address|address|url)\s*:\s*/i,'');
    if(loopback(bare))localInvite();
    for(const match of scan.matchAll(/https?:\/\/[^\s/?#]+/gi))if(loopback(match[0]))localInvite();
  }
  if(/[\\\u2028\u2029]/.test(value))mixedInvite();
  const multi=lines.length>1,seen=new Set();
  let target='',label='';
  for(const line of lines){
    const field=/^(机构连接码|机构地址|身份|登录账号|账号|一次性邀请码|邀请码|官网下载|有效期至)(?:\s*[:：]\s*|\s+)(.*)$/u.exec(line);
    if(field){
      const key=field[1].replace(/^登录账号$/,'账号').replace(/^邀请码$/,'一次性邀请码');
      if(seen.has(key))mixedInvite();
      seen.add(key);
      if(account.test(line))continue;
      if(key==='机构连接码'||key==='机构地址'){
        if(loopback(field[2]))localInvite();
        if(label||!field[2])mixedInvite();
        label=key;target=field[2];
        continue;
      }
      if(key==='官网下载'&&/^https:\/\/[^/?#\s\\@]+(?:\/\S*)?$/i.test(field[2]))continue;
    }
    if(multi&&/:\/\/|^\/\/|https?\s*:|ST[CL]1-/i.test(line))mixedInvite();
  }
  if(!label&&!multi)target=value;
  if(!target)throw Error('没有找到机构连接信息。请复制完整邀请、机构连接码或机构地址。');
  const invitation=multi&&seen.has('一次性邀请码')?value:'';
  const desktop=/^ST[CL]1-/.test(target);
  if(label&&desktop!==(label==='机构连接码'))invalid();
  if(target.startsWith('STL1-'))return {...require('./meeting-profile.cjs').decode(target),invitation};
  if(target.startsWith('STC1-'))return {...decode(target),invitation};
  if(!/^https:\/\/[^/?#\s\\@]+\/?$/i.test(target))invalid();
  let url;
  try{url=new URL(target);}catch{invalid();}
  return {origin:url.origin,invitation};
}
module.exports={encode,decode,fromHost,deviceCode,devicePath,destination,developmentOrigin,keyData};
