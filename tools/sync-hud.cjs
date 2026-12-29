// 發行前在同一工作區同步瀏覽器與 Electron 共用的讀值器。沒有 --write 時僅檢查。
const fs = require('node:fs');
const path = require('node:path');
const source = path.resolve(__dirname, '../../characast/public/assets/hudReader.mjs');
const dest = path.resolve(__dirname, '../src/renderer/hudReader.mjs');
if (process.argv.includes('--write')) fs.copyFileSync(source, dest);
const read = name => fs.readFileSync(name, 'utf8').replaceAll('\r\n','\n');
if (read(source) !== read(dest)) throw Error('本機辨識器版本不同，請核對後執行 node tools/sync-hud.cjs --write');
console.log('桌面與管理中心的數字讀值器一致');
