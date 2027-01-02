// 名册只在本机内存中读取。保留原始行列号，便于预览时回到原表核对。
const MB = 1024 * 1024, FILE_LIMIT = 20 * MB, XML_LIMIT = 16 * MB;
const ROW_LIMIT = 50000, COLUMN_LIMIT = 16384, CELL_LIMIT = 1000000;
class SheetError extends Error {}
function check(ok, message = '工作簿内容不完整，请用 Excel 或 WPS 另存为 .xlsx 后重试。') {
  if (!ok) throw new SheetError(message);
}
const tooLarge = '表格过大，请只保留需要的名单列，或拆成几个文件分批导入。';

function delimiter(text) {
  // Excel 粘贴以制表符分隔。引号里的换行、逗号和制表符仍属于原单元格。
  let quoted = false, comma = false, semi = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else if (quoted || !i || '\n,;\t'.includes(text[i - 1])) quoted = !quoted;
    } else if (!quoted) {
      if (c === '\t') return c;
      if (c === ',') comma = true;
      if (c === ';') semi = true;
    }
  }
  return semi && !comma ? ';' : ',';
}

function delimited(text, separator) {
  check(typeof text === 'string', '请从表格里复制需要的名单。');
  check(text.length <= FILE_LIMIT, tooLarge);
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  check(!text.includes('\0'), '文本编码无法识别，请另存为 CSV UTF-8 后重试。');
  const hint = /^sep=([,;\t])\n/i.exec(text);
  if (hint) {
    separator = hint[1];
    text = text.slice(hint[0].length);
  }
  separator ||= delimiter(text);
  const rows = [];
  let cells = 0, i = 0;
  function field() {
    let value = '';
    if (text[i] === '"') {
      i++;
      for (;;) {
        const end = text.indexOf('"', i);
        check(end !== -1, '第 ' + (rows.length + 1) + ' 行的引号没有配对，请检查后重试。');
        check(value.length + end - i <= 32767, tooLarge);
        value += text.slice(i, end);
        i = end + 1;
        if (text[i] !== '"') break;
        value += '"';
        i++;
      }
      while (text[i] === ' ') i++;
      check(i === text.length || text[i] === separator || text[i] === '\n',
        '第 ' + (rows.length + 1) + ' 行的引号或分隔符有误，请检查后重试。');
    } else {
      const start = i;
      while (i < text.length && text[i] !== separator && text[i] !== '\n') i++;
      value = text.slice(start, i);
    }
    check(value.length <= 32767, tooLarge);
    return value;
  }
  while (i < text.length) {
    check(rows.length < ROW_LIMIT, tooLarge);
    const row = [];
    for (;;) {
      check(++cells <= CELL_LIMIT && row.length < COLUMN_LIMIT, tooLarge);
      row.push(field());
      if (text[i] !== separator) break;
      i++;
    }
    rows.push(row);
    i++;
  }
  return rows;
}

export function parseTable(text) {
  return delimited(text);
}

function decode(bytes, xml = false) {
  let encoding = 'utf-8';
  if (bytes[0] === 255 && bytes[1] === 254) encoding = 'utf-16le';
  if (bytes[0] === 254 && bytes[1] === 255) encoding = 'utf-16be';
  try { return new TextDecoder(encoding, {fatal:true}).decode(bytes); }
  catch {
    if (!xml && encoding === 'utf-8') {
      try { return new TextDecoder('gb18030', {fatal:true}).decode(bytes); } catch {}
    }
    throw new SheetError('表格编码无法识别，请另存为 .xlsx 或 CSV UTF-8 后重试。');
  }
}

// 只按工作簿关系读取所需的 XML。和图片导入一样，流式解压时也要检查实际长度。
const crcTable = Uint32Array.from({length:256}, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
async function inflate(data, size) {
  let stream;
  try { stream = new DecompressionStream('deflate-raw'); }
  catch { throw new SheetError('当前浏览器不支持解压 .xlsx，请更新浏览器或改用 CSV。'); }
  // 小块送入解压器，避免高压缩比数据在第一次检查长度前堆积过多输出。
  let offset = 0;
  const input = new ReadableStream({
    pull(controller) {
      if (offset >= data.length) return controller.close();
      controller.enqueue(data.subarray(offset, offset + 8192));
      offset += 8192;
    }
  });
  const reader = input.pipeThrough(stream).getReader();
  const result = new Uint8Array(size);
  let written = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (written + value.length > size) {
        await reader.cancel();
        throw new SheetError('工作簿解压大小异常，请重新另存为 .xlsx。');
      }
      result.set(value, written);
      written += value.length;
    }
  } finally { reader.releaseLock(); }
  check(written === size);
  return result;
}

function packageReader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = at => view.getUint16(at, true), u32 = at => view.getUint32(at, true);
  let end = bytes.length - 22;
  const earliest = Math.max(0, end - 65535);
  while (end >= earliest && !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length)) end--;
  check(end >= earliest);
  const count = u16(end + 10), directory = u32(end + 16), limit = directory + u32(end + 12);
  check(!u16(end + 4) && !u16(end + 6) && count === u16(end + 8) && limit <= end);
  check(count <= 2048, tooLarge);
  const entries = new Map();
  let at = directory, total = 0;
  for (let n = 0; n < count; n++) {
    check(at + 46 <= limit && u32(at) === 0x02014b50);
    const flags = u16(at + 8), method = u16(at + 10), crc = u32(at + 16);
    const packed = u32(at + 20), size = u32(at + 24), offset = u32(at + 42);
    const startName = at + 46, endName = startName + u16(at + 28);
    at = endName + u16(at + 30) + u16(at + 32);
    check(at <= limit && endName - startName <= 1024);
    check(!(flags & 1), '请先在 Excel 或 WPS 中取消文件加密，再导入。');
    total += size;
    check(total <= 48 * MB, tooLarge);
    const path = decode(bytes.subarray(startName, endName)).replaceAll('\\', '/');
    if (!/\.(?:xml|rels)$/i.test(path)) continue;
    check(!entries.has(path) && !path.split('/').includes('..') && !path.startsWith('/') && !/[\0:]/.test(path));
    check(size <= XML_LIMIT, tooLarge);
    check((method === 0 || method === 8) && offset + 30 <= directory &&
      u32(offset) === 0x04034b50 && u16(offset + 8) === method);
    const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
    check(start + packed <= directory && (method || packed === size));
    entries.set(path, {start, packed, method, size, crc});
  }
  check(at === limit);
  return async (path, root, optional = false) => {
    if (optional && !entries.has(path)) return null;
    check(entries.has(path));
    const {start, packed, method, size, crc} = entries.get(path);
    entries.delete(path); // 同一份压缩数据不能被多个表反复展开。
    const data = bytes.subarray(start, start + packed);
    const content = method ? await inflate(data, size) : data;
    let actual = -1;
    for (let i = 0; i < content.length; i++) actual = crcTable[(actual ^ content[i]) & 255] ^ (actual >>> 8);
    check(((actual ^ -1) >>> 0) === crc, '工作簿校验未通过，请重新下载或另存为 .xlsx。');
    const xml = decode(content, true);
    check(!/<!DOCTYPE|<!ENTITY/i.test(xml), '工作簿含有不支持的 XML 声明，请重新另存为 .xlsx。');
    let tags = 0;
    for (let i = xml.indexOf('<'); i !== -1; i = xml.indexOf('<', i + 1)) {
      if (xml[i + 1] !== '/') check(++tags <= 650000, tooLarge);
    }
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    check(doc.documentElement?.localName === root && !doc.getElementsByTagNameNS('*', 'parsererror').length);
    return doc.documentElement;
  };
}

function* children(node, tag) {
  for (let el = node?.firstElementChild; el; el = el.nextElementSibling) {
    if (el.localName === tag) yield el;
  }
}
const child = (node, tag) => children(node, tag).next().value;
const attr = (node, name) => node?.getAttribute(name) ?? '';

// 富文本的每一段都保留，跳过拼音注音和格式说明。
function richText(node) {
  let text = '';
  for (let el = node?.firstElementChild; el; el = el.nextElementSibling) {
    if (el.localName === 't') text += el.textContent;
    if (el.localName === 'r') text += child(el, 't')?.textContent ?? '';
  }
  check(text.length <= 32767, tooLarge);
  return text.replace(/_x([\da-f]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

function zeroWidths(styles) {
  const formats = new Map();
  for (const el of children(child(styles, 'numFmts'), 'numFmt')) {
    const format = attr(el, 'formatCode').split(';', 1)[0];
    if (/^0{2,64}$/.test(format)) formats.set(attr(el, 'numFmtId'), format.length);
  }
  return Array.from(children(child(styles, 'cellXfs'), 'xf'), el => formats.get(attr(el, 'numFmtId')));
}

function cellValue(cell, shared, widths) {
  // 公式只取上次保存的计算结果 v，不执行公式、不访问外部引用。
  const type = attr(cell, 't');
  if (type === 'inlineStr' && !child(cell, 'f')) return richText(child(cell, 'is'));
  const raw = child(cell, 'v')?.textContent ?? '';
  if (!raw || type === 'e') return '';
  check(raw.length <= 32767, tooLarge);
  if (type === 's') {
    check(/^\d+$/.test(raw) && Number(raw) < shared.length);
    return shared[Number(raw)];
  }
  if (type === 'b') return raw === '1' ? 'TRUE' : 'FALSE';
  if (type && type !== 'n') return raw;
  // 学号始终按字符串处理，避免把长编号转换为浮点数。只复原纯零占位的数字格式。
  const width = widths[Number(attr(cell, 's'))];
  return width && /^\d+(?:\.0+)?$/.test(raw) ? raw.split('.', 1)[0].padStart(width, '0') : raw;
}

function address(ref) {
  const m = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(ref);
  check(m);
  let col = 0;
  for (const c of m[1].toUpperCase()) col = col * 26 + c.charCodeAt(0) - 64;
  check(col <= COLUMN_LIMIT && Number(m[2]) <= 1048576, tooLarge);
  return [Number(m[2]) - 1, col - 1];
}

function sheetRows(sheet, shared, widths, budget) {
  const rows = [];
  function put(r, c, value) {
    check(Number.isInteger(r) && r >= 0 && r < ROW_LIMIT && c < COLUMN_LIMIT, tooLarge);
    if (r >= rows.length) {
      budget.rows += r + 1 - rows.length;
      check(budget.rows <= ROW_LIMIT, tooLarge);
      while (rows.length <= r) rows.push([]);
    }
    const row = rows[r];
    budget.cells += Math.max(0, c + 1 - row.length);
    budget.chars += value.length;
    check(budget.cells <= CELL_LIMIT && budget.chars <= 24 * MB, tooLarge);
    while (row.length < c) row.push('');
    row[c] = value;
  }

  // 一些导出的工作簿将 dimension 错标为 A1，实际范围以每个单元格的位置为准。
  const data = child(sheet, 'sheetData');
  check(data);
  let nextRow = 0;
  for (const line of children(data, 'row')) {
    const first = attr(child(line, 'c'), 'r');
    const r = attr(line, 'r') ? Number(attr(line, 'r')) - 1 : first ? address(first)[0] : nextRow;
    check(r >= nextRow && Number.isInteger(r));
    nextRow = r + 1;
    let nextColumn = 0;
    for (const cell of children(line, 'c')) {
      const ref = attr(cell, 'r');
      const [row, col] = ref ? address(ref) : [r, nextColumn];
      // 整行整列套用格式时，Excel 有时会保存到最末一格。位置仍计数，但无需展开空行列。
      const styledBlank = cell.hasAttribute('s') && !cell.firstElementChild;
      check(styledBlank || row < ROW_LIMIT, tooLarge);
      check(row === r && col >= nextColumn);
      nextColumn = col + 1;
      if (styledBlank) continue;
      put(r, col, cellValue(cell, shared, widths));
    }
  }

  // 班级、主讲或联席经常跨多行合并。先检查区域大小，再补空格，保留已有值。
  for (const block of children(child(sheet, 'mergeCells'), 'mergeCell')) {
    const parts = attr(block, 'ref').split(':');
    check(parts.length === 1 || parts.length === 2);
    const [r0, c0] = address(parts[0]), [r1, c1] = address(parts.at(-1));
    check(r0 <= r1 && c0 <= c1);
    budget.merged += (r1 - r0 + 1) * (c1 - c0 + 1);
    check(r1 < ROW_LIMIT && budget.merged <= CELL_LIMIT, tooLarge);
    const value = rows[r0]?.[c0];
    if (!value) continue;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) if (!rows[r]?.[c]) put(r, c, value);
    }
  }
  return rows;
}

function targetPath(link) {
  const path = attr(link, 'Target').replaceAll('\\', '/');
  check(path && !/[:?#\0]/.test(path) && !path.startsWith('//') && attr(link, 'TargetMode') !== 'External',
    '名单工作表必须保存在同一文件中，请检查外部引用。');
  const parts = path.startsWith('/') ? [] : ['xl'];
  for (const part of path.split('/')) {
    if (part === '..') check(parts.pop());
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

async function workbook(bytes) {
  const read = packageReader(bytes);
  const book = await read('xl/workbook.xml', 'workbook');
  const rels = await read('xl/_rels/workbook.xml.rels', 'Relationships');
  const links = new Map(), resources = new Map();
  for (const link of children(rels, 'Relationship')) {
    const id = attr(link, 'Id'), type = attr(link, 'Type').split('/').at(-1);
    check(id && !links.has(id));
    links.set(id, link);
    if (type === 'sharedStrings' || type === 'styles') resources.set(type, targetPath(link));
  }
  const strings = await read(resources.get('sharedStrings') || 'xl/sharedStrings.xml', 'sst', !resources.has('sharedStrings'));
  const shared = Array.from(children(strings, 'si'), richText);
  const widths = zeroWidths(await read(resources.get('styles') || 'xl/styles.xml', 'styleSheet', !resources.has('styles')));
  const budget = {rows:0, cells:0, chars:0, merged:0}, sheets = [];
  for (const sheet of children(child(book, 'sheets'), 'sheet')) {
    const id = Array.from(sheet.attributes).find(a => a.localName === 'id')?.value;
    const link = links.get(id);
    check(link);
    if (attr(link, 'Type') && !attr(link, 'Type').endsWith('/worksheet')) continue;
    check(sheets.length < 128, tooLarge);
    const xml = await read(targetPath(link), 'worksheet');
    const name = attr(sheet, 'name') || '工作表' + (sheets.length + 1);
    sheets.push({name, rows:sheetRows(xml, shared, widths, budget)});
  }
  check(sheets.length, '文件里没有可读取的工作表，请检查后重试。');
  return sheets;
}

export async function readSheets(file) {
  const name = file?.name || '';
  check(!/\.xls$/i.test(name), '旧版 .xls 暂不支持，请用 Excel 或 WPS 另存为 .xlsx 后再导入。');
  check(/\.(?:xlsx|csv|tsv|txt)$/i.test(name), '请选择 .xlsx、CSV 或 TSV 格式的名单。');
  check(file.size, '文件是空的，请重新选择名单。');
  check(file.size <= FILE_LIMIT, '名单文件请控制在 20 MB 以内。');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    check(bytes.length === file.size);
    if (/\.xlsx$/i.test(name)) {
      check(!(bytes[0] === 0xd0 && bytes[1] === 0xcf),
        '请取消文件加密，并用 Excel 或 WPS 另存为 .xlsx 后再导入。');
      return await workbook(bytes);
    }
    const rows = delimited(decode(bytes), /\.tsv$/i.test(name) ? '\t' : '');
    return [{name:name.replace(/\.[^.]+$/, ''), rows}];
  } catch (error) {
    if (error instanceof SheetError) throw error;
    throw new SheetError('读取名单失败，请检查文件是否完整，或另存为 .xlsx、CSV UTF-8 后重试。');
  }
}
