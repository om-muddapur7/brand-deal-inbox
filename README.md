# Brand Deal Inbox Assistant

A TypeScript CLI with an optional browser dashboard that turns a creator's inbox into deal summaries, risk flags, next steps, and reply drafts. The sample run groups 15 emails into 13 conversations. It uses the date in the supplied profile, so reruns give the same deadline decisions.

## Run it

Use Node.js 22.23 or later. The review ran the earlier CLI on 22.23. The current revision was tested locally on 24.15.0. From the root of a fresh clone, run the commands below. Node executes the TypeScript directly, with no dependencies to install. The default path uses the included inbox and makes no API calls.

```
npm start
npm run evaluate
npm run evaluate:unseen
npm test
```

The committed [sample summary](sample_output/summary.md) and [sample report](sample_output/report.json) show the output without running the program. `npm start` regenerates `run/summary.md` and `run/report.json`. The JSON includes each email's category and terms as known when that email arrived. Each deal contains the latest terms, source email IDs for those terms, reason codes, a recommended action, and a draft when a reply makes sense. For different inputs, run `npm start -- --profile PATH --inbox PATH --out DIR`.

### Browser dashboard

Run `npm run web` and open [the local dashboard](http://127.0.0.1:4173). The dashboard opens on the sample inbox. Search and filter the conversations, select a deal to review its terms and source email IDs, then copy a draft or download the report and Markdown summary.

Use **Load inbox** to upload an inbox JSON or creator profile JSON in the same format as the bundled files. An empty file field defaults to the corresponding sample. The local dashboard uses the same offline processing engine as the CLI, does not store uploaded files, and leaves the optional model available through the CLI. If the default port is busy, run `npm run web -- --port 4174`.

### Optional online model (Gemini)

Get a key for an eligible free-tier project in [Google AI Studio](https://aistudio.google.com/apikey). Put it in your local `.env` file as `GEMINI_API_KEY=...`, following `.env.example`. Leave billing disabled for the assignment. The cloud path is an explicit opt-in. It sends only the subject and body of eligible messages to Google; keep real private inboxes on the local path unless you have consent to share them. Google's free tier may use inputs for product improvement. See [Gemini pricing and data use](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite).

```sh
npm run evaluate -- --gemini-model gemini-3.5-flash-lite --json gemini_fixture_results.json
npm run evaluate:unseen -- --gemini-model gemini-3.5-flash-lite --json gemini_unseen_results.json
npm start -- --gemini-model gemini-3.5-flash-lite
```

The run logs completed calls, failures, total model request time and tokens. The default web dashboard processes inputs offline. No cloud key is required for the reviewer to reproduce the offline scores.

### Optional local model (Ollama)

With Ollama installed and running locally, pull a text model if you do not already have one. The download and local inference require no API subscription. See [Ollama's structured outputs documentation](https://docs.ollama.com/capabilities/structured-outputs).

```
ollama pull qwen2.5:3b
npm start -- --ollama-model qwen2.5:3b
npm run evaluate -- --ollama-model qwen2.5:3b
```

Set the `OLLAMA_MODEL` process environment variable to opt in without the flag. The example is in `.env.example`. If the local request fails or returns malformed JSON, the tool records the failure and finishes with the offline parser. The run includes request and completion counts so failed inference is visible.

## Design

1. **Extract claims from email text.** The offline parser handles common money, deliverable and date expressions. The optional model identifies verbatim mentions of the brand, product, scope, pricing, schedule and rights when phrasing is less regular. Its output is checked against the email and cannot overwrite terms already parsed. The model sees only the subject and body of one email.
2. **Group conservatively and preserve context.** Sort by received time. Join direct replies by normalized subject and sender. Link an agency to an existing deal when it refers to the earlier conversation and has a single matching brand and compatible scope. A new quote replaces earlier pricing while the prior scope, schedule and usage rights survive unless revised. Field-level source IDs make the merge auditable. The Dew Lab offer ends at INR 100,000 with two reels, three stories and three months of paid usage.
3. **Apply policy in code.** Categorize by offer completeness, suspicious requests and profile conflicts. Convert USD using the supplied rate, calculate a rate-card subtotal and compare dates against current exclusivity. Keep a late genuine offer in `deal_offer` and ask for a corrected timeline. Treat gifting as a distinct payment type and avoid comparing product value to a cash fee.
4. **Suggest a next step.** Template drafts from policy outcomes. Report and ignore cases have no reply draft. There is no send action, attachment fetch, or link opening. Suspicious instructions, upfront payments and verification requests are checked before calling the optional model. Claims taken from email remain unverified. Agency outreach produces a verification flag on the merged deal before any sensitive billing details are shared.

The model is useful for locating spans in less regular prose and proposing a normalized single-deliverable type from an exact email quote. For example, a semantic extraction can propose a YouTube integration from a native mid-roll. Code validates the source evidence, supported type and quantity, marks semantic-only scopes for confirmation, and owns pricing, deal merges, classification and recommendations. Existing parsed fields take priority. Reply drafts deliberately use templates so amounts and risk decisions stay reproducible and the model has no authority to compose instructions, send messages or disclose profile data. Offline mode remains the default because no network or credentials are required. `.env.example` documents optional settings, and `.gitignore` excludes local environment files.

## Evaluation

[The expected answers](data/expected.json) cover E-01 through E-15, with a category and key fields for every email, plus expected groups, actions, and risk codes. `npm run evaluate` runs the CLI engine on the supplied inbox and compares its output with those annotations. It prints the score for each metric and lists every discrepancy. To save the result, run `npm run evaluate -- --json evaluation_results.json`. The [recorded offline run](evaluation_results.json) includes the scores, differences, and model call count.

| Metric | Original fixture | Novel examples before changes | Novel examples after changes |
| --- | ---: | ---: | ---: |
| Email category | 15 / 15 | 4 / 10 | 8 / 10 |
| Annotated field values | 72 / 72 | 33 / 46 | 42 / 46 |
| Exact conversation groups | 13 / 13 | 10 / 10 | 10 / 10 |
| Recommended actions | 13 / 13 | 4 / 10 | 8 / 10 |
| Exact risk flag sets | 12 / 13 | 8 / 10 | 10 / 10 |

**Measured difference.** E-06 (Chai & Co) has an extra `confirm_currency` flag. The annotation calls out the below-rate offer. The email says `25k` without naming the currency, so the tool assumes INR for the comparison and asks the creator to confirm it before using the quote.

| Tricky case | Observed result |
| --- | --- |
| E-01, E-02, E-11 | Grouped Dew Lab's original offer, reduced quote, and agency handoff. Uses the latest INR 100,000 quote and flags the INR 110,000 base rate and agency verification. |
| E-04, E-05 | Declines Pixelon because of smartphone exclusivity and LuckyPlay11 because of the creator's content rules. |
| E-07, E-14 | Reports the prompt injection and account verification phishing. Neither message produces a reply draft. |
| E-09, E-10 | Treats BrewBox as product-only barter and flags AuralBuds' perpetual rights and whitelisting for negotiation. |
| E-12, E-15 | Asks for a new publication date on the expired offer and a copy of the missing brief. |

I compared E-01–E-15 with the frozen annotations. E-06 is a real offer despite its low fee. E-09 is a barter offer because the task explicitly includes gifting. E-12 is a paid offer whose expired publication date requires clarification; the category describes the offer and the action expresses whether it is actionable.

The original 15 examples informed the fallback rules. I added [10 novel synthetic emails](data/unseen_inbox.json), including the four reported review cases, and wrote [their targets](data/unseen_expected.json) before the fixes. [The initial run](unseen_baseline.json) records the original misses, and [the rerun](unseen_results.json) records the improvement after widening the cash and phishing patterns. U-08 still misses the native-mid-roll deliverable, and U-10 misses the fee and dedicated-video scope in an entire sponsored YouTube episode. Both produce clarification drafts. The rerun is a regression evaluation after tuning on four of these examples, so neither it nor the original fixture establishes generalization accuracy.

The Gemini adapter was exercised against a simulated REST response, and the Ollama adapter was exercised with a simulated response and an unavailable-server run. No live model result is included yet. A local runtime was unavailable, and Gemini requires a free-tier key and network access. The evaluator reports actual model completion counts separately from the offline scores, including when inference falls back.

## Cost and throughput

The recorded offline run was approximately 184 ms total for 15 emails, or about 12 ms per email including input parsing. Five warmed runs on a synthetic 1,000-email batch made from copies of the fixture took 262–337 ms in memory in the earlier revision, with a median of 290 ms. The larger measurement excludes file I/O, startup and model inference. Offline mode has zero model fees. The timing measures this synthetic workload only. Longer emails or inboxes with more distinct threads change the work, and indexing threads and brands would reduce repeated scans in larger batches.

Local inference uses compute with no per-request API bill. The current model-enabled path attempts one request per eligible distinct subject and body, so 1,000 emails/day could require up to 1,000 requests/day. At an illustrative 1–5 seconds per request this is 17–83 minutes of serial inference per day; live latency remains unmeasured. Gemini 3.5 Flash-Lite has free input and output tokens for eligible projects within their quotas. At the listed paid standard prices of $0.30 per million input tokens and $2.50 per million output tokens, an illustrative email using 500 input and 150 output tokens would cost about $0.000525, or $0.53 for 1,000 emails. This is a hypothetical estimate, not a bill or measurement. Free quota may be below 1,000 requests/day; the current run falls back after a failed provider request. For sustained workloads I would invoke AI only on unresolved terms, persist the extraction cache, pace requests against project quotas and measure live latency.

## Another week

- Build a held-out set of anonymized inboxes annotated by multiple creators. Compare the rules-only and model-assisted paths, with a separate check on unsafe false negatives and draft quality.
- Use real thread IDs and explicit deal confirmations to improve grouping and make splits easy to review.
- Add attachment review within a restricted workflow and a simple inbox view that shows each extracted field beside its evidence and its review status.

## AI coding tools

Om provided the assignment, selected TypeScript for the submission, requested a small web dashboard with CLI support, identified the broken downloads, and supplied a review with four specific failure cases. OpenAI Codex assisted with the initial implementation and annotation draft, converted the Python prototype to TypeScript, built the UI, and repaired exports. In response to the second review, Codex compared all 15 email annotations against the original inputs, added the separate synthetic regression set and recorded its baseline, revised extraction rules, added Gemini integration, and tested the CLI, web endpoints and simulated provider replies. The evaluator generates the recorded scores from the expected JSON and the actual output. Om's supplied review independently reported that the original npm commands ran successfully. The judgment calls and limitations are documented above.
