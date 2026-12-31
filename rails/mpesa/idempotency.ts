export interface CallbackIdempotencyStore<Result> {
  processOnce(
    key: string,
    fingerprint: string,
    effect: () => Promise<Result> | Result,
  ): Promise<{ processed: boolean; result: Result }>;
}

export class DuplicateCallbackConflictError extends Error {
  constructor(key: string) {
    super(`Callback "${key}" was already received with different contents.`);
    this.name = 'DuplicateCallbackConflictError';
  }
}

export class InMemoryCallbackIdempotencyStore<Result>
  implements CallbackIdempotencyStore<Result>
{
  private readonly records = new Map<
    string,
    { fingerprint: string; result: Promise<Result> }
  >();

  async processOnce(
    key: string,
    fingerprint: string,
    effect: () => Promise<Result> | Result,
  ): Promise<{ processed: boolean; result: Result }> {
    const existing = this.records.get(key);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new DuplicateCallbackConflictError(key);
      }
      return { processed: false, result: await existing.result };
    }

    const record = {
      fingerprint,
      result: Promise.resolve().then(effect),
    };
    this.records.set(key, record);

    try {
      return { processed: true, result: await record.result };
    } catch (error) {
      if (this.records.get(key) === record) {
        this.records.delete(key);
      }
      throw error;
    }
  }
}
