import type { PanelEvent } from '@truthlayer/types';
import type { WebSocket } from 'ws';

/**
 * Fan-out channel for panel events. The side panel connects once to `/events`
 * and receives every event for every audio session. That's fine for a dev /
 * single-user extension — multi-session filtering will arrive with sessions
 * in Ticket 11.
 */
export class PanelBroadcast {
  private readonly clients = new Set<WebSocket>();

  add(ws: WebSocket): void {
    this.clients.add(ws);
    ws.on('close', () => this.clients.delete(ws));
    ws.on('error', () => this.clients.delete(ws));
  }

  broadcast(event: PanelEvent): void {
    if (this.clients.size === 0) return;
    const payload = JSON.stringify(event);
    for (const ws of this.clients) {
      if (ws.readyState === 1 /* OPEN */) {
        try {
          ws.send(payload);
        } catch {
          // drop — the close/error handler will evict it
        }
      }
    }
  }

  get size(): number {
    return this.clients.size;
  }
}
