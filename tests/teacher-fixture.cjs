'use strict';
const {X509Certificate,generateKeyPairSync,sign}=require('node:crypto');
// Minimal X.509 test fixture, generated entirely in memory. Fresh key per
// certificate and a five-minute validity window. No files, tools or real CA.
function certificate(last=1) {
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const hex=s=>Buffer.from(s,'hex');
  function der(tag,...parts) {
    const data=Buffer.concat(parts), n=data.length;
    const head=n<128?[tag,n]:n<256?[tag,0x81,n]:[tag,0x82,n>>8,n&255];
    return Buffer.concat([Buffer.from(head),data]);
  }
  const seq=(...items)=>der(0x30,...items);
  const time=offset=>der(23,Buffer.from(new Date(Date.now()+offset).toISOString().replace(/\D/g,'').slice(2,14)+'Z'));
  const algorithm=hex('300506032b6570'); // Ed25519
  const name=seq(der(0x31,seq(hex('0603550403'),der(12,Buffer.from('localhost')))));
  const san=seq(hex('0603551d11'),der(4,seq(der(0x87,Buffer.from([127,0,0,last])))));
  const body=seq(hex('a003020102020101'),algorithm,name,seq(time(-60000),time(240000)),
    name,publicKey.export({type:'spki',format:'der'}),der(0xa3,seq(san)));
  const leaf=new X509Certificate(seq(body,algorithm,der(3,Buffer.of(0),sign(null,body,privateKey))));
  return {leaf,cert:leaf.toString(),key:privateKey.export({type:'pkcs8',format:'pem'})};
}
module.exports={certificate};
