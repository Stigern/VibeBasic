// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { SseParser, readSseEvent, type AiUsage } from '../../src/ai/sse';
import { BrowserBackend } from '../../src/backend/browserBackend';

afterEach(() => { vi.unstubAllGlobals(); });

test('SseParser parses complete events and keeps the unfinished event for the next chunk', () => {
  const parser = new SseParser();
  expect(parser.push(': ping\n\ndata: {"a":1}\n\ndata: {"b":2}\r\n\r\ndata: [DO')).toEqual(['{"a":1}', '{"b":2}']);
  expect(parser.push('NE]\n\n')).toEqual(['[DONE]']);
});

test('SseParser handles multiline data and lines split across chunks', () => {
  const parser = new SseParser();
  expect(parser.push('data: {"x"')).toEqual([]);
  expect(parser.push(':1}\n')).toEqual([]);
  expect(parser.push('\ndata: a\ndata: b\n\n')).toEqual(['{"x":1}', 'a\nb']);
});

test('readSseEvent: reasoning, reasoning_content, content, finish, done, error', () => {
  expect(readSseEvent('{"choices":[{"delta":{"reasoning":"r"}}]}').deltas).toEqual([{ kind: 'reasoning', text: 'r' }]);
  expect(readSseEvent('{"choices":[{"delta":{"reasoning_content":"r2","content":"c"}}]}').deltas).toEqual([{ kind: 'reasoning', text: 'r2' }, { kind: 'content', text: 'c' }]);
  expect(readSseEvent('{"choices":[{"delta":{},"finish_reason":"length"}]}').finish).toBe('length');
  expect(readSseEvent('[DONE]').done).toBe(true);
  expect(readSseEvent('{"error":{"message":"boom"}}').error).toBe('boom');
  expect(readSseEvent('not json').deltas).toEqual([]);
});

const sseResponse = (chunks: string[]) => new Response(new ReadableStream({
  start(c) { const e = new TextEncoder(); for (const x of chunks) c.enqueue(e.encode(x)); c.close(); },
}), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const d = (o: object) => `data: ${JSON.stringify(o)}\n\n`;

test('BrowserBackend streams deltas and returns the accumulated answer', async () => {
  const body = d({ choices: [{ delta: { reasoning: 'think' } }] }) + d({ choices: [{ delta: { content: 'Hello' }, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n';
  const f = vi.fn(async () => sseResponse([body.slice(0, 20), body.slice(20, 75), body.slice(75)]));
  vi.stubGlobal('fetch', f);
  const got: [string, string][] = [];
  const r = await new BrowserBackend().aiChat('http://h/v1', '', 'x', [], undefined, { onDelta: (k, t) => got.push([k, t]) });
  expect(r).toBe('Hello');
  expect(got).toEqual([['reasoning', 'think'], ['content', 'Hello']]);
  expect(JSON.parse((f.mock.calls[0] as any)[1].body).stream).toBe(true);
});

test('BrowserBackend delivers AI events separated by CR alone', async () => {
  const first = 'data: {"choices":[{"delta":{"content":"hello "}}]}\r\r';
  const last = 'data: {"choices":[{"delta":{"content":"world"},"finish_reason":"stop"}]}\r\r';
  vi.stubGlobal('fetch', vi.fn(async () => sseResponse([first, last, 'data: [DONE]\r\r'])));
  const deltas: string[] = [];
  const reply = await new BrowserBackend().aiChat('http://h/v1', '', 'x', [], undefined, { onDelta: (_, text) => deltas.push(text) });
  expect(reply).toBe('hello world');
  expect(deltas).toEqual(['hello ', 'world']);
});

test('BrowserBackend reads a multiline event across chunks split inside CRLF', async () => {
  const chunks = [
    '\uFEFFdata: {"choices": [\r',
    '\ndata: {"delta":{"content":"Hello"},\r',
    'data: "finish_reason":"stop"}]}\r',
    '\r',
    '\ndata: [DONE]\r\r',
  ];
  vi.stubGlobal('fetch', vi.fn(async () => sseResponse(chunks)));
  await expect(new BrowserBackend().aiChat('http://h/v1', '', 'x', [], undefined, { onDelta() {} })).resolves.toBe('Hello');
});

test('BrowserBackend closes an open response body when the provider sends an SSE error', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(d({ error: { message: 'provider stopped' } })));
    },
    cancel() { cancelled = true; },
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } })));
  const pending = new BrowserBackend().aiChat('http://h/v1', '', 'x', [], undefined, { onDelta() {} });
  await expect(pending).rejects.toThrow('provider stopped');
  expect(cancelled).toBe(true);
  expect(body.locked).toBe(false);
});

test('BrowserBackend: abort rejects with "cancelled"; JSON reply still works', async () => {
  vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_res, rej) => {
    init.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
  })));
  const ctrl = new AbortController();
  const p = new BrowserBackend().aiChat('http://h/v1', '', 'x', [], undefined, { onDelta: () => {}, signal: ctrl.signal });
  ctrl.abort();
  await expect(p).rejects.toThrow('cancelled');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'plain' }, finish_reason: 'stop' }] }), { status: 200, headers: { 'content-type': 'application/json' } })));
  expect(await new BrowserBackend().aiChat('http://h/v1', '', 'x', [], undefined, { onDelta: () => {} })).toBe('plain');
});

test('BrowserBackend: asks for usage and reports it, with cachedTokens when the server sends them', async () => {
  const body = d({ choices: [{ delta: { content: 'Hi' }, finish_reason: 'stop' }] })
    + d({ choices: [], usage: { prompt_tokens: 3210, completion_tokens: 41, prompt_tokens_details: { cached_tokens: 2900 } } }) + 'data: [DONE]\n\n';
  const f = vi.fn(async () => sseResponse([body]));
  vi.stubGlobal('fetch', f);
  const seen: AiUsage[] = [];
  expect(await new BrowserBackend().aiChat('http://h/v1', '', 'x', [], undefined, { onDelta: () => {}, onUsage: u => seen.push(u) })).toBe('Hi');
  expect(seen).toEqual([{ promptTokens: 3210, completionTokens: 41, cachedTokens: 2900 }]);
  expect(JSON.parse((f.mock.calls[0] as any)[1].body).stream_options).toEqual({ include_usage: true });
  expect(readSseEvent(d({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 1 } }).slice(6)).usage).toEqual({ promptTokens: 5, completionTokens: 1 });
});
