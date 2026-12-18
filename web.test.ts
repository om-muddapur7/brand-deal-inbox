import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { markdown, run } from './inbox.ts';
import { createDashboard } from './web.ts';

const server = await createDashboard();
let url: string;

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});

after(async () => {
  if (!server.listening) return;
  const closed = once(server, 'close');
  server.close();
  await closed;
});

test('dashboard serves the app and its sample matches the CLI report', async () => {
  const response = await fetch(url);
  assert.equal(response.status, 200);
  const page = await response.text();
  assert.match(page, /Inbox review/);
  assert.match(page, /method="post" action="\/api\/download\/report"/);
  assert.match(page, /formaction="\/api\/download\/summary"/);
  for (const asset of ['/styles.css', '/dashboard.js']) {
    const staticResponse = await fetch(url + asset);
    assert.equal(staticResponse.status, 200);
    assert.ok((await staticResponse.text()).length > 0);
  }
  const { run: _stats, ...report } = await run({ 'ollama-model': '' });
  const sample = await fetch(url + '/api/sample');
  assert.deepEqual(await sample.json(), { report, summary: markdown(report) });
});

test('dashboard accepts an uploaded inbox and applies the selected profile', async () => {
  const response = await fetch(url + '/api/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      profile: { today: '2026-11-12', base_rates_inr: { instagram_reel: 40_000 } },
      inbox: [{
        id: 'TEST', from: 'team@acme.test', subject: 'Acme campaign', received_at: '2026-11-11 12:00',
        body: 'Acme offers INR 25,000 for 1 Instagram reel by 1 December.',
      }],
    }),
  });
  assert.equal(response.status, 200);
  const { report, summary } = await response.json();
  assert.equal(report.emails.length, 1);
  assert.equal(report.deals[0].action, 'negotiate');
  assert.ok(report.deals[0].risks.below_rate);
  assert.match(summary, /Acme.*Negotiate/);

  for (const [kind, name, type, contents] of [
    ['report', 'report.json', 'application/json', JSON.stringify(report, null, 2) + '\n'],
    ['summary', 'summary.md', 'text/markdown', summary],
  ]) {
    const download = await fetch(url + '/api/download/' + kind, {
      method: 'POST',
      headers: { Origin: url },
      body: new URLSearchParams({ contents: contents.replaceAll('\n', '\r\n') }),
    });
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('content-disposition'), 'attachment; filename="' + name + '"');
    assert.equal(download.headers.get('content-type'), type + '; charset=utf-8');
    assert.equal(await download.text(), contents);
  }
});

test('dashboard rejects invalid uploads and cross-origin analysis', async () => {
  const invalid = await fetch(url + '/api/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ inbox: [{ id: 'missing-fields' }] }),
  });
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /inbox/);
  const crossOrigin = await fetch(url + '/api/analyze', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://example.com' }, body: '{}',
  });
  assert.equal(crossOrigin.status, 403);
  await crossOrigin.text();
  const crossOriginDownload = await fetch(url + '/api/download/report', {
    method: 'POST', headers: { Origin: 'https://example.com' },
    body: new URLSearchParams({ contents: '{}' }),
  });
  assert.equal(crossOriginDownload.status, 403);
  await crossOriginDownload.text();
});
