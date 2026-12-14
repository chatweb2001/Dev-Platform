#!/usr/bin/env node
// Minecraft Java (1.21.4+) için kaynak paketi (resource pack) + veri paketi (data pack) üretir.
//   node generate.mjs spec.json out/            -> paketleri ve out/preview.html'i üretir
//   node generate.mjs spec.json out/ --watch    -> spec değiştikçe yeniden üretir (anlık görüntüleme: preview.html'i yenile)
// Not: saf veri/kaynak paketleriyle GERÇEK yeni blok/eşya eklenemez. Eşyalar item_model bileşeniyle,
// bloklar item_display varlıklarıyla, zırhlar equippable bileşeniyle yapılır. Gerçek bloklar için Fabric/NeoForge modu gerekir.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

// ---------- PNG yazıcı (bağımlılıksız) ----------
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcT[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, c]);
}
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- Doku üretimi ----------
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const hash = s => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

function paint(rgba, w, h, yOff, tex, id, frame, kind) {
  const [c0, c1] = (tex.colors || ['#888888', '#cccccc']).map(hex);
  const r = rng(hash(id) + frame * 977);
  const pat = tex.pattern || (kind === 'block' ? 'noise' : 'gem');
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let col = null;
    switch (pat) {
      case 'solid': col = c0; break;
      case 'checker': col = ((x >> 2) + (y >> 2)) % 2 ? c0 : c1; break;
      case 'stripes': col = ((x + y + frame * 2) >> 1) % 2 ? c0 : c1; break;
      case 'noise': col = mix(c0, c1, r()); break;
      case 'gem': { const d = Math.abs(x - (w - 1) / 2) + Math.abs(y - (h - 1) / 2); if (d < w * 0.45) col = mix(c0, c1, Math.min(1, Math.max(0, (x + y) / (w + h - 2) + (r() - 0.5) * 0.15))); break; }
      case 'ingot': if (y >= 4 && y <= 11 && x >= 2 && x <= 13) col = mix(c0, c1, (y - 4) / 8); break;
      default: col = c0;
    }
    if (col) { const o = ((yOff + y) * w + x) * 4; rgba[o] = col[0]; rgba[o + 1] = col[1]; rgba[o + 2] = col[2]; rgba[o + 3] = 255; }
  }
}
function texture(tex, id, kind, frames = 1, w = 16, h = 16) {
  const rgba = new Uint8Array(w * h * frames * 4);
  for (let f = 0; f < frames; f++) paint(rgba, w, h, f * h, tex, id, f, kind);
  return png(w, h * frames, rgba);
}

// ---------- Arazi gürültüsü ----------
function heightFn(seed) {
  const g = (x, z) => rng(hash(`${seed}:${x}:${z}`))();
  const smooth = t => t * t * (3 - 2 * t);
  const noise = (x, z) => {
    const x0 = Math.floor(x), z0 = Math.floor(z), tx = smooth(x - x0), tz = smooth(z - z0);
    const a = g(x0, z0), b = g(x0 + 1, z0), c = g(x0, z0 + 1), d = g(x0 + 1, z0 + 1);
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  };
  return (x, z) => 60 + (noise(x / 32, z / 32) * 0.6 + noise(x / 12, z / 12) * 0.3 + noise(x / 5, z / 5) * 0.1) * 28 - 10;
}

// ---------- Ana üretim ----------
export function build(specPath, outDir) {
  const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
  const specDir = path.dirname(path.resolve(specPath));
  const name = spec.name, ns = spec.namespace || spec.name;
  const pf = { data: 61, resource: 46, ...(spec.packFormat || {}) };
  const base = spec.baseItem || 'minecraft:paper';
  const rp = path.join(outDir, `${name}_resourcepack`), dp = path.join(outDir, `${name}_datapack`);
  fs.rmSync(rp, { recursive: true, force: true }); fs.rmSync(dp, { recursive: true, force: true });
  const put = (root, rel, data) => {
    const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 2));
  };
  const R = (rel, d) => put(rp, rel, d), D = (rel, d) => put(dp, rel, d);
  const clean = s => String(s).replace(/['"\\]/g, '’');
  const anim = Object.fromEntries((spec.animations || []).map(a => [a.target, a]));
  const preview = { name, ns, textures: [], voxels: [], sounds: [], warnings: [] };
  const warn = m => { preview.warnings.push(m); console.warn('UYARI:', m); };

  R('pack.mcmeta', { pack: { pack_format: pf.resource, description: `${name} kaynak paketi` } });
  D('pack.mcmeta', { pack: { pack_format: pf.data, description: `${name} veri paketi` } });
  D('data/minecraft/tags/function/load.json', { values: [`${ns}:load`] });
  const loadLines = [`tellraw @a {"text":"[${name}] veri paketi yüklendi","color":"green"}`];

  const addTex = (kind, id, tex, w = 16, h = 16) => {
    const a = anim[id], frames = a ? a.frames : 1;
    R(`assets/${ns}/textures/${kind}/${id}.png`, texture(tex, id, kind === 'block' ? 'block' : 'item', frames, w, h));
    if (a) R(`assets/${ns}/textures/${kind}/${id}.png.mcmeta`, { animation: { frametime: a.frametime || 4 } });
    preview.textures.push({ id, kind, frames, frametime: a?.frametime || 4, data: texture(tex, id, kind === 'block' ? 'block' : 'item', frames, w, h).toString('base64') });
  };
  const itemDef = (id, model) => R(`assets/${ns}/items/${id}.json`, { model: { type: 'minecraft:model', model } });
  const recipe = (it, resultComponents) => {
    if (!it.recipe) return;
    const result = { id: base, count: it.recipe.count || 1, components: resultComponents };
    const r = it.recipe.type === 'shapeless'
      ? { type: 'minecraft:crafting_shapeless', category: 'misc', ingredients: it.recipe.ingredients, result }
      : { type: 'minecraft:crafting_shaped', category: 'misc', pattern: it.recipe.pattern, key: it.recipe.key, result };
    D(`data/${ns}/recipe/${it.id}.json`, r);
  };

  // Eşyalar
  for (const it of spec.items || []) {
    addTex('item', it.id, it.texture || {});
    R(`assets/${ns}/models/item/${it.id}.json`, { parent: 'minecraft:item/generated', textures: { layer0: `${ns}:item/${it.id}` } });
    itemDef(it.id, `${ns}:item/${it.id}`);
    D(`data/${ns}/function/give_${it.id}.mcfunction`, `give @s ${base}[minecraft:item_model="${ns}:${it.id}",minecraft:item_name='{"text":"${clean(it.name || it.id)}"}']\n`);
    recipe(it, { 'minecraft:item_model': `${ns}:${it.id}`, 'minecraft:item_name': it.name || it.id });
  }
  // Bloklar (item_display ile yerleştirilir)
  for (const b of spec.blocks || []) {
    addTex('block', b.id, b.texture || {});
    R(`assets/${ns}/models/block/${b.id}.json`, { parent: 'minecraft:block/cube_all', textures: { all: `${ns}:block/${b.id}` } });
    itemDef(b.id, `${ns}:block/${b.id}`);
    D(`data/${ns}/function/give_${b.id}.mcfunction`, `give @s ${base}[minecraft:item_model="${ns}:${b.id}",minecraft:item_name='{"text":"${clean(b.name || b.id)}"}']\n`);
    D(`data/${ns}/function/place_${b.id}.mcfunction`,
      `summon minecraft:item_display ~0.5 ~0.5 ~0.5 {item:{id:"${base}",count:1,components:{"minecraft:item_model":"${ns}:${b.id}"}},item_display:"head",transformation:{left_rotation:[0f,0f,0f,1f],right_rotation:[0f,0f,0f,1f],translation:[0f,0f,0f],scale:[2f,2f,2f]},Tags:["${ns}_block"]}\n`);
    recipe(b, { 'minecraft:item_model': `${ns}:${b.id}`, 'minecraft:item_name': b.name || b.id });
  }
  // Zırh (equippable bileşeni, 1.21.2+)
  const pieces = [['helmet', 'head', 3], ['chestplate', 'chest', 8], ['leggings', 'legs', 6], ['boots', 'feet', 3]];
  for (const a of spec.armor || []) {
    const tex = { pattern: 'noise', colors: a.colors };
    R(`assets/${ns}/textures/entity/equipment/humanoid/${a.id}.png`, texture(tex, a.id, 'block', 1, 64, 32));
    R(`assets/${ns}/textures/entity/equipment/humanoid_leggings/${a.id}.png`, texture(tex, a.id + '_l', 'block', 1, 64, 32));
    R(`assets/${ns}/equipment/${a.id}.json`, { layers: { humanoid: [{ texture: `${ns}:${a.id}` }], humanoid_leggings: [{ texture: `${ns}:${a.id}` }] } });
    for (const [piece, slot, def] of pieces) {
      const pid = `${a.id}_${piece}`;
      addTex('item', pid, { pattern: 'ingot', colors: a.colors });
      R(`assets/${ns}/models/item/${pid}.json`, { parent: 'minecraft:item/generated', textures: { layer0: `${ns}:item/${pid}` } });
      itemDef(pid, `${ns}:item/${pid}`);
      const attr = `[{type:"minecraft:armor",id:"${ns}:${pid}",amount:${a.defense?.[piece] ?? def},operation:"add_value",slot:"${slot}"}]`;
      D(`data/${ns}/function/give_${pid}.mcfunction`,
        `give @s ${base}[minecraft:item_model="${ns}:${pid}",minecraft:item_name='{"text":"${clean(a.name || a.id)} ${piece}"}',minecraft:max_stack_size=1,minecraft:equippable={slot:"${slot}",asset_id:"${ns}:${a.id}"},minecraft:attribute_modifiers=${attr}]\n`);
    }
    D(`data/${ns}/function/give_${a.id}_armor.mcfunction`, pieces.map(p => `function ${ns}:give_${a.id}_${p[0]}`).join('\n') + '\n');
  }
  // Sesler
  const sj = {};
  for (const s of spec.sounds || []) {
    const src = path.resolve(specDir, s.file || '');
    if (s.file && fs.existsSync(src)) {
      R(`assets/${ns}/sounds/${s.id}.ogg`, fs.readFileSync(src));
      sj[s.id] = { sounds: [`${ns}:${s.id}`] };
      D(`data/${ns}/function/play_${s.id}.mcfunction`, `playsound ${ns}:${s.id} master @a ~ ~ ~ 1 1\n`);
      preview.sounds.push({ id: s.id, src: `${name}_resourcepack/assets/${ns}/sounds/${s.id}.ogg` });
    } else warn(`ses dosyası yok, atlandı: ${s.file}`);
  }
  if (Object.keys(sj).length) R(`assets/${ns}/sounds.json`, sj);

  // Dünya (düz üretici ile özel boyut)
  if (spec.world) {
    const w = spec.world, total = w.layers.reduce((n, l) => n + l.height, 0);
    D(`data/${ns}/dimension/${w.name}.json`, {
      type: 'minecraft:overworld',
      generator: { type: 'minecraft:flat', settings: { biome: w.biome || 'minecraft:plains', features: false, lakes: false, layers: w.layers, structure_overrides: [] } },
    });
    D(`data/${ns}/function/goto_${w.name}.mcfunction`, `execute in ${ns}:${w.name} run tp @s 0 ${-64 + total + 1} 0\n`);
  }

  // Harita (büyük/küçük arazi): forceload + zamanlanmış parçalar
  if (spec.map) {
    const size = spec.map.size === 'large' ? 256 : spec.map.size === 'small' ? 64 : Number(spec.map.size) || 64;
    const ox = spec.map.origin?.[0] ?? 0, oz = spec.map.origin?.[1] ?? 0, water = spec.map.water ?? 62;
    const H = heightFn(spec.map.seed ?? 1);
    const cmds = [];
    for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) {
      const h = Math.round(H(x, z)), X = ox + x, Z = oz + z;
      cmds.push(`fill ${X} 40 ${Z} ${X} ${h - 3} ${Z} ${spec.map.base || 'minecraft:stone'}`);
      cmds.push(`fill ${X} ${h - 2} ${Z} ${X} ${h - 1} ${Z} minecraft:dirt`);
      cmds.push(`setblock ${X} ${h} ${Z} ${h <= water ? 'minecraft:sand' : (spec.map.top || 'minecraft:grass_block')}`);
      if (h < water) cmds.push(`fill ${X} ${h + 1} ${Z} ${X} ${water} ${Z} minecraft:water`);
    }
    const per = 3000, parts = Math.ceil(cmds.length / per);
    for (let i = 0; i < parts; i++) {
      const tail = i + 1 < parts ? `schedule function ${ns}:map/part_${i + 1} 1t` : `forceload remove ${ox} ${oz} ${ox + size - 1} ${oz + size - 1}\ntellraw @a {"text":"[${name}] harita hazır","color":"green"}`;
      D(`data/${ns}/function/map/part_${i}.mcfunction`, cmds.slice(i * per, (i + 1) * per).join('\n') + '\n' + tail + '\n');
    }
    D(`data/${ns}/function/map/build.mcfunction`,
      `forceload add ${ox} ${oz} ${ox + size - 1} ${oz + size - 1}\ntellraw @a {"text":"[${name}] ${size}x${size} harita üretiliyor (${parts} parça)","color":"yellow"}\nschedule function ${ns}:map/part_0 20t\n`);
    const step = Math.max(1, Math.floor(size / 40));
    for (let x = 0; x < size; x += step) for (let z = 0; z < size; z += step) {
      const h = Math.round(H(x, z)); preview.voxels.push([x / step, 0, z / step, h <= water ? 'minecraft:water' : 'minecraft:grass_block', (Math.max(h, water) - 40) / step / 1.5]);
    }
  }

  // Yapı (komutla inşa)
  if (spec.structure) {
    const lines = [];
    for (const op of spec.structure.ops) {
      if (op.fill) {
        const [x1, y1, z1, x2, y2, z2] = op.fill;
        lines.push(`fill ~${x1} ~${y1} ~${z1} ~${x2} ~${y2} ~${z2} ${op.block}${op.hollow ? ' hollow' : ''}`);
        const bx = [Math.min(x1, x2), Math.max(x1, x2)], by = [Math.min(y1, y2), Math.max(y1, y2)], bz = [Math.min(z1, z2), Math.max(z1, z2)];
        for (let x = bx[0]; x <= bx[1]; x++) for (let y = by[0]; y <= by[1]; y++) for (let z = bz[0]; z <= bz[1]; z++) {
          if (op.hollow && x > bx[0] && x < bx[1] && y > by[0] && y < by[1] && z > bz[0] && z < bz[1]) continue;
          if (preview.voxels.length < 20000) preview.voxels.push([x, y, z, op.block, 1, op.block === 'minecraft:air' ? 'air' : '']);
        }
      } else if (op.set) {
        lines.push(`setblock ~${op.set[0]} ~${op.set[1]} ~${op.set[2]} ${op.block}`);
        preview.voxels.push([op.set[0], op.set[1], op.set[2], op.block, 1, op.block === 'minecraft:air' ? 'air' : '']);
      }
    }
    D(`data/${ns}/function/build_${spec.structure.name}.mcfunction`, lines.join('\n') + '\n');
    // hava ile silinen blokları önizlemeden çıkar
    const key = v => v.slice(0, 3).join(',');
    const last = new Map(); preview.voxels.forEach(v => { if (v[5] !== undefined) last.set(key(v), v); });
    preview.voxels = preview.voxels.filter(v => v[5] === undefined || (last.get(key(v)) === v && v[5] !== 'air'));
  }
  D(`data/${ns}/function/load.mcfunction`, loadLines.join('\n') + '\n');

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'preview.html'), previewHtml(preview));
  console.log(`✔ ${rp}\n✔ ${dp}\n✔ ${path.join(outDir, 'preview.html')}`);
  return preview;
}

// ---------- Önizleme (izometrik yapı + doku/animasyon galerisi + ses) ----------
function previewHtml(p) {
  const data = JSON.stringify(p).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="tr"><meta charset="utf-8"><title>${p.name} önizleme</title>
<style>body{font:14px system-ui;margin:12px;background:#1b1b1f;color:#eee}canvas{background:#2a2a31;border-radius:8px;max-width:100%}
.t{display:inline-block;margin:6px;text-align:center}.t canvas{image-rendering:pixelated;background:#444}</style>
<h3>${p.name}</h3><div id="warn" style="color:#fc6"></div>
<h4>Yapı / harita (izometrik)</h4><canvas id="c" width="900" height="520"></canvas>
<h4>Dokular (animasyonlular oynar)</h4><div id="tex"></div><h4>Sesler</h4><div id="snd"></div>
<script>
const P=${data};
document.getElementById('warn').textContent=P.warnings.join(' | ');
const colors={'minecraft:stone':'#8b8b8b','minecraft:grass_block':'#5da03a','minecraft:dirt':'#7a5230','minecraft:water':'#3b6fd8','minecraft:sand':'#dccf8f','minecraft:stone_bricks':'#7d7d7d','minecraft:dark_oak_planks':'#3e2a14','minecraft:torch':'#ffcc33','minecraft:oak_planks':'#a98650','minecraft:glass':'#bfe6ff'};
const col=b=>colors[b]||('hsl('+(([...b].reduce((h,c)=>h*31+c.charCodeAt(0)|0,7)>>>0)%360)+',45%,50%)');
const shade=(c,f)=>{const d=document.createElement('canvas').getContext('2d');d.fillStyle=c;d.fillRect(0,0,1,1);const [r,g,b]=d.getImageData(0,0,1,1).data;return 'rgb('+Math.round(r*f)+','+Math.round(g*f)+','+Math.round(b*f)+')'};
const cv=document.getElementById('c'),g=cv.getContext('2d');
if(P.voxels.length){
  const vs=P.voxels.slice().sort((a,b)=>(a[0]+a[2])-(b[0]+b[2])||a[1]-b[1]);
  const proj=(x,y,z)=>[(x-z)*0.866,(x+z)*0.5-y];
  let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
  for(const v of vs){const hh=v[4]||1;for(const [dx,dy,dz] of [[0,0,0],[1,hh,0],[0,hh,1],[1,0,1],[1,hh,1],[0,0,1]]){const [px,py]=proj(v[0]+dx,v[1]+dy,v[2]+dz);x0=Math.min(x0,px);x1=Math.max(x1,px);y0=Math.min(y0,py);y1=Math.max(y1,py);}}
  const S=Math.min(860/(x1-x0||1),480/(y1-y0||1)),T=(x,y,z)=>{const [px,py]=proj(x,y,z);return [(px-x0)*S+20,(py-y0)*S+20]};
  const poly=(pts,c)=>{g.beginPath();pts.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();g.fillStyle=c;g.fill();};
  for(const v of vs){const [x,y,z,b,h]=v,hh=h||1,c=col(b);
    poly([T(x,y+hh,z),T(x+1,y+hh,z),T(x+1,y+hh,z+1),T(x,y+hh,z+1)],c);
    poly([T(x,y,z+1),T(x+1,y,z+1),T(x+1,y+hh,z+1),T(x,y+hh,z+1)],shade(c,0.75));
    poly([T(x+1,y,z),T(x+1,y,z+1),T(x+1,y+hh,z+1),T(x+1,y+hh,z)],shade(c,0.55));}
}else{g.fillStyle='#888';g.fillText('Yapı veya harita tanımlı değil',20,30);}
const texBox=document.getElementById('tex');
for(const t of P.textures){const img=new Image();img.src='data:image/png;base64,'+t.data;
  const wrap=document.createElement('div');wrap.className='t';const c=document.createElement('canvas');c.width=128;c.height=128;wrap.append(c,document.createElement('br'),t.id+(t.frames>1?' (animasyon)':''));texBox.append(wrap);
  img.onload=()=>{const w=img.width,h=img.width===64?32:16;let f=0;const d=c.getContext('2d');d.imageSmoothingEnabled=false;
    const draw=()=>{d.clearRect(0,0,128,128);d.drawImage(img,0,f*h,w,h,0,0,128,128*h/w);f=(f+1)%t.frames};draw();if(t.frames>1)setInterval(draw,t.frametime*50);}}
document.getElementById('snd').innerHTML=P.sounds.map(s=>s.id+' <audio controls src="'+s.src+'"></audio>').join('<br>')||'—';
</script></html>`;
}

// ---------- CLI ----------
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [spec, out = 'out'] = process.argv.slice(2).filter(a => !a.startsWith('--'));
  if (!spec) { console.error('Kullanım: node generate.mjs spec.json out/ [--watch]'); process.exit(1); }
  build(spec, out);
  if (process.argv.includes('--watch')) {
    let t; console.log('İzleniyor... (preview.html\'i tarayıcıda yenile)');
    fs.watch(spec, () => { clearTimeout(t); t = setTimeout(() => { try { build(spec, out); } catch (e) { console.error('Hata:', e.message); } }, 300); });
  }
}
