'use strict';
// The existing STC1 invitation pins the institution's OpenSSH Ed25519 public
// key. Only a signed, public certificate is fetched before TLS. No user data,
// login material or invitation is ever sent on this discovery connection.
const net=require('node:net');
const {createHash,createPublicKey,verify,X509Certificate}=require('node:crypto');
const profiles=require('./cloud-profile.cjs');
const namespace='shuangti-sync-tls-v1';
const request='SHUANGTI-TEACHER-CERT 1\n';
const PORT=443;
const failure=reason=>Object.assign(Error('Institution connection unavailable'),{reason});
const check=ok=>{if(!ok)throw failure('mismatch');};

// Only the canonical fixed-size OpenSSH SSHSIG v1 profile produced by the
// installer is accepted. The verification itself is performed by OpenSSL.
// https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.sshsig
function u32(n){const out=Buffer.alloc(4);out.writeUInt32BE(n);return out;}
function field(s){const b=Buffer.from(s);return Buffer.concat([u32(b.length),b]);}
function checkProof(key,cert,signature) {
  const publicBlob=profiles.keyData(key);
  const marker=Buffer.from('SSHSIG');
  const format=Buffer.concat([field(namespace),field(''),field('sha512')]);
  const required=Buffer.concat([marker,u32(1),field(publicBlob),format,
    u32(4+11+4+64),field('ssh-ed25519'),u32(64)]);
  const match=/^-----BEGIN SSH SIGNATURE-----\r?\n([A-Za-z0-9+/=\r\n]+)\r?\n-----END SSH SIGNATURE-----(?:\r?\n)?$/.exec(signature);
  check(match);
  const b64=match[1].replace(/[\r\n]/g,''),sig=Buffer.from(b64,'base64');
  check(b64===sig.toString('base64')&&sig.length===required.length+64&&sig.subarray(0,required.length).equals(required));
  const digest=createHash('sha256').update(cert.raw).digest('hex');
  const signed=Buffer.concat([marker,format,field(createHash('sha512').update(digest,'ascii').digest())]);
  const pk=createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:publicBlob.subarray(-32).toString('base64url')},format:'jwk'});
  check(verify(null,signed,pk,sig.subarray(-64)));
}
async function verifyCertificate(profile,pem,signature) {
  try{
    check(typeof pem==='string'&&pem.length<4096&&typeof signature==='string'&&signature.length<2048);
    check(/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END CERTIFICATE-----(?:\r?\n)?$/.test(pem));
    const cert=new X509Certificate(pem);
    checkProof(profile.key,cert,signature);
    const now=Date.now();
    check(cert.validFromDate.getTime()<=now&&cert.validToDate.getTime()>now);
    check(net.isIPv4(profile.host)&&cert.checkIP(profile.host)===profile.host&&cert.verify(cert.publicKey));
    return cert;
  }catch{throw failure('mismatch');}
}
function lookup(profile,port,{signal}={}){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted||!net.isIPv4(profile.host))return reject(failure('network'));
    const socket=net.createConnection({host:profile.host,port,family:4});
    let done=false,bytes=0;
    const parts=[];
    const finish=(err,cert)=>{
      if(done)return;done=true;
      clearTimeout(timer);signal?.removeEventListener('abort',abort);
      socket.destroy();
      if(err)reject(err);else resolve({host:profile.host,port,cert});
    };
    const abort=()=>finish(failure('network'));
    const timer=setTimeout(abort,8500);
    signal?.addEventListener('abort',abort,{once:true});
    socket.once('connect',()=>socket.write(request,'ascii'));
    socket.once('error',abort);
    socket.once('close',()=>{if(!socket.readableEnded)abort();});
    socket.on('data',chunk=>{
      if((bytes+=chunk.length)>8192)return finish(failure('mismatch'));
      parts.push(chunk);
    });
    socket.once('end',async()=>{
      if(done)return;
      if(!bytes)return abort();
      try{
        const body=JSON.parse(Buffer.concat(parts).toString('utf8'));
        check(body.version===1);
        const cert=await verifyCertificate(profile,body.cert,body.signature);
        finish(null,cert);
      }catch{finish(failure('mismatch'));}
    });
  });
}
function discover(code,options){return lookup(profiles.decode(code),PORT,options);}
module.exports={discover,verifyCertificate,lookup};
