'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const https=require('node:https');
const {once}=require('node:events');
const {certificate}=require('./teacher-fixture.cjs');
const {verifyCertificate,lookup}=require('../server/teacher-trust.cjs');
const {createService}=require('../deploy/teacher/service.cjs');
const host='127.0.0.1',alpn='shuangti-teacher/1';
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
const field=x=>{const b=Buffer.from(x);return Buffer.concat([u32(b.length),b]);};

// Generate ephemeral fixtures for the same OpenSSH v1 wire format as the
// offline installer. Neither host keys nor certificate files are distributed.
function proof({leaf},scope='shuangti-sync-tls-v1'){
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const key=Buffer.concat([field('ssh-ed25519'),field(Buffer.from(publicKey.export({format:'jwk'}).x,'base64url'))]);
  const digest=crypto.createHash('sha256').update(leaf.raw).digest('hex');
  const message=crypto.createHash('sha512').update(digest).digest();
  const meta=[field(scope),field(''),field('sha512')];
  const marker=Buffer.from('SSHSIG');
  const bytes=crypto.sign(null,Buffer.concat([marker,...meta,field(message)]),privateKey);
  const signed=Buffer.concat([marker,u32(1),field(key),...meta,field(Buffer.concat([field('ssh-ed25519'),field(bytes)]))]);
  const signature=['-----BEGIN SSH SIGNATURE-----',...signed.toString('base64').match(/.{1,70}/g),'-----END SSH SIGNATURE-----',''].join('\n');
  return {profile:{host,key:key.toString('base64')},signature};
}
test('teacher certificate requires the correct invitation host, signing key, application scope and exact leaf',async()=>{
  const pair=certificate(),{profile,signature}=proof(pair);
  const parsed=await verifyCertificate(profile,pair.cert,signature);
  assert.ok(parsed.raw.equals(pair.leaf.raw));
  for(const [p,cert,sig] of [
    [proof(pair).profile,pair.cert,signature],[{...profile,host:'127.0.0.2'},pair.cert,signature],
    [profile,certificate().cert,signature],[profile,pair.cert+pair.cert,signature],
    [profile,pair.cert,signature.slice(2)],[profile,pair.cert,signature.replace('U1NI','W1NI')]
  ])await assert.rejects(verifyCertificate(p,cert,sig),{reason:'mismatch'});
  const other=proof(pair,'elsewhere');
  await assert.rejects(verifyCertificate(other.profile,pair.cert,other.signature),{reason:'mismatch'});
});
test('only a public proof is requested before authenticated TLS, and plain HTTPS never reaches teacher routes',async t=>{
  const pair=certificate(),{profile,signature}=proof(pair);
  let hits=0;
  const server=createService({...pair,signature,gateway(req,res){
    hits++;res.writeHead(200,{'connection':'close'});res.end('ok');
  }});
  server.listen(0,host);
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const {port}=server.address();
  const info=await lookup(profile,port);
  assert.equal(info.cert.fingerprint256,pair.leaf.fingerprint256);
  await assert.rejects(lookup(proof(pair).profile,port),{reason:'mismatch'});
  await assert.rejects(lookup(profile,port,{signal:AbortSignal.abort()}),{reason:'network'});
  assert.equal(hits,0);
  async function get(protocol,method='GET'){
    return new Promise((resolve,reject)=>{
      const req=https.request({host,port,method,path:method==='GET'?'/api/config':'/api/login',agent:false,ca:info.cert.toString(),
        rejectUnauthorized:true,minVersion:'TLSv1.3',ALPNProtocols:protocol?[protocol]:undefined},res=>{
        res.resume();res.once('end',()=>resolve(res.statusCode));
      });
      req.setTimeout(3500,()=>req.destroy(Error('request timed out')));
      req.once('error',reject);req.end();
    });
  }
  await assert.rejects(get(null));
  assert.equal(hits,0);
  assert.equal(await get(alpn),200);
  assert.equal(await get(alpn,'POST'),200);
  assert.equal(hits,2);
});
