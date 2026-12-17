export type Mode = 'single' | 'team' | 'split' | 'manager';
export type Status = 'queued' | 'running' | 'waiting_permission' | 'done' | 'failed';
export type TaskEventKind = 'status' | 'message' | 'question' | 'answer' | 'system';
export type TaskEventScope = 'task' | 'general';
export type TaskSpeakerRole = 'user' | 'manager' | 'agent' | 'system';

export interface User { id: string; email: string; name: string; createdAt: string; googleSub?: string }
export interface ChatMsg { role: 'system' | 'user' | 'assistant'; content: string }
export interface Message extends ChatMsg { id: string; provider?: string; createdAt: string }
export interface Chat {
  id: string; userId: string; title: string; repo?: string;
  messages: Message[]; createdAt: string; updatedAt: string;
}
export interface SubTask {
  id: string; provider: string; prompt: string; status: Status; result?: string; error?: string;
}
export interface TaskEvent {
  id: string;
  sequence: number;
  kind: TaskEventKind;
  senderId: string;
  senderLabel: string;
  senderRole: TaskSpeakerRole;
  recipientId?: string;
  recipientLabel?: string;
  scope: TaskEventScope;
  content: string;
  createdAt: string;
}
export interface Change { path: string; action: 'write' | 'delete'; content: string }
export interface Task {
  id: string; chatId: string; userId: string; mode: Mode;
  shareId?: string; requesterName?: string; approvedCapabilities?: string[];
  waitingForPermission?: boolean;
  repo?: string; branch?: string; topic?: string; prompt: string;
  providers: string[]; manager?: string; historyLen: number;
  files?: string[];
  edit?: boolean;
  autoCommit?: boolean;
  peerQuestions?: boolean;
  generalQuestions?: boolean;
  subtasks: SubTask[]; status: Status; result?: string; error?: string;
  changes?: Change[]; commit?: string; readOnly?: boolean; viewLinks?: string[];
  events?: TaskEvent[];
  clientRequestId?: string;
  createdAt: string; updatedAt: string;
}
export interface Ctx { repo?: string; topic?: string; userId?: string }
export interface Provider {
  id: string; label: string; kind: 'api' | 'bridge';
  available(): boolean;
  complete(messages: ChatMsg[], ctx: Ctx): Promise<string>;
}
