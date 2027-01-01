'use strict';

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { parseArgs } = require('node:util');
const { pipeline } = require('node:stream/promises');
const { open, adminInvite, dailyBackup, restore } = require('./db.cjs');
const { api, json } = require('./api.cjs');
const { ensure, exists, ApiError } = require('./fields.cjs');

const base = path.resolve(__dirname,'..');
const mime = new Map(Object.entries({
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp', '.jpg':'image/jpeg',
  '.jpeg':'image/jpeg', '.gif':'image/gif', '.ico':'image/x-icon', '.woff2':'font/woff2',
  '.woff':'font/woff', '.json':'application/json; charset=utf-8', '.txt':'text/plain; charset=utf-8',
  '.pdf':'application/pdf', '.zip':'application/zip'
}));

// Resolve existing parents too. A new database directory may live beneath a
// Windows junction or an existing symlink before it has a real path of its own.
function resolvedPath(name) {
  let current = name;
  while (!fs.existsSync(current) && path.dirname(current) !== current) current = path.dirname(current);
  return path.resolve(fs.realpathSync(current),path.relative(current,name));
}

function inside(dir, name) {
  const rel = path.relative(dir,name);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function setup(options) {
  const cfg = {
    host:options.host || process.env.ST_HOST || '127.0.0.1',
    port:Number(options.port ?? process.env.PORT ?? 4317),
    publicURL:options.publicURL ?? process.env.ST_PUBLIC_URL ?? '',
    publicDir:path.resolve(options.publicDir || path.join(base,'public')),
    manualDir:path.resolve(options.manualDir || path.join(base,'manual')),
    dataDir:path.resolve(options.dataDir || process.env.ST_DATA_DIR || path.join(base,'data')),
    demo:options.demo === true
  };
  ensure(Number.isInteger(cfg.port) && cfg.port >= 0 && cfg.port <= 65535,'端口范围为 0 至 65535');
  const local = ['127.0.0.1','::1','localhost'].includes(cfg.host);
  if (cfg.demo) {
    ensure(local,'演示版只允许在本机运行');
    cfg.publicURL = '';
  }
  ensure(local || cfg.publicURL, '非本机绑定必须设置 ST_PUBLIC_URL 为机构 HTTPS 地址，并置于受保护的反向代理之后');
  if (cfg.publicURL) {
    let root;
    try { root = new URL(cfg.publicURL); } catch {}
    ensure(root && root.protocol === 'https:' && root.pathname === '/' &&
      !root.search && !root.hash && !root.username && !root.password, 'ST_PUBLIC_URL 需要 HTTPS 根地址');
    cfg.publicURL = root.origin;
  }
  // Only an explicitly opted-in desktop launcher may renew an unused bootstrap code.
  cfg.refreshUnclaimed = options.refreshUnclaimed === true && !cfg.demo && local && !cfg.publicURL;
  const privateDirs = [cfg.dataDir,path.join(cfg.dataDir,cfg.demo ? 'demo' : 'production')].map(resolvedPath);
  for (const dir of [cfg.publicDir,cfg.manualDir]) {
    const root = resolvedPath(dir);
    ensure(!privateDirs.some(folder => inside(root,folder)), '数据目录不能放在网页目录里');
  }
  return cfg;
}

function guards(req, res, cfg) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',[
    "default-src 'self'", "script-src 'self'", "connect-src 'self'",
    "style-src 'self' 'unsafe-inline'", "font-src 'self' data:", "img-src 'self' blob: data:",
    "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'"
  ].join('; '));
  const port = req.socket.localPort;
  const origins = cfg.publicURL ? [cfg.publicURL] :
    ['127.0.0.1','localhost','[::1]'].map(host => 'http://' + host + (port === 80 ? '' : ':'+port));
  const scheme = cfg.publicURL ? 'https://' : 'http://';
  const origin = scheme + req.headers.host;
  ensure(origins.includes(origin), '请使用服务的正式地址访问', 'host', 403);
  ensure(req.url.startsWith('/') && !req.url.startsWith('//'), '请求路径无效');
  const url = new URL(req.url,origin);
  ensure(url.origin === origin, '地址来源不匹配','origin',403);
  if (url.pathname.startsWith('/api/')) {
    const site = req.headers['sec-fetch-site'];
    ensure((!req.headers.origin || req.headers.origin === origin) &&
      (!site || site === 'same-origin' || site === 'none'), '请在当前工作台完成操作','origin',403);
  }
  return url;
}

async function resource(req,res,cfg,url) {
  ensure(['GET','HEAD'].includes(req.method),'仅可读取网页内容','method',405);
  let name;
  try { name = decodeURIComponent(url.pathname); } catch { throw new ApiError(400,'path','路径编码无效'); }
  exists(name && !/[\\\0:]/.test(name) && !name.split('/').some(s => s.startsWith('.')));
  if (name === '/admin' || name === '/manual') {
    res.writeHead(308, { Location:name+'/' + url.search });
    return res.end();
  }
  const manual = name.startsWith('/manual/');
  const folder = manual ? cfg.manualDir : cfg.publicDir;
  if (name.endsWith('/')) name += 'index.html';
  const rel = name.slice(manual ? '/manual/'.length : 1);
  const type = exists(mime.get(path.extname(rel).toLowerCase()));
  const target = path.resolve(folder,rel);
  exists(target.startsWith(folder + path.sep));
  const [root, real] = await Promise.all([fs.promises.realpath(folder),fs.promises.realpath(target)]);
  exists(real.startsWith(root + path.sep));
  const stat = await fs.promises.stat(real);
  exists(stat.isFile());
  res.writeHead(200,{'Content-Type':type,'Content-Length':stat.size,'Cache-Control':'no-cache'});
  if (req.method === 'HEAD') return res.end();
  await pipeline(fs.createReadStream(real),res);
}

function failure(res,error) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) return res.destroy();
  if (error instanceof ApiError) return json(res,{error:error.message,code:error.code},error.status);
  if (['ENOENT','ENOTDIR','EISDIR'].includes(error.code)) return json(res,{error:'页面不存在',code:'not_found'},404);
  if (error.errcode === 5) return json(res,{error:'正在写入数据，请稍后重试',code:'busy'},503);
  if (['ENOSPC','EDQUOT'].includes(error.code) || error.errcode === 13) {
    return json(res,{error:'服务器存储空间不足，请联系管理员',code:'no_space'},507);
  }
  // Never echo request bodies, paths, credentials, database errors or provider responses.
  console.error('服务请求未完成', error.code || error.name || 'internal');
  return json(res,{error:'服务暂时无法完成操作，请稍后重试',code:'internal'},500);
}

async function start(options = {}) {
  const cfg = setup(options);
  const db = open(cfg.dataDir,cfg.demo);
  const jobs = new Set();
  let daily, routes, server, closePromise;
  function close() {
    closePromise ??= (async () => {
      clearInterval(daily);
      routes?.close();
      if (server?.listening) {
        const ending = new Promise(resolve => server.close(resolve));
        server.closeAllConnections();
        await ending;
      }
      await Promise.allSettled([...jobs,db.pending]);
      db.raw.close();
    })();
    return closePromise;
  }

  try {
    let accounts = [];
    if (cfg.demo) {
      const demo = require('./demo.cjs');
      await demo.seed(db);
      accounts = demo.accounts;
    }
    let ai = options.analyze;
    if (!ai && !cfg.demo && process.env.ST_AI_URL && process.env.ST_AI_KEY && process.env.ST_AI_MODEL) {
      ai = require('./ai.cjs').analyze;
    }
    routes = api({db,secure:!!cfg.publicURL,accounts,ai});
    server = http.createServer({headersTimeout:15000,requestTimeout:90000}, (req,res) => {
      const work = (async () => {
        const url = guards(req,res,cfg);
        if (url.pathname.startsWith('/api/')) return routes.handle(req,res,url);
        return resource(req,res,cfg,url);
      })().catch(e => failure(res,e));
      jobs.add(work);
      work.finally(() => jobs.delete(work));
    });

    // Bind first: a port collision must never strand the first administrator invite.
    await new Promise((resolve,reject) => {
      server.once('error',reject);
      server.listen(cfg.port,cfg.host,() => {
        server.off('error',reject);
        resolve();
      });
    });
    const local = ['127.0.0.1','::1'].includes(server.address().address);
    const initialInvite = cfg.demo ? null : adminInvite(db,false,cfg.refreshUnclaimed && local);
    const host = cfg.host.includes(':') ? '[' + cfg.host + ']' : cfg.host;
    const url = cfg.publicURL || 'http://' + host + ':' + server.address().port;
    const check = () => Promise.resolve().then(() => dailyBackup(db)).catch(error => {
      console.error('自动快照未完成，请检查磁盘权限和空间',error.code || error.name);
    });
    if (!cfg.demo) {
      // An empty first launch contains only an unclaimed admin invitation.
      if (!initialInvite) await check();
      daily = setInterval(check,3600000);
      daily.unref();
    }
    return { server,url,close,initialInvite };
  } catch (error) { await close(); throw error; }
}

async function cli() {
  const { values } = parseArgs({options:{
    host:{type:'string'},port:{type:'string'},'data-dir':{type:'string'},
    demo:{type:'boolean'},restore:{type:'string'},'reset-admin':{type:'boolean'},help:{type:'boolean'}
  }});
  if (values.help) {
    console.log('node server/index.cjs [--demo] [--data-dir DIR] [--host 127.0.0.1] [--port 4317]');
    console.log('node server/index.cjs --reset-admin --data-dir DIR');
    console.log('node server/index.cjs --restore FILE --data-dir NEW_EMPTY_DIR');
    return;
  }
  const cfg = setup({...values,dataDir:values['data-dir']});
  function printInvite(invite) {
    console.log('管理员账号', invite.username);
    console.log('一次性开通码，仅交给管理员本人', invite.code);
    console.log('有效期至', invite.expiresAt);
  }
  if (values.restore) {
    ensure(!values['reset-admin'],'还原和重签请分别执行');
    restore(values.restore,cfg.dataDir,cfg.demo);
    console.log('快照已还原至指定的新目录。请用该目录重新启动并登录。');
    return;
  }
  if (values['reset-admin']) {
    ensure(!cfg.demo, '体验环境请使用示例账号');
    ensure(fs.existsSync(path.join(cfg.dataDir,'production','shuangti.sqlite')),
      '未找到正式数据库，请确认 --data-dir 与首次启动时相同');
    const db = open(cfg.dataDir,false);
    try { printInvite(adminInvite(db,true)); } finally { db.raw.close(); }
    return;
  }
  const service = await start(cfg);
  console.log('双提工作台',service.url + '/');
  console.log('主控台',service.url + '/admin/');
  if (service.initialInvite) printInvite(service.initialInvite);
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,() => { void service.close(); });
}

if (require.main === module) cli().catch(err => {
  console.error(err instanceof ApiError ? err.message :
    (err.code === 'EADDRINUSE' ? '端口已被占用，请关闭重复服务或指定其他端口。' :
      '启动失败，请检查运行环境及数据目录。' + (err.code || '')));
  process.exitCode = 1;
});

// An installed desktop client serves its versioned UI from the package. Only
// /api/ requests cross the encrypted organization channel. No local demo DB is
// created or consulted when the user has selected an institution.
function desktopResource(req,res) {
  const cfg={publicURL:'',publicDir:path.join(base,'public'),manualDir:path.join(base,'manual')};
  try {
    const url=guards(req,res,cfg);
    exists(!url.pathname.startsWith('/api/'));
    return resource(req,res,cfg,url).catch(e=>failure(res,e));
  } catch (error) { failure(res,error); }
}

module.exports = { start, desktopResource };
