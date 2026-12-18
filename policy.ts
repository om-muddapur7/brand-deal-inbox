import type { Action, Category, Pricing, Profile, Risks, Terms } from './types.ts';

export function normalize(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

export function shiftDate(iso: string, days: number): string {
  const utc = new Date(iso + 'T00:00:00Z');
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

function inr(value: number): string {
  return 'INR ' + value.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

export function assess(terms: Terms, profile: Profile): { risks: Risks; pricing: Pricing } {
  const today = profile.today;
  const risks: Risks = {};
  const rules = (profile.content_rules ?? []).join(' ').toLowerCase();
  if (terms.product_category === 'gambling' && /gambling|betting|fantasy/.test(rules)) {
    risks.content_rule = 'Fantasy sports, betting or gambling falls outside your content rules.';
  }
  if (terms.product_category === 'crypto' && /crypto|trading/.test(rules)) {
    risks.content_rule = 'Crypto or trading tips fall outside your content rules.';
  }
  const deadline = terms.deadline;
  const lastDay = deadline && terms.deadline_inclusive === false ? shiftDate(deadline, -1) : deadline;
  const start = terms.window_start ?? deadline;
  for (const exclusive of profile.current_exclusivity ?? []) {
    if (terms.product_category === exclusive.category.toLowerCase()
        && normalize(terms.brand ?? '') !== normalize(exclusive.brand)
        && exclusive.until >= today && (!start || start <= exclusive.until)) {
      const code = start ? 'exclusivity_conflict' : 'check_exclusivity';
      risks[code] = `${exclusive.brand} has ${terms.product_category} exclusivity through ${exclusive.until}.`;
    }
  }
  if (lastDay && lastDay < today) risks.past_deadline = `The requested publication deadline (${deadline}) has passed.`;
  else if (lastDay && lastDay <= shiftDate(today, 2)) {
    risks.short_turnaround = `The requested publication deadline (${deadline}) is within two days.`;
  }
  if (terms.attachment_referenced && !terms.deliverables) {
    risks.missing_attachment = 'The sender refers to a brief that is not present in the supplied inbox.';
  }
  if (terms.agency_contact) risks.verify_agency = 'Confirm the agency with the brand directly before sharing billing details.';
  if (terms.currency_inferred) {
    risks.confirm_currency = `The amount is stated without a currency. Confirm the assumed ${terms.currency}.`;
  }
  if (terms.scope_inferred_by_model) risks.model_scope_review = 'The model inferred the deliverable from the email; verify the quoted scope before agreeing.';
  const limit = profile.usage_rights_policy?.match(/(\d+)\s+months?/i);
  if (terms.usage_perpetual || terms.usage_all_media || (limit && (terms.usage_months ?? 0) > Number(limit[1]))) {
    risks.extended_usage = 'The requested duration or media scope needs separate pricing.';
  }
  if (terms.whitelisting) risks.whitelisting = 'The sender wants to run ads through your handle. Agree access, scope and an end date.';

  const rates = profile.base_rates_inr ?? {};
  const deliverables = Object.entries(terms.deliverables ?? {});
  const minimum = deliverables.reduce((total, [kind, count]) => total + (rates[kind] ?? 0) * count, 0);
  const fullyPriced = deliverables.length > 0 && deliverables.every(([kind]) => Object.hasOwn(rates, kind));
  const fx = profile.currency_note?.match(/1\s+USD\s*=\s*([\d.]+)\s*INR/i);
  let offer: number | null = null;
  if (terms.fee !== undefined && terms.currency === 'INR') offer = terms.fee;
  if (terms.fee !== undefined && terms.currency === 'USD' && fx) {
    offer = Math.round(terms.fee * Number(fx[1]) * 100) / 100;
  }
  if (minimum && offer !== null && offer < minimum) {
    risks.below_rate = `${inr(offer)} offered against ${inr(minimum)} for the priced deliverables.`;
  }
  if (terms.payment_type === 'gifting' && deliverables.length) {
    risks.product_only = 'The sender requires content in exchange for product, with no cash fee stated.';
  }
  return { risks, pricing: { rate_inr: minimum || null, all_deliverables_priced: fullyPriced, offer_inr: offer } };
}

export function classify(terms: Terms, risks: Risks, suspicious: boolean, newsletter: boolean): Category {
  if (suspicious) return 'scam_or_phishing';
  if (newsletter) return 'spam';
  if (risks.content_rule || risks.exclusivity_conflict) return 'not_a_fit';
  if (terms.deliverables && terms.payment_type) return 'deal_offer';
  return 'needs_more_info';
}

export function nextStep(category: Category, risks: Risks, terms: Terms, pricing: Pricing, creator: Profile): [Action, string | null] {
  if (category === 'scam_or_phishing') return ['report', null];
  if (category === 'spam') return ['ignore', null];
  const contact = terms.contact_name && /^[\p{L}.'-]{1,50}$/u.test(terms.contact_name) ? ' ' + terms.contact_name : '';
  const name = typeof creator.name === 'string' && /^[\p{L} .'-]{1,80}$/u.test(creator.name) ? creator.name : '';
  const draft = (body: string) => 'Hi' + contact + ',\n\n' + body + (name ? '\n\nBest,\n' + name : '\n\nThanks!');
  if (category === 'not_a_fit') {
    return ['decline', draft('Thanks for thinking of me. I’m unable to take on this campaign. Wishing you a good launch.')];
  }
  const questions: string[] = [];
  if (risks.past_deadline) questions.push('The date in the brief has passed. What is the revised publication date?');
  if (risks.missing_attachment) questions.push('Could you resend the brief or paste the key details in your reply?');
  if (!terms.deliverables) questions.push('Could you share the platform and deliverables?');
  if (!terms.payment_type) questions.push('What is the budget and payment type?');
  if (risks.confirm_currency) questions.push('Could you confirm the currency?');
  if (risks.check_exclusivity || !(terms.deadline || terms.relative_deadline)) questions.push('What is your preferred posting timeline?');
  if (risks.verify_agency) questions.push('Could you have the brand confirm that you’re coordinating this campaign?');

  const negotiation: string[] = [];
  if (risks.below_rate || risks.product_only) {
    if (pricing.all_deliverables_priced && pricing.rate_inr !== null) {
      negotiation.push(`My base rate for this scope is ${inr(pricing.rate_inr)}. Is that within your budget?`);
    } else {
      negotiation.push('Could you share a revised cash budget so I can quote for the full scope?');
    }
  }
  if (risks.extended_usage || risks.whitelisting) {
    negotiation.push('Could we agree on the ad platforms and a fixed usage period? I can quote extended usage separately.');
  }
  let action: Action;
  const incompletePrice = !pricing.all_deliverables_priced || pricing.offer_inr === null;
  if (risks.model_scope_review) questions.push('Could you confirm the exact format and number of deliverables?');
  if (risks.past_deadline || category === 'needs_more_info' || risks.check_exclusivity || risks.model_scope_review) action = 'ask_for_details';
  else if (negotiation.length) action = 'negotiate';
  else if (questions.length || risks.short_turnaround || incompletePrice) {
    action = 'ask_for_details';
    if (risks.short_turnaround) questions.push('Is the publication date flexible?');
    if (incompletePrice) questions.push('Could you confirm the full scope and payment terms so I can price the campaign?');
  } else {
    action = 'accept';
    questions.push('These terms work in principle, subject to reviewing the agreement.');
  }
  if (terms.usage_months && terms.paid_ad_usage && !risks.extended_usage && !risks.whitelisting) {
    questions.push('Please confirm the agreed ' + terms.usage_months + '-month paid-ad usage period.');
  }
  return [action, draft('Thanks for reaching out. ' + [...negotiation, ...questions].join(' '))];
}
