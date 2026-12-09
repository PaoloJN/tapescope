import { EngineClient } from './client';

let client: EngineClient | null = null;

/** The app-wide engine. Created on first use, in the browser only. */
export function getEngine(): EngineClient {
  client ??= new EngineClient();
  return client;
}

export * from './protocol';
export { EngineClient } from './client';
