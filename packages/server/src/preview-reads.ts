import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';

// An editor must opt in on its authenticated socket. Never guess between tabs,
// cache the response, or accept a reply from a different connection.
export class PreviewReads {
  private shared = new Set<WebSocket>();
  private pending = new Map<string, (reply?: Record<string, unknown>) => void>();

  get sharingState() {
    return this.shared.size === 0 ? 'off' : this.shared.size === 1 ? 'shared' : 'multiple';
  }

  disconnect(socket: WebSocket) {
    if (this.shared.delete(socket)) this.cancel();
  }

  private cancel() {
    for (const finish of this.pending.values()) finish();
  }

  receive(socket: WebSocket, message: Record<string, unknown>) {
    if (message.type === 'preview-sharing') {
      if (message.enabled === true) {
        this.shared.add(socket);
        this.cancel();
      } else this.disconnect(socket);
      return true;
    }
    if (message.type !== 'preview-answer') return false;
    if (this.shared.has(socket) && typeof message.requestId === 'string')
      this.pending.get(message.requestId)?.(message);
    return true;
  }

  async read(kind: string, args: Record<string, unknown>) {
    if (!this.shared.size)
      throw new Error(
        'No shared preview. Connect the editor and enable Share with MCP in Annotations.',
      );
    if (this.shared.size !== 1)
      throw new Error('Multiple editors are sharing. Enable sharing in only one editor.');
    if (this.pending.size >= 16) throw new Error('Too many pending preview reads.');
    const [socket] = this.shared;
    const requestId = randomUUID();
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => finish(), 5000);
      const finish = (reply?: Record<string, unknown>) => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        if (!reply) return reject(new Error('Shared preview disconnected, changed or timed out.'));
        if (typeof reply.error === 'string') return reject(new Error(reply.error));
        if (!reply.value || typeof reply.value !== 'object' || Array.isArray(reply.value))
          return reject(new Error('Invalid preview response.'));
        resolve(reply.value as Record<string, unknown>);
      };
      this.pending.set(requestId, finish);
      socket.send(JSON.stringify({ type: 'preview-read', requestId, kind, args }), (error) => {
        if (error) finish();
      });
    });
  }
}
