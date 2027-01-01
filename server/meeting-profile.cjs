'use strict';
// The invitation contains a *public* short-lived certificate for one private
// network address. No key material, session or teacher claim travels in it.
const {X509Certificate,createHash}=require('node:crypto');
const {isIPv4}=require('node:net');
const bad=()=>{throw Error('同网演示连接信息不完整或已过期，请向主持人索取本场邀请。');};
function privateIP(ip){
  if(typeof ip!=='string'||!isIPv4(ip))return false;
  const [a,b]=ip.split('.').map(Number);
  return a===10 || a===192&&b===168 || a===172&&b>=16&&b<=31;
}
// Some Electron builds expose an Invalid Date but return the correct GMT
// text for the same field. Use the public text getter as a fallback and
// keep the exact time window and lifetime checks for either representation.
function timestamp(leaf,field){
  const value=leaf[field+'Date'];
  if(value!=null&&Number.isFinite(+value))return +value;
  const text=leaf[field];
  if(typeof text!=='string'||!text.endsWith(' GMT'))return NaN;
  return Date.parse(text);
}
function parse(ip,port,cert) {
  if(!privateIP(ip)||!Number.isInteger(port)||port<1024||port>65535)bad();
  let leaf;
  try{leaf=new X509Certificate(cert);}catch{bad();}
  const start=timestamp(leaf,'validFrom'),end=timestamp(leaf,'validTo'),now=Date.now();
  if(leaf.raw.length<200||leaf.raw.length>1500||!(start<=now&&now<end&&end-start<=172800000)||
    leaf.ca||leaf.checkIP(ip)!==ip||leaf.publicKey.asymmetricKeyType!=='ec'||
    leaf.publicKey.asymmetricKeyDetails.namedCurve!=='prime256v1'||!leaf.verify(leaf.publicKey))bad();
  return leaf;
}
const check=bytes=>createHash('sha256').update('st-meeting-1:').update(bytes).digest().subarray(0,8);
function encode(ip,port,certPem) {
  const leaf=parse(ip,port,certPem);
  const data=Buffer.concat([Buffer.from(ip.split('.').map(Number)),Buffer.from([port>>8,port&255]),leaf.raw]);
  return 'STL1-'+Buffer.concat([data,check(data)]).toString('base64url');
}
function decode(code) {
  if(typeof code!=='string'||!/^STL1-[\w-]{280,2020}$/.test(code))bad();
  const raw=Buffer.from(code.slice(5),'base64url');
  const data=raw.subarray(0,-8);
  if(!check(data).equals(raw.subarray(-8)))bad();
  const ip=data.subarray(0,4).join('.'),port=data.readUInt16BE(4);
  const cert=parse(ip,port,data.subarray(6));
  if(encode(ip,port,cert.raw)!==code)bad();
  const fingerprint=cert.fingerprint256.replaceAll(':','');
  return {code,meeting:true,host:ip,port,cert,fingerprint};
}
module.exports={encode,decode,privateIP};
