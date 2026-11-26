import { createHash } from 'node:crypto';
export function importRowKey(kind, row) {
  const ordered = Object.fromEntries(Object.keys(row).sort().map(k => [k, String(row[k] ?? '').trim()]));
  return createHash('sha256').update(JSON.stringify([kind, ordered])).digest('hex');
}
export function validateSpreadsheetBuffer(file) {
  if (!file?.buffer || file.buffer.length > 2 * 1024 * 1024) throw new Error('Spreadsheet must be at most 2 MB');
  if (!/\.(csv|xlsx|xls)$/i.test(file.originalname || '')) throw new Error('Upload a CSV, XLSX or XLS spreadsheet');
  // Bound decompressed ZIP size before SheetJS processes XLSX entries.
  const data = file.buffer;
  if (/\.xlsx$/i.test(file.originalname)) {
    if (data.readUInt32LE(0) !== 0x04034b50) throw new Error('Invalid XLSX signature');
    let expanded = 0, entries = 0;
    for (let i = 0; i + 46 <= data.length; i++) {
      if (data.readUInt32LE(i) === 0x02014b50) {
        expanded += data.readUInt32LE(i + 24); entries++;
        if (expanded > 20 * 1024 * 1024 || entries > 2000) throw new Error('Spreadsheet expands beyond allowed limits');
      }
    }
    if (!entries) throw new Error('Invalid XLSX archive');
  }
}
