export type Mode = 'single' | 'team' | 'split' | 'manager';
export type Status = 'queued' | 'running' | 'done' | 'failed';

export interface User { id: string; email: string; name: string; createdAt: string }
export interface ChatMsg { role: 'system' | 'user' | 'assistant'; content: string }
export interface Message extends ChatMsg { id: string; provider?: string; createdAt: string }
export interface Chat {
  id: string; userId: string; title: string; repo?: string;
  messages: Message[]; createdAt: string; updatedAt: string;
}
export interface SubTask { id: string; provider: string; prompt: string; status: Status; result?: string; error?: string }
export interface Change { path: string; action: 'write' | 'delete'; content: string }
export interface Task {
  id: string; chatId: string; userId: string; mode: Mode;
  repo?: string; branch?: string; topic?: string; prompt: string;
  providers: string[]; manager?: string; historyLen: number;
  files?: string[];          // GitHub'dan bağlama eklenecek dosyalar
  edit?: boolean;            // yapay zekâ dosya değişikliği üretsin
  autoCommit?: boolean;      // değişiklikler GitHub'a otomatik aktarılsın
  subtasks: SubTask[]; status: Status; result?: string; error?: string;
  changes?: Change[]; commit?: string; readOnly?: boolean; viewLinks?: string[];
  createdAt: string; updatedAt: string;
}
export interface Ctx { repo?: string; topic?: string; userId?: string }
export interface Provider {
  id: string; label: string; kind: 'api' | 'bridge';
  available(): boolean;
  complete(messages: ChatMsg[], ctx: Ctx): Promise<string>;
}
