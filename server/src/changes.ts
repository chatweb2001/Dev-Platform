// Yapay zekâ dosya değişikliklerini şu biçimde döndürür; sunucu bunları ayrıştırır.
import type { Change } from './types.js';

export const FILE_PROTOCOL =
  'Dosya değişikliklerini SADECE şu biçimde ver (açıklamayı bu bloklardan ÖNCE yaz):\n' +
  '<file path="yol/dosya.ext">\ntam dosya içeriği\n</file>\n' +
  'Dosya silmek için: <delete path="yol/dosya.ext"/>';

const okPath = (p: string) => {
  if (!p || p.length > 500 || p.startsWith('/') || p.includes(String.fromCharCode(92)) || p.includes(':')) return false;
  const parts = p.split('/');
  if (parts.some(x => !x || x === '.' || x === '..' || x === '.git')) return false;
  if (parts.some(x => ['.git', '.devplatform', '.ssh', '.aws', '.azure', 'secrets'].includes(x.toLowerCase()))) return false;
  const base = parts[parts.length - 1].toLowerCase();
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) return false;
  if (['.npmrc', '.pypirc', '.netrc', 'id_rsa', 'id_ed25519', 'credentials.json', 'secrets.json'].includes(base) ||
      ['.pem', '.key', '.p12', '.pfx', '.mobileprovision'].some(ext => base.endsWith(ext))) return false;
      /\\.(pem|key|p12|pfx|mobileprovision)$/i.test(base)) return false;
  return true;
};

export function parseChanges(text: string): Change[] {
  const out: Change[] = [];
  const fileRe = /<file path="([^"]+)">\n?([\s\S]*?)\n?<\/file>/g;
  for (let m = fileRe.exec(text); m && out.length < 30; m = fileRe.exec(text)) if (okPath(m[1])) out.push({ path: m[1], action: 'write', content: m[2] });
  const delRe = /<delete path="([^"]+)"\s*\/>/g;
  for (let m = delRe.exec(text); m && out.length < 30; m = delRe.exec(text)) if (okPath(m[1])) out.push({ path: m[1], action: 'delete', content: '' });
  return out;
}
