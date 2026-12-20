import type { ClientMsg, ServerMsg } from '../shared/protocol';

export class Net {
  ws: WebSocket | null = null;
  onmsg: (m: ServerMsg) => void = () => {};
  onclose: (code: number, reason: string) => void = () => {};
  /** A replaced socket still closed with a code: terminal ones (takeover 4001, closed 1000) must not be lost. */
  onstale: (code: number, reason: string) => void = () => {};
  /** Time of the last message of any kind from the server (snaps, chat, pong). */
  lastMsgAt = Date.now();
  private queue: string[] = [];
  open(resume = false): void {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws${resume ? '?resume=1' : ''}`);
    this.lastMsgAt = Date.now();
    this.ws = ws;
    ws.onopen = () => { for (const q of this.queue) ws.send(q); this.queue = []; };
    ws.onmessage = (e) => { this.lastMsgAt = Date.now(); try { this.onmsg(JSON.parse(String(e.data)) as ServerMsg); } catch { /* ignore malformed */ } };
    ws.onclose = (e) => this.onclose(e.code, e.reason);
  }
  close(): void {
    const ws = this.ws;
    this.ws = null; this.queue = [];
    if (ws) { ws.onmessage = null; ws.onclose = (e) => { if (this.ws !== ws) this.onstale(e.code, e.reason); }; ws.close(); }
  }
  send(m: ClientMsg): void {
    const d = JSON.stringify(m);
    if (this.ws && this.ws.readyState === 1) this.ws.send(d); else this.queue.push(d);
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${r.status}`);
  return (await r.json()) as T;
}
