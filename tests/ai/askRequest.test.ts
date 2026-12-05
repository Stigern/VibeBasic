// @vitest-environment jsdom
// Request options: structured output in form mode (response_format, or structured_outputs on vLLM, with the fallbacks),
// fast follow-up rounds, max_tokens.
import { afterEach, expect, test, vi } from 'vitest';
import { askAi, formatMetrics } from '../../src/ai/askDialog';
import { FORM_RESPONSE_FORMAT, FORM_STRUCTURED_OUTPUTS } from '../../src/ai/formMode';
import { AI_CUT_OFF } from '../../src/ai/sse';
import type { Backend } from '../../src/backend/backend';
import { IdeState } from '../../src/ide/ideState';
import { newControl, newProject } from '../../src/model/controls';

const fakeBackend = (settings: Record<string, unknown>, chat: (...a: any[]) => Promise<string>) => ({
  loadSettings: async () => ({ baseUrl: 'http://x/v1', apiKey: '', ...settings }),
  saveSettings: async () => {},
  aiListModels: async () => [],
  aiChat: vi.fn(chat),
}) as unknown as Backend & { aiChat: ReturnType<typeof vi.fn> };
const btn = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === label);
const click = (label: string) => btn(label)!.click();
const text = () => [...document.querySelectorAll('.dlg98')].map(d => d.textContent).join('|');
async function enterPrompt(t: string) {
  await vi.waitFor(() => expect(document.querySelector('.ai-prompt')).toBeTruthy());
  (document.querySelector('.ai-prompt') as HTMLTextAreaElement).value = t;
  click('Ask AI');
}
async function change(wish: string) {
  await vi.waitFor(() => expect(btn('Change...')).toBeTruthy());
  click('Change...');
  await vi.waitFor(() => expect(document.querySelector('.ai-change')).toBeTruthy());
  (document.querySelector('.ai-change') as HTMLInputElement).value = wish;
  click('OK');
}
function ide(view: 'code' | 'designer') {
  const s = new IdeState(newProject());
  const f = s.project.forms[0];
  f.code = 'Private Sub Command1_Click()\nEnd Sub';
  f.controls.push(newControl(f, 'CommandButton', { left: 100, top: 100 }, null));
  s.setActiveView(view === 'code' ? { kind: 'code', itemId: f.id } : { kind: 'designer', formId: f.id });
  return s;
}
const codeWin = () => {
  const w = { src: 'Private Sub Command1_Click()\nEnd Sub', getSource: () => w.src, getCursorLine: () => 1, applyChange: vi.fn() };
  return w;
};
afterEach(() => { document.body.innerHTML = ''; });

const OPS = '{"ops":[{"op":"set","name":"Command1","props":{"Caption":"Go"}}]}';
const GOOD = '```vb\nPrivate Sub Command1_Click()\n    MsgBox "Hi"\nEnd Sub\n```';
const BAD_SYNTAX = '```vb\nPrivate Sub Command1_Click()\n    If x Then\nEnd Sub\n```';
const opts = (b: { aiChat: ReturnType<typeof vi.fn> }, i: number) => b.aiChat.mock.calls[i][5];

async function askForm(b: Backend, prompt = 'x') {
  const p = askAi(ide('designer'), b, { codeWindowFor: () => null });
  await enterPrompt(prompt);
  await vi.waitFor(() => expect(text()).toContain('AI Suggestion'));
  click('Cancel');
  await p;
}

test('form request includes response_format (json_schema form_ops) and max_tokens on an unknown or openai server', async () => {
  for (const serverKind of [undefined, 'openai']) {
    const b = fakeBackend({ model: `schema-ok-${serverKind}`, serverKind }, async () => OPS);
    await askForm(b);
    expect(opts(b, 0).responseFormat).toEqual(FORM_RESPONSE_FORMAT);
    expect(opts(b, 0).responseFormat.json_schema.name).toBe('form_ops');
    expect(opts(b, 0).structuredOutputs).toBeUndefined();
    expect(opts(b, 0).maxTokens).toBe(65536);
  }
});

test('on vLLM the form request sends structured_outputs (no whitespace) instead of response_format', async () => {
  const b = fakeBackend({ model: 'vllm-ok', serverKind: 'vllm' }, async () => OPS);
  await askForm(b);
  expect(opts(b, 0).structuredOutputs).toEqual(FORM_STRUCTURED_OUTPUTS);
  expect(opts(b, 0).structuredOutputs.disable_any_whitespace).toBe(true);
  expect(opts(b, 0).responseFormat).toBeUndefined();
});

test('a 400 about structured_outputs on vLLM falls back the same way', async () => {
  const b = fakeBackend({ model: 'vllm-400', serverKind: 'vllm' }, async (...a: any[]) => {
    if (a[5]?.structuredOutputs) throw new Error('The AI server answered 400 Bad Request: Grammar error: Invalid type');
    return OPS;
  });
  await askForm(b);
  expect(b.aiChat).toHaveBeenCalledTimes(2);
  expect(opts(b, 1).structuredOutputs).toBeUndefined();
  await askForm(b);
  expect(opts(b, 2).structuredOutputs).toBeUndefined();
});

test('the vLLM context cap survives retries of the same messages and expires for a new prompt', async () => {
  let calls = 0;
  const b = fakeBackend({ model: 'vllm-context-fallback', serverKind: 'vllm' }, async (...a: any[]) => {
    if (++calls === 1) throw new Error('The AI server answered 400 Bad Request: max_tokens is too large: 65536. Maximum context is 32768 tokens with 32000 input tokens (65536 > 32768 - 32000).');
    if (a[5]?.structuredOutputs) throw new Error('The AI server answered 400 Bad Request: Grammar error: Invalid type');
    return OPS;
  });
  await askForm(b);
  expect(b.aiChat.mock.calls.map(c => c[5].maxTokens)).toEqual([65536, 768, 768]);
  expect(b.aiChat.mock.calls[1][3]).toEqual(b.aiChat.mock.calls[0][3]);
  expect(b.aiChat.mock.calls[2][3]).toEqual(b.aiChat.mock.calls[0][3]);
  expect(opts(b, 1).structuredOutputs).toBeDefined();
  expect(opts(b, 2).structuredOutputs).toBeUndefined();

  await askForm(b, 'a shorter form request');
  expect(b.aiChat.mock.calls.slice(3).map(c => c[5].maxTokens)).toEqual([65536]);
});

test('length termination is not retried even for structured whitespace output', async () => {
  const b = fakeBackend({ model: 'length-whitespace', serverKind: 'vllm' }, async (...a: any[]) => {
    a[5].onDelta('content', '{"ops"');
    a[5].onResponse({ finishReason: 'length', httpStatus: 200, requestId: 'chatcmpl-length' });
    throw new Error(AI_CUT_OFF);
  });
  const p = askAi(ide('designer'), b, { codeWindowFor: () => null });
  await enterPrompt('x');
  await vi.waitFor(() => expect(text()).toContain('Output token limit reached'));
  click('OK'); await p;
  expect(b.aiChat).toHaveBeenCalledTimes(1);
});

test('a 400 about response_format is retried at once without it, and later requests skip it', async () => {
  const b = fakeBackend({ model: 'no-schema' }, async (...a: any[]) => {
    if (a[5]?.responseFormat) throw new Error("The AI server answered 400 Bad Request: unknown field 'response_format'");
    return OPS;
  });
  await askForm(b);
  expect(b.aiChat).toHaveBeenCalledTimes(2);
  expect(opts(b, 0).responseFormat).toBeDefined();
  expect(opts(b, 1).responseFormat).toBeUndefined();
  await askForm(b);
  expect(b.aiChat).toHaveBeenCalledTimes(3);
  expect(opts(b, 2).responseFormat).toBeUndefined();
  // other errors are not retried
  const c = fakeBackend({ model: 'other-error' }, async () => { throw new Error('The AI server answered 400 Bad Request: boom'); });
  const p = askAi(ide('designer'), c, { codeWindowFor: () => null });
  await enterPrompt('x');
  await vi.waitFor(() => expect(text()).toContain('boom'));
  click('OK');
  await p;
  expect(c.aiChat).toHaveBeenCalledTimes(1);
});

test('a whitespace runaway is stopped as soon as it streams in (not at max_tokens) and retried without structured output', async () => {
  const b = fakeBackend({ model: 'runaway-early' }, (...a: any[]) => {
    if (!a[5]?.responseFormat) return Promise.resolve(OPS);
    a[5].onDelta('content', '{"ops"');
    a[5].onDelta('content', ' '.repeat(100));
    const signal = a[5].signal as AbortSignal;
    return new Promise<string>((_, reject) => {
      if (signal.aborted) reject(new Error('cancelled'));
      signal.addEventListener('abort', () => reject(new Error('cancelled')));
    });
  });
  await askForm(b);
  expect(b.aiChat).toHaveBeenCalledTimes(2);
  expect(opts(b, 1).responseFormat).toBeUndefined();
});

test('a server rejecting max_tokens stops instead of retrying without a limit', async () => {
  const b = fakeBackend({ model: 'no-max-tokens', maxTokens: 65536 }, async () => {
    throw new Error('The AI server answered 400: max_tokens is too large: 65536.');
  });
  const p = askAi(ide('designer'), b, { codeWindowFor: () => null });
  await enterPrompt('x');
  await vi.waitFor(() => expect(text()).toContain('max_tokens is too large'));
  click('OK'); await p;
  expect(b.aiChat).toHaveBeenCalledTimes(1);
  expect(opts(b, 0).maxTokens).toBe(65536);
});

/** The thinking levels sent: first answer, its check-and-fix retry, then a Change... round. */
async function levels(settings: Record<string, unknown>) {
  const replies = [BAD_SYNTAX, GOOD, GOOD];
  const b = fakeBackend({ model: 'm', ...settings }, async () => replies.shift()!);
  const w = codeWin();
  const p = askAi(ide('code'), b, { codeWindowFor: () => w as any });
  await enterPrompt('x');
  await change('more');
  await vi.waitFor(() => expect(b.aiChat).toHaveBeenCalledTimes(3));
  await vi.waitFor(() => expect(btn('Cancel')).toBeTruthy());
  click('Cancel');
  await p;
  expect(opts(b, 0).responseFormat).toBeUndefined();   // code mode: no schema
  return { levels: b.aiChat.mock.calls.map(c => c[4]), maxTokens: b.aiChat.mock.calls.map(c => c[5].maxTokens) };
}

test('follow-up rounds think low only with Fast follow-up rounds on and a thinking level set', async () => {
  expect(await levels({ thinking: 'high', fastFollowUp: true })).toEqual({ levels: ['high', 'low', 'low'], maxTokens: [65536, 65536, 65536] });
  expect((await levels({ thinking: 'medium', fastFollowUp: false })).levels).toEqual(['medium', 'medium', 'medium']);
  expect((await levels({ thinking: 'server' })).levels).toEqual([undefined, undefined, undefined]);
});

test('without prompt_tokens_details the metrics line still shows the tokens, and nothing else', () => {
  expect(formatMetrics({ promptTokens: 3210, completionTokens: 41 }, 41000)).toBe('3,210 prompt tokens · 41 s');
});

test('uses the configured reasoning plus answer budget without dropping the cap on a server error', async () => {
  const b = fakeBackend({ model: 'explicit-budget', thinking: 'xhigh', maxTokens: 98304, contextTokens: 262144 }, async () => OPS);
  await askForm(b);
  expect(b.aiChat.mock.calls[0][4]).toBe('xhigh');
  expect(opts(b, 0).maxTokens).toBe(98304);
  expect(opts(b, 0).requestId).toMatch(/^vb-/);
});

test('an output budget larger than the server context is lowered to fit after the prompt', async () => {
  const b = fakeBackend({ model: 'small-context', maxTokens: 65536, contextTokens: 32768 }, async () => OPS);
  await askForm(b);
  const sent = opts(b, 0).maxTokens;
  const prompt = b.aiChat.mock.calls[0][3].reduce((n: number, m: any) => n + (typeof m.content === 'string' ? m.content.length : 0), 0);
  expect(sent).toBeLessThan(32768 - prompt / 4);
  expect(sent).toBeGreaterThan(1024);
});

test('an observed length finish wins over a later timeout and never retries', async () => {
  const b = fakeBackend({ model: 'length-before-timeout' }, async (...a: any[]) => {
    a[5].onDelta('reasoning', 'Partial private reasoning');
    a[5].onResponse({ finishReason: 'length', requestId: 'server-length', httpStatus: 200 });
    throw new Error('The AI server stopped sending for 90 seconds.');
  });
  const p = askAi(ide('designer'), b, { codeWindowFor: () => null });
  await enterPrompt('x');
  await vi.waitFor(() => expect(text()).toContain('Output token limit reached'));
  click('OK'); await p;
  expect(b.aiChat).toHaveBeenCalledTimes(1);
});

test('AI power in the Ask AI dialog overrides Thinking and Output budget for that request only', async () => {
  const { lastPower } = await import('../../src/ai/requestDialog');
  const b = fakeBackend({ model: 'm', serverKind: 'openai', thinking: 'medium', maxTokens: 65536 }, async () => OPS);
  const p = askAi(ide('designer'), b, { codeWindowFor: () => null });
  await vi.waitFor(() => expect(document.querySelector('.ai-thinking')).toBeTruthy());
  expect((document.querySelector('.ai-thinking') as HTMLSelectElement).options[0].textContent).toBe('As in Options (Medium)');
  (document.querySelector('.ai-thinking') as HTMLSelectElement).value = 'high';
  (document.querySelector('.ai-budget') as HTMLSelectElement).value = '131072';
  await enterPrompt('x');
  await vi.waitFor(() => expect(text()).toContain('AI Suggestion'));
  click('Cancel');
  await p;
  expect(b.aiChat.mock.calls[0][4]).toBe('high');
  expect(opts(b, 0).maxTokens).toBe(131072);
  // the next dialog starts from the last choice
  expect(lastPower).toEqual({ thinking: 'high', maxTokens: '131072', effort: 'normal' });
  lastPower.thinking = ''; lastPower.maxTokens = '';
});
test('AI power None sends reasoning effort none', async () => {
  const b = fakeBackend({ model: 'm', serverKind: 'openai', thinking: 'medium' }, async () => OPS);
  const p = askAi(ide('designer'), b, { codeWindowFor: () => null });
  await vi.waitFor(() => expect(document.querySelector('.ai-thinking')).toBeTruthy());
  (document.querySelector('.ai-thinking') as HTMLSelectElement).value = 'none';
  await enterPrompt('x');
  await vi.waitFor(() => expect(text()).toContain('AI Suggestion'));
  click('Cancel');
  await p;
  expect(b.aiChat.mock.calls[0][4]).toBe('none');
  const { lastPower } = await import('../../src/ai/requestDialog');
  lastPower.thinking = ''; lastPower.maxTokens = '';
});
test('the output budgets follow the limit the server reports now, and Max sends the whole limit', async () => {
  const { lastPower } = await import('../../src/ai/requestDialog');
  const saved: unknown[] = [];
  const b = fakeBackend({ model: 'qwen4', serverKind: 'openai', vision: true, thinking: 'medium', maxTokens: 65536, contextTokens: 131072 }, async () => OPS);
  (b as any).aiListModels = async () => [{ id: 'qwen4', contextTokens: 524000 }];
  (b as any).saveSettings = async (_k: string, v: unknown) => { saved.push(v); };
  const p = askAi(ide('designer'), b, { codeWindowFor: () => null });
  await vi.waitFor(() => expect(document.querySelector('.ai-model-limit')?.textContent).toContain('524,000 tokens'));
  const values = [...(document.querySelector('.ai-budget') as HTMLSelectElement).options].map(o => o.value);
  expect(values).toEqual(['', '4096', '16384', '32768', '65536', '131072', '262144', 'max']);
  (document.querySelector('.ai-budget') as HTMLSelectElement).value = 'max';
  await enterPrompt('x');
  await vi.waitFor(() => expect(text()).toContain('AI Suggestion'));
  click('Cancel');
  await p;
  // capped to what the prompt leaves of the 524,000
  expect(opts(b, 0).maxTokens).toBeGreaterThan(500000);
  expect(opts(b, 0).maxTokens).toBeLessThan(524000);
  expect(saved.some(v => (v as any).contextTokens === 524000)).toBe(true);
  lastPower.thinking = ''; lastPower.maxTokens = '';
});
