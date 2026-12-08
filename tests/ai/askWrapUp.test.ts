// @vitest-environment jsdom
// Wrap up in the waiting dialog: the request in flight stops, and a short, complete answer is asked for in the same dialog.
import { afterEach, expect, test, vi } from 'vitest';
import { CONTINUE_THINKING, NO_ANSWER_LABEL, WRAP_UP_ANSWER, WRAP_UP_KEEP, WRAP_UP_LABEL, WRAP_UP_NOW, askAi, wrapUpMessages } from '../../src/ai/askDialog';
import { AI_EMPTY_ANSWER } from '../../src/ai/sse';
import { aiLogEntries, clearAiLog } from '../../src/ai/aiLog';
import type { AiChatOptions } from '../../src/ai/sse';
import type { ChatMessage } from '../../src/ai/types';
import type { Backend } from '../../src/backend/backend';
import { IdeState } from '../../src/ide/ideState';
import { newControl, newProject } from '../../src/model/controls';

type Call = { msgs: ChatMessage[]; level: unknown; opts: AiChatOptions; resolve: (t: string) => void; reject: (e: Error) => void };
const fakeBackend = (settings: Record<string, unknown>) => {
  const calls: Call[] = [];
  const b = {
    loadSettings: async () => ({ baseUrl: 'http://x/v1', apiKey: '', formPicture: 'off', thinking: 'high', ...settings }),
    saveSettings: async () => {},
    aiListModels: async () => [],
    aiChat: vi.fn((_u: string, _k: string, _m: string, msgs: ChatMessage[], level: unknown, opts: AiChatOptions) =>
      new Promise<string>((resolve, reject) => {
        opts.signal?.addEventListener('abort', () => reject(new Error('cancelled')));
        calls.push({ msgs, level, opts, resolve, reject });
      })),
  } as unknown as Backend;
  return { b, calls };
};
const btn = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === label);
const text = () => [...document.querySelectorAll('.dlg98')].map(d => d.textContent).join('|');
async function start(b: Backend) {
  const s = new IdeState(newProject());
  const f = s.project.forms[0];
  f.controls.push(newControl(f, 'CommandButton', { left: 100, top: 100 }, null));
  s.setActiveView({ kind: 'designer', formId: f.id });
  const p = askAi(s, b, { codeWindowFor: () => null });
  await vi.waitFor(() => expect(document.querySelector('.ai-prompt')).toBeTruthy());
  (document.querySelector('.ai-prompt') as HTMLTextAreaElement).value = 'Make the button say Go';
  btn('Ask AI')!.click();
  return { s, p };
}
const OPS = '{"ops":[{"op":"set","name":"Command1","props":{"Caption":"Go"}}]}';
afterEach(() => { document.body.innerHTML = ''; clearAiLog(); vi.restoreAllMocks(); });

test('Wrap up while the answer is written: the unfinished answer goes back with the request to finish briefly, thinking low', async () => {
  const { b, calls } = fakeBackend({ model: 'wrap-answer', serverKind: 'vllm' });
  const { s, p } = await start(b);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0].level).toBe('high');
  calls[0].opts.onDelta!('reasoning', 'Let me think about every possible caption...');
  calls[0].opts.onDelta!('content', '{"ops":[{"op":"set","name":"Command1","props":{"Cap');
  // Cancel keeps the focus (Enter cancels as before); Wrap up is pressed once, then greyed
  expect(document.activeElement).toBe(btn('Cancel'));
  const wrap = btn('Wrap up')!;
  wrap.click();
  expect(wrap.disabled).toBe(true);
  expect(document.activeElement).toBe(btn('Cancel'));
  expect(calls[0].opts.signal!.aborted).toBe(true);
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  // the same dialog stays up with the new label; the request is not cancelled
  expect(text()).toContain(WRAP_UP_LABEL);
  expect(calls[1].opts.signal!.aborted).toBe(false);
  expect(calls[1].level).toBe('low');
  expect(calls[1].msgs.slice(0, -2)).toEqual(calls[0].msgs);
  expect(calls[1].msgs.slice(-2)).toEqual([
    { role: 'assistant', content: '{"ops":[{"op":"set","name":"Command1","props":{"Cap' },
    { role: 'user', content: WRAP_UP_ANSWER },
  ]);
  // the stopped request is logged as cancelled, the new one as a wrap-up
  expect(aiLogEntries()[1].status).toBe('cancelled');
  expect(aiLogEntries()[0].mode).toBe('wrapup');
  calls[1].resolve(OPS);
  await vi.waitFor(() => expect(text()).toContain('AI Suggestion'));
  btn('OK')!.click();
  await p;
  expect(s.project.forms[0].controls[0].props.Caption).toBe('Go');
});

test('Wrap up while the AI still thinks: it is asked to answer at once, without the thinking', async () => {
  const { b, calls } = fakeBackend({ model: 'wrap-thinking', serverKind: 'openai' });
  const { p } = await start(b);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  calls[0].opts.onDelta!('reasoning', 'Hmm, the caption could be Go, or Start, or...');
  btn('Wrap up')!.click();
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1].msgs.at(-1)).toEqual({ role: 'user', content: WRAP_UP_NOW });
  expect(calls[1].msgs.some(m => m.role === 'assistant')).toBe(false);
  // Cancel still stops the wrap-up request, and nothing is applied
  btn('Cancel')!.click();
  await p;
  expect(calls[1].opts.signal!.aborted).toBe(true);
  expect(calls).toHaveLength(2);
});

test('a long unfinished answer goes back cut to its start; thinking tags are left out', () => {
  const asked: ChatMessage[] = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'Plan it' }];
  const long = `{"notes":{${'"purpose heath": "", '.repeat(2000)}`;
  const out = wrapUpMessages(asked, long);
  expect(out).toHaveLength(4);
  const kept = out[2].content as string;
  expect(kept.startsWith(long.slice(0, WRAP_UP_KEEP))).toBe(true);
  expect(kept.length).toBeLessThan(WRAP_UP_KEEP + 100);
  expect(kept).toContain('[... the rest of the unfinished answer is left out ...]');
  expect(wrapUpMessages(asked, '<think>still pondering')).toEqual([...asked, { role: 'user', content: WRAP_UP_NOW }]);
});

test('Wrap up recalculates the output cap for its new prompt', async () => {
  const { b, calls } = fakeBackend({ model: 'wrap-context-cap', serverKind: 'vllm', maxTokens: 65536 });
  const { p } = await start(b);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  calls[0].reject(new Error('The AI server answered 400 Bad Request: max_tokens is too large: 65536. Maximum context is 32768 tokens with 32000 input tokens (65536 > 32768 - 32000).'));
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1].opts.maxTokens).toBe(768);
  expect(calls[1].msgs).toEqual(calls[0].msgs);
  btn('Wrap up')!.click();
  await vi.waitFor(() => expect(calls).toHaveLength(3));
  expect(calls[2].msgs.at(-1)).toEqual({ role: 'user', content: WRAP_UP_NOW });
  expect(calls[2].opts.maxTokens).toBe(65536);
  btn('Cancel')!.click();
  await p;
});

// Live 2026-12-05: a request thought for 23,348 tokens and ended without an answer; the error lost the whole request
test('a request that ends with thinking only is wrapped up once, automatically, thinking low', async () => {
  const { b, calls } = fakeBackend({ model: 'wrap-no-answer', serverKind: 'vllm' });
  const { s, p } = await start(b);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  calls[0].opts.onDelta!('reasoning', 'Let me draft the whole program first...');
  calls[0].reject(new Error(AI_EMPTY_ANSWER));
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(text()).toContain(NO_ANSWER_LABEL);
  expect(calls[1].level).toBe('low');
  // it goes on from its thinking instead of starting over
  expect(calls[1].msgs.at(-1)!.content).toContain(CONTINUE_THINKING);
  expect(calls[1].msgs.at(-1)!.content).toContain('Let me draft the whole program first...');
  expect(aiLogEntries()[1]).toMatchObject({ status: 'error', errorKind: 'empty_answer' });
  calls[1].resolve(OPS);
  await vi.waitFor(() => expect(text()).toContain('AI Suggestion'));
  expect(aiLogEntries()[0]).toMatchObject({ status: 'ok', mode: 'wrapup' });
  btn('OK')!.click();
  await p;
  expect(s.project.forms[0].controls[0].props.Caption).toBe('Go');
});

test('a wrap-up that also ends with thinking only shows the error', async () => {
  const { b, calls } = fakeBackend({ model: 'wrap-no-answer-twice', serverKind: 'vllm' });
  const { s, p } = await start(b);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  calls[0].reject(new Error(AI_EMPTY_ANSWER));
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  calls[1].reject(new Error(AI_EMPTY_ANSWER));
  await vi.waitFor(() => expect(text()).toContain(AI_EMPTY_ANSWER));
  expect(calls).toHaveLength(2);
  btn('OK')!.click();
  await p;
  expect(s.project.forms[0].controls[0].props.Caption).toBe('Command1');
});
