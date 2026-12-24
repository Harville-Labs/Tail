/** For `catch` on a request that `signal` cancels: drops the error that cancelling causes, and no other. */
export function unlessAborted(signal: AbortSignal) {
  return (error: unknown) => {
    if (!signal.aborted) throw error;
  };
}
