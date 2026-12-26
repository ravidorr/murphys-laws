import type Database from 'better-sqlite3';

type Db = InstanceType<typeof Database>;

/**
 * What is counted: the bar being shown, or a first answer by the groups it allowed. 'accepted' and 'rejected'
 * (analytics allowed or not) are what was counted before the groups were, and what copies of the app cached
 * from then still send.
 */
export const CONSENT_COUNT_VALUES = ['shown', 'both', 'analytics', 'advertising', 'none', 'accepted', 'rejected'] as const;
export type ConsentChoiceAnswer = (typeof CONSENT_COUNT_VALUES)[number];

export function isConsentChoiceAnswer(value: unknown): value is ConsentChoiceAnswer {
  return (CONSENT_COUNT_VALUES as readonly unknown[]).includes(value);
}

/**
 * Anonymous daily counts of consent choices (see migrations 034 and 035). Only the UTC day and the answer are kept, so a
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
