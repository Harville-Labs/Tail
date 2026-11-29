<script lang="ts">
import { changeKeys, connectLive, INBOX_KEY } from '#lib/live.ts';
import { invalidate } from '$app/navigation';

const BATCH_MS = 100;

let pending = new Set<string>();
let everything = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function flush() {
  timer = undefined;
  const keys = pending;
  const all = everything;
  pending = new Set();
  everything = false;
  void invalidate((url) => (all ? url.protocol === 'tail:' : keys.has(url.href)));
}

function schedule() {
  timer ??= setTimeout(flush, BATCH_MS);
}

$effect(() => {
  const disconnect = connectLive({
    change(change) {
      for (const key of changeKeys(change)) pending.add(key);
      schedule();
    },
    inbox() {
      pending.add(INBOX_KEY);
      schedule();
    },
    resync() {
      everything = true;
      schedule();
    },
  });
  return () => {
    disconnect();
    clearTimeout(timer);
  };
});
</script>
