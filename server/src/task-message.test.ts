import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTaskMessage } from './task-message.js';

const task = {
  id: 'task-123',
  chatId: 'chat-456',
  mode: 'team' as const,
  repo: 'chatweb2001/Paiy',
  branch: 'main',
  topic: 'Paiy',
  prompt: 'Güvenlik incelemesi yap.',
  providers: ['gemini-account', 'chatgpt-account', 'deepseek-account'],
};

test('team task message includes project, branch, real participant identities and private task link', () => {
  const message = buildTaskMessage(
    task,
    'gemini-account',
    id => ({ 'gemini-account': 'Gemini', 'chatgpt-account': 'ChatGPT', 'deepseek-account': 'DeepSeek' }[id] ?? id),
    'https://dev.example.test',
  );

  assert.match(message, /\*\*Mod:\*\* TEAM/);
  assert.match(message, /\*\*Proje:\*\* Paiy/);
  assert.match(message, /\*\*GitHub deposu:\*\* chatweb2001\/Paiy/);
  assert.match(message, /\*\*Dal:\*\* main/);
  assert.match(message, /\*\*Senin kimliğin:\*\* Gemini \(gemini-account\)/);
  assert.match(message, /ChatGPT \(chatgpt-account\)/);
  assert.match(message, /DeepSeek \(deepseek-account\)/);
  assert.match(message, /https:\/\/dev\.example\.test\/\?chat=chat-456&task=task-123/);
  assert.match(message, /başka kullanıcılara otomatik erişim yetkisi vermez/);
  assert.match(message, /eksiksiz kodu belirt/);
  assert.match(message, /extension\/manifest.json/);
  assert.match(message, /ChatGPT, Claude, Gemini ve DeepSeek/);
});

test('manager identity is labelled as manager and manager is not repeated as a worker', () => {
  const message = buildTaskMessage(
    { ...task, mode: 'manager', manager: 'gemini-account' },
    'gemini-account',
    id => id === 'gemini-account' ? 'Gemini' : 'ChatGPT',
    'http://localhost:3000',
  );
  assert.match(message, /\*\*Rolün:\*\* Takım yöneticisi/);
  const otherMembers = message.split('**Diğer takım üyeleri:**')[1]?.split('\n\n')[0] ?? '';
  assert.doesNotMatch(otherMembers, /Gemini/);
  assert.match(otherMembers, /ChatGPT/);
});
