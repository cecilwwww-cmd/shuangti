import {crc32, deflateRawSync} from 'node:zlib';

// 仅在内存中组合虚构表格，测试存储、压缩和包损坏三种情况。
export function xlsx(entries) {
  const data = [], directory = [];
  let offset = 0;
  for (const [name, text, options = {}] of entries) {
    const path = Buffer.from(name), bytes = Buffer.from(text);
    const packed = options.stored ? bytes : deflateRawSync(bytes);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(options.encrypted ? 1 : 0x800, 6);
    header.writeUInt16LE(options.stored ? 0 : 8, 8);
    header.writeUInt32LE(options.badCRC ? 1 : crc32(bytes), 14);
    header.writeUInt32LE(packed.length, 18);
    header.writeUInt32LE(options.size ?? bytes.length, 22);
    header.writeUInt16LE(path.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);
    header.copy(record, 6, 4, 30);
    record.writeUInt32LE(offset, 42);
    data.push(header, path, packed);
    directory.push(record, path);
    offset += header.length + path.length + packed.length;
  }
  const index = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...data, index, end]);
}
