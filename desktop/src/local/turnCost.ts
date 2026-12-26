// Claude reports the cost of the whole chat so far with every result, also after a resume.
// The server follows the same rules: backend/app/usage/running_total.py.
import fs from 'node:fs';
import { findTranscript } from './forkTranscript';

/** The total Claude restores when it resumes this chat: its last saved "cost-state" line. */
export function savedCost(configDir: string, sdkSessionId: string | null | undefined): number {
  if (!sdkSessionId) return 0;
  let total = 0;
  try {
    const file = findTranscript(configDir, sdkSessionId);
    if (!file) return 0;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.includes('"cost-state"')) continue;
      try {
        const entry = JSON.parse(line) as { type?: string; sessionId?: string; totalCostUSD?: unknown };
        const cost = entry.totalCostUSD;
        if (entry.type === 'cost-state' && entry.sessionId === sdkSessionId && typeof cost === 'number' && cost >= 0) {
          total = cost;
        }
      } catch {
        // the last line can still be in the middle of a write
      }
    }
  } catch {
    return 0;
  }
  return total;
}

/** Returns the cost of each turn from Claude's running total. One query can give several results. */
export function turnCostMeter(startingTotal: number): (total: number) => number {
  let previous = startingTotal;
  return (total) => {
    if (!(total > 0)) return 0; // a crash can report zero; keep the last real total
    const turn = total < previous ? total : total - previous;
    previous = total;
    return turn;
  };
}
