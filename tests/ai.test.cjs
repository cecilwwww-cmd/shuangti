'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {analyze,parseDraft}=require('../server/ai.cjs');
const http=require('node:http');
const {once}=require('node:events');

test('讲评只接受允许的字段。空白归未作答，缺少依据保留未判',()=>{
  const v=parseDraft('```json\n'+JSON.stringify({title:'题',authorId:'ignored',extra:{studentId:'ignored',parts:[
    {status:'未作答',answer:'A',response:'任意',href:'ignored'},{status:'看不清'},null]}})+'\n```');
  assert.deepEqual(v.extra,{parts:[{answer:'A',response:'无',status:'未作答'},{status:'未判'}]});
  assert(!('authorId' in v));
  assert.throws(()=>parseDraft('错误文字'),{code:'ai_format'});
  assert.throws(()=>parseDraft('{}'),{code:'ai_format'});
});
test('分析只提交单条材料，不转发账号和归属，拒绝跨域重定向',async t=>{
  const server=http.createServer(async(req,res)=>{
    let data='';
    for await(const buf of req)data+=buf;
    if(req.url==='/redirect'){res.writeHead(302,{location:'/ok'});res.end();return;}
    assert(!data.includes('PRIVATE'));
    assert.equal(req.headers.authorization,'Bearer unit-test-only');
    const body=JSON.parse(data);
    assert.equal(body.messages.length,2);
    assert.equal(body.messages[1].content[1].image_url.url,'data:image/png;base64,YQ==');
    assert.equal(JSON.parse(body.messages[1].content[0].text).body,'题干');
    res.end(JSON.stringify({choices:[{message:{content:'{"title":"摩擦力","body":"先看运动趋势。"}'}}]}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const keys=['ST_AI_KEY','ST_AI_MODEL','ST_AI_URL'];
  const env=keys.map(k=>process.env[k]);
  t.after(()=>{server.close();keys.forEach((k,i)=>{if(env[i]===undefined)delete process.env[k];else process.env[k]=env[i];});});
  const origin='http://127.0.0.1:'+server.address().port;
  process.env.ST_AI_MODEL='mock';
  process.env.ST_AI_KEY='unit-test-only';
  process.env.ST_AI_URL=origin+'/ok';
  const input={type:'board',body:'题干',extra:{school:'PRIVATE'},id:'PRIVATE',authorId:'PRIVATE',studentId:'PRIVATE'};
  const a=await analyze(input,'data:image/png;base64,YQ==');
  assert.equal(a.title,'摩擦力');
  process.env.ST_AI_URL=origin+'/redirect';
  await assert.rejects(analyze(input),{code:'ai_network'});
  process.env.ST_AI_URL='http://example.org/';
  await assert.rejects(analyze(input),{code:'ai_settings'});
});
