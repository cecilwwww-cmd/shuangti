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
function lineValue(source,pattern){
  const lines=source.split(/\r?\n/).filter(line=>pattern.test(line.trim()));
  if(lines.length>1)throw Error('请一次只粘贴一位老师的邀请。');
  return lines.length?lines[0].trim().replace(pattern,'').trim():'';
}
// Parse only explicit institution fields. Never mistake a download link in an
// invitation for the school. Account fields are checked in the selected app.
function destination(text) {
  if(typeof text!=='string'||text.length>4096||/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))invalid();
  const value=text.trim(),multi=/[\r\n]/.test(value);
  const cloud=lineValue(value,/^机构连接码\s*[:：]\s*/u);
  const address=lineValue(value,/^(?:机构地址|本机地址)\s*[:：]\s*/u);
  if(cloud&&address)invalid();
  const target=cloud||address||(!multi&&value);
  if(!target)throw Error('没有找到机构连接信息。请复制完整邀请、机构连接码或机构地址。');
  const invitation=multi&&/(?:^|\n)\s*一次性邀请码\s*[:：]/.test(value)?value:'';
  const desktop=/^ST[CL]1-/.test(target);
  if(cloud&&!desktop||address&&desktop)invalid();
  if(target.startsWith('STL1-'))return {...require('./meeting-profile.cjs').decode(target),invitation};
  if(target.startsWith('STC1-'))return {...decode(target),invitation};
  if(!/^https?:\/\/[^/?#\s\\@]+\/?$/i.test(target))invalid();
  const url=new URL(target);
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if(url.protocol!=='https:'&&!local||url.username||url.password)invalid();
  if(invitation&&local&&!/^本机地址\s*[:：]/m.test(value))invalid();
  return {origin:url.origin,invitation};
}
module.exports={encode,decode,fromHost,deviceCode,devicePath,destination,keyData};
