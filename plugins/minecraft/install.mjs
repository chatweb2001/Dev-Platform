#!/usr/bin/env node
// Üretilen paketleri Minecraft dünyasına kopyalar ve dünyayı çalıştırmaya hazır hale getirir.
//   node install.mjs out/ <dünya klasörü> [kaynak paketi klasörü]
// Sonra oyunda:  /reload  ve  /function <namespace>:map/build  veya  /function <namespace>:give_<eşya>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [out, world, resDir] = process.argv.slice(2);
if (!out || !world) { console.error('Kullanım: node install.mjs out/ <dünya klasörü> [resourcepacks klasörü]'); process.exit(1); }
const mc = process.platform === 'win32' ? path.join(process.env.APPDATA || '', '.minecraft')
  : process.platform === 'darwin' ? path.join(os.homedir(), 'Library/Application Support/minecraft') : path.join(os.homedir(), '.minecraft');
const rpTarget = resDir || path.join(mc, 'resourcepacks');
for (const d of fs.readdirSync(out, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const target = d.name.endsWith('_datapack') ? path.join(world, 'datapacks', d.name) : d.name.endsWith('_resourcepack') ? path.join(rpTarget, d.name) : null;
  if (!target) continue;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(path.join(out, d.name), target, { recursive: true });
  console.log('Kopyalandı →', target);
}
console.log('\nOyunda: Seçenekler > Kaynak Paketleri\'nden paketi etkinleştir; dünyada /reload yaz.');
