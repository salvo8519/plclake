import { afterEach, describe, expect, it, vi } from 'vitest';
import { openEventStream, parseEventStreamChunk } from '../src/utils/eventStream';
import { setSessionApiKey } from '../src/utils/apiAuth';

describe('parseEventStreamChunk', () => {
  it('returns complete data frames and keeps the partial remainder', () => {
    const { events, rest } = parseEventStreamChunk('data: {"a":1}\n\n: keepalive\n\ndata: {"b"');
    expect(events).toEqual(['{"a":1}']);
    expect(rest).toBe('data: {"b"');
  });

  it('joins multi-line data and accepts CRLF line endings', () => {
    const { events, rest } = parseEventStreamChunk('data: one\r\ndata: two\r\n\r\n');
    expect(events).toEqual(['one\ntwo']);
    expect(rest).toBe('');
  });
});

function streamResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { 'Content-Type': 'text/event-stream' } });
}

describe('openEventStream', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setSessionApiKey(null);
  });

  it('sends the console session token, which EventSource cannot do', async () => {
    setSessionApiKey('session-token');
    const fetchMock = vi.fn().mockResolvedValue(streamResponse(['data: x\n\n']));
    vi.stubGlobal('fetch', fetchMock);
    const messages: string[] = [];
    await new Promise<void>((resolve) => {
      openEventStream('/api/v1/pipeline/runs/r1/stream', {
        onMessage: (data) => messages.push(data),
        onError: () => resolve(),
        onEnd: () => resolve(),
      });
    });
    const headers = new Headers(fetchMock.mock.calls[0][1].headers);
    expect(headers.get('X-API-Key')).toBe('session-token');
    expect(messages).toEqual(['x']);
  });

  it('delivers frames split across chunks and reports the end once', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamResponse(['data: {"n"', ':1}\n\ndata: {"n":2}\n\n'])));
    const messages: string[] = [];
    const onError = vi.fn();
    await new Promise<void>((resolve) => {
      openEventStream('/api/v1/x', { onMessage: (d) => messages.push(d), onError, onEnd: () => resolve() });
    });
    expect(messages).toEqual(['{"n":1}', '{"n":2}']);
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports an error when the server refuses the stream', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 401 })));
    await new Promise<void>((resolve) => {
      openEventStream('/api/v1/x', { onMessage: () => undefined, onError: () => resolve() });
    });
  });

  it('stays silent after close()', async () => {
    let release: (r: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise<Response>((r) => { release = r; })));
    const onError = vi.fn();
    const onMessage = vi.fn();
    const handle = openEventStream('/api/v1/x', { onMessage, onError });
    handle.close();
    release(new Response('', { status: 500 }));
    await new Promise((r) => setTimeout(r, 10));
    expect(onError).not.toHaveBeenCalled();
    expect(onMessage).not.toHaveBeenCalled();
  });
});
