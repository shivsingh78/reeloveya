import type { Database } from "../types.ts";
/** Persistence boundary. `update` is atomic: the callback mutates a snapshot which is then saved. */
export interface Repository {
  read(): Promise<Database>;
  update<T>(fn: (db: Database) => T): Promise<T>;
  close(): Promise<void>;
}
