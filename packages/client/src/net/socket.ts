/**
 * Reconnecting WebSocket client. Owns the raw connection; RoomShell wires
 * incoming messages into the store and exposes typed send() helpers.
 */
import type { ClientMessage, ServerMessage } from "@rumi/shared";

export type Unsubscribe = () => void;

export class RumiSocket {
  private ws: WebSocket | null = null;
  private url: string;
  private handlers = new Set<(msg: ServerMessage) => void>();
  private statusHandlers = new Set<(status: "connecting" | "open" | "closed") => void>();
  private closedByUser = false;
  private retryDelay = 500;
  private queue: ClientMessage[] = [];

  constructor() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    this.url = `${proto}//${location.host}/ws`;
  }

  connect() {
    this.closedByUser = false;
    this.open();
  }

  private open() {
    this.statusHandlers.forEach((h) => h("connecting"));
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.addEventListener("open", () => {
      this.retryDelay = 500;
      this.statusHandlers.forEach((h) => h("open"));
      for (const msg of this.queue) ws.send(JSON.stringify(msg));
      this.queue = [];
    });

    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(ev.data) as ServerMessage;
        this.handlers.forEach((h) => h(msg));
      } catch {
        // ignore malformed frames
      }
    });

    ws.addEventListener("close", () => {
      this.statusHandlers.forEach((h) => h("closed"));
      if (!this.closedByUser) {
        setTimeout(() => this.open(), this.retryDelay);
        this.retryDelay = Math.min(this.retryDelay * 1.6, 8000);
      }
    });

    ws.addEventListener("error", () => ws.close());
  }

  send(msg: ClientMessage) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else {
      this.queue.push(msg);
    }
  }

  onMessage(handler: (msg: ServerMessage) => void): Unsubscribe {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  onStatus(handler: (status: "connecting" | "open" | "closed") => void): Unsubscribe {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  close() {
    this.closedByUser = true;
    this.ws?.close();
  }
}
