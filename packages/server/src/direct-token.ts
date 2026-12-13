import type { WebSocket } from 'ws';
import type { AnnotationStore } from './annotation-store.js';
export class DirectToken {
  private grant?: { owner: WebSocket; target: string; expires: number; label: string };
  private timer?: ReturnType<typeof setTimeout>;
  revoke(owner?: WebSocket) {
    const grant = this.grant;
    if (!grant || (owner && owner !== grant.owner)) return;
    this.grant = undefined;
    clearTimeout(this.timer);
    if (grant.owner.readyState === 1)
      grant.owner.send(JSON.stringify({ type: 'direct-token', grant: null }));
  }
  allow(owner: WebSocket, target: unknown, store: AnnotationStore) {
    this.revoke();
    const token =
      typeof target === 'string' && store.designTokens().definitions.find((d) => d.id === target);
    if (!token || !token.id || owner.readyState !== 1) return;
    const grant = {
      expires: Date.now() + 60000,
      label: token.name + ' · ' + token.file + ':' + token.line,
    };
    this.grant = { owner, target: token.id, ...grant };
    owner.send(JSON.stringify({ type: 'direct-token', grant }));
    this.timer = setTimeout(() => this.revoke(), 60000);
    this.timer.unref();
  }
  async apply(store: AnnotationStore, label: string, value: string) {
    const grant = this.grant;
    const check = () => {
      if (
        !grant ||
        this.grant !== grant ||
        grant.label !== label ||
        grant.owner.readyState !== 1 ||
        Date.now() >= grant.expires
      )
        throw new Error('No active permission for this token.');
    };
    check();
    await store.editToken(grant!.target, value, true, () => {
      check();
      this.revoke();
    });
  }
}
