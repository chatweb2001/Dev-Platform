#!/usr/bin/env node
// Spec'i ve üretilen paketleri doğrular (komut sınırları, JSON geçerliliği, doku/PNG kontrolü, tarif anahtarları).
//   node test.mjs spec.json out/
import fs from 'node:fs';
import path from 'node:path';
import { build } from './generate.mjs';

const [specPath, out = 'out'] = process.argv.slice(2);
if (!specPath) { console.error('Kullanım: node test.mjs spec.json out/'); process.exit(1); }
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const errors = [], ok = [];
const check = (c, msg) => (c ? ok : errors).push(msg);

const idRe = /^[a-z0-9_]+$/;
check(idRe.test(spec.name || ''), 'name küçük harf/rakam/_ olmalı');
check(idRe.test(spec.namespace || spec.name || ''), 'namespace küçük harf/rakam/_ olmalı');
const ids = new Set();
for (const g of ['items', 'blocks']) for (const it of spec[g] || []) {
  check(idRe.test(it.id || ''), `${g}: geçersiz id "${it.id}"`);
  check(!ids.has(it.id), `${g}: tekrar eden id "${it.id}"`); ids.add(it.id);
  const r = it.recipe;
  if (r?.type === 'shaped') {
    const chars = new Set(r.pattern.join('').replace(/ /g, ''));
    for (const c of chars) check(r.key?.[c], `${it.id}: tarifte "${c}" için key yok`);
    check(r.pattern.length <= 3 && r.pattern.every(l => l.length <= 3), `${it.id}: tarif 3x3'ü aşamaz`);
  }
}
for (const a of spec.animations || []) check(ids.has(a.target), `animasyon hedefi yok: ${a.target}`);
for (const op of spec.structure?.ops || []) if (op.fill) {
  const [x1, y1, z1, x2, y2, z2] = op.fill;
  const vol = (Math.abs(x2 - x1) + 1) * (Math.abs(y2 - y1) + 1) * (Math.abs(z2 - z1) + 1);
  check(vol <= 32768, `fill hacmi ${vol} > 32768 (Minecraft sınırı)`);
}
if (spec.map) check(['small', 'large'].includes(spec.map.size) || Number(spec.map.size) <= 256, 'harita boyutu small|large|≤256 olmalı (forceload sınırı)');

build(specPath, out);
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
for (const f of walk(out)) {
  if (f.endsWith('.json') || f.endsWith('.mcmeta')) { try { JSON.parse(fs.readFileSync(f, 'utf8')); ok.push(f); } catch { errors.push('Geçersiz JSON: ' + f); } }
  if (f.endsWith('.png')) { const b = fs.readFileSync(f); check(b.subarray(1, 4).toString() === 'PNG', 'Geçersiz PNG: ' + f); }
  if (f.endsWith('.mcfunction')) {
    const n = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length;
    check(n <= 65536, `${f}: ${n} komut (zincir sınırı 65536)`);
  }
}
console.log(`${ok.length} kontrol geçti, ${errors.length} hata`);
errors.forEach(e => console.log('  ✘', e));
process.exit(errors.length ? 1 : 0);
