import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { extract } from './extract.ts';
import { GroundedModel, Ollama, geminiTransport, type Extractor } from './model.ts';
import { assess, classify, nextStep, normalize, shiftDate } from './policy.ts';
import type { Deal, Email, Profile, Report, Terms } from './types.ts';

type Group = {
  deal: Deal;
  threadKeys: Set<string>;
  mergeable: boolean;
};
type InputOptions = { profile?: string; inbox?: string; 'ollama-model'?: string; 'gemini-model'?: string; timeout?: string };
export const inputOptions = {
  profile: { type: 'string' },
  inbox: { type: 'string' },
  'ollama-model': { type: 'string' },
  'gemini-model': { type: 'string' },
  timeout: { type: 'string' },
} as const;

const cash = ['fee', 'currency', 'currency_inferred', 'payment_type', 'gift_value', 'gift_currency', 'fee_text'] as const;
const schedule = ['deadline', 'deadline_inclusive', 'window_start', 'relative_deadline', 'schedule_text'] as const;
const usage = ['usage_months', 'usage_perpetual', 'usage_all_media', 'paid_ad_usage', 'whitelisting'] as const;
const contact = ['contact_email', 'contact_name', 'agency_contact', 'tax_details_requested'] as const;

function findGroup(email: Email, terms: Terms, groups: Group[], thread: string): Group | undefined {
  const brand = normalize(terms.brand ?? '');
  const candidates = groups.filter(({ deal, mergeable, threadKeys }) =>
    mergeable && threadKeys.has(thread) && (!brand || ['', brand].includes(normalize(deal.terms.brand ?? ''))));
  if (candidates.length === 1) return candidates[0];

  // An agency needs to reference earlier messages and match a single existing deal.
  if (terms.agency_contact && brand
    && /\b(?:earlier emails?|previous emails?|following up|same campaign|previous offer)\b/i.test(email.body)) {
    const matching = groups.filter(({ deal, mergeable }) =>
      mergeable && normalize(deal.terms.brand ?? '') === brand
      && (!deal.terms.deliverables || !terms.deliverables || isDeepStrictEqual(deal.terms.deliverables, terms.deliverables)));
    if (matching.length === 1) return matching[0];
  }
}

function merge(deal: Deal, updated: Terms, emailId: string): void {
  const terms = deal.terms;
  const replace: Array<readonly (keyof Terms)[]> = [];
  if (terms.contact_email !== updated.contact_email) replace.push(contact);
  if (updated.payment_type) replace.push(cash);
  if (updated.deadline || updated.relative_deadline) replace.push(schedule);
  if (usage.some((key) => updated[key] !== undefined)) replace.push([...usage, 'rights_text']);
  if (updated.deliverables) replace.push(['deliverables', 'scope_text', 'scope_inferred_by_model']);
  for (const fields of replace) {
    for (const key of fields) {
      delete terms[key];
      delete deal.field_sources[key];
    }
  }
  Object.assign(terms, updated);
  for (const key of Object.keys(updated) as (keyof Terms)[]) deal.field_sources[key] = emailId;
}

export async function processInbox(emails: Email[], profile: Profile, model?: Extractor): Promise<Report> {
  if (new Set(emails.map((email) => email.id)).size !== emails.length) throw new Error('Email IDs must be unique');
  const ordered = [...emails].sort((a, b) => a.received_at.localeCompare(b.received_at) || a.id.localeCompare(b.id));
  const groups: Group[] = [];
  const rows: Report['emails'] = [];
  const currency = profile.default_currency ?? 'INR';
  for (const email of ordered) {
    const { terms, flags, newsletter } = extract(email, currency);
    const suspicious = Object.keys(flags).length > 0;
    const mergeable = !suspicious && !newsletter;
    if (model && mergeable) await model.enrich(email, terms, currency);
    const subject = email.subject.replace(/^(?:(?:re|fwd|fw):\s*)+/i, '');
    const thread = JSON.stringify([email.from.toLowerCase(), normalize(subject)]);
    let group = mergeable ? findGroup(email, terms, groups, thread) : undefined;
    if (!group) {
      group = {
        mergeable,
        threadKeys: new Set(),
        deal: {
          id: email.id, email_ids: [], terms: {}, field_sources: {}, category: 'needs_more_info',
          risks: {}, pricing: { rate_inr: null, all_deliverables_priced: false, offer_inr: null },
          action: 'ask_for_details', draft_reply: null,
        },
      };
      groups.push(group);
    }
    if (mergeable) group.threadKeys.add(thread);
    const { deal } = group;
    deal.email_ids.push(email.id);
    merge(deal, terms, email.id);
    const { risks, pricing } = assess(deal.terms, profile);
    Object.assign(risks, flags);
    const category = classify(deal.terms, risks, suspicious, newsletter);
    const [action, reply] = nextStep(category, risks, deal.terms, pricing, profile);
    Object.assign(deal, { category, risks, pricing, action, draft_reply: reply });
    rows.push({ id: email.id, deal_id: deal.id, category, terms: { ...deal.terms } });
  }
  return { as_of: profile.today, emails: rows, deals: groups.map(({ deal }) => deal) };
}

export function markdown(report: Report): string {
  const urgent = 'Respond or check today';
  const reports = 'Report and avoid links';
  const sections = new Map<string, string[]>([[reports, []], [urgent, []], ['Other follow-ups', []], ['Skip', []]]);
  const labels = {
    report: 'Report', ignore: 'Ignore', negotiate: 'Negotiate', ask_for_details: 'Ask for details',
    decline: 'Decline', accept: 'Accept in principle',
  };
  const cutoff = shiftDate(report.as_of, 3);
  for (const { terms, risks, action, id } of report.deals) {
    const starts = terms.window_start ?? terms.deadline;
    let section = 'Other follow-ups';
    if (action === 'report') section = reports;
    else if (action === 'decline' || action === 'ignore') section = 'Skip';
    else if ((starts && starts <= cutoff) || risks.extended_usage || risks.missing_attachment) section = urgent;
    const name = (terms.brand ?? id).replace(/[^\p{L}\p{N}_ &.'-]/gu, '').slice(0, 64) || 'Unidentified sender';
    const details: string[] = [];
    if (action !== 'report' && action !== 'ignore') {
      if (terms.fee !== undefined) details.push((terms.currency ?? '') + ' ' + terms.fee.toLocaleString('en-IN') + (terms.currency_inferred ? ' (currency to confirm)' : ''));
      else if (terms.payment_type === 'gifting') details.push(terms.gift_value ? 'Gift ' + (terms.gift_currency ?? '') + ' ' + terms.gift_value.toLocaleString('en-IN') : 'Product only');
      else details.push('Fee unknown');
      if (terms.window_start && terms.deadline) details.push('Delivery ' + terms.window_start + ' to ' + terms.deadline);
      else if (terms.deadline) details.push((terms.deadline_inclusive === false ? 'Before ' : 'Due ') + terms.deadline);
      else if (terms.relative_deadline) details.push('Due ' + terms.relative_deadline);
      else details.push('Deadline unconfirmed');
    }
    let why = Object.values(risks).join(' ');
    if (!why && action === 'ask_for_details') why = 'Confirm the scope, budget and timing.';
    sections.get(section)?.push(`- **${name}** — ${labels[action]}. ${details.length ? details.join(' · ') + '. ' : ''}${why}`.trimEnd());
  }
  const lines = [`# Brand inbox · ${report.as_of}`, `${report.emails.length} emails, ${report.deals.length} conversations.`, ''];
  for (const [section, items] of sections) if (items.length) lines.push('## ' + section, '', ...items, '');
  return lines.join('\n');
}

export async function readJson<T>(path: string | URL): Promise<T> {
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')) as T;
}

export function writeJson(path: string, data: unknown): Promise<void> {
  return writeFile(path, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

export async function run(options: InputOptions) {
  const modelName = options['ollama-model'] ?? process.env.OLLAMA_MODEL;
  const geminiName = options['gemini-model'];
  if (geminiName && options['ollama-model']) throw new Error('Choose one model provider.');
  let key: string | undefined;
  if (geminiName) {
    try { process.loadEnvFile('.env'); }
    catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw new Error('Could not load .env.');
    }
    key = process.env.GEMINI_API_KEY?.trim();
    if (!key) throw new Error('Set GEMINI_API_KEY in your ignored .env file to run Gemini.');
  }
  const timeout = Number(options.timeout ?? 15);
  if (!Number.isFinite(timeout) || timeout < 0.001 || timeout > 3600) {
    throw new Error('--timeout must be a number from 0.001 to 3600 seconds');
  }
  const model = geminiName && key ? new GroundedModel(geminiName, Math.ceil(timeout * 1000), geminiTransport(key))
    : modelName ? new Ollama(modelName, Math.ceil(timeout * 1000)) : undefined;
  const started = performance.now();
  const [emails, profile] = await Promise.all([
    readJson<Email[]>(options.inbox ?? new URL('data/inbox.json', import.meta.url)),
    readJson<Profile>(options.profile ?? new URL('data/creator_profile.json', import.meta.url)),
  ]);
  const report = await processInbox(emails, profile, model);
  return {
    ...report,
    run: {
      mode: geminiName ? 'gemini+rules' : model ? 'ollama+rules' : 'offline_rules',
      seconds: Number(((performance.now() - started) / 1000).toFixed(6)),
      model_name: model?.model ?? null,
      model_calls: model?.calls ?? 0,
      model_completed: model?.completed ?? 0,
      model_failures: model?.failures ?? 0,
      model_tokens: model?.tokens ?? 0,
      model_cache_hits: model?.cacheHits ?? 0,
      model_request_seconds: Number(((model?.requestMs ?? 0) / 1000).toFixed(6)),
      model_transport_attempts: model?.transportAttempts ?? 0,
      model_retries: model?.retries ?? 0,
      model_error: model?.lastError ?? null,
    },
  };
}

async function main() {
  const { values } = parseArgs({
    options: { ...inputOptions, out: { type: 'string', default: 'run' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log('Usage: node inbox.ts [--profile FILE] [--inbox FILE] [--out DIR] [--ollama-model NAME | --gemini-model NAME] [--timeout SECONDS]');
    return;
  }
  const report = await run(values);
  await mkdir(values.out, { recursive: true });
  await Promise.all([
    writeJson(resolve(values.out, 'report.json'), report),
    writeFile(resolve(values.out, 'summary.md'), markdown(report), 'utf8'),
  ]);
  console.log(`${report.emails.length} emails processed. Report and summary written to ${values.out}.`);
  if (report.run.model_failures) console.log('Model failed during the run. ' + report.run.model_error + '. The offline parser covered remaining emails.');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
