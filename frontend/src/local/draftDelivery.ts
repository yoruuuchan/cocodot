// SPDX-License-Identifier: AGPL-3.0-only
import { draftInbox } from './draftInbox';
import { pullRelay } from './draftRelay';

let running: Promise<number> | undefined;
const listeners = new Set<() => void>();

export function onDraftDelivery(refresh: () => void): () => void {
  listeners.add(refresh);
  return () => { listeners.delete(refresh); };
}

// App resume, reconnect and the receive button often fire together.
export function syncDrafts(): Promise<number> {
  if (!running) {
    running = draftInbox.getRelay().then(async (config) => {
      if (!config) return 0;
      return pullRelay(config, async (batch, origin) => {
        const current = await draftInbox.getRelay();
        if (current?.receiverToken !== config.receiverToken || current.relayUrl !== config.relayUrl) {
          throw new Error('配对已变更，请重新收取');
        }
        const count = await draftInbox.receive(batch, origin);
        if (count) listeners.forEach((listener) => listener());
        return count;
      });
    }).finally(() => { running = undefined; });
  }
  return running;
}
