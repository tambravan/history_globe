// Entry generation runs as a job keyed by article, independent of any one browser
// connection: closing the panel doesn't waste a half-written entry (it finishes and
// is cached), and a second request for the same article joins the running job.

import { errorMessage } from '../shared/format.ts';

export type JobEvent = { event: string; data: unknown };
const TERMINAL = new Set(['done', 'error']);

class Job {
  readonly events: JobEvent[] = [];
  readonly listeners = new Set<() => void>();

  emit(event: string, data: unknown) {
    this.events.push({ event, data });
    for (const notify of this.listeners) notify();
  }
}

const running = new Map<string, Job>();

/** Returns the running job for `key`, or starts one. `work` must emit 'done' or throw. */
export function jobFor(key: string, work: (emit: Job['emit']) => Promise<void>): Job {
  const existing = running.get(key);
  if (existing) return existing;
  const job = new Job();
  running.set(key, job);
  work(job.emit.bind(job))
    .catch((err) => {
      console.error(`[job ${key}]`, err);
      job.emit('error', { message: errorMessage(err) });
    })
    .finally(() => running.delete(key));
  return job;
}

/** Replays a job's events so far, then streams new ones until it finishes. */
export async function* follow(job: Job): AsyncGenerator<JobEvent> {
  let i = 0;
  for (;;) {
    while (i < job.events.length) {
      const ev = job.events[i++];
      yield ev;
      if (TERMINAL.has(ev.event)) return;
    }
    await new Promise<void>((resolve) => {
      const notify = () => {
        job.listeners.delete(notify);
        resolve();
      };
      job.listeners.add(notify);
    });
  }
}
