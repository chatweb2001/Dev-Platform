// AI çalışma kipleri ve görev içi, kayıtlı takım konuşması.
import { randomUUID } from 'node:crypto';
import { FILE_PROTOCOL } from './changes.js';
import { config } from './config.js';
import { buildTaskMessage } from './task-message.js';
import { getProvider } from './providers.js';
import { addRoomMessage, attachPermissionTask, createAiPermissionRequest, hasPermanentAiGrant } from './collaboration.js';
import { addTaskEvent, saveTask } from './store.js';
import type { ChatMsg, SubTask, Task, TaskEventScope, TaskSpeakerRole } from './types.js';

const extras = new WeakMap<Task, string>();
export const setExtra = (t: Task, s: string) => { extras.set(t, s); };

const MAX_PEER_QUESTIONS_PER_TASK = 12;
const MAX_PEER_QUESTIONS_PER_REPLY = 3;
const peerTag = /\[\[ASK_AI\s+provider="([^"]+)"\s+scope="(task|general)"\]\]([\s\S]*?)\[\[\/ASK_AI\]\]/g;
const mk = (provider: string, prompt: string): SubTask => ({
  id: randomUUID(), provider, prompt, status: 'queued',
});

const managerId = (t: Task) => t.mode === 'manager' ? (t.manager ?? t.providers[0]) : '';
const participants = (t: Task) => [...new Set([...t.providers, ...(t.manager ? [t.manager] : [])])];
const providerLabel = (id: string, t: Task) => getProvider(id, t.userId)?.label ?? id;
const roleOf = (id: string, t: Task): TaskSpeakerRole =>
  id === managerId(t) && t.mode === 'manager' ? 'manager' : 'agent';

function post(
  t: Task,
  kind: 'status' | 'message' | 'question' | 'answer' | 'system',
  senderId: string,
  content: string,
  options: { recipientId?: string; scope?: TaskEventScope; role?: TaskSpeakerRole } = {},
) {
  const recipientId = options.recipientId;
  const event = addTaskEvent(t, {
    kind,
    senderId,
    senderLabel: senderId === 'system' ? 'Dev Platform' : providerLabel(senderId, t),
    senderRole: options.role ?? (senderId === 'system' ? 'system' : roleOf(senderId, t)),
    ...(recipientId ? {
      recipientId,
      recipientLabel: providerLabel(recipientId, t),
    } : {}),
    scope: options.scope ?? 'task',
    content: content.slice(0, 12000),
  });
  if (kind === 'message' || kind === 'question' || kind === 'answer') {
    const recipient = recipientId ? ' → ' + providerLabel(recipientId, t) : '';
    addRoomMessage({
      chatId: t.chatId,
      senderId,
      senderName: event.senderLabel,
      senderRole: 'ai',
      content: (kind === 'question' ? 'Soru' : kind === 'answer' ? 'Yanıt' : 'Mesaj') +
        recipient + '\n' + content.slice(0, 10000),
    });
  }
  return event;
}

function collaborationInstructions(t: Task, currentProvider: string) {
  const choices = participants(t).filter(id => id !== currentProvider);
  return [
    buildTaskMessage(
      t,
      currentProvider,
      id => providerLabel(id, t),
      config.webOrigins[0] ?? `http://localhost:${config.port}`,
    ),
    'DEV PLATFORM TAKIM MESAJI PROTOKOLÜ:',
    t.peerQuestions === false
      ? 'Bu görevde AI-AI mesajlaşması kullanıcı tarafından kapatıldı. Takım arkadaşlarına soru gönderme; tek başına çalış.'
      : 'Gerekli gördüğünde seçili takım arkadaşına soru sorabilirsin. Soru sormak zorunlu değildir; gerçekten ihtiyaç yoksa soru üretme.',
    'Bir AI arkadaşına mesaj göndermek için cevabına şu bloğu ekle:',
    '[[ASK_AI provider="TAM_SAGLAYICI_KIMLIGI" scope="task"]]Sorun veya mesajın[[/ASK_AI]]',
    t.generalQuestions === true
      ? 'scope "task" görevle ilgili, "general" görev dışı/genel bilgi içindir. Genel soruları yalnızca işe yarar olduğunda kullan.'
      : 'Yalnızca scope="task" kullan. Görev dışı/genel sorular kapalıdır; görevle ilgisi olmayan bir şey sorma.',
    'Sadece aşağıdaki seçili katılımcılara mesaj gönderebilirsin. Başka kimlik uydurma:',
    choices.length ? choices.map(id => `- ${id} (${providerLabel(id, t)})`).join('\n') : '- Bu görevde başka AI yok.',
    'Mesaj bloğunun dışındaki metin normal cevabındır. Bir soru göndermeden de doğrudan cevap verebilirsin.',
    'Dev Platform soruyu hedef AIya yönlendirir ve yanıtı sana geri getirir. En fazla birkaç gerekli soru kullan; sonsuz konuşma başlatma.',
    ...(t.shareId ? [
      'Proje sahibinin açıkça karar vermesi veya ek izin vermesi gerekiyorsa işlem yapma ve şu ASK_OWNER bloğunu tek başına veya cevabının sonunda üret:',
      '[[ASK_OWNER]]',
      '{"question":"Proje sahibine sorulacak açık soru","capability":"ai.run|project.edit|github.commit","task":"Onaydan sonra yürütülecek net görev","choices":[{"id":"once","label":"Ekranda aynen görünmesini istediğin seçenek metni","effect":"once"},{"id":"always","label":"Başka bir seçenek metni","effect":"always"},{"id":"deny","label":"Reddetme seçeneği metni","effect":"deny"}]}',
      '[[/ASK_OWNER]]',
      '1-12 seçenek kullanabilirsin. Her label kullanıcının ekranında aynen gösterilir. effect yalnızca once, always veya deny olabilir. always yalnızca bu davet bağlantısında ve belirtilen yetki türünde kalıcı tercih oluşturur. İzin verilmeden kod değiştirme, commit veya yetki kapsamını genişletme.'
    ] : []),
  ].join('\n');
}

async function askRaw(t: Task, provider: string, prompt: string, history: ChatMsg[]): Promise<string> {
  const p = getProvider(provider, t.userId);
  if (!p) throw new Error(`Bilinmeyen veya bağlı olmayan sağlayıcı: ${provider}`);
  const full = [
    collaborationInstructions(t, provider),
    extras.get(t),
    prompt,
    t.edit || t.autoCommit ? FILE_PROTOCOL : '',
  ].filter(Boolean).join('\n\n');
  return p.complete(
    [...history, { role: 'user', content: full }],
    { repo: t.repo, topic: t.topic, userId: t.userId },
  );
}

function extractPeerQuestions(text: string) {
  const questions: { provider: string; scope: TaskEventScope; content: string }[] = [];
  let match: RegExpExecArray | null;
  peerTag.lastIndex = 0;
  while ((match = peerTag.exec(text)) !== null) {
    questions.push({
      provider: match[1],
      scope: match[2] as TaskEventScope,
      content: match[3].trim(),
    });
    if (questions.length >= MAX_PEER_QUESTIONS_PER_REPLY) break;
  }
  peerTag.lastIndex = 0;
  return questions;
}

function cleanPeerTags(text: string) {
  return text.replace(peerTag, '').replace(/\n{3,}/g, '\n\n').trim();
}
function cleanOwnerPermission(text: string) {
  return text.replace(/\[\[ASK_OWNER\]\][\s\S]*?\[\[\/ASK_OWNER\]\]/g, '').trim();
}

export function extractOwnerPermission(text: string) {
  const match = text.match(/\[\[ASK_OWNER\]\]([\s\S]*?)\[\[\/ASK_OWNER\]\]/);
  if (!match) return null;
  let value: any;
  try { value = JSON.parse(match[1].trim()); }
  catch { throw new Error('AI tarafından üretilen ASK_OWNER JSON bloğu geçersiz.'); }
  const capabilities = ['ai.run', 'project.edit', 'github.commit'];
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      typeof value.question !== 'string' || !value.question.trim() || value.question.length > 4000 ||
      (value.task !== undefined && (typeof value.task !== 'string' || !value.task.trim() || value.task.length > 30000)) ||
      !capabilities.includes(value.capability) ||
      !Array.isArray(value.choices) || value.choices.length < 1 || value.choices.length > 12) {
    throw new Error('AI ASK_OWNER bloğunda soru, yetki türü ve 1-12 seçenek gerekli.');
  }
  const choices = value.choices.map((choice: any, index: number) => ({
    id: typeof choice?.id === 'string' && /^[a-z0-9_-]{1,32}$/.test(choice.id)
      ? choice.id : 'choice-' + (index + 1),
    label: typeof choice?.label === 'string' ? choice.label : '',
    effect: choice?.effect,
  }));
  if (choices.some((choice: any) => !choice.label.trim() || choice.label.length > 240 ||
      !['once', 'always', 'deny'].includes(choice.effect)) ||
      new Set(choices.map((choice: any) => choice.id)).size !== choices.length) {
    throw new Error('AI ASK_OWNER seçeneklerinin kimliği, görünen metni ve etkisi geçersiz.');
  }
  return {
    question: value.question.trim(),
    capability: value.capability as string,
    task: typeof value.task === 'string' ? value.task.trim() : '',
    choices,
  };
}


async function askCollaboratively(
  t: Task,
  provider: string,
  prompt: string,
  history: ChatMsg[],
): Promise<string> {
  let result = await askRaw(t, provider, prompt, history);
  if (t.shareId) {
    const ownerRequest = extractOwnerPermission(result);
    if (ownerRequest) {
      const alreadyApproved = t.approvedCapabilities?.includes(ownerRequest.capability) ||
        hasPermanentAiGrant(t.shareId, ownerRequest.capability);
      const approvedTask = ownerRequest.task || prompt || t.prompt;
      if (alreadyApproved) {
        const continued = await askRaw(t, provider, [
          'Proje sahibi bu işlem türüne bu proje/davet kapsamı için izin verdi.',
          'İzin sorusu: ' + ownerRequest.question,
          'Onaylanmış görev: ' + approvedTask,
          'Bu onay yalnızca ' + ownerRequest.capability + ' işlem türünü kapsar.',
          'ASK_OWNER bloğu üretme. Yetki kapsamını genişletmeden onaylanan işi gerçekleştir ve sonucu bildir.',
        ].join('\n\n'), history);
        result = cleanOwnerPermission(continued);
        post(t, 'message', provider, result || 'Onaylanan işlem tamamlandı.');
        return result;
      }
      const requesterName = providerLabel(provider, t);
      const request = createAiPermissionRequest({
        chatId: t.chatId, ownerId: t.userId, shareId: t.shareId,
        requesterId: provider, requesterName,
        prompt: approvedTask,
        question: ownerRequest.question,
        providers: participants(t), mode: t.mode,
        manager: t.manager,
        subtasks: t.subtasks?.map(s => ({ provider:s.provider, prompt:s.prompt })),
        capability: ownerRequest.capability,
        edit: ownerRequest.capability !== 'ai.run',
        autoCommit: ownerRequest.capability === 'github.commit',
        choices: ownerRequest.choices,
      });
      attachPermissionTask(request.id, t.id);
      t.waitingForPermission = true;
      saveTask(t);
      post(t, 'question', provider, ownerRequest.question, { role: roleOf(provider, t) });
      post(t, 'status', provider, 'Proje sahibinden izin yanıtı bekleniyor.');
      return 'Proje sahibine izin isteği gönderildi: ' + ownerRequest.question +
        ' (İstek: ' + request.id.slice(0, 8) + ')';
    }
  }
  if (t.peerQuestions === false) {
    result = cleanPeerTags(result);
    post(t, 'message', provider, result || 'AI boş yanıt döndürdü.');
    return result;
  }
  const requests = extractPeerQuestions(result);
  const allowed = new Set(participants(t));
  const replies: string[] = [];
  let used = (t.events ?? []).filter(event => event.kind === 'question').length;

  for (const question of requests) {
    if (used >= MAX_PEER_QUESTIONS_PER_TASK) break;
    if (!question.content || question.content.length > 4000 ||
        (question.scope === 'general' && t.generalQuestions !== true) ||
        !allowed.has(question.provider) || question.provider === provider) continue;
    if (!getProvider(question.provider, t.userId)) continue;

    used++;
    post(t, 'question', provider, question.content, {
      recipientId: question.provider,
      scope: question.scope,
    });
    post(t, 'status', question.provider,
      `${providerLabel(provider, t)} adlı AI'dan gelen ${question.scope === 'task' ? 'görev' : 'genel'} sorusunu yanıtlıyor.`,
    );

    try {
      const answer = await askRaw(
        t,
        question.provider,
        [
          `Takım arkadaşı ${providerLabel(provider, t)} sana bir ${question.scope === 'task' ? 'görev' : 'genel'} sorusu gönderdi.`,
          `Soru: ${question.content}`,
          'Kısa, doğrudan ve gerekçeli cevap ver. Yeni bir soru zinciri başlatma; yalnızca soruyu yanıtla.',
        ].join('\n\n'),
        [],
      );
      post(t, 'answer', question.provider, answer, {
        recipientId: provider,
        scope: question.scope,
      });
      replies.push(`${providerLabel(question.provider, t)} yanıtı (${question.scope}):\n${answer}`);
    } catch (error) {
      post(t, 'status', question.provider, `Yanıt gönderilemedi: ${(error as Error).message}`);
    }
  }

  result = cleanPeerTags(result);
  if (replies.length) {
    result = await askRaw(
      t,
      provider,
      [
        'Takım arkadaşlarından gelen yanıtları değerlendirdin. Gerekliyse cevabını düzelt ve şimdi kullanıcıya sunacağın nihai cevabı yaz.',
        'Yanıtlar:',
        replies.join('\n\n---\n\n'),
        'Bu son turda yeni AI soru bloğu gönderme.',
        'Önceki cevabını ve cevapları birlikte değerlendir.',
      ].join('\n\n'),
      [...history, { role: 'assistant', content: cleanPeerTags(result) }],
    );
    result = cleanPeerTags(result);
  }

  post(t, 'message', provider, result || 'AI boş yanıt döndürdü.');
  return result;
}

async function runSub(t: Task, s: SubTask, history: ChatMsg[]) {
  s.status = 'running'; saveTask(t);
  post(t, 'status', s.provider, 'Görev kuyruğa alındı; mesaj AI hesabına iletiliyor.');
  try {
    s.result = await askCollaboratively(t, s.provider, s.prompt, history);
    s.status = 'done';
    post(t, 'status', s.provider, 'AI yanıtı Dev Platform tarafından alındı.');
    post(t, 'status', s.provider, 'Görev tamamlandı.');
  } catch (e) {
    s.status = 'failed';
    s.error = (e as Error).message;
    post(t, 'status', s.provider, `Görev başarısız: ${s.error}`);
  }
  saveTask(t);
}

const combine = (subs: SubTask[], t: Task) =>
  subs.map(s => `### ${providerLabel(s.provider, t)}\n${s.status === 'done' ? s.result : `(hata: ${s.error})`}`).join('\n\n');

export async function runMode(t: Task, history: ChatMsg[]): Promise<string> {
  switch (t.mode) {
    case 'single': {
      const s = mk(t.providers[0], t.prompt); t.subtasks = [s];
      await runSub(t, s, history);
      if (s.status !== 'done') throw new Error(s.error);
      return s.result!;
    }
    case 'team': {
      t.subtasks = t.providers.map(p => mk(p, t.prompt));
      post(t, 'system', 'system', `Takım çalışması başladı. ${t.providers.length} AI aynı görevi yapıyor; birbirlerine soru sorabilirler.`);
      await Promise.all(t.subtasks.map(s => runSub(t, s, history)));
      if (t.waitingForPermission) return 'Proje sahibinden izin yanıtı bekleniyor.';
      const ok = t.subtasks.filter(s => s.status === 'done');
      if (!ok.length) throw new Error(t.subtasks.map(s => s.error).join(' | '));
      if (ok.length === 1) return ok[0].result!;
      const editor = managerId(t) || ok[0].provider;
      return askCollaboratively(t, editor,
        `Takım arkadaşlarının cevaplarını tek, tutarlı ve eksiksiz bir nihai yanıtta birleştir.\n\nGörev: ${t.prompt}\n\n${combine(ok, t)}`, []);
    }
    case 'split': {
      post(t, 'system', 'system', `Farklı görevler başladı. ${t.subtasks.length} AI ayrı görevlerde çalışıyor.`);
      await Promise.all(t.subtasks.map(s => runSub(t, s, history)));
      if (t.subtasks.every(s => s.status === 'failed')) throw new Error(t.subtasks.map(s => s.error).join(' | '));
      return combine(t.subtasks, t);
    }
    case 'manager': {
      const boss = t.manager ?? t.providers[0];
      const workers = t.providers.filter(p => p !== boss);
      post(t, 'status', boss, `Yönetici AI görevi aldı. Çalışan sayısı: ${workers.length}.`);
      const plan = await askCollaboratively(
        t,
        boss,
        `Sen bu görevde YÖNETİCİ AI'sın. Takım arkadaşlarına işleri dağıt ve sonuçları denetle.\nGörev: ${t.prompt}\nÇalışanlar: ${workers.join(', ')}\nPlanı yalnızca JSON dizi olarak döndür: [{"provider":"<seçili çalışan kimliği>","prompt":"<ona verilecek görev>"}]. En fazla ${workers.length} iş üret.\nYalnızca çalışan listesindeki tam provider kimliklerini kullan.`,
        [],
      );
      if (t.waitingForPermission) return 'Proje sahibinden izin yanıtı bekleniyor.';
      t.subtasks = parsePlan(plan, workers, t.prompt).map(x => mk(x.provider, x.prompt));
      post(t, 'message', boss,
        `Çalışanlara dağıtılan plan:\n${t.subtasks.map(s => `- ${providerLabel(s.provider, t)}: ${s.prompt}`).join('\n')}`,
      );
      saveTask(t);
      await Promise.all(t.subtasks.map(s => runSub(t, s, [])));
      if (t.waitingForPermission) return 'Proje sahibinden izin yanıtı bekleniyor.';
      const summary = await askCollaboratively(
        t,
        boss,
        `Yönetici olarak çalışanların sonuçlarını incele, çelişkileri çöz, eksikleri tamamla ve nihai cevabı yaz.\n\nGörev: ${t.prompt}\n\n${combine(t.subtasks, t)}`,
        [],
      );
      if (t.waitingForPermission) return 'Proje sahibinden izin yanıtı bekleniyor.';
      post(t, 'status', boss, 'Yönetici AI nihai değerlendirmeyi tamamladı.');
      return summary;
    }
  }
}

function parsePlan(text: string, workers: string[], fallbackPrompt: string) {
  try {
    const a = text.indexOf('['), b = text.lastIndexOf(']');
    const arr = JSON.parse(text.slice(a, b + 1)) as { provider: string; prompt: string }[];
    const ok = arr
      .filter(x => x && workers.includes(x.provider) && typeof x.prompt === 'string' && x.prompt.trim())
      .slice(0, workers.length);
    if (ok.length) return ok;
  } catch { /* plan okunamadı */ }
  return workers.map(provider => ({ provider, prompt: fallbackPrompt }));
}
