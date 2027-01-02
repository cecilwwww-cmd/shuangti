
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempDisposableSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {start} from '../server/index.cjs';
import {readLegacyFolder,planLegacy,submitLegacy,missingRosterCSV} from '../public/learning/legacy.js';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const imageSha256=createHash('sha256').update(png).digest('hex');
const item=(sourceId,values={})=>({sourceId,type:'qa',title:'浮力和重量',date:'2026-09-07',...values});
const old=(name,...records)=>({name,records});
const pack=(students,other={})=>({format:'shuangti-legacy-v1',students,...other});
function file(relativePath,bytes) {
  const local=new File([bytes],relativePath.split('/').pop());
  Object.defineProperty(local,'webkitRelativePath',{value:relativePath});
  return local;
}
const read=(raw,files=[])=>readLegacyFolder([file('包/manifest.json',JSON.stringify(raw)),...files]);
function state() {
  const student=(id,name,code,props={})=>({id,name,code,termId:'term',classId:'a',assistantId:'me',active:true,epoch:1,...props});
  return {
    me:{id:'me',username:'myself',role:'assistant',active:true},
    term:{id:'term',year:2026,season:'秋',phase:'同步一班',subject:'高中物理',archived:false},
    classes:[{id:'a',termId:'term',name:'高一甲班'},{id:'b',termId:'term',name:'高二乙班'}],
    students:[
      student('s1','小舟','001',{aliases:['舟舟']}),
      student('s2','一羽','002',{nameAmbiguous:true}),
      student('s3','晚晴','003',{classId:'b'}),
      student('s4','清栩','004',{assistantId:'other'}),
      student('s5','新月','005',{active:false}),
      student('s6','小禾1234','006'),
      student('s7','清雨','007',{aliases:['星光'],ambiguousNames:['星光']}),
      student('s8','北辰','008',{termId:'elsewhere'})
    ],
    records:[],assignment:{students:[student('s9','安宁','009')]}
  };
}
const ui=(s,api)=>({state:s,me:s.me,termId:s.term.id,writable:true,signal:new AbortController().signal,api});
const yes={confirmed:true};

test('旧档案只认同一文件夹里的清单和原图，校验失败不丢图写纯文字',async()=>{
  const photo={image:'images/1.png',type:'board',imageSha256};
  const data=pack([old('小舟',item('a',photo),item('b',{...photo,image:'../1.png'}),
    item('c',{...photo,image:'https://example.org/x.png'}),item('d',{...photo,imageSha256:'a'.repeat(64)}),
    item('e',{...photo,image:'images/2.png'}),item('f',{...photo,image:'images/3.png'}))]);
  const bundle=await read(data,[file('包/images/1.png',png),file('包/images/2.png','bad')]);
  const {items}=planLegacy(bundle,state());
  assert.deepEqual(items.map(i=>i.status),['ready','blocked','blocked','blocked','blocked','blocked']);
  assert.equal(items[0].file.type,'image/png');
  assert.equal(items[0].values.extra.legacySourceId,'a');
  assert.ok(!('image' in items[0].values));
  await assert.rejects(read(data,[file('另一包/images/1.png',png)]),/只选一个/);
  await assert.rejects(readLegacyFolder([file('包/子目录/manifest.json','{}')]),/找不到/);
  await assert.rejects(readLegacyFolder([file('包/manifest.json','{')]),/清单无法读取/);
  await assert.rejects(read({format:'another',students:[old('小舟')]}),/版本不支持/);
  await assert.rejects(read(pack([old('小舟',item('a'),item('a'))])),/重复/);
});

test('旧档案拒绝无效日期、危险详情、超长输入和三关格式错误',async()=>{
  const records=[{date:'2026-02-30'},{type:'other'},{stage:'三关',type:'assessment',extra:{gates:['合格']}},
    {body:'字'.repeat(12001)},{extra:{pad:'字'.repeat(22000)}},{extra:{constructor:{}}},
    {sourceId:'../无效目录/文件'},{type:'assessment',stage:'三关',date:'2026-09-08',extra:{gates:Array(7).fill('')}}];
  const bundle=await read(pack([old('小舟',...records.map((r,i)=>item('x'+i,r)))]));
  assert.ok(planLegacy(bundle,state()).items.every(i=>i.status==='blocked'));
});

test('旧档案限定本人、在读、本期、当前班级，组长的全校分工不参与匹配',async()=>{
  const names=['舟舟','一羽','晚晴','清栩','新月','小禾','星光','北辰','安宁','小','清雨'];
  const bundle=await read(pack(names.map((name,i)=>old(name,item('k'+i)))));
  const s=state();s.me.role='leader';
  const plan=planLegacy(bundle,s,{classId:'a'});
  assert.deepEqual(plan.items.filter(x=>x.status==='ready').map(x=>x.student.id),['s1','s7']);
  assert.match(plan.groups[1].reason,/同名/);
  assert.match(plan.groups[2].reason,/筛选/);
  assert.match(plan.groups[5].reason,/尾号/);
  assert.match(plan.groups[6].reason,/同名/);
  assert.equal(plan.groups[9].candidates.length,0);
  const manual=planLegacy(bundle,s,{choices:new Map([[0,''],[1,'s2'],[3,'s4'],[5,'s6']])});
  assert.deepEqual(manual.items.filter(x=>x.status==='ready').map(x=>x.student.id),['s2','s3','s6','s7']);
  const alias=await read(pack([old('小舟',item('abc')),old('舟舟',item('def'))]));
  assert.ok(planLegacy(alias,s).groups.every(g=>!g.student));
  const same=await read(pack([old('一羽',item('abc')),old('一羽',item('def'))]));
  assert.ok(planLegacy(same,s).groups.every(g=>!g.student));
  for(const student of [{code:'001',name:'一羽'},{name:'晚晴',className:'高一甲班'},{name:'晚晴',grade:'高一'}]) {
    const wrong=await read(pack([{...student,records:[item('x')]}]));
    assert.equal(planLegacy(wrong,s,{choices:new Map([[0,'s1']])}).items[0].status,'skipped');
  }
});

test('未匹配建档表只有名单，不含旧资料，并防止公式被执行',async()=>{
  const bundle=await read(pack([old('=1+2',item('sensitive',{body:'只留在本地'})),old('小舟'),old('一羽')]));
  const csv=missingRosterCSV(planLegacy(bundle,state()));
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv,/"学生姓名","学号","年级","班级","联席老师","主讲老师"/);
  assert.match(csv,/"'=1\+2","","","","myself",""/);
  assert.doesNotMatch(csv,/只留在本地|sensitive|小舟|一羽/);
});

test('预览必须核对账号和开放课程，缺期次可手动确认，主讲和主控无写入口',async()=>{
  const manifest=pack([old('小舟',item('x'))],{ownerUsername:'MYSELF',term:{year:2026,season:'秋',subject:'高中物理'}});
  const bundle=await read(manifest),s=state(),plan=planLegacy(bundle,s);
  for(const bad of [{ownerUsername:'someone'},{term:{...manifest.term,phase:'另一期'}},
    {term:{year:2027,season:'秋'}},{term:{year:2026,season:'秋',subject:'化学'}}]) {
    assert.throws(()=>planLegacy({...bundle,...bad},s),/课程|账号/);
  }
  assert.throws(()=>planLegacy(bundle,{...s,term:{...s.term,archived:true}}),/开放/);
  let calls=0;
  for(const role of ['lead','admin']) {
    const other={...s,me:{...s.me,role}};
    assert.throws(()=>planLegacy(bundle,other),/联席老师/);
    await assert.rejects(submitLegacy(ui(other,()=>calls++),plan,yes),/权限/);
  }
  await assert.rejects(submitLegacy(ui(s,()=>calls++),plan),/确认/);
  assert.equal(calls,0);
  for(const altered of [x=>x.students[0].epoch++,x=>x.students[0].nameAmbiguous=true,x=>x.me.id='another',
    x=>x.term.id='other',x=>x.term.archived=true,x=>x.students[0].assistantId='another']) {
    const fresh=state();altered(fresh);
    const requests=[];
    await assert.rejects(submitLegacy(ui(s,path=>{requests.push(path);return fresh;}),plan,yes));
    assert.deepEqual(requests,['/api/state?termId=term']);
  }
});

test('同周三关和已在其他学生档案中的来源编号不覆盖，不在重查时自动扩充名单',async()=>{
  const s=state(),gates={type:'assessment',stage:'三关',extra:{gates:['合格','不合格','','','','','']}};
  const bundle=await read(pack([old('小舟',item('w',gates),item('m')),old('一羽',item('u'))]));
  const plan=planLegacy(bundle,s),fresh=state();
  fresh.students[1].nameAmbiguous=false;
  fresh.records.push({...item('existing',gates),termId:'term',studentId:'s1'},
    {termId:'term',studentId:'s2',extra:{legacySourceId:'m'}});
  const calls=[];
  await submitLegacy(ui(s,path=>{calls.push(path);return fresh;}),plan,yes);
  assert.deepEqual(plan.items.map(x=>x.status),['blocked','blocked','skipped']);
  assert.deepEqual(calls,['/api/state?termId=term']);
  const twice=await read(pack([old('小舟',item('w1',gates),item('w2',gates))]));
  assert.ok(planLegacy(twice,s).items.every(i=>i.status==='blocked'));
});

test('真实本机演示库在写入成功但响应丢失后重新选包，跳过旧记录并补齐剩余资料',async t=>{
  const parent=realpathSync(tmpdir()),temp=mkdtempDisposableSync(path.join(parent,'shuangti-legacy-'));
  const server=await start({host:'127.0.0.1',port:0,publicURL:'',demo:true,dataDir:temp.path});
  t.after(async()=>{
    await server.close();
    assert.equal(path.dirname(realpathSync(temp.path)),parent);
    assert.match(path.basename(temp.path),/^shuangti-legacy-[\w-]+$/);
    temp.remove();
  });
  const config=await (await fetch(server.url+'/api/config')).json();
  const account=config.accounts.find(x=>x.username==='lu');
  const headers={'X-Role':account.role,'Content-Type':'application/json'};
  async function request(route,body,method=body?'POST':'GET',extra={}) {
    const res=await fetch(server.url+route,{method,headers:{...headers,...extra},body:JSON.stringify(body)});
    if(res.headers.has('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0];
    const result=await res.json();
    assert.equal(res.status,200,route+' '+(result.error || ''));
    return result;
  }
  await request('/api/login',account);
  const statePath='/api/state?termId=autumn',original=await request(statePath);
  const data=pack([old('小禾',item('step1',{studentId:'A103',authorId:'gu',termId:'spring',epoch:404}),
    item('step2',{type:'note',stage:'出勤',body:'虚构课程已出勤'})),old('予安',item('outside'))]);
  const first=planLegacy(await read(data),original),posted=[];
  let lost=true;
  const teacher=ui(original,async(...args)=>{
    const result=await request(...args);
    if(args[0]==='/api/records') {
      posted.push(args);
      if(lost){lost=false;throw new Error('测试断线');}
    }
    return result;
  });
  assert.match(await submitLegacy(teacher,first,yes),/测试断线/);
  assert.deepEqual(first.items.map(i=>i.status),['failed','ready','skipped']);
  const retry=planLegacy(await read(data),await request(statePath));
  await submitLegacy(teacher,retry,yes);
  assert.deepEqual(retry.items.map(i=>i.status),['duplicate','saved','skipped']);
  await submitLegacy(teacher,planLegacy(await read(data),original),yes);
  assert.equal(posted.length,2);
  for(const [,body,method,extra] of posted) {
    assert.equal(method,'POST');
    assert.match(extra['Idempotency-Key'],/^legacy\.[a-f0-9]{64}$/);
    assert.equal(body.studentId,'A101');assert.equal(body.termId,'autumn');
    assert.ok(!('authorId' in body));
  }
  const updated=await request(statePath),rows=updated.records.filter(x=>x.extra.legacySourceId);
  assert.equal(rows.length,2);
  assert.ok(rows.every(x=>x.studentId==='A101' && x.authorId==='lu'));
  assert.equal(updated.records.length,original.records.length+2);
});
