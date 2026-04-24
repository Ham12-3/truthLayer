import { useCallback, useEffect, useRef, useState } from 'react';
import type { PanelControlMessage, PanelEvent } from '@truthlayer/types';

export type ConnectionState = 'connecting' | 'open' | 'closed';

const DEFAULT_URL = 'ws://127.0.0.1:3000/events';
const BASE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

export type UseEventStreamResult = {
  connection: ConnectionState;
  /** Timestamp (ms) of the next scheduled reconnect attempt, or null. */
  nextRetryAt: number | null;
  /** How many failed attempts have stacked up since the last success. */
  retryAttempt: number;
  send: (msg: PanelControlMessage) => void;
};

/**
 * Open a WebSocket to the backend panel channel. Reconnect with exponential
 * backoff + ±25% jitter. Reset the attempt counter on a clean `open`.
 * Client-to-server control messages are queued by `type` (newest wins per
 * type) and flushed on reconnect.
 */
export function useEventStream(
  onEvent: (event: PanelEvent) => void,
  url: string = DEFAULT_URL,
): UseEventStreamResult {
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [nextRetryAt, setNextRetryAt] = useState<number | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);

  const handlerRef = useRef(onEvent);
  useEffect(() => {
    handlerRef.current = onEvent;
  }, [onEvent]);

  const socketRef = useRef<WebSocket | null>(null);
  const pendingRef = useRef<Map<string, PanelControlMessage>>(new Map());

  useEffect(() => {
    let reconnectTimer: number | null = null;
    let cancelled = false;
    let attempt = 0;

    const flush = (ws: WebSocket) => {
      for (const msg of pendingRef.current.values()) {
        try {
          ws.send(JSON.stringify(msg));
        } catch (err) {
          console.warn('[truthlayer:panel] failed to send control message', err);
          return;
        }
      }
      pendingRef.current.clear();
    };

    const connect = () => {
      setConnection('connecting');
      setNextRetryAt(null);
      const ws = new WebSocket(url);
      socketRef.current = ws;

      ws.addEventListener('open', () => {
        if (cancelled) return;
        setConnection('open');
        attempt = 0;
        setRetryAttempt(0);
        setNextRetryAt(null);
        flush(ws);
      });

      ws.addEventListener('message', (ev) => {
        if (cancelled) return;
        if (typeof ev.data !== 'string') return;
        try {
          const parsed = JSON.parse(ev.data) as PanelEvent;
          handlerRef.current(parsed);
        } catch (err) {
          console.warn('[truthlayer:panel] failed to parse event', err, ev.data);
        }
      });

      const scheduleReconnect = () => {
        if (cancelled) return;
        setConnection('closed');
        socketRef.current = null;
        attempt += 1;
        setRetryAttempt(attempt);
        const delay = backoffDelay(attempt);
        const nextAt = Date.now() + delay;
        setNextRetryAt(nextAt);
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.addEventListener('close', scheduleReconnect);
      ws.addEventListener('error', () => {
        // `close` always follows; let it own the transition to avoid double-fire.
      });
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      const ws = socketRef.current;
      if (ws) ws.close();
      socketRef.current = null;
    };
  }, [url]);

  const send = useCallback((msg: PanelControlMessage) => {
    const ws = socketRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(msg));
      } catch (err) {
        console.warn('[truthlayer:panel] send failed', err);
      }
      return;
    }
    pendingRef.current.set(msg.type, msg);
  }, []);

  return { connection, nextRetryAt, retryAttempt, send };
}

/**
 * Exponential backoff with ±25% jitter. attempt=1 → ~1s ± 250ms.
 * attempt=5 → ~16s ± 4s. Capped at 30s regardless of attempt.
 */
export function backoffDelay(attempt: number, now: number = Math.random()): number {
  const base = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (attempt - 1));
  const jitter = (now * 2 - 1) * 0.25 * base; // -0.25..+0.25
  return Math.max(250, Math.round(base + jitter));
}
