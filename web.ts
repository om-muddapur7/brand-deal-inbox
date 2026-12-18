import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { markdown, processInbox, readJson } from './inbox.ts';
import type { Email, Profile } from './types.ts';

const host = '127.0.0.1';
const maxBytes = 2 * 1024 * 1024;
const downloads: Record<string, readonly [string, string]> = {
  '/api/download/report': ['report.json', 'application/json; charset=utf-8'],
  '/api/download/summary': ['summary.md', 'text/markdown; charset=utf-8'],
};
const assets: Record<string, readonly [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/dashboard.js': ['dashboard.js', 'text/javascript; charset=utf-8'],
};

class InputError extends Error {}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function isProfile(value: unknown): value is Profile {
  if (!object(value) || !validDate(value.today)) return false;
  const { base_rates_inr: rates, content_rules: rules, current_exclusivity: exclusivity } = value;
  if (rates !== undefined && (!object(rates) || !Object.values(rates).every((rate) =>
    typeof rate === 'number' && Number.isFinite(rate) && rate >= 0))) return false;
  if (rules !== undefined && (!Array.isArray(rules) || !rules.every((rule) => typeof rule === 'string'))) return false;
  if (exclusivity !== undefined && (!Array.isArray(exclusivity) || !exclusivity.every((rule) =>
    object(rule) && typeof rule.brand === 'string' && typeof rule.category === 'string' && validDate(rule.until)))) return false;
  return ['name', 'default_currency', 'currency_note', 'usage_rights_policy'].every((key) =>
    value[key] === undefined || typeof value[key] === 'string');
}

function isInbox(value: unknown): value is Email[] {
  if (!Array.isArray(value) || value.length > 1000) return false;
  return value.every((row) => object(row) && typeof row.id === 'string' && row.id.trim().length > 0
    && typeof row.received_at === 'string' && validDate(row.received_at.slice(0, 10))
    && /^\d{4}-\d{2}-\d{2}[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(row.received_at)
    && typeof row.from === 'string' && typeof row.subject === 'string' && typeof row.body === 'string');
}

async function readBody(request: IncomingMessage, type: string, limit: number, sizeError: string): Promise<string> {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== type) {
    throw new InputError('Send a ' + type + ' request.');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  // Drain oversized requests without keeping the excess bytes in memory.
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size <= limit) chunks.push(buffer);
  }
  if (size > limit) throw new InputError(sizeError);
  return Buffer.concat(chunks).toString('utf8');
}

async function readInput(request: IncomingMessage): Promise<{ inbox?: Email[]; profile?: Profile }> {
  const body = await readBody(request, 'application/json', maxBytes, 'Choose JSON files totaling less than 2 MB.');
  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    throw new InputError('The request could not be read as JSON.');
  }
  if (!object(input)) throw new InputError('Provide an inbox or creator profile.');
  const { inbox, profile } = input;
  if (inbox !== undefined && !isInbox(inbox)) {
    throw new InputError('The inbox must contain up to 1,000 emails with id, received_at, from, subject and body.');
  }
  if (inbox && new Set(inbox.map(({ id }) => id)).size !== inbox.length) throw new InputError('Email IDs must be unique.');
  if (profile !== undefined && !isProfile(profile)) {
    throw new InputError('The creator profile must include a valid today date and correctly formatted policy fields.');
  }
  return { inbox, profile };
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

export async function createDashboard() {
  const [sampleInbox, sampleProfile] = await Promise.all([
    readJson<Email[]>(new URL('data/inbox.json', import.meta.url)),
    readJson<Profile>(new URL('data/creator_profile.json', import.meta.url)),
  ]);
  const sample = await processInbox(sampleInbox, sampleProfile);
  return createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    const port = request.socket.localPort;
    const authority = request.headers.host;
    if (authority !== host + ':' + port && authority !== 'localhost:' + port) {
      json(response, 403, { error: 'Open the dashboard using its local URL.' });
      return;
    }
    const path = request.url?.split('?')[0] ?? '/';
    const origin = request.headers.origin;
    if (request.method === 'POST' && origin && origin !== 'http://' + authority) {
      json(response, 403, { error: 'Open the dashboard using its local URL.' });
      return;
    }
    try {
      if (request.method === 'GET' && path === '/api/sample') {
        json(response, 200, { report: sample, summary: markdown(sample) });
      } else if (request.method === 'POST' && path === '/api/analyze') {
        const { inbox = sampleInbox, profile = sampleProfile } = await readInput(request);
        const report = await processInbox(inbox, profile);
        json(response, 200, { report, summary: markdown(report) });
      } else if (request.method === 'POST' && Object.hasOwn(downloads, path)) {
        const encoded = await readBody(request, 'application/x-www-form-urlencoded', 24 * 1024 * 1024,
          'This export is too large. Use the CLI to export a large inbox.');
        const contents = new URLSearchParams(encoded).get('contents');
        if (!contents) throw new InputError('Analyze an inbox before downloading an export.');
        // Native form submission downloads the active result without saving it on the server.
        const [filename, type] = downloads[path];
        response.writeHead(200, {
          'Content-Type': type,
          'Content-Disposition': 'attachment; filename="' + filename + '"',
        });
        response.end(contents.replace(/\r\n/g, '\n'));
      } else if (request.method === 'GET' && Object.hasOwn(assets, path)) {
        const [file, type] = assets[path];
        const bytes = await readFile(new URL('web/' + file, import.meta.url));
        response.writeHead(200, { 'Content-Type': type });
        response.end(bytes);
      } else {
        json(response, 404, { error: 'Page not found.' });
      }
    } catch (error) {
      if (!(error instanceof InputError)) console.error(error);
      json(response, error instanceof InputError ? 400 : 500, {
        error: error instanceof InputError ? error.message : 'The dashboard could not process this request.',
      });
    }
  });
}

async function main() {
  const { values } = parseArgs({ options: { port: { type: 'string', default: '4173' } } });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Choose a port from 1 to 65535.');
  const server = await createDashboard();
  server.on('error', (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => console.log('Dashboard: http://' + host + ':' + port));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
