// 使用项目已有浏览器测试环境执行 node tests/sheets-browser.mjs。只用内存中的虚构文件。
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {xlsx} from './sheets-fixture.mjs';

const {chromium} = createRequire(import.meta.url)('playwright');
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const executablePath = process.env.ST_BROWSER || (existsSync(edge) ? edge : undefined);
const browser = await chromium.launch({executablePath, headless:true});
try {
  const page = await browser.newPage();
  const requests = [];
  await page.route('**/*', route => { requests.push(route.request().url()); return route.abort(); });
  const source = readFileSync(new URL('../public/admin/sheets.js', import.meta.url));
  await page.evaluate(async url => { window.reader = await import(url); },
    'data:text/javascript;base64,' + source.toString('base64'));
  const load = parts => page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    return window.reader.readSheets(new File([bytes], '虚构名单.xlsx'));
  }, xlsx(parts).toString('base64'));

  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const book = '<workbook xmlns="' + ns + '" xmlns:r="' + rel + '"><sheets>' +
    '<sheet name="说明 &amp; 样例" sheetId="2" r:id="text"/><sheet name="学生明细" sheetId="1" r:id="list"/>' +
    '<sheet name="图表" sheetId="3" r:id="chart"/><sheet name="空表" sheetId="4" r:id="blank"/></sheets></workbook>';
  const links = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="list" Target="/xl/worksheets/sheet1.xml" Type="' + rel + '/worksheet"/>' +
    '<Relationship Id="text" Target="worksheets/sheet2.xml" Type="' + rel + '/worksheet"/>' +
    '<Relationship Id="blank" Target="worksheets/blank.xml" Type="' + rel + '/worksheet"/>' +
    '<Relationship Id="chart" Target="chartsheets/sheet3.xml" Type="' + rel + '/chartsheet"/>' +
    '<Relationship Id="style" Target="styles.xml" Type="' + rel + '/styles"/>' +
    '<Relationship Id="sst" Target="sharedStrings.xml" Type="' + rel + '/sharedStrings"/></Relationships>';
  const strings = '<sst xmlns="' + ns + '"><si><t>000123</t></si>' +
    '<si><r><t>小</t></r><r><t>苗</t></r><rPh sb="0" eb="1"><t>xiao</t></rPh></si></sst>';
  const styles = '<styleSheet xmlns="' + ns + '"><numFmts><numFmt numFmtId="164" formatCode="000000"/></numFmts>' +
    '<cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>';
  const body = '<worksheet xmlns="' + ns + '"><sheetData>' +
    '<row r="1"><c r="B1" t="inlineStr"><is><r><t>星星</t></r><r><t>榜</t></r></is></c></row>' +
    '<row r="3"><c r="A3" t="s"><v>0</v></c><c r="C3" t="s"><v>1</v></c>' +
    '<c r="D3" t="str"><f>NO_EVAL()</f><v>结果</v></c><c r="E3"><f>1+1</f></c>' +
    '<c r="F3"><f>2+3</f><v>5</v></c><c r="G3" t="b"><v>0</v></c>' +
    '<c r="H3" t="inlineStr"><is><t>甲_x000A_乙 &amp; 丙</t></is></c>' +
    '<c r="AA3"><v>000045</v></c><c r="XFD3" s="1"/></row>' +
    '<row r="1048576"><c r="XFD1048576" s="1"/></row></sheetData>' +
    '<mergeCells><mergeCell ref="B1:C1"/></mergeCells></worksheet>';
  const list = '<worksheet xmlns="' + ns + '"><dimension ref="A1"/><sheetData>' +
    Array.from({length:1500}, (_, i) => '<row r="' + (i+1) + '">' +
      (i ? '' : '<c r="A1" t="inlineStr"><is><t>虚构班</t></is></c>') +
      '<c r="C' + (i+1) + '" s="1"><v>' + (i+1) + '</v></c>' +
      '<c r="D' + (i+1) + '" t="inlineStr"><is><t>样例' + (i+1) + '</t></is></c></row>').join('') +
    '</sheetData><mergeCells><mergeCell ref="A1:A1500"/></mergeCells></worksheet>';
  const parts = [
    ['xl/workbook.xml', book], ['xl/_rels/workbook.xml.rels', links],
    ['xl/styles.xml', styles], ['xl/sharedStrings.xml', strings, {stored:true}],
    ['xl/worksheets/sheet1.xml', list], ['xl/worksheets/sheet2.xml', body],
    ['xl/worksheets/blank.xml', '<x:worksheet xmlns:x="' + ns + '"><x:sheetData/></x:worksheet>']
  ];
  const sheets = await load(parts);
  assert.deepEqual(sheets.map(s => s.name), ['说明 & 样例','学生明细','空表']);
  assert.equal(sheets[0].rows.length, 3);
  assert.equal(sheets[0].rows[2].length, 27);
  assert.deepEqual(sheets[0].rows[0], ['', '星星榜', '星星榜']);
  assert.deepEqual(sheets[0].rows[1], []);
  assert.deepEqual(sheets[0].rows[2].slice(0,8), ['000123','','小苗','结果','','5','FALSE','甲\n乙 & 丙']);
  assert.equal(sheets[0].rows[2][26], '000045');
  assert.equal(sheets[1].rows.length, 1500);
  assert.deepEqual(sheets[1].rows[0], ['虚构班','','000001','样例1']);
  assert.deepEqual(sheets[1].rows[1499], ['虚构班','','001500','样例1500']);
  assert.deepEqual(sheets[2].rows, []);
  const minimal = [
    ['xl/workbook.xml', '<workbook xmlns:r="' + rel + '"><sheets><sheet name="单表" r:id="x"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="x" Target="worksheets/x.xml"/></Relationships>'],
    ['xl/worksheets/x.xml', '<worksheet><sheetData><row><c t="inlineStr"><is><t>青禾</t></is></c><c><v>0088</v></c></row></sheetData></worksheet>']
  ];
  assert.deepEqual(await load(minimal), [{name:'单表', rows:[['青禾','0088']]}]);
  const change = (index, text) => load(parts.map((p, i) => i === index ? [p[0], text] : p));
  await assert.rejects(change(5, '<worksheet><wrong></worksheet>'), /工作簿/);
  await assert.rejects(change(5, body.replace('B1:C1', 'B1:XFD50000')), /过大/);
  await assert.rejects(change(5, body.replace('AA3', 'XFD1048576')), /过大/);
  await assert.rejects(change(5, body.replace('<v>1</v>', '<v>8</v>')), /工作簿/);
  await assert.rejects(change(1, links.replace('worksheets/sheet2.xml','https://example.invalid/外部表.xml')), /外部引用/);
  assert.deepEqual(requests, []);
  console.log('通过 XLSX 多表、1500 行、空列、合并、前导零、缓存公式和错误处理检查，全程无网络请求。');
} finally {
  await browser.close();
}
