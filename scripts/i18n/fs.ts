import { renameSync, writeFileSync } from 'node:fs';

/** Writes through a temporary file and renames it, so an interrupted run never leaves a truncated file. */
export function writeFileAtomic(file: string, content: string): void {
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, file);
}
