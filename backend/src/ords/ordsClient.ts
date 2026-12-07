import { LocalOracleEngine } from './localOracleEngine';

/**
 * ORDS Client Gateway (Section 3.1 Legacy Architecture):
 * Bridges TypeScript AWS Lambdas -> Oracle 19c ORDS REST API (`oracle/08_ords_modules.sql`).
 * Defaults to LocalOracleEngine when ORDS_MODE=local for standalone execution & CI tests.
 */
export class OrdsClient {
  public readonly mode: 'local' | 'ords';
  public readonly baseUrl: string;
  public readonly localDb: LocalOracleEngine;

  constructor(options?: { mode?: 'local' | 'ords'; baseUrl?: string; seed?: boolean }) {
    this.mode = options?.mode ?? (process.env.ORDS_MODE === 'ords' ? 'ords' : 'local');
    this.baseUrl =
      options?.baseUrl ??
      process.env.ORDS_BASE_URL ??
      'https://ords.hbsuk.internal/ords/hbsuk_nhs';
    this.localDb = new LocalOracleEngine(options?.seed ?? true);
  }

  public async invokeOrdsHandler<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: Record<string, unknown>
  ): Promise<T> {
    if (this.mode !== 'ords') {
      throw new Error('invokeOrdsHandler should only be used when ORDS_MODE=ords');
    }
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.ORDS_CLIENT_SECRET ?? ''}`,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`ORDS error ${response.status}: ${text}`);
    }
    return (await response.json()) as T;
  }
}
