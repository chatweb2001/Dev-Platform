import type { Mode } from './types.js';

export interface TaskMessageContext {
  id: string;
  chatId: string;
  mode: Mode;
  repo?: string;
  branch?: string;
  topic?: string;
  prompt: string;
  providers: string[];
  manager?: string;
}

const modeLabels: Record<Mode, string> = {
  single: 'SINGLE',
  team: 'TEAM',
  split: 'SPLIT',
  manager: 'MANAGER',
};

export function buildTaskMessage(
  task: TaskMessageContext,
  currentProvider: string,
  getLabel: (providerId: string) => string,
  appOrigin: string,
): string {
  const participants = [...new Set([
    ...task.providers,
    ...(task.manager ? [task.manager] : []),
  ])];
  const others = participants.filter(id => id !== currentProvider);
  const isManager = task.mode === 'manager' && task.manager === currentProvider;
  const role = isManager
    ? 'Takım yöneticisi'
    : task.mode === 'team' || task.mode === 'split' || task.mode === 'manager'
      ? 'Takım çalışanı'
      : 'AI çalışanı';

  const projectUrl = new URL('/', appOrigin);
  projectUrl.searchParams.set('chat', task.chatId);
  projectUrl.searchParams.set('task', task.id);

  return [
    '# DEV PLATFORM — TAKIM GÖREV MESAJI',
    '',
    `**Mod:** ${modeLabels[task.mode]}`,
    `**Proje:** ${task.topic || task.repo || 'Belirtilmedi'}`,
    `**GitHub deposu:** ${task.repo || 'Belirtilmedi'}`,
    `**Dal:** ${task.branch || 'Belirtilmedi'}`,
    `**Proje bağlantısı:** ${projectUrl.toString()}`,
    '',
    '**Görev:** Aşağıdaki görev açıklamasını esas al.',
    '',
    `**Senin kimliğin:** ${getLabel(currentProvider)} (${currentProvider})`,
    `**Rolün:** ${role}`,
    '',
    '**Diğer takım üyeleri:**',
    ...(others.length ? others.map(id => `- ${getLabel(id)} (${id})`) : ['- Bu görevde başka AI yok.']),
    '',
    `**Ortak proje sohbeti:** ${projectUrl.toString()}`,
    '',
    '## Takım mesajlaşma protokolü',
    '- Yalnızca yukarıda listelenen seçili katılımcılarla iletişim kur.',
    '- Gerekli gördüğünde soru sor; gereksiz veya sonsuz mesajlaşma başlatma.',
    '- Dev Platform bağlantısı aynı kullanıcı oturumuyla korunur; bu bağlantı başka kullanıcılara otomatik erişim yetkisi vermez.',
    '- Eklentisi olmayan bir AI için bağlantıyı yanıtında paylaşabilirsin; bağlantının otomatik okunacağını varsayma. Gerekirse kullanıcı mesajı elle iletir.',
    '- Kimliğini yukarıda belirtilen sağlayıcı hesabı dışında başka bir AI gibi gösterme.',
    '',
    '## GitHub çalışma kuralları',
    '1. Yalnızca yukarıda belirtilen depoda ve dalda çalış.',
    '2. Depoyu incelemeden dosya değiştirme.',
    '3. Takım arkadaşlarının önerilerini değerlendir; çelişkileri gerekçeleriyle karşılaştır.',
    '4. Güvenliği, gizli bilgileri ve veri bütünlüğünü koru.',
    '',
    '## Dosya çıktı biçimi',
    'Dosya değişikliği istenirse tam dosya içeriğini `<file path="yol/dosya.ext"> ... </file>` biçiminde ver; silme işlemi için `<delete path="yol/dosya.ext"/>` kullan. Açıklamayı dosya bloklarından önce yaz.',
    '',
    '**Son hedef:** Takımın birlikte çalışması, birbirine danışması ve tek bir ortak proje sonucu üretmesi.',
  ].join('\n');
}
