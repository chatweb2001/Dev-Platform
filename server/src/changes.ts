// Yapay zekâ dosya değişikliklerini şu biçimde döndürür; sunucu bunları ayrıştırır.
import type { Change } from './types.js';

export const FILE_PROTOCOL =
  'Dosya değişikliklerini SADECE şu biçimde ver (açıklamayı bu bloklardan ÖNCE yaz):\n' +
  '<file path="yol/dosya.ext">\ntam dosya içeriği\n</file>\n' +
  'Dosya silmek için: <delete path="yol/dosya.ext"/>';

const okPath = (p: string) => !!p && !p.startsWith('/') && !p.includes('..') && !p.includes('\\') && !p.startsWith('.git/');

export function parseChanges(text: string): Change[] {
  const out: Change[] = [];
  const fileRe = /<file path="([^"]+)">\n?([\s\S]*?)\n?<\/file>/g;
  for (let m = fileRe.exec(text); m; m = fileRe.exec(text)) if (okPath(m[1])) out.push({ path: m[1], action: 'write', content: m[2] });
  const delRe = /<delete path="([^"]+)"\s*\/>/g;
  for (let m = delRe.exec(text); m; m = delRe.exec(text)) if (okPath(m[1])) out.push({ path: m[1], action: 'delete', content: '' });
  return out;
}
