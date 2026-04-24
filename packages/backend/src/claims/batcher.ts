export type BatcherItem<T> = T;

export type BatcherOptions<T> = {
  flushIntervalMs: number;
  maxBatchSize: number;
  onFlush: (items: T[]) => Promise<void>;
  onError?: (err: unknown) => void;
};

/**
 * Accumulates items and flushes them in batches. Single-flight: if a flush is
 * in progress when the next one fires, the next flush waits for it. Drains
 * on close().
 */
export class SentenceBatcher<T> {
  private queue: T[] = [];
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(private readonly options: BatcherOptions<T>) {}

  push(item: T): void {
    if (this.closed) return;
    this.queue.push(item);

    if (this.queue.length >= this.options.maxBatchSize) {
      void this.flush();
      return;
    }

    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, this.options.flushIntervalMs);
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    await this.flush();
    await this.inFlight;
  }

  private async flush(): Promise<void> {
    if (this.queue.length === 0) return;
    const items = this.queue;
    this.queue = [];
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    const prev = this.inFlight;
    this.inFlight = (async () => {
      await prev;
      try {
        await this.options.onFlush(items);
      } catch (err) {
        this.options.onError?.(err);
      }
    })();
  }
}
