'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const {encode}=require('../server/cloud-profile.cjs');
const {createLoginStore}=require('../server/device-login.cjs');

// No real Obsidian instance, filesystem, keychain, network or credentials.
function school(){
  const header=Buffer.from('0000000b7373682d6564323535313900000020','hex');
  return encode('203.0.113.17',Buffer.concat([header,randomBytes(32)]).toString('base64'));
}
function teacher(role='leader'){
  const password=['',randomUUID(),''].join(' ');
  return {userId:randomUUID(),username:'teacher.'+randomUUID(),password,role,termId:randomUUID()};
}
function fixture(platform='darwin'){
  const secure=new Map(),local=new Map(),calls=[];
  const secrets={
    getSecret(id){calls.push('get');return secure.get(id)??null;},
    setSecret(id,value){calls.push('set');assert.match(id,/^[a-z0-9-]{1,64}$/);secure.set(id,value);},
    listSecrets(){assert.fail('never enumerate secrets');}
  };
  const app={
    secretStorage:secrets,
    loadLocalStorage(k){calls.push('load');return structuredClone(local.get(k)??null);},
    saveLocalStorage(k,v){calls.push('store');if(v===null)local.delete(k);else local.set(k,structuredClone(v));},
    saveData(){assert.fail('no plugin settings');}
  };
  const vaultRoot=(platform==='win32'?'Z:'+'\\isolated\\':'/isolated/')+randomUUID();
  const options={app,vaultRoot,platform,requireApiVersion:v=>v==='1.11.5'};
  const create=(changes={})=>createLoginStore({...options,...changes});
  return {store:create(),app,local,secure,secrets,calls,create,options};
}
const first=map=>map.entries().next().value;
const same=(actual,expected)=>assert.ok(JSON.stringify(actual)===JSON.stringify(expected));
const none=f=>{assert.equal(f.local.size,0);assert.ok([...f.secure.values()].every(value=>!value));};

test('默认不记住，不枚举或读取其他插件的密钥；只有明确同意才可保存',()=>{
  const f=fixture(),code=school(),record=teacher();
  assert.equal(f.store.available,true);
  assert.deepEqual(f.calls,[]);
  assert.equal(f.store.read(code),null);
  for(const consent of [undefined,false,1,'true',{}]){
    assert.throws(()=>f.store.save(code,record,consent),{code:'ST_LOGIN_CONSENT'});
  }
  assert.deepEqual(f.calls,['load']);
  none(f);
});

test('未获得桌面 1.11.5 加密保障、主控台或缺接口均关闭，普通 Node 无宿主不降级',()=>{
  assert.equal(createLoginStore().available,false);
  const f=fixture(),code=school(),record=teacher();
  for(const override of [{requireApiVersion:undefined},{requireApiVersion:()=>false},
    {requireApiVersion:()=>{throw Error();}},{platform:'linux'},{edition:'control'},{vaultRoot:'relative'},
    {app:{...f.app,secretStorage:null}},{app:{...f.app,saveLocalStorage:undefined}},
    {app:{...f.app,secretStorage:{getSecret(){}}}}]){
    const store=f.create(override);
    assert.equal(store.available,false);
    assert.equal(store.read(code),null);
    assert.throws(()=>store.save(code,record,true),{code:'ST_LOGIN_STORAGE'});
  }
  assert.deepEqual(f.calls,[]);
});

for(const platform of ['win32','darwin'])test(platform+' 登录经独立密钥和密文保存，重启可读，重新授权换钥',()=>{
  const f=fixture(platform),code=school(),record=teacher();
  f.store.save(code,record,true);
  assert.equal(f.secure.size,1);assert.equal(f.local.size,1);
  const [alias,key]=first(f.secure),[slot,blob]=first(f.local);
  assert.equal(Buffer.from(key,'base64url').length,32);
  for(const sensitive of [record.userId,record.username,record.password,record.termId,code,f.options.vaultRoot]){
    assert.ok(!JSON.stringify([alias,key,slot,blob,f.store]).includes(sensitive));
  }
  assert.ok(!JSON.stringify([...f.local]).includes(key));
  same(f.create().read(code),record);
  const next=teacher('assistant');
  delete next.termId;
  f.store.save(code,next,true);
  assert.equal(f.secure.size,1);assert.equal(f.local.size,1);
  assert.ok(first(f.secure)[1]!==key&&first(f.local)[1]!==blob);
  same(f.create().read(code),next);
  f.local.set(slot,blob);
  assert.equal(f.create().read(code),null);
  none(f);
});

test('有效但不同的机构不能解出登录记录，也不能自动切回原机构',()=>{
  const f=fixture(),a=school(),b=school();
  f.store.save(a,teacher(),true);
  assert.equal(f.store.read(b),null);
  assert.equal(f.create().read(a),null);
  none(f);
});

test('工作库隔离，复制普通存储到另一台设备也不能恢复登录',()=>{
  const f=fixture(),code=school(),a=teacher('lead'),b=teacher('assistant');
  f.store.save(code,a,true);
  const other=f.create({vaultRoot:'/isolated/'+randomUUID()});
  assert.equal(other.read(code),null);
  other.save(code,b,true);
  same(f.store.read(code),a);same(other.read(code),b);
  other.clear();
  same(f.store.read(code),a);
  const copied=fixture();
  for(const [k,v] of f.local)copied.local.set(k,v);
  assert.equal(copied.create({vaultRoot:f.options.vaultRoot}).read(code),null);
  same(f.store.read(code),a);
});

test('不允许同网演示、联调、非法账号、管理员和包含多余凭据的记录',()=>{
  const f=fixture(),code=school(),record=teacher();
  for(const target of [null,'','https://school.example.org','http://127.0.0.1:4317','STL1-'+randomUUID(),code+'x']){
    assert.throws(()=>f.store.save(target,record,true),{code:'ST_LOGIN_INVALID'});
    assert.equal(f.store.read(target),null);
  }
  for(const patch of [{role:'admin'},{role:'other'},{userId:''},{username:'admin'},{username:'invalid name'},
    {password:''},{password:randomUUID().repeat(5)},{termId:'../invalid'},{invitation:randomUUID()}]){
    assert.throws(()=>f.store.save(code,{...record,...patch},true),{code:'ST_LOGIN_INVALID'});
  }
  assert.deepEqual(f.calls,[]);
});

test('从手动授权开始计算 30 天，读取不延长有效期，异常回拨时停止登录',t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const f=fixture(),code=school(),record=teacher();
  f.store.save(code,record,true);
  now+=30*86400000-1;
  same(f.store.read(code),record);
  now++;
  assert.equal(f.create().read(code),null);
  none(f);
  f.store.save(code,record,true);
  now-=1000;
  assert.equal(f.store.read(code),null);
  none(f);
});

test('损坏、被替换或缺失的数据不能用于登录',()=>{
  for(const damage of ['body','malformed','key','missing']){
    const f=fixture(),code=school();
    f.store.save(code,teacher(),true);
    const [slot,blob]=first(f.local),[name]=first(f.secure);
    if(damage==='body'){
      const bytes=Buffer.from(blob,'base64url');
      bytes[bytes.length-1]^=1;f.local.set(slot,bytes.toString('base64url'));
    }
    if(damage==='malformed')f.local.set(slot,{unexpected:true});
    if(damage==='key')f.secure.set(name,randomBytes(32).toString('base64url'));
    if(damage==='missing')f.secure.clear();
    assert.equal(f.create().read(code),null);
    none(f);
  }
});

test('手动忘记可重复，支持原生删除和写空回读两种实现，保留无关条目',()=>{
  for(const native of [true,false]){
    const f=fixture(),code=school();
    if(native)f.secrets.deleteSecret=id=>f.secure.delete(id);
    f.secure.set('other-plugin',randomUUID());f.local.set('unrelated',randomUUID());
    f.store.save(code,teacher(),true);
    f.store.clear();f.store.clear();
    assert.equal(f.create().read(code),null);
    assert.equal(f.secure.size,native?1:2);
    assert.deepEqual([...f.local.keys()],['unrelated']);
    assert.ok(f.secure.get('other-plugin'));
    assert.equal([...f.secure.values()].filter(Boolean).length,1);
  }
});

test('系统拒绝、静默丢写均停止保存并隐藏宿主异常',()=>{
  for(const field of ['set','local','silentKey','silentBlob']){
    const f=fixture(),code=school(),record=teacher();
    const refused=()=>{throw new Error(record.password);};
    if(field==='set')f.secrets.setSecret=refused;
    if(field==='local')f.app.saveLocalStorage=refused;
    if(field==='silentKey')f.secrets.setSecret=()=>{};
    if(field==='silentBlob')f.app.saveLocalStorage=()=>{};
    assert.throws(()=>f.store.save(code,record,true),e=>e.code==='ST_LOGIN_STORAGE'&&
      e.message===e.code&&!e.cause&&!e.stack.includes(record.password));
    assert.equal(f.store.available,false);
    assert.equal(f.create().read(code),null);
    none(f);
  }
});

test('降级或钥匙串不可用时手动忘记也移除密文，未确认删除密钥时提示宿主',()=>{
  const f=fixture(),code=school();
  f.store.save(code,teacher(),true);
  const old=f.create({requireApiVersion:()=>false});
  f.calls.length=0;
  assert.throws(()=>old.clear(),{code:'ST_LOGIN_STORAGE'});
  assert.deepEqual(f.calls,['store','load']);
  assert.equal(f.local.size,0);
  assert.equal(f.create().read(code),null);
  f.store.clear();
  none(f);
});

test('系统暂不可用时不泄漏错误，清理一侧失败仍清另一侧并提示宿主',()=>{
  for(const field of ['key','local']){
    const f=fixture(),code=school(),record=teacher();
    f.store.save(code,record,true);
    const refused=()=>{throw new Error(record.password);};
    if(field==='key')f.secrets.getSecret=refused;
    else f.app.saveLocalStorage=refused;
    assert.throws(()=>f.store.clear(),e=>e.code==='ST_LOGIN_STORAGE'&&!e.stack.includes(record.password));
    assert.equal(f.store.available,false);
    if(field==='key')assert.equal(f.local.size,0);
    else assert.ok(!first(f.secure)[1]);
    assert.equal(f.create().read(code),null);
  }
  const f=fixture(),code=school();
  f.store.save(code,teacher(),true);
  f.secrets.getSecret=()=>{throw Error('locked');};
  assert.equal(f.store.read(code),null);
  assert.equal(f.store.available,false);
});
