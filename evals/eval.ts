// A small eval runner in the shape of Vercel's eve: one async test(t) per case, assertions inline.
// t.check(value, matcher) is a gate: if it fails, the case fails. Add .soft() to track it without failing.
// The target is whatever the evals drive. Its methods are on t, next to check.
import { pool } from "../src/tools/digest-files.ts";

export type Matcher<V> = { expected: unknown; test(value: V): boolean };
export type Check = { value: unknown; expected: unknown; ok: boolean; gate: boolean };
export type Assert = { check<V>(value: V, matcher: Matcher<V>): { soft(): void } };
export type Eval<Target> = { description: string; tags: string[]; test(t: Target & Assert): Promise<void> };
export type Result = { description: string; tags: string[]; checks: Check[]; passed: boolean; error?: string };

export const defineEval = <Target>(e: Eval<Target>) => e;

export const equals = <V>(expected: V): Matcher<V> => ({ expected, test: (value) => value === expected });
export const includesAll = (expected: string[]): Matcher<string[]> => ({ expected, test: (value) => expected.every((e) => value.includes(e)) });

export const tagged = <Target>(evals: Eval<Target>[], tag: string) => evals.filter((e) => e.tags.includes(tag));

export function runEvals<Target extends object>(evals: Eval<Target>[], target: Target, { parallel = Number(process.env.SCORE_CONCURRENCY ?? 6) } = {}): Promise<Result[]> {
  return pool(evals, parallel, async ({ description, tags, test }) => {
    const checks: Check[] = [];
    const check = <V>(value: V, matcher: Matcher<V>) => {
      const recorded: Check = { value, expected: matcher.expected, ok: matcher.test(value), gate: true };
      checks.push(recorded);
      return { soft: () => void (recorded.gate = false) };
    };
    try {
      await test({ ...target, check });
    } catch (error) {
      return { description, tags, checks, passed: false, error: (error as Error).message.slice(0, 80) };
    }
    return { description, tags, checks, passed: checks.every((c) => c.ok || !c.gate) };
  });
}
