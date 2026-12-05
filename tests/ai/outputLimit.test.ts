// @vitest-environment jsdom
// Cloud APIs (DeepSeek, OpenAI, Groq...) refuse a max_tokens above their output limit with HTTP 400; the request is sent
// again once with the limit the server named, and later requests to that server and model use it at once.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { askAi } from '../../src/ai/askDialog';
import { learnedOutputLimit, resetOutputLimits, retryOutputLimit, serverOutputLimit } from '../../src/ai/outputLimit';
import type { Backend } from '../../src/backend/backend';
import { IdeState } from '../../src/ide/ideState';
import { newControl, newProject } from '../../src/model/controls';

const DEEPSEEK_400 = 'The AI server answered 400 Bad Request: Invalid max_tokens value, the valid range of max_tokens is [1, 8192]';

const VLLM_CONTEXT_400 = "The AI server answered 400 Bad Request: 'max_tokens' or 'max_completion_tokens' is too large: 65536. This model's maximum context length is 32768 tokens and your request has 32000 input tokens (65536 > 32768 - 32000).";

beforeEach(() => resetOutputLimits());
afterEach(() => { document.body.innerHTML = ''; });

test('the limit is read from the shapes cloud APIs and vLLM send', () => {
  expect(serverOutputLimit(DEEPSEEK_400)).toBe(8192);
  expect(serverOutputLimit('The AI server answered 400 Bad Request: max_tokens is too large: 65536. This model supports at most 16384 completion tokens, whereas you provided 65536.')).toBe(16384);
  expect(serverOutputLimit('The AI server answered 400 Bad Request: `max_tokens` must be less than or equal to `32768`, the maximum value for `max_tokens` is less than the `context_window` for this model')).toBe(32768);
  expect(serverOutputLimit('The AI server answered 422 Unprocessable Entity: max_tokens must be <= 8192')).toBe(8192);
  expect(serverOutputLimit('The AI server answered 400 Bad Request: max_tokens: 65536 > 8192, which is the maximum allowed number of output tokens for this model')).toBe(8192);
  expect(serverOutputLimit("The AI server answered 400 Bad Request: 'max_tokens' or 'max_completion_tokens' is too large: 65536. This model's maximum context length is 32768 tokens and your request has 1200 input tokens (65536 > 32768 - 1200).")).toBe(31568);
});

test('other errors, and max_tokens errors without a number, name no limit', () => {
  expect(serverOutputLimit('The AI server answered 400 Bad Request: max_tokens too large')).toBeUndefined();
  expect(serverOutputLimit('The AI server answered 400 Bad Request: Unexpected reasoning effort high. Supported types are xhigh (default), medium, and low.')).toBeUndefined();
  expect(serverOutputLimit('The AI server answered 500 Internal Server Error: the range of max_tokens is [1, 8192]')).toBeUndefined();
});

test('a limit is learnt per server and model, and only when it is lower than what was sent', () => {
  expect(retryOutputLimit('https://api.deepseek.com/v1|deepseek-chat', 8192, DEEPSEEK_400)).toBeUndefined();
  expect(learnedOutputLimit('https://api.deepseek.com/v1|deepseek-chat')).toBeUndefined();
  expect(retryOutputLimit('https://api.deepseek.com/v1|deepseek-chat', 65536, DEEPSEEK_400)).toBe(8192);
  expect(learnedOutputLimit('https://api.deepseek.com/v1|deepseek-chat')).toBe(8192);
  expect(learnedOutputLimit('https://api.deepseek.com/v1|deepseek-reasoner')).toBeUndefined();
});

test('a prompt-specific context limit can be retried without changing a learned model cap', () => {
  const server = 'http://local/v1|model';
  expect(retryOutputLimit(server, 65536, VLLM_CONTEXT_400)).toBe(768);
  expect(learnedOutputLimit(server)).toBeUndefined();

  expect(retryOutputLimit(server, 65536, DEEPSEEK_400)).toBe(8192);
  expect(retryOutputLimit(server, 8192, VLLM_CONTEXT_400.replaceAll('65536', '8192'))).toBe(768);
  expect(learnedOutputLimit(server)).toBe(8192);
});

const btn = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === label);
const text = () => [...document.querySelectorAll('.dlg98')].map(d => d.textContent).join('|');
function codeIde() {
  const s = new IdeState(newProject());
  const f = s.project.forms[0];
  f.code = 'Private Sub Command1_Click()\nEnd Sub';
  const c = newControl(f, 'CommandButton', { left: 120, top: 120 }, null); c.name = 'Command1'; f.controls.push(c);
  s.setActiveView({ kind: 'code', itemId: f.id });
  return s;
}
const codeWin = (src: string) => {
  const w = { src, getSource: () => w.src, getCursorLine: () => 1, applyChange: vi.fn((a: number, b: number, t: string) => { w.src = w.src.slice(0, a) + t + w.src.slice(b); }) };
  return w;
};

test('Ask AI on DeepSeek: a 65536 budget is refused, sent again at 8192, and the next request goes at 8192 at once', async () => {
  const good = '```vb\nPrivate Sub Command1_Click()\n    MsgBox "Hi"\nEnd Sub\n```';
  const b = {
    loadSettings: async () => ({ baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'k', maxTokens: 65536 }),
    saveSettings: async () => {},
    aiListModels: async () => [],
    aiChat: vi.fn(async (_u: string, _k: string, _m: string, _msgs: unknown, _e?: string, o?: { maxTokens?: number }) => {
      if ((o?.maxTokens ?? 0) > 8192) throw new Error(DEEPSEEK_400);
      return good;
    }),
  } as unknown as Backend & { aiChat: ReturnType<typeof vi.fn> };
  const ask = async (prompt: string) => {
    const w = codeWin('Private Sub Command1_Click()\nEnd Sub');
    const p = askAi(codeIde(), b, { codeWindowFor: () => w as any });
    await vi.waitFor(() => expect(btn('Ask AI')).toBeTruthy());
    (document.querySelector('.ai-prompt') as HTMLTextAreaElement).value = prompt;
    btn('Ask AI')!.click();
    await vi.waitFor(() => expect(text()).toContain('AI Suggestion'));
    btn('Cancel')!.click();
    await p;
  };
  await ask('say hi');
  expect(b.aiChat.mock.calls.map(c => c[5].maxTokens)).toEqual([65536, 8192]);
  await ask('say hi again');
  expect(b.aiChat.mock.calls.slice(2).map(c => c[5].maxTokens)).toEqual([8192]);
});
