import { glabApi, GlabError } from "./glab.ts";

/** One operation shares a bounded queue; authentication failure cancels queued and running calls. */
export function createRequestPool(api: typeof glabApi, limit = 4) {
  const controller = new AbortController();
  const queue: { start: () => void; reject: (error: unknown) => void }[] = [];
  let active = 0;
  let stopped = false;
  let reason: unknown;
  function cancel(error: unknown) {
    if (stopped) return;
    stopped = true;
    reason = error;
    controller.abort();
    for (const job of queue.splice(0)) job.reject(error);
  }
  function pump() {
    while (!stopped && active < limit && queue.length) queue.shift()!.start();
  }
  const limited: typeof glabApi = <T>(
    host: string,
    endpoint: string,
    path: string,
    fields: Record<string, string> = {},
  ): Promise<T> =>
    new Promise((resolve, reject) => {
      if (stopped) {
        reject(reason);
        return;
      }
      queue.push({
        reject,
        start: () => {
          active++;
          Promise.resolve()
            .then(() => api<T>(host, endpoint, path, fields, controller.signal))
            .then(
              (value) => {
                if (stopped) reject(reason);
                else resolve(value);
              },
              (error) => {
                if (error instanceof GlabError && error.kind === "auth")
                  cancel(error);
                reject(stopped ? reason : error);
              },
            )
            .finally(() => {
              active--;
              pump();
            });
        },
      });
      pump();
    });
  return { api: limited, cancel };
}
