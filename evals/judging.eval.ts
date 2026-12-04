// The judging, one eval per deal with a planted answer.
//   quarter    the 18 lost deals in HubSpot
//   practice   hard deals: the obvious clue points the wrong way. Step 6 learns on these.
//   held-out   hard deals step 6 never shows the agent. They test what it learned.
import { defineEval, equals, includesAll } from "./eval.ts";
import { cases, hardCases, type Judging } from "./judge.ts";

const HELD_OUT = ["basalt", "heron", "osprey", "cedar", "vesper", "indigo"]; // one of each kind of hard deal

export default [...cases, ...hardCases].map((deal) =>
  defineEval<Judging>({
    description: deal.name,
    tags: [!deal.hard ? "quarter" : HELD_OUT.includes(deal.key) ? "held-out" : "practice"],
    async test(t) {
      const verdict = await t.review(deal);
      t.check(verdict.primary, equals(deal.expected.primary));
      t.check(verdict.contributing, includesAll(deal.expected.contributing)).soft();
      t.check(verdict.phase, equals(deal.expected.phase)).soft();
    },
  }),
);
