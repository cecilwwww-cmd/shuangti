'use strict';

const { randomBytes, createHash } = require('node:crypto');

const roles = Object.freeze(['assistant', 'lead', 'leader', 'admin']);
const isAssignee = role => role === 'assistant' || role === 'leader';
const MAX_IMAGE = 10 * 1024 * 1024;
const id = () => randomBytes(15).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('hex');
const now = () => new Date().toISOString();

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function ensure(ok, message = '请检查输入内容', code = 'invalid', status = 400) {
  if (!ok) throw new ApiError(status, code, message);
}

function permit(ok) {
  ensure(ok, '当前身份没有这项权限', 'forbidden', 403);
}

function exists(row) {
  ensure(row, '找不到该内容或权限已变更，请刷新后重试', 'not_found', 404);
  return row;
}

function unchanged(ok, message = '记录已经变更，请刷新后再操作') {
  ensure(ok, message, 'conflict', 409);
}

function text(value, max = 200, required = true) {
  if (!required && value == null) return '';
  ensure(typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)), '请填写文字');
  const s = String(value).trim();
  ensure(!required || s.length, '请填写必填项');
  ensure(!s.includes('\0') && s.length <= max, '输入不能超过 ' + max + ' 个字符');
  return s;
}

function flag(value) {
  ensure(typeof value === 'boolean', '请指定状态');
  return value ? 1 : 0;
}

function date(value, required = true) {
  const s = text(value, 10, required);
  if (!required && !s) return '';
  const resolved = new Date(s);
  ensure(/^(19|20|21)\d\d-\d\d-\d\d$/.test(s) && Number.isFinite(+resolved) &&
    resolved.toISOString().slice(0, 10) === s, '请填写有效日期');
  return s;
}

function compact(s) {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

function array(value, maxItems = 1000, maxLen = 60) {
  ensure(Array.isArray(value) && value.length <= maxItems, '列表内容无效或超过上限');
  return [...new Set(value.map(item => text(item, maxLen)))];
}

function detail(value) {
  ensure(value && typeof value === 'object' && !Array.isArray(value), '请检查记录详情');
  function inspect(o, depth) {
    ensure(depth < 16, '记录层级太深');
    for (const [key, val] of Object.entries(o)) {
      ensure(!['__proto__','prototype','constructor'].includes(key), '记录字段不支持');
      if (val && typeof val === 'object') inspect(val, depth + 1);
    }
  }
  inspect(value, 0);
  const s = JSON.stringify(value);
  ensure(Buffer.byteLength(s) <= 65536, '记录详情超过 64 KB，请缩短文字或分开保存');
  return s;
}

function linkUrl(value) {
  const address = text(value, 4096);
  let result;
  try { result = new URL(address); } catch {}
  ensure(result && /^https?:$/.test(result.protocol) && !result.username && !result.password,
    '请填写有效的 http 或 https 网址，不要包含登录密码');
  return result.href;
}

function picture(value) {
  if (!value) return null;
  ensure(typeof value === 'string', '图片格式有误');
  const start = /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.exec(value);
  ensure(start, '支持 PNG、JPEG、WebP、GIF 原图');
  const mime = 'image/' + start[1].toLowerCase().replace(/^jpg$/, 'jpeg');
  const source = value.slice(start[0].length);
  ensure(!/[^A-Za-z0-9+/=]/.test(source) && !/=[^=]/.test(source), '图片编码有误');
  const data = Buffer.from(source, 'base64');
  ensure(data.length <= MAX_IMAGE, '单张图片不能超过 10 MB', 'too_large', 413);
  const tag = data.toString('latin1', 0, 12);
  const recognized = tag.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png' :
    tag.startsWith('\xff\xd8\xff') ? 'image/jpeg' :
    tag.startsWith('RIFF') && tag.slice(8) === 'WEBP' ? 'image/webp' :
    /^GIF8[79]a/.test(tag) ? 'image/gif' : '';
  ensure(recognized === mime && data.length >= 20, '图片内容与格式不符，请重新上传原图');
  return { data, mime, digest: hash(data) };
}

module.exports = { roles, isAssignee, id, hash, now, ApiError, ensure, permit, exists, unchanged, text, flag,
  date, compact, array, detail, linkUrl, picture };
