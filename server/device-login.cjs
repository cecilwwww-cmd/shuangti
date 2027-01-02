'use strict';
// Desktop host only. One opt-in login per teacher vault. Never use plugin data,
// the webview, a shell helper or an on-disk fallback for either half of it.
const crypto=require('node:crypto');
const path=require('node:path');
const {decode}=require('./cloud-profile.cjs');

const DOMAIN='shuangti-sync:teacher:login:v1';
const MAX_AGE=30*24*60*60*1000;
const CIPHER='aes-256-gcm', TAG_BYTES=16, IV_BYTES=12;
const roles=new Set(['assistant','lead','leader']);
const fields=new Set(['userId','username','password','role','termId']);
const id=value=>typeof value==='string'&&/^[\w-]{1,60}$/.test(value);
const failure=code=>Object.assign(new Error(code),{code});
const unavailable=()=>failure('ST_LOGIN_STORAGE');

function institution(code){
  try{return decode(code).code===code;}catch{return false;}
}
function account(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!fields.has(k))||
    !['userId','username','password','role'].every(k=>Object.hasOwn(value,k)))return null;
  const {userId,username,password,role,termId}=value;
  if(!id(userId)||!roles.has(role)||typeof username!=='string'||username==='admin'||
    !/^[a-z0-9_.@-]{2,48}$/.test(username)||typeof password!=='string'||
    password.length<10||password.length>128||!password.trim()||termId!=null&&termId!==''&&!id(termId))return null;
  return {userId,username,password,role,...(termId?{termId}:{})};
}
function from64(text){
  if(typeof text!=='string'||!text.length||text.length>4096)throw unavailable();
  const bytes=Buffer.from(text,'base64url');
  if(bytes.toString('base64url')!==text){bytes.fill(0);throw unavailable();}
  return bytes;
}
function seal(record,key,aad){
  const iv=crypto.randomBytes(IV_BYTES);
  const cipher=crypto.createCipheriv(CIPHER,key,iv,{authTagLength:TAG_BYTES});
  cipher.setAAD(aad);
  const plain=Buffer.from(JSON.stringify({since:Date.now(),record}));
  try{
    const body=Buffer.concat([cipher.update(plain),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64url');
  }finally{plain.fill(0);}
}
function open(blob,key,aad){
  const bytes=from64(blob);
  if(bytes.length<=IV_BYTES+TAG_BYTES||key.length!==32)throw unavailable();
  const decipher=crypto.createDecipheriv(CIPHER,key,bytes.subarray(0,IV_BYTES),{authTagLength:TAG_BYTES});
  decipher.setAAD(aad);
  decipher.setAuthTag(bytes.subarray(IV_BYTES,IV_BYTES+TAG_BYTES));
  const plain=decipher.update(bytes.subarray(IV_BYTES+TAG_BYTES));
  try{
    // Do not parse or use plaintext until GCM authentication succeeds.
    decipher.final();
    const {since,record}=JSON.parse(plain.toString('utf8'));
    const age=Date.now()-since;
    return Number.isSafeInteger(since)&&age>=0&&age<MAX_AGE?account(record):null;
  }finally{plain.fill(0);}
}

function createLoginStore({app,requireApiVersion,platform=process.platform,vaultRoot,edition='teacher'}={}){
  let secrets,scope,ready=false,blocked=false;
  try{
    const paths=platform==='win32'?path.win32:path.posix;
    // SecretStorage first appeared in 1.11.4. OS-backed encryption at rest
    // starts in desktop 1.11.5. Other plugins in this vault can access it.
    if(edition==='teacher'&&['win32','darwin'].includes(platform)&&
       typeof vaultRoot==='string'&&paths.isAbsolute(vaultRoot)&&!vaultRoot.includes('\0')){
      const root=paths.resolve(vaultRoot);
      scope=crypto.createHash('sha256').update(JSON.stringify([DOMAIN,platform,root])).digest('hex');
    }
    if(scope&&requireApiVersion?.('1.11.5')===true&&typeof app?.loadLocalStorage==='function'&&
       typeof app?.saveLocalStorage==='function'&&crypto.getCiphers().includes(CIPHER)){
      secrets=app.secretStorage;
      ready=typeof secrets?.getSecret==='function'&&typeof secrets?.setSecret==='function';
    }
  }catch{/* Unsupported hosts must still allow ordinary interactive sign-in. */}
  const localId=DOMAIN+':'+scope;
  const secretId='shuangti-login-v1-'+scope?.slice(0,40);
  const aad=code=>Buffer.from(JSON.stringify([DOMAIN,scope,code]));
  const available=()=>ready&&!blocked;

  function clear(){
    if(!scope)throw unavailable();
    // Try both independently. Removing either the device key or ciphertext
    // disables the old login even if the second store is temporarily locked.
    let failed=false;
    try{
      app.saveLocalStorage(localId,null);
      if(app.loadLocalStorage(localId)!=null)failed=true;
    }catch{failed=true;}
    // Even on a downgraded host, discard the ciphertext before reporting
    // that erasure of the key could not be verified.
    if(!ready)throw unavailable();
    try{
      if(secrets.getSecret(secretId)){
        if(typeof secrets.deleteSecret==='function')secrets.deleteSecret(secretId);
        else secrets.setSecret(secretId,'');
      }
      if(secrets.getSecret(secretId))failed=true;
    }catch{failed=true;}
    if(failed){blocked=true;throw unavailable();}
  }

  function save(code,value,consent=false){
    if(consent!==true)throw failure('ST_LOGIN_CONSENT');
    if(!available())throw unavailable();
    let record;
    try{record=account(value);}catch{}
    if(!institution(code)||!record)throw failure('ST_LOGIN_INVALID');
    let key;
    try{
      // Rotate on every explicit grant. A restored copy of the previous
      // ciphertext must not reactivate the previous teacher's authorization.
      key=crypto.randomBytes(32);
      const blob=seal(record,key,aad(code)),encoded=key.toString('base64url');
      secrets.setSecret(secretId,encoded);
      if(secrets.getSecret(secretId)!==encoded)throw unavailable();
      app.saveLocalStorage(localId,blob);
      if(app.loadLocalStorage(localId)!==blob)throw unavailable();
    }catch{
      blocked=true;
      try{clear();}catch{}
      throw unavailable();
    }finally{key?.fill(0);}
  }

  function read(code){
    if(!available()||!institution(code))return null;
    let blob,encoded,key;
    try{
      blob=app.loadLocalStorage(localId);
      if(blob==null)return null;
      encoded=secrets.getSecret(secretId);
    }catch{blocked=true;return null;}
    try{
      key=from64(encoded);
      const record=open(blob,key,aad(code));
      if(record)return record;
    }catch{/* Wrong institution, unreadable key or untrusted ciphertext. */}
    finally{key?.fill(0);}
    try{clear();}catch{}
    return null;
  }
  return Object.freeze({
    get available(){return available();},
    get hasSaved(){
      if(!scope)return false;
      try{return app.loadLocalStorage(localId)!=null;}catch{return ready;}
    },
    read,save,clear
  });
}

module.exports={createLoginStore};
