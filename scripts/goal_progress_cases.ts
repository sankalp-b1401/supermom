/** Prints the app's answer to every shared goal example, for services/goals/tests/test_evaluate.py. */
import fs from 'node:fs';
import path from 'node:path';

import { evaluateGoal } from '../src/lib/goal-progress';

const cases = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'services/goals/tests/cases.json'), 'utf8'));
console.log(
  JSON.stringify(
    cases.map((c: any) => {
      const [day, time] = c.now.split('T');
      const [h, m] = time.split(':').map(Number);
      return evaluateGoal(c.goal, c.values, day, h * 60 + m);
    }),
  ),
);
