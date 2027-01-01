// 只在内存中读取图片。压缩包不会解压到本机磁盘，未匹配的图片不上传。
export const IMAGE_MAX = 10 * 1024 * 1024;
const MAX_BYTES = 300 * 1024 * 1024, MAX_COUNT = 1500;
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif';
export const imageName = name => /\.(?:jpe?g|png|webp|gif)$/i.test(name);
const zipName = name => /\.zip$/i.test(name);
const ignore = path => /(^|\/)(?:__MACOSX(?:\/|$)|\.|Thumbs\.db$|desktop\.ini$)/i.test(path);
const filename = path => path.replaceAll('\\', '/').split('/').pop();

function cleanPath(name) {
  const path = name.replaceAll('\\', '/').normalize('NFC');
  if (path.length > 1500 || path.startsWith('/') || /^[a-z]:/i.test(path) ||
      path.split('/').includes('..') || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(path)) {
    throw new Error('文件路径异常，请检查文件名。');
  }
  return path;
}

export async function imageMime(blob) {
  if (!blob.size) throw new Error('空文件');
  if (blob.size > IMAGE_MAX) throw new Error('单张图片请控制在 10 MB 以内');
  const bytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const has = (...sig) => sig.every((v, i) => bytes[i] === v);
  if (has(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (has(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (has(71, 73, 70, 56) && (bytes[4] === 57 || bytes[4] === 55) && bytes[5] === 97) return 'image/gif';
  if (has(82, 73, 70, 70) && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  throw new Error('请使用 JPG、PNG、WebP 或 GIF 图片');
}

const table = Uint32Array.from({length: 256}, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes) {
  let crc = -1;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}
function decodePath(raw, utf8, extra) {
  // Info-ZIP 的 Unicode 路径优先于系统编码。
  const dv = new DataView(extra.buffer, extra.byteOffset, extra.length);
  for (let i = 0; i + 4 <= extra.length;) {
    const len = dv.getUint16(i + 2, true);
    if (i + 4 + len > extra.length) break;
    if (dv.getUint16(i, true) === 0x7075 && len > 5 && extra[i + 4] === 1 &&
        dv.getUint32(i + 5, true) === crc32(raw)) {
      return new TextDecoder('utf-8', {fatal:true}).decode(extra.subarray(i + 9, i + 4 + len));
    }
    i += 4 + len;
  }
  try { return new TextDecoder('utf-8', {fatal:true}).decode(raw); }
  catch {
    if (!utf8) return new TextDecoder('gb18030', {fatal:true}).decode(raw);
    throw new Error('ZIP 中的文件名无法读取，请直接拖入文件夹。');
  }
}
async function inflate(data, expectedSize) {
  let stream;
  try { stream = new DecompressionStream('deflate-raw'); }
  catch { throw new Error('当前浏览器不支持这个 ZIP，请解压后拖入文件夹。'); }
  const reader = new Blob([data]).stream().pipeThrough(stream).getReader();
  const result = new Uint8Array(expectedSize);
  let written = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (written + value.length > expectedSize) {
        await reader.cancel();
        throw new Error('ZIP 中的图片大小异常');
      }
      result.set(value, written);
      written += value.length;
    }
  } finally { reader.releaseLock(); }
  if (written !== expectedSize) throw new Error('ZIP 中的图片不完整');
  return result;
}

export async function unpackZip(file, limit = MAX_BYTES, countLimit = MAX_COUNT) {
  if (file.size > MAX_BYTES) throw new Error('单个 ZIP 请控制在 300 MB 以内');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const u16 = at => view.getUint16(at, true), u32 = at => view.getUint32(at, true);
  const damaged = () => new Error('ZIP 结构不完整，请重新打包或直接拖入文件夹。');
  let end = bytes.length - 22;
  const earliest = Math.max(0, end - 65535);
  while (end >= earliest && !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length)) end--;
  if (end < earliest) throw damaged();
  const count = u16(end + 10), directory = u32(end + 16), length = u32(end + 12);
  if (u16(end + 4) || u16(end + 6) || count !== u16(end + 8) || count === 65535) {
    throw new Error('请将分卷或 ZIP64 压缩包解压后拖入文件夹。');
  }
  if (directory + length > end) throw damaged();
  if (count > MAX_COUNT * 4) throw new Error('压缩包内文件太多，请分批拖入。');
  let at = directory, total = 0;
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > directory + length || u32(at) !== 0x02014b50) throw damaged();
    const flags = u16(at + 8), method = u16(at + 10), crc = u32(at + 16);
    const packed = u32(at + 20), size = u32(at + 24), offset = u32(at + 42);
    const nameAt = at + 46, extAt = nameAt + u16(at + 28), commentAt = extAt + u16(at + 30);
    at = commentAt + u16(at + 32);
    if (at > directory + length) throw damaged();
    const path = cleanPath(decodePath(bytes.subarray(nameAt, extAt), flags & 2048, bytes.subarray(extAt, commentAt)));
    if (!path || path.endsWith('/') || ignore(path) || !imageName(path)) continue;
    if (flags & 1) throw new Error('请先解密 ZIP，再拖入文件夹。');
    if (![0,8].includes(method)) throw new Error('请先解压此格式的 ZIP，再拖入文件夹。');
    if (offset + 30 > directory || u32(offset) !== 0x04034b50 || u16(offset + 8) !== method) throw damaged();
    const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
    if (start + packed > directory || (!method && packed !== size)) throw damaged();
    if (size > IMAGE_MAX) throw new Error(`${filename(path)} 超过 10 MB，请缩小后重试。`);
    total += size;
    if (total > limit || entries.length >= countLimit) throw new Error('每批最多 1,500 张图、300 MB，请分批导入。');
    entries.push({path, start, packed, method, size, crc});
  }
  // 先核验整包，避免损坏的 ZIP 只入库一半。
  const files = [];
  for (const entry of entries) {
    const {start, packed, method, size, crc, path} = entry;
    const data = bytes.subarray(start, start + packed);
    const content = method === 0 ? data : await inflate(data, size);
    if (crc32(content) !== crc) throw new Error(`${filename(path)} 校验未通过，请重新打包。`);
    files.push({file:new File([content], filename(path)),path});
  }
  return files;
}

export function fromInput(files) {
  return Array.from(files, file => ({file, path: file.webkitRelativePath || file.name}));
}

// 拖放对象只保证在 drop 事件同步阶段可读取，先提取目录句柄，再逐个遍历。
export async function fromDrop(dt) {
  const handles = Array.from(dt.items || []).filter(item => item.kind === 'file')
    .map(item => ({entry:item.webkitGetAsEntry?.(), file:item.getAsFile?.()}));
  if (!handles.length) return fromInput(dt.files || []);
  const results = [];
  let visited = 0;
  async function visit(entry, parent = '', depth = 0) {
    if (depth > 32 || ++visited > MAX_COUNT * 4) throw new Error('目录层级或文件过多，请分批导入。');
    const path = cleanPath(parent + entry.name);
    if (ignore(path)) return;
    if (entry.isFile) {
      const file = await new Promise((ok, bad) => entry.file(ok, bad));
      results.push({file, path});
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((ok, bad) => reader.readEntries(ok, bad));
        if (!batch.length) break;
        for (const child of batch) await visit(child, path + '/', depth + 1);
      }
    }
  }
  for (const {entry, file} of handles) {
    if (entry) await visit(entry);
    else if (file) results.push({file, path:file.name});
  }
  return results;
}

export async function collectImages(entries) {
  const result = [];
  let total = 0;
  for (const entry of entries) {
    const path = cleanPath(entry.path);
    if (ignore(path)) continue;
    const zip = zipName(path);
    if (!zip && !imageName(path) && !entry.file.type.startsWith('image/')) continue;
    const files = zip ? await unpackZip(entry.file, MAX_BYTES - total, MAX_COUNT - result.length) : [entry];
    for (const {file, path:relative} of files) {
      total += file.size;
      if (result.length >= MAX_COUNT || total > MAX_BYTES) throw new Error('每批最多 1,500 张图、300 MB，请分批导入。');
      const full = zip ? path.slice(0,-4) + '/' + relative : path;
      try {
        const type = await imageMime(file);
        result.push({file: file.type === type ? file : file.slice(0, file.size, type), path: full, name: file.name});
      } catch (err) { result.push({path:full, name:file.name, error:err.message}); }
    }
  }
  if (!result.length) throw new Error('没有找到可用图片，请选择图片、文件夹或 ZIP。');
  return result;
}

export async function asDataURL(blob) {
  await imageMime(blob);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('无法读取图片，请重新选取。'));
    reader.readAsDataURL(blob);
  });
}
