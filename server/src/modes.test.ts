import test from 'node:test';
import assert from 'node:assert/strict';
import { extractOwnerPermission } from './modes.js';

test('ASK_OWNER keeps the exact question and the exact number, order, and text of AI options', () => {
  const choices = [
    { id: 'read-only', label: 'Sadece dosyaları oku', effect: 'once' },
    { id: 'edit-file', label: 'Yalnızca belirtilen dosyayı değiştir', effect: 'once' },
    { id: 'edit-project', label: 'Projede gerekli bütün dosyaları güncelle', effect: 'once' },
    { id: 'remember', label: 'Bu proje için bu işlem türüne her zaman izin ver', effect: 'always' },
    { id: 'reject', label: 'Hayır, bu işlemi yapma', effect: 'deny' },
  ];
  const prompt = [
    'Önce analizini tamamla.',
    '[[ASK_OWNER]]',
    JSON.stringify({
      question: 'Bu değişikliği hangi kapsamda yapmamı istersin?',
      capability: 'project.edit',
      task: 'Seçilen kapsama göre dosyaları güncelle.',
      choices,
    }),
    '[[/ASK_OWNER]]',
  ].join('\n');

  const parsed = extractOwnerPermission(prompt);
  assert.equal(parsed?.question, 'Bu değişikliği hangi kapsamda yapmamı istersin?');
  assert.equal(parsed?.capability, 'project.edit');
  assert.deepEqual(parsed?.choices, choices);
  assert.equal(parsed?.task, 'Seçilen kapsama göre dosyaları güncelle.');
});

test('ASK_OWNER rejects invalid effects, duplicate IDs, excessive option count, and malformed JSON', () => {
  const payload = (choices: unknown) => '[[ASK_OWNER]]' + JSON.stringify({
    question: 'Bir seçim yap.',
    capability: 'ai.run',
    choices,
  }) + '[[/ASK_OWNER]]';

  assert.throws(() => extractOwnerPermission(payload([
    { id: 'one', label: 'Devam et', effect: 'unrestricted' },
  ])));
  assert.throws(() => extractOwnerPermission(payload([
    { id: 'same', label: 'Seçenek 1', effect: 'once' },
    { id: 'same', label: 'Seçenek 2', effect: 'deny' },
  ])));
  assert.throws(() => extractOwnerPermission(payload(
    Array.from({ length: 13 }, (_, index) => ({
      id: 'choice-' + index, label: 'Seçenek ' + index, effect: 'once',
    })),
  )));
  assert.throws(() => extractOwnerPermission('[[ASK_OWNER]]not-json[[/ASK_OWNER]]'));
  assert.equal(extractOwnerPermission('Normal AI yanıtı'), null);
});
