const $ = (id) => document.getElementById(id);
const state = { report: null, summary: '', selected: null, filter: 'all', busy: false };

const categories = {
  deal_offer: 'Deal offer',
  needs_more_info: 'Needs more info',
  not_a_fit: 'Not a fit',
  scam_or_phishing: 'Scam or phishing',
  spam: 'Spam',
};
const actions = {
  accept: 'Accept in principle',
  negotiate: 'Negotiate',
  ask_for_details: 'Ask for details',
  decline: 'Decline',
  ignore: 'Ignore',
  report: 'Report',
};
const deliverables = {
  instagram_reel: ['Instagram reel', 'Instagram reels'],
  instagram_story: ['Instagram story', 'Instagram stories'],
  youtube_integration: ['YouTube integration', 'YouTube integrations'],
  youtube_dedicated_video: ['Dedicated YouTube video', 'Dedicated YouTube videos'],
  youtube_shoutout: ['YouTube shoutout', 'YouTube shoutouts'],
};
const follow = new Set(['accept', 'negotiate', 'ask_for_details']);
const skip = new Set(['decline', 'ignore']);
const order = { negotiate: 0, ask_for_details: 0, accept: 0, report: 1, decline: 2, ignore: 2 };
const formatter = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const dateFormatter = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function date(value) {
  return dateFormatter.format(new Date(value + 'T00:00:00Z'));
}

function money(value, currency) {
  return currency + ' ' + formatter.format(value);
}

function offer(terms) {
  if (terms.fee !== undefined && terms.currency) {
    return money(terms.fee, terms.currency) + (terms.currency_inferred ? ' · currency to confirm' : '');
  }
  if (terms.payment_type === 'gifting') {
    return terms.gift_value === undefined ? 'Product only' : 'Product only · ' + money(terms.gift_value, terms.gift_currency);
  }
  return 'Fee not stated';
}

function deadline(terms) {
  if (terms.window_start && terms.deadline) return date(terms.window_start) + ' – ' + date(terms.deadline);
  if (terms.deadline) return (terms.deadline_inclusive === false ? 'Before ' : '') + date(terms.deadline);
  return terms.relative_deadline ?? 'Unspecified';
}

function brand(deal) {
  if (deal.terms.brand) return deal.terms.brand;
  if (deal.risks.prompt_injection) return 'Suspicious instructions';
  if (deal.risks.upfront_payment) return 'Upfront fee request';
  if (deal.risks.account_verification_phish) return 'Account verification request';
  if (deal.category === 'spam') return 'Unsolicited email';
  return 'Unidentified brand';
}

function badge(deal) {
  return element('span', 'badge ' + deal.action, actions[deal.action]);
}

function sources(deal, keys) {
  const ids = [...new Set(keys.map((key) => deal.field_sources[key]).filter(Boolean))];
  return ids.join(', ');
}

function addTerm(grid, label, value, source) {
  const term = element('div', 'term');
  term.append(element('dt', '', label), element('dd', '', value));
  if (source) term.append(element('small', '', source));
  grid.append(term);
}

function showDetail(deal) {
  const detail = $('detail');
  detail.replaceChildren();
  if (!deal) {
    const heading = element('h2', '', 'No conversation selected');
    heading.id = 'detail-title';
    detail.append(heading, element('p', 'muted', 'Try a different filter or search.'));
    return;
  }
  const heading = element('div', 'detail-heading');
  const titleGroup = element('div');
  const title = element('h2', '', brand(deal));
  title.id = 'detail-title';
  titleGroup.append(title, element('p', 'detail-subtitle',
    categories[deal.category] + ' · ' + deal.email_ids.length + (deal.email_ids.length === 1 ? ' email' : ' emails')));
  heading.append(titleGroup, badge(deal));
  detail.append(heading);

  const { terms, pricing } = deal;
  if (deal.action !== 'report' && deal.action !== 'ignore') {
    const grid = element('dl', 'terms');
    const scope = Object.entries(terms.deliverables ?? {}).map(([kind, count]) =>
      count + ' ' + (deliverables[kind]?.[count === 1 ? 0 : 1] ?? kind.replaceAll('_', ' '))).join(', ');
    const usage = [];
    if (terms.usage_perpetual) usage.push('Perpetual');
    if (terms.usage_months !== undefined) usage.push(terms.usage_months + ' months');
    if (terms.usage_all_media) usage.push('all media');
    if (terms.paid_ad_usage) usage.push('paid ads');
    if (terms.whitelisting) usage.push('whitelisting');
    addTerm(grid, 'Latest offer', offer(terms), sources(deal, ['fee', 'gift_value', 'payment_type']));
    addTerm(grid, pricing.all_deliverables_priced ? 'Base rate' : 'Priced scope',
      pricing.rate_inr === null ? 'Unspecified' : money(pricing.rate_inr, 'INR'));
    addTerm(grid, 'Deliverables', scope || 'Unspecified', sources(deal, ['deliverables']));
    addTerm(grid, 'Publication timing', deadline(terms), sources(deal, ['deadline', 'relative_deadline']));
    addTerm(grid, 'Usage rights', usage.join(', ') || 'Unspecified',
      sources(deal, ['usage_perpetual', 'usage_months', 'usage_all_media', 'paid_ad_usage', 'whitelisting']));
    addTerm(grid, 'Latest contact', [terms.contact_name, terms.contact_email].filter(Boolean).join(' · ') || 'Unspecified',
      sources(deal, ['contact_email']));
    detail.append(grid);
  }

  const risks = element('section', 'detail-section' + (deal.action === 'report' ? ' details-danger' : ''));
  risks.append(element('h3', '', 'Risk flags'));
  const reasons = Object.values(deal.risks);
  if (reasons.length) {
    const list = element('ul', 'risks');
    for (const reason of reasons) list.append(element('li', '', reason));
    risks.append(list);
  } else risks.append(element('p', 'muted', 'No risk flags for the available terms.'));
  detail.append(risks);

  const reply = element('section', 'detail-section');
  reply.append(element('h3', '', 'Draft reply'));
  if (deal.draft_reply) {
    const body = element('textarea', 'draft');
    body.setAttribute('aria-label', 'Draft reply');
    body.value = deal.draft_reply;
    body.readOnly = true;
    const copy = element('button', 'button button-outline', 'Copy draft');
    copy.type = 'button';
    const feedback = element('span', 'muted');
    feedback.setAttribute('role', 'status');
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(body.value);
        feedback.textContent = 'Copied to clipboard.';
      } catch {
        body.focus();
        body.select();
        feedback.textContent = 'Draft selected. Use your keyboard shortcut to copy.';
      }
    });
    const footer = element('div', 'draft-footer');
    footer.append(copy, feedback);
    reply.append(body, footer);
  } else {
    reply.append(element('p', 'muted', 'No reply recommended.'));
  }
  detail.append(reply);

  const source = element('section', 'detail-section');
  source.append(element('h3', '', 'Source emails'));
  const list = element('ul', 'source-list');
  for (const id of deal.email_ids) {
    const email = state.report.emails.find((item) => item.id === id);
    list.append(element('li', '', id + (email ? ' · ' + categories[email.category] : '')));
  }
  source.append(list);
  detail.append(source);
}

function draw() {
  if (!state.report) return;
  const query = $('search').value.trim().toLowerCase();
  const items = state.report.deals.filter((deal) => {
    if (state.filter === 'follow' && !follow.has(deal.action)) return false;
    if (state.filter === 'skip' && !skip.has(deal.action)) return false;
    if (state.filter === 'report' && deal.action !== 'report') return false;
    return [brand(deal), deal.terms.contact_name, deal.terms.contact_email, ...deal.email_ids,
      actions[deal.action], categories[deal.category]].filter(Boolean).join(' ').toLowerCase().includes(query);
  }).sort((a, b) => order[a.action] - order[b.action]);

  const current = items.find((deal) => deal.id === state.selected) ?? items[0];
  state.selected = current?.id ?? null;
  $('filtered-count').textContent = items.length + ' of ' + state.report.deals.length;
  const queue = $('queue-items');
  queue.replaceChildren();
  if (!items.length) queue.append(element('li', 'empty', 'No conversations match.'));
  for (const deal of items) {
    const item = element('li');
    const button = element('button', 'queue-row');
    button.type = 'button';
    button.dataset.deal = deal.id;
    button.setAttribute('aria-current', String(deal.id === state.selected));
    const top = element('span', 'row-top');
    top.append(element('span', 'row-name', brand(deal)), badge(deal));
    const context = (deal.terms.fee !== undefined || deal.terms.payment_type)
      ? offer(deal.terms) : categories[deal.category];
    button.append(top, element('span', 'row-meta', context + ' · ' + deal.email_ids.join(', ')));
    button.addEventListener('click', () => {
      state.selected = deal.id;
      for (const row of queue.querySelectorAll('.queue-row')) {
        row.setAttribute('aria-current', String(row.dataset.deal === deal.id));
      }
      showDetail(deal);
      if (matchMedia('(max-width: 650px)').matches) $('detail').focus();
    });
    item.append(button);
    queue.append(item);
  }
  showDetail(current);
}

function setFilter(value) {
  state.filter = value;
  for (const button of $('filters').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.filter === value));
  }
  draw();
}

function setBusy(busy) {
  state.busy = busy;
  for (const id of ['analyze', 'reset-sample', 'inbox-file', 'profile-file']) $(id).disabled = busy;
}

function showResults(data, label) {
  state.report = data.report;
  state.summary = data.summary;
  state.selected = null;
  $('context').textContent = label + ' · ' + date(data.report.as_of);
  $('email-count').textContent = data.report.emails.length;
  $('deal-count').textContent = data.report.deals.length;
  $('follow-count').textContent = data.report.deals.filter((deal) => follow.has(deal.action)).length;
  $('report-count').textContent = data.report.deals.filter((deal) => deal.action === 'report').length;
  $('search').value = '';
  $('status').textContent = '';
  $('review').hidden = false;
  $('export-summary').disabled = false;
  $('export-report').disabled = false;
  setFilter('all');
}

function toggleImport(open) {
  $('import-panel').hidden = !open;
  $('import-toggle').setAttribute('aria-expanded', String(open));
  if (open) $('inbox-file').focus();
}

async function request(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'The inbox could not be loaded.');
  return data;
}

function showImportError(error) {
  const message = $('import-error');
  message.textContent = error instanceof Error ? error.message : 'The inbox could not be loaded.';
  message.hidden = false;
}

async function loadSample(close) {
  if (state.busy) return;
  setBusy(true);
  $('import-error').hidden = true;
  try {
    showResults(await request('/api/sample'), 'Sample inbox');
    $('import-form').reset();
    if (close) toggleImport(false);
  } catch (error) {
    if (close) showImportError(error);
    else $('status').textContent = 'The sample inbox could not be loaded. Open Load inbox to retry.';
  } finally {
    setBusy(false);
    if (close && $('import-panel').hidden) $('import-toggle').focus();
  }
}

async function parseFile(file, label) {
  try {
    return JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(label + ' could not be read as JSON.');
  }
}

$('import-toggle').addEventListener('click', () => toggleImport($('import-panel').hidden));
$('import-close').addEventListener('click', () => { toggleImport(false); $('import-toggle').focus(); });
$('reset-sample').addEventListener('click', () => loadSample(true));
$('search').addEventListener('input', draw);
$('filters').addEventListener('click', (event) => {
  const filter = event.target.closest('button')?.dataset.filter;
  if (filter) setFilter(filter);
});
$('import-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.busy) return;
  const inbox = $('inbox-file').files[0];
  const profile = $('profile-file').files[0];
  $('import-error').hidden = true;
  if (!inbox && !profile) {
    showImportError(new Error('Choose an inbox or a creator profile to analyze.'));
    return;
  }
  if ((inbox?.size ?? 0) + (profile?.size ?? 0) > 2 * 1024 * 1024) {
    showImportError(new Error('Choose JSON files totaling less than 2 MB.'));
    return;
  }
  setBusy(true);
  try {
    const payload = {};
    if (inbox) payload.inbox = await parseFile(inbox, 'Inbox');
    if (profile) payload.profile = await parseFile(profile, 'Creator profile');
    const data = await request('/api/analyze', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    showResults(data, inbox?.name ?? ('Sample inbox · ' + profile.name));
    toggleImport(false);
    $('import-toggle').focus();
  } catch (error) {
    showImportError(error);
  } finally {
    setBusy(false);
  }
});
$('export-form').addEventListener('submit', (event) => {
  if (!state.report) {
    event.preventDefault();
    return;
  }
  $('export-contents').value = event.submitter?.id === 'export-summary'
    ? state.summary
    : JSON.stringify(state.report, null, 2) + '\n';
});
await loadSample(false);
