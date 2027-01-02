import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTable, readSheets} from '../public/admin/sheets.js';
import {xlsx} from './sheets-fixture.mjs';

test('粘贴 Excel 保留空行、空列、学号、引号内的换行和联席名单', () => {
  assert.deepEqual(parseTable('\uFEFF打星星榜\r\n\t学号\t学生\t联席\r\n\r\n\t0003\t"小""苗\r\n甲"\t林老师,白老师\r\n\t0101\t乙\t'), [
    ['打星星榜'], ['', '学号', '学生', '联席'], [''], ['', '0003', '小"苗\n甲', '林老师,白老师'], ['', '0101', '乙', '']
  ]);
  assert.deepEqual(parseTable(''), []);
  assert.deepEqual(parseTable('a,\n,,\n,'), [['a', ''], ['', '', ''], ['', '']]);
  assert.deepEqual(parseTable('学号,备注\r009,"带\t制表符"\r010,"多行\n""备注"""'), [
    ['学号', '备注'], ['009', '带\t制表符'], ['010', '多行\n"备注"']
  ]);
  assert.deepEqual(parseTable('sep=;\n学号;联席\n003;甲,乙'), [['学号','联席'], ['003','甲,乙']]);
  assert.deepEqual(parseTable('姓名,公式\n小禾,=2+2'), [['姓名','公式'],['小禾','=2+2']]);
  assert.throws(() => parseTable('学生,备注\n小禾,"漏引号'), /第 2 行/);
  assert.throws(() => parseTable('学生,"错"位'), /分隔符/);
  assert.throws(() => parseTable('\t'.repeat(16384)), /过大/);
});

test('本地文本文件兼容 UTF-8、UTF-16 和传统 Windows 中文编码', async () => {
  const rows = [['学号','学生'],['00001','小禾']];
  const csv = new File(['\uFEFF学号,学生\r\n00001,小禾\r\n'], '春季.一班.CSV');
  assert.deepEqual(await readSheets(csv), [{name:'春季.一班', rows}]);
  const tsv = new File([Buffer.from('\uFEFF学号\t学生\n00001\t小禾','utf16le')], '样例.tsv');
  assert.deepEqual(await readSheets(tsv), [{name:'样例', rows}]);
  const gb = new File([Buffer.from([0xd0,0xa1,0xba,0xcc,44,48,49])], '旧表.txt');
  assert.deepEqual(await readSheets(gb), [{name:'旧表', rows:[['小禾','01']]}]);
});

test('文件错误用中文说明，压缩包先核定容量，再按流校验长度和 CRC', async () => {
  const load = entries => readSheets(new File([xlsx(entries)], '虚构.xlsx'));
  const part = 'xl/workbook.xml';
  await assert.rejects(readSheets(new File(['旧版'], '旧表.XLS')), /另存为 .xlsx/);
  await assert.rejects(readSheets(new File([], '空表.csv')), /空的/);
  await assert.rejects(readSheets(new File(['无效'], '虚构.xlsx')), /工作簿/);
  await assert.rejects(readSheets({name:'大表.xlsx', size:21 * 1024 * 1024}), /20 MB/);
  await assert.rejects(load([[part, '测试', {encrypted:true}]]), /加密/);
  await assert.rejects(load([[part, '测试', {size:17 * 1024 * 1024}]]), /过大/);
  await assert.rejects(load([[part, '测试', {size:1}]]), /大小异常/);
  await assert.rejects(load([[part, '测试', {badCRC:true}]]), /校验/);
  await assert.rejects(load([[part, '<!DOCTYPE workbook><workbook/>']]), /XML/);
  await assert.rejects(load([[part, '测试'],[part, '重复路径']]), /不完整/);
  await assert.rejects(load([[part, '测试'],['../xl/styles.xml', '无效路径']]), /不完整/);
  await assert.rejects(load(Array.from({length:4}, (_, i) => [i + '.xml', '', {size:13 * 1024 * 1024}])), /过大/);
});
