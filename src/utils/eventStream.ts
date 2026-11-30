import { apiFetch } from './apiAuth';

/**
 * Server-Sent Events over fetch.
 *
 * The browser EventSource API cannot send request headers, so with authentication
 * enforced it is always rejected with 401. Reading the stream through apiFetch keeps
 * the console session token on the request and still delivers frames in real time.
 */

export interface EventStreamHandlers {
  onMessage: (data: string) => void;
  /** Called once when the stream cannot be opened or breaks before close() was called. */
  onError: () => void;
  /** Called once when the server ends the stream normally. */
  onEnd?: () => void;
}

export interface EventStreamHandle {
  close: () => void;
}

/**
 * Incremental parser for the text/event-stream format. Returns the data payloads of
 * the complete events in the buffer and the unconsumed remainder. Comment lines
 * (keepalives) and fields other than `data` are ignored.
 */
export function parseEventStreamChunk(buffer: string): { events: string[]; rest: string } {
  const normalized = buffer.replace(/\r\n?/g, '\n');
  const blocks = normalized.split('\n\n');
  const rest = blocks.pop() ?? '';
  const events: string[] = [];
  for (const block of blocks) {
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''));
      }
    }
    if (dataLines.length > 0) events.push(dataLines.join('\n'));
  }
  return { events, rest };
}

export function openEventStream(url: string, handlers: EventStreamHandlers): EventStreamHandle {
  const controller = new AbortController();
  let closed = false;
  let settled = false;
  const fail = () => {
    if (closed || settled) return;
    settled = true;
    handlers.onError();
  };

  void (async () => {
    try {
      const resp = await apiFetch(url, {
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!resp.ok || !resp.body) {
        fail();
        return;
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseEventStreamChunk(buffer);
        buffer = parsed.rest;
        for (const data of parsed.events) {
          if (closed) return;
          handlers.onMessage(data);
        }
      }
      if (!closed && !settled) {
        settled = true;
        handlers.onEnd?.();
      }
    } catch {
      fail();
    }
  })();

  return {
    close: () => {
      closed = true;
      controller.abort();
    },
  };
}
