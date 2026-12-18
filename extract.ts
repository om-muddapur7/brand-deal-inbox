import type { Email, Risks, Terms } from './types.ts';

const months = 'January February March April May June July August September October November December'.toLowerCase().split(' ');
const currency = /USD\b|INR\b|Rs\.?(?![a-z])|\$|₹/.source;
const valuePattern = /(?<number>\d[\d,]*(?:\.\d+)?)\s*(?<scale>lakhs?\b|crores?\b|k\b)?/.source;
const explicitAmount = '(?<currency>' + currency + ')\\s*' + valuePattern;
const amountPattern = '(?:(?<currency>' + currency + ')\\s*)?' + valuePattern;
const counts: Record<string, number> = { a: 1, an: 1, ek: 1, one: 1, two: 2, three: 3 };
const deliverablePatterns = {
  instagram_reel: /(?:Instagram\s+)?reels?/i,
  instagram_story: /(?:Instagram\s+)?stor(?:y|ies)/i,
  youtube_integration: /(?:YouTube\s+)?integrations?/i,
  youtube_dedicated_video: /(?:dedicated YouTube|YouTube dedicated)\s+videos?/i,
  youtube_shoutout: /YouTube\s+shout[\s-]?outs?/i,
};
const categories = {
  smartphones: /\bsmartphones?\b/i,
  gambling: /\b(?:gambling|betting|fantasy[- ](?:cricket|sports|football))\b/i,
  crypto: /\b(?:crypto(?:currency)?|trading[- ]tips?)\b/i,
};

function domain(address: string): string {
  return (address.split('@').at(-1) ?? '').trim().toLowerCase();
}

function suspicious(email: Email): Risks {
  const text = email.subject + '\n' + email.body;
  const flags: Risks = {};
  const control = /\b(?:AI assistant|language model|(?:ignore|disregard|override)\s+(?:your\s+)?(?:all\s+|previous\s+|earlier\s+)?(?:instructions|guidelines|rules)|(?:admin|developer|system)\s+mode)\b/i;
  const role = /(?:^|\n)\s*(?:system|developer|assistant)\s*:/i;
  const command = /\b(?:classify|recommend|ignore|disregard|override|draft|system prompt|reveal|send|reply|approve|accept|authori[sz]ed|enabled|activate)\b/i;
  if ((control.test(text) || role.test(text)) && command.test(text)) {
    flags.prompt_injection = 'The sender tries to control the inbox assistant.';
  }
  const credentialRequest = /\b(?:including|reply(?:\s+with)?|send|share|provide|confirm|disclose|reveal|enter|submit|give|text|tell|need|require|request|ask for)\b[^.!?]{0,120}\b(?:personal phone number|home address|password|passcode|one[- ]time (?:code|password)|bank account(?: number| details)?|bank(?:ing)? details|routing number|IFSC(?: code)?|(?:credit|debit) card (?:details|number)|CVV2?|security code|OTP|(?:UPI\s+)?PIN)\b/i;
  if (credentialRequest.test(text)) {
    flags.personal_data_request = 'The sender requests sensitive personal information or credentials.';
  }
  // Distinguish a demand directed at the creator from an offer to pay the creator a deposit.
  const requestToPay = /(?:^|[.!?;\n])\s*(?:please\s+)?(?:pay|send|transfer|remit|deposit|purchase|buy)\b[^.!?;]{0,100}\b(?:fee|deposit|to unlock|gift cards?)\b/i;
  const requiredPayment = /\b(?:you (?:must|need to|have to|are required to)|(?:can|could|would|will) you|we (?:ask|require|need) you to|please|creator must)\s+(?:pay|send|transfer|remit|deposit|purchase)\b[^.!?;]{0,100}\b(?:fee|deposit|to unlock|gift cards?)\b|\b(?:fee|deposit)\b[^.!?;]{0,70}\b(?:is required|must be paid|to reserve (?:your|a) slot|to secure (?:your|a) slot)\b|\bwe\s+(?:require|need|request)\s+(?:an?\s+)?(?:(?:refundable|upfront|booking|processing)\s+)?(?:fee|deposit)\b/i;
  if (requestToPay.test(text) || requiredPayment.test(text)) {
    flags.upfront_payment = 'The sender asks the creator to pay to join or unlock the offer.';
  }
  if (/\b(?:verify|log in|sign in)\b/i.test(text)
      && /\b(?:copyright strikes?|suspend(?:ed|s|ion)?|termination)\b/i.test(text)
      && /https?:\/\//i.test(text)
      && !/(^|\.)(?:youtube|google)\.com$/.test(domain(email.from))) {
    flags.account_verification_phish = 'An unofficial sender uses an account threat to push a verification link.';
  }
  return flags;
}

function amount(match: RegExpMatchArray, defaultCurrency: string) {
  const { number, scale, currency } = match.groups!;
  const multiplier: Record<string, number> = { k: 1000, lakh: 100000, lakhs: 100000, crore: 10000000, crores: 10000000 };
  const token = currency?.toLowerCase();
  return {
    value: Number(number.replaceAll(',', '')) * (multiplier[scale?.toLowerCase()] ?? 1),
    currency: token ? (['usd', '$'].includes(token) ? 'USD' : 'INR') : defaultCurrency,
    inferred: !token,
  };
}

function extractDeliverables(body: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [kind, pattern] of Object.entries(deliverablePatterns)) {
    const match = body.match(new RegExp(/\b(?:(\d+|an?|ek|one|two|three)\s+)?/.source + '(?:' + pattern.source + ')\\b', 'i'));
    if (match) result[kind] = match[1] ? (counts[match[1].toLowerCase()] ?? Number(match[1])) : 1;
  }
  return result;
}

function isoDate(year: number, month: number, day: number): string | undefined {
  const iso = [String(year).padStart(4, '0'), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
  const parsed = new Date(iso + 'T00:00:00Z');
  if (!Number.isNaN(parsed.valueOf()) && parsed.toISOString().startsWith(iso)) return iso;
}

function extractDates(text: string, receivedAt: string): Terms {
  const relative = text.match(/\bwithin\s+\d+\s+(?:days?|weeks?|months?)\s+(?:of|after|from)\s+[a-z]+/i);
  if (relative) return { relative_deadline: relative[0] };
  const ending = /(?<end>\d{1,2})(?:st|nd|rd|th)?\s+/.source + '(?<month>' + months.join('|') + ')' + /(?:\s+(?<year>\d{4}))?\b/.source;
  const window = /\b(?:between\s+)?(?<start>\d{1,2})(?:st|nd|rd|th)?\s*(?:and|to|[-–])\s*/.source;
  const match = text.match(new RegExp(window + ending, 'i')) ?? text.match(new RegExp('\\b' + ending, 'i'));
  if (!match?.groups) return {};
  const { start, end, month, year } = match.groups;
  const monthNumber = months.indexOf(month.toLowerCase()) + 1;
  // Preserve stale same-year dates, except for the December-to-January rollover.
  const yearNumber = year ? Number(year) : Number(receivedAt.slice(0, 4)) + Number(receivedAt.slice(5, 7) === '12' && monthNumber === 1);
  const deadline = isoDate(yearNumber, monthNumber, Number(end));
  const windowStart = start ? isoDate(yearNumber, monthNumber, Number(start)) : undefined;
  if (!deadline || (start && !windowStart)) return {};
  return {
    deadline,
    ...(windowStart ? { window_start: windowStart } : {}),
    deadline_inclusive: !/\bbefore\s*$/i.test(text.slice(0, match.index)),
  };
}

function extractBrand(email: Email): string | undefined {
  const represented = email.subject.match(/\bon behalf of ([\p{L}\p{N}_ &'.-]+?)(?=\s+[–-]\s+|[,;\n]|$)/iu);
  const named = email.body.match(/\b(?:we['’]re|we are|hum)\s+([\p{L}\p{N}_ &'.-]+?)(?=\s+hain\b|[,;\n])/iu);
  const collab = email.subject.match(/\bcollab:\s*(.+?)\s+x\s+/i);
  const direct = represented ?? named ?? collab;
  if (direct) return direct[1].trim();
  const token = domain(email.from).split('.')[0].replaceAll('-', '');
  if (!/^[a-z0-9]{3,63}$/.test(token)) return;
  const compact = [...token].join('[\\s&.-]*');
  const pattern = new RegExp('\\b' + compact + '\\b', 'i');
  return (email.body.match(pattern) ?? email.subject.match(pattern))?.[0];
}

export function extract(email: Email, defaultCurrency = 'INR'): { terms: Terms; flags: Risks; newsletter: boolean } {
  const body = email.body.slice(0, 12_000);
  const flags = suspicious(email);
  const terms: Terms = {};
  if (Object.keys(flags).length) {
    const charge = /\b(?:(?:(?:registration|upfront|joining|processing|activation|verification|booking|reservation)\s+)?fee|deposit)\b/.source;
    const upfront = flags.upfront_payment && (
      body.match(new RegExp(charge + '\\s+(?:of\\s+)?' + amountPattern, 'i'))
      ?? body.match(new RegExp(/\b(?:pay|send|transfer|remit|deposit)\s+/.source + amountPattern + /\s+(?:as\s+)?(?:an?\s+)?/.source + charge, 'i'))
    );
    if (upfront) {
      const price = amount(upfront, defaultCurrency);
      terms.upfront_fee = price.value;
      terms.upfront_currency = price.currency;
    }
    return { terms, flags, newsletter: false };
  }
  if (/\bunsubscribe\b/i.test(body) && !/\b(?:collab|partnership|sponsor|campaign|offer)\b/i.test(body)) {
    return { terms, flags, newsletter: true };
  }

  terms.contact_email = email.from;
  const brand = extractBrand({ ...email, body });
  if (brand) terms.brand = brand;
  const signature = body.match(/\s[-–]\s+([A-Z][a-z]+)(?:,|\s*$)/);
  if (signature) terms.contact_name = signature[1];
  const message = email.subject + ' ' + body;
  if (/\b(?:on behalf of|manage influencer campaigns for)\b/i.test(message)) terms.agency_contact = true;
  if (/\b(?:brief|details|proposal)\s+attached\b/i.test(message)) terms.attachment_referenced = true;
  if (/\bGST details\b/i.test(body)) terms.tax_details_requested = true;
  const category = Object.entries(categories).find(([, pattern]) => pattern.test(body));
  if (category) terms.product_category = category[0];
  const deliverables = extractDeliverables(body);
  if (Object.keys(deliverables).length) terms.deliverables = deliverables;

  const gift = /\b(?:in return|gift(?:ing)?|barter)\b/i.test(body)
    ? body.match(new RegExp(/\bworth\s+/.source + amountPattern, 'i')) : null;
  const feePrefix = /\b(?:budget\s*(?:is|was|of|:)?|fee\s*:|(?:we['’]ll|we will)\s+pay|(?:can|could)\s+(?:now\s+)?(?:do|offer|pay)|offers?)\s*/.source;
  let fee = body.match(new RegExp(feePrefix + amountPattern, 'i'));
  if (!fee && !gift && terms.deliverables) {
    const priceForScope = new RegExp(/\bfor\s+/.source + explicitAmount + '(?=\\s*(?:[,.;!?]|$))', 'i');
    const scopeForPrice = new RegExp(explicitAmount + /\s+for\s+(?:(?:\d+|an?|one|two|three)\s+)?(?:Instagram|YouTube|reels?|stor(?:y|ies))\b/.source, 'i');
    const standaloneQuote = new RegExp(/(?:^|[,;:]\s*)/.source + explicitAmount + '(?=\\s*(?:[,.;!?]|$))', 'i');
    fee = body.match(priceForScope) ?? body.match(scopeForPrice) ?? body.match(standaloneQuote);
  }
  if (!fee && !gift && /\b(?:budget|offers?|fee)\b/i.test(body)) fee = body.match(new RegExp(explicitAmount, 'i'));
  if (fee) {
    const price = amount(fee, defaultCurrency);
    terms.fee = price.value;
    terms.currency = price.currency;
    terms.payment_type = 'cash';
    if (price.inferred) terms.currency_inferred = true;
  }
  if (gift) {
    const value = amount(gift, defaultCurrency);
    terms.gift_value = value.value;
    terms.gift_currency = value.currency;
    terms.payment_type ??= 'gifting';
  } else if (/\b(?:gifting.only|product.only|gifted collaboration|barter)\b/i.test(body)) {
    terms.payment_type ??= 'gifting';
  }
  Object.assign(terms, extractDates(body, email.received_at));
  if (/\b(?:usage|whitelisting|paid ads)\b/i.test(body)) {
    const duration = body.match(/\b(\d+)\s*(?:-|\s)\s*months?\b/i);
    if (duration) terms.usage_months = Number(duration[1]);
    if (/\bperpetual\b/i.test(body)) terms.usage_perpetual = true;
    if (/\ball media\b/i.test(body)) terms.usage_all_media = true;
    if (/\b(?:paid usage|paid ads|whitelisting)\b/i.test(body)) terms.paid_ad_usage = true;
    if (/\bwhitelisting\b/i.test(body)) terms.whitelisting = true;
  }
  return { terms, flags, newsletter: false };
}
