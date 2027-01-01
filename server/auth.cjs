'use strict';

const { promisify } = require('node:util');
const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { roles, now, hash, ensure, text, unchanged } = require('./fields.cjs');

const derive = promisify(scrypt);
const SESSION = 12 * 60 * 60;
const saltBytes = 16;
const dummy = randomBytes(saltBytes).toString('hex') + ':' + randomBytes(32).toString('hex');
let running = 0;
const queue = [];

// Bound simultaneous password hashes. A classroom with many open sessions does not
// retain these scratch buffers. Sessions themselves use random 256-bit tokens.
async function passwordHash(password, previous) {
  ensure(queue.length < 24, '当前登录较多，请稍后重试', 'busy', 429);
  if (running >= 2) await new Promise(resolve => queue.push(resolve));
  else running++;
  const salt = previous ? previous.split(':')[0] : randomBytes(saltBytes).toString('hex');
  try {
    const key = await derive(password, Buffer.from(salt, 'hex'), 32,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
    return salt + ':' + key.toString('hex');
  } finally {
    if (queue.length) queue.shift()();
    else running--;
  }
}

function username(raw) {
  const name = text(raw, 48).toLowerCase();
  ensure(/^[a-z0-9_.@-]{2,48}$/.test(name), '账号请使用 2–48 位字母、数字或 . _ @ -');
  return name;
}

function checkPassword(raw) {
  ensure(typeof raw === 'string' && raw.length >= 10 && raw.length <= 128 && raw.trim(),
    '请将密码设置为 10–128 个字符');
  return raw;
}

function viewUser(user, account = true) {
  return {
    id: user.id, role: user.role, name: user.name, active: !!user.active,
    ...(account ? { username: user.username, activated: !!user.passwordHash } : {})
  };
}

// A leader has its own login, invitation and session. The extra row keeps the
// original SQLite CHECK and foreign keys intact on installations upgrading in place.
function addUser(db, { id, username, name, role, passwordHash = null }) {
  db.run('INSERT INTO users(id,username,name,role,passwordHash,createdAt) VALUES (?,?,?,?,?,?)',
    id,username,name,role === 'leader' ? 'assistant' : role,passwordHash,now());
  if (role === 'leader') db.run('INSERT INTO leaders(userId) VALUES (?)',id);
  return db.get('SELECT * FROM account_users WHERE id=?',id);
}

function issueInvite(db, user) {
  const code = randomBytes(15).toString('hex').toUpperCase();
  const expires = Date.now() + 48 * 3600000;
  db.run('DELETE FROM sessions WHERE userId=?', user.id);
  db.run('UPDATE users SET passwordHash=NULL WHERE id=?', user.id);
  db.run('INSERT OR REPLACE INTO invites(userId,digest,expires) VALUES (?,?,?)',
    user.id, hash(code), expires);
  return { user: viewUser({ ...user, passwordHash: null }), code, expiresAt: new Date(expires).toISOString() };
}

const invalid = () => ensure(false, '账号、身份或密码不正确，或账号已停用', 'login_failed', 401);
const expired = () => ensure(false, '登录已过期，请重新登录', 'session_expired', 401);
const invitation = ok => ensure(ok, '请核对账号、身份和邀请码。邀请码失效时请联系管理员重新签发',
  'invalid_invite', 400);

function auth(db, secure) {
  const prefix = (secure ? '__Host-' : '') + 'shuangti-' + db.meta('instance') + '-';
  const attempts = new Map();

  function limit(key, max) {
    const t = Date.now();
    if (attempts.size >= 1000) {
      for (const [key, entry] of attempts) if (entry.until <= t) attempts.delete(key);
    }
    let entry = attempts.get(key);
    if (!entry || entry.until <= t) {
      ensure(attempts.size < 10000, '请稍后再试', 'too_many', 429);
      entry = { count: 0, until: t + 300000 };
      attempts.set(key, entry);
    }
    ensure(++entry.count <= max, '尝试次数太多，请五分钟后重试', 'too_many', 429);
  }

  function lookup(digest) {
    return db.get(`SELECT u.* FROM account_users u JOIN sessions s ON s.userId=u.id
      WHERE s.digest=? AND s.expires>? AND u.active=1`, digest, Date.now());
  }

  function read(req, query, forcedRole = '') {
    const role = forcedRole || req.headers['x-role'] || query.get('role');
    if (role) ensure(roles.includes(role), '身份选择无效');
    const cookies = (req.headers.cookie || '').split(';').map(pair => pair.trim().split('='));
    const matches = [];
    for (const tag of (role ? [role] : roles)) {
      const val = cookies.find(([k]) => k === prefix + tag)?.[1];
      if (!val) continue;
      const digest = hash(val);
      const user = lookup(digest);
      if (user && user.role === tag) matches.push({ user, digest });
    }
    if (!matches.length) expired();
    ensure(matches.length === 1, '同一浏览器打开了多个身份，请重新选择身份', 'choose_role', 401);
    return matches[0];
  }

  function cookie(res, role, token) {
    res.setHeader('Set-Cookie', prefix + role + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
      (token ? SESSION : 0) + (secure ? '; Secure' : ''));
  }

  async function account(req, res, query, method, body, demoNames) {
    if (method === 'logout') {
      const { user, digest } = read(req, query);
      db.run('DELETE FROM sessions WHERE digest=?', digest);
      cookie(res, user.role, '');
      return { ok: true };
    }
    let user, newHash = null, invite, digest;
    if (method === 'password') {
      ({ user, digest } = read(req, query));
      unchanged(!demoNames.includes(user.username), '演示账号口令固定。可以在主控台创建新账号体验修改密码');
    } else {
      ensure(roles.includes(body.role), '请选择身份');
      const name = username(body.username);
      user = db.get('SELECT * FROM account_users WHERE username=?', name);
      // A reverse proxy may be the common source address of the entire school.
      // Account throttling is separate; untrusted forwarded headers are ignored.
      limit('address:' + req.socket.remoteAddress, 480);
    }
    const key = 'account:' + (user?.username || username(body.username));
    limit(key, 12);

    if (method === 'activate') {
      invitation(user?.active && user.role === body.role);
      invite = hash(text(body.code, 100).replace(/\s/g, '').toUpperCase());
      invitation(db.get('SELECT * FROM invites WHERE userId=? AND digest=? AND expires>?',
        user.id, invite, Date.now()));
      newHash = await passwordHash(checkPassword(body.password));
    } else {
      const supplied = method === 'password' ? body.currentPassword : body.password;
      if (typeof supplied !== 'string' || supplied.length > 128) invalid();
      const stored = user?.passwordHash || dummy;
      const candidate = await passwordHash(supplied, stored);
      if (!timingSafeEqual(Buffer.from(stored), Buffer.from(candidate)) ||
          !user?.active || (method === 'login' && user.role !== body.role)) invalid();
      if (method === 'password') {
        ensure(body.password !== supplied, '请使用不同的新密码');
        newHash = await passwordHash(checkPassword(body.password));
      }
    }

    const token = randomBytes(32).toString('base64url');
    const me = db.transaction(() => {
      // Do not let an in-flight login overwrite a revocation or a newer password.
      const current = db.get('SELECT * FROM account_users WHERE id=? AND active=1', user.id);
      if (!current || current.role !== user.role || current.passwordHash !== user.passwordHash) invalid();
      if (method === 'activate') {
        invitation(db.run('DELETE FROM invites WHERE userId=? AND digest=? AND expires>?',
          user.id, invite, Date.now()).changes === 1);
      }
      if (method === 'password' && !lookup(digest)) expired();
      if (newHash) {
        db.run('UPDATE users SET passwordHash=? WHERE id=?', newHash, user.id);
        db.run('DELETE FROM sessions WHERE userId=?', user.id);
        current.passwordHash = newHash;
        db.audit(user.id, method, user.id);
      }
      db.run('DELETE FROM sessions WHERE expires<=?', Date.now());
      const prior = (req.headers.cookie || '').split(';').map(v => v.trim().split('='))
        .find(([key]) => key === prefix + user.role)?.[1];
      if (prior) db.run('DELETE FROM sessions WHERE digest=?', hash(prior));
      db.run('INSERT INTO sessions(digest,userId,expires) VALUES (?,?,?)',
        hash(token), user.id, Date.now() + SESSION * 1000);
      return viewUser(current);
    });
    attempts.delete(key);
    cookie(res, user.role, token);
    return { me };
  }

  return { account, read, lookup };
}

module.exports = { auth, addUser, issueInvite, viewUser, username, passwordHash };
