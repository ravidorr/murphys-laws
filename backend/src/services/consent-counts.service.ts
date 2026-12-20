import type Database from 'better-sqlite3';

type Db = InstanceType<typeof Database>;

/** The answer to the consent bar that is counted: whether the visitor allowed "Analytics and diagnostics". */
export type ConsentChoiceAnswer = 'accepted' | 'rejected';

export function isConsentChoiceAnswer(value: unknown): value is ConsentChoiceAnswer {
  return value === 'accepted' || value === 'rejected';
}

/**
 * Anonymous daily counts of consent choices (see migration 034). Only the UTC day and the answer are kept, so a
 * count cannot be tied back to a visitor.
 */
export class ConsentCountService {
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Adds one to the count of this answer for the UTC day of `now`. */
  record(choice: ConsentChoiceAnswer, now: number = Date.now()): void {
    const day = new Date(now).toISOString().slice(0, 10);
    this.db.prepare(
      'INSERT INTO consent_choice_counts (day, choice, count) VALUES (?, ?, 1) ON CONFLICT(day, choice) DO UPDATE SET count = count + 1'
    ).run(day, choice);
  }
}
