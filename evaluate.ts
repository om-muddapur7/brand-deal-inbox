import { isDeepStrictEqual, parseArgs } from 'node:util';
import { inputOptions, readJson, run, writeJson } from './inbox.ts';
import type { Action, Category } from './types.ts';

type Expected = {
  emails: Record<string, { category: Category; terms: Record<string, unknown> }>;
  deals: Array<{ email_ids: string[]; action: Action; risks: string[] }>;
};

function evaluate(report: Awaited<ReturnType<typeof run>>, expected: Expected) {
  const groupKey = (ids: string[]) => [...ids].sort().join('+');
  const emails = new Map(report.emails.map((row) => [row.id, row]));
  const deals = new Map(report.deals.map((row) => [groupKey(row.email_ids), row]));
  const expectedGroups = new Set(expected.deals.map((row) => groupKey(row.email_ids)));
  const differences: Array<{ item: string; actual: unknown; expected: unknown }> = [];
  const scores = {
    categories: [0, Object.keys(expected.emails).length],
    key_fields: [0, 0],
    deal_groups: [0, new Set([...deals.keys(), ...expectedGroups]).size],
    next_steps: [0, expectedGroups.size],
    risk_sets: [0, expectedGroups.size],
  };
  function check(metric: keyof typeof scores, item: string, actual: unknown, wanted: unknown) {
    if (isDeepStrictEqual(actual, wanted)) scores[metric][0] += 1;
    else differences.push({ item, expected: wanted, actual: actual ?? null });
  }
  for (const [id, wanted] of Object.entries(expected.emails)) {
    const row = emails.get(id);
    check('categories', id + '.category', row?.category, wanted.category);
    const terms: Record<string, unknown> = row?.terms ?? {};
    for (const [field, value] of Object.entries(wanted.terms)) {
      scores.key_fields[1] += 1;
      check('key_fields', id + '.' + field, row ? (terms[field] ?? null) : 'missing email', value);
    }
  }
  for (const id of [...emails.keys()].sort()) {
    if (!Object.hasOwn(expected.emails, id)) differences.push({ item: id, expected: 'no extra email', actual: 'present' });
  }
  for (const wanted of expected.deals) {
    const key = groupKey(wanted.email_ids);
    const row = deals.get(key);
    check('deal_groups', key + '.group', !!row, true);
    check('next_steps', key + '.action', row?.action, wanted.action);
    check('risk_sets', key + '.risks', row ? Object.keys(row.risks).sort() : null, [...wanted.risks].sort());
  }
  for (const key of [...deals.keys()].sort()) {
    if (!expectedGroups.has(key)) differences.push({ item: key, expected: 'no extra group', actual: 'present' });
  }
  return { scores, differences, run: report.run };
}

async function main() {
  const { values } = parseArgs({
    options: { ...inputOptions, expected: { type: 'string' }, json: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log('Usage: node evaluate.ts [--profile FILE] [--inbox FILE] [--expected FILE] [--json FILE] [--ollama-model NAME | --gemini-model NAME] [--timeout SECONDS]');
    return;
  }
  const expected = await readJson<Expected>(values.expected ?? new URL('data/expected.json', import.meta.url));
  const result = evaluate(await run(values), expected);
  for (const [metric, [correct, total]] of Object.entries(result.scores)) console.log(`${metric}: ${correct}/${total}`);
  for (const { item, expected, actual } of result.differences) {
    console.log(`${item}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
  const stats = result.run;
  console.log(`${stats.mode} | ${(stats.seconds * 1000).toFixed(1)} ms | model calls: ${stats.model_calls} | completed: ${stats.model_completed} | failures: ${stats.model_failures}`);
  if (stats.model_calls) console.log(`Transport attempts: ${stats.model_transport_attempts} | retries: ${stats.model_retries} | tokens: ${stats.model_tokens}`);
  if (stats.model_error) console.log(stats.model_error);
  if (values.json) await writeJson(values.json, result);
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
