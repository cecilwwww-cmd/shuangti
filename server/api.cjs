'use strict';

const { roles, ensure, exists, permit, unchanged, hash, ApiError } = require('./fields.cjs');
const { auth } = require('./auth.cjs');
const { listBackups, snapshot } = require('./db.cjs');
const { currentTerm, findStudent, edits, state, readFile } = require('./scope.cjs');
const admin = require('./admin.cjs');
const records = require('./records.cjs');
const work = require('./work.cjs');

function json(res, object, status = 200) {
  if (res.destroyed) return;
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8' });
  res.end(JSON.stringify(object));
}

async function payload(req, limit, batchLimit) {
  const len = Number(req.headers['content-length'] || 0);
  ensure(len <= limit, '文件太大，请缩小单张图片后重试', 'too_large', 413);
  const chunks = [];
  let bytes = 0;
  for await (const part of req) {
    bytes += part.length;
    ensure(bytes <= limit, '请求过大', 'too_large', 413);
    chunks.push(part);
  }
  if (!bytes) return {};
  ensure(/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''),
    '请使用 JSON 提交', 'content_type', 415);
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
  ensure(value && typeof value === 'object' && !Array.isArray(value), '请提交有效的 JSON 对象');
  if (batchLimit && Array.isArray(value.records)) {
    ensure(bytes <= batchLimit,'批量交接每次最多 5 MiB，请减少条数或改用单条交接','too_large',413);
  }
  return value;
}

function subscriptions(db, lookup) {
  const clients = new Set();
  function send(client, heartbeat = false) {
    const { res, digest } = client;
    if (res.destroyed || res.writableEnded || !lookup(digest) || res.writableLength > 65536) {
      res.end();
      clients.delete(client);
      return;
    }
    const version = db.revision(client.userId);
    if (client.version !== version) {
      client.version = version;
      res.write('data: ' + JSON.stringify({ version }) + '\n\n');
    } else if (heartbeat) res.write('data: ' + JSON.stringify({ version }) + '\n\n');
  }

  function publish(heartbeat = false) {
    for (const client of clients) send(client,heartbeat);
  }
  const timer = setInterval(() => publish(true),20000);
  timer.unref();
  return {
    publish,
    connect(res, digest, userId) {
      res.writeHead(200, {
        'Content-Type':'text/event-stream; charset=utf-8', 'X-Accel-Buffering':'no',
        'Cache-Control':'private, no-store, no-transform', 'Connection':'keep-alive'
      });
      const client = {res,digest,userId};
      clients.add(client);
      res.once('close',() => clients.delete(client));
      res.write('retry: 3000\n');
      send(client);
    },
    close() {
      clearInterval(timer);
      for (const {res} of clients) res.end();
      clients.clear();
    }
  };
}

function writeResource(ctx, user, request, data) {
  const { db, demoNames } = ctx;
  const { method, path, query, idem } = request;
  if (method === 'POST' && path === '/api/class-duties') {
    permit(user.role === 'admin');
    const term = currentTerm(db,data.termId,true);
    return admin.classDuties(db,user,term.id,data);
  }
  const handoff = method === 'POST' && path === '/api/records/handoff';
  if (handoff) permit(user.role === 'admin');
  const matched = handoff ? [path,'handoff'] : /^\/api\/(users|terms|classes|students|records|todos|tasks|messages|links)(?:\/([a-zA-Z0-9_-]{1,60}))?$/.exec(path);
  if (method === 'POST' && path === '/api/students/transfer') {
    const term = currentTerm(db,data.termId,true);
    return admin.transfer(db,user,term.id,data);
  }
  if (method === 'POST' && path === '/api/students/batch') {
    const term = currentTerm(db,data.termId,true);
    return admin.batch(db,user,term.id,data);
  }
  const invite = /^\/api\/users\/([a-zA-Z0-9_-]{1,60})\/invite$/.exec(path);
  if (method === 'POST' && invite) return admin.account(db,user,invite[1],data,true,demoNames);

  exists(matched);
  const [,name,key] = matched;
  const remove = name === 'todos' && method === 'DELETE';
  ensure(key ? (method === 'PATCH' || remove) : method === 'POST', '请求方式不支持', 'method', 405);
  if (name === 'users') return admin.account(db,user,key,data,false,demoNames);
  if (name === 'terms') return admin.period(db,user,key,data);
  const term = currentTerm(db,handoff ? data.termId : data.termId || query.get('termId'),true);
  const run = () => {
    switch (name) {
      case 'classes': return admin.classroom(db,user,term.id,key,data);
      case 'students': return admin.student(db,user,term.id,key,data);
      case 'records': return records.save(db,user,term.id,key,data);
      case 'handoff': return records.handoff(db,user,term,data);
      case 'todos': return work.todo(db,user,term.id,key,data,remove);
      case 'tasks': return work.task(db,user,term.id,key,data);
      case 'messages': return work.message(db,user,term.id,key,data);
      case 'links': return work.link(db,user,term.id,key,data);
    }
  };

  // A network retry can arrive after the first transaction committed. Never cache
  // passwords, invite codes, images or HTTP credentials in the replay table.
  if (method !== 'POST' || !idem) return run();
  ensure(/^[A-Za-z0-9.:_-]{8,100}$/.test(idem), '请求标识无效');
  const fingerprint = hash(JSON.stringify([path,term.id,data]));
  db.run('DELETE FROM requests WHERE expires<=?',Date.now());
  const prev = db.get('SELECT * FROM requests WHERE userId=? AND key=?',user.id,idem);
  if (prev) {
    unchanged(prev.fingerprint === fingerprint, '同一请求标识不能复用于不同内容');
    // Revalidate every identity and epoch on a handoff retry. Permanent
    // source IDs protect against duplicates even after this cache expires.
    if (handoff) return { ...run(),replayed:true };
    const cached = JSON.parse(prev.result);
    if (cached.record || cached.task?.studentId) {
      const student = findStudent(db,user,(cached.record || cached.task).studentId,term.id);
      if (cached.record) {
        edits(student,data.epoch);
        return { record:records.history(db,user,cached.record.id).record,duplicate:true };
      }
    }
    return { ...cached,replayed:true };
  }
  const result = run();
  db.run('INSERT INTO requests VALUES(?,?,?,?,?)',user.id,idem,fingerprint,
    handoff ? '{}' : JSON.stringify(result),Date.now()+86400000);
  return result;
}

function api({db,secure,accounts,ai}) {
  const credentials = auth(db,secure);
  const events = subscriptions(db,credentials.lookup);
  if (db.demo) accounts = accounts.map(a => a.role === 'leader'
    ? { ...a, username:db.meta('demoLeaderUsername') } : a);
  const ctx = { db,demoNames:accounts.map(a => a.username) };
  const config = { app:'shuangti', demo:db.demo, accounts, roles, aiEnabled:!!ai };

  async function handle(req,res,url) {
    const { pathname:path,searchParams:query } = url;
    const { method } = req;
    if (method === 'GET' && path === '/api/config') return json(res,config);
    if (method === 'GET' && path === '/api/health') return json(res,{app:config.app,demo:db.demo});
    const session = /^\/api\/(login|activate|password|logout)$/.exec(path);
    if (method === 'POST' && session) {
      const data = await payload(req,16384);
      const result = await credentials.account(req,res,query,session[1],data,ctx.demoNames);
      events.publish();
      return json(res,result);
    }
    const { user,digest } = credentials.read(req,query);
    if (method === 'GET') {
      if (path === '/api/state') return json(res,state(db,user,query.get('termId'),{
        compact:query.get('compact') === '1',
        knownUser:query.get('knownUser'), knownVersion:query.get('knownVersion')
      }));
      if (path === '/api/events') return events.connect(res,digest,user.id);
      if (path === '/api/backups') {
        permit(user.role === 'admin');
        return json(res,{backups:listBackups(db)});
      }
      const history = /^\/api\/records\/([a-zA-Z0-9_-]+)\/history$/.exec(path);
      if (history) return json(res,records.history(db,user,history[1]));
      const fileMatch = /^\/api\/files\/([a-zA-Z0-9_-]+)$/.exec(path);
      if (fileMatch) {
        const file = readFile(db,user,fileMatch[1]);
        res.writeHead(200,{
          'Content-Type':file.mime,'Content-Length':file.data.byteLength,
          'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox"
        });
        return res.end(file.data);
      }
      throw new ApiError(404,'not_found','未找到该接口');
    }
    ensure(['POST','PATCH','DELETE'].includes(method),'不支持这一请求方式','method',405);
    const handoff = path === '/api/records/handoff';
    if (handoff) permit(method === 'POST' && user.role === 'admin');
    const data = await payload(req,path === '/api/records' || handoff ? 15*1024*1024 : 2*1024*1024,
      handoff ? 5*1024*1024 : undefined);
    const authenticated = () => !!credentials.lookup(digest);
    ensure(authenticated(),'登录已过期，请重新登录','session_expired',401);
    if (method === 'POST' && path === '/api/analyze') {
      const draft = await records.analyze(db,user,data,ai,authenticated);
      return json(res,draft);
    }
    if (method === 'POST' && path === '/api/backups') {
      permit(user.role === 'admin');
      const result = await snapshot(db);
      db.audit(user.id,'backup.create',result.name);
      events.publish();
      return json(res,{backup:result});
    }
    const before = db.version();
    const request = { method,path,query,idem:req.headers['idempotency-key'] };
    const result = db.transaction(() => writeResource(ctx,user,request,data));
    if (db.version() !== before) events.publish();
    return json(res,result);
  }
  return { handle, close:events.close };
}

module.exports = { api,json };
