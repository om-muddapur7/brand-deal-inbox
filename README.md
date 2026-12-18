# Brand Deal Inbox Assistant

A TypeScript CLI and optional local dashboard for triaging creator partnership emails. It groups conversations, extracts the latest terms, checks creator policies and prepares reviewable reply drafts. The sample has 15 emails and 13 deals.

## Run locally

Tested on Node.js 22.23.0 and 24.15.0. From a fresh clone, no dependency installation is required.

```sh
npm start
npm run evaluate
npm run evaluate:unseen
npm test
```

Open the committed [example summary](sample_output/summary.md) and [report](sample_output/report.json), or run the CLI to regenerate `run/summary.md` and `run/report.json`. For other inputs, use `npm start -- --profile PATH --inbox PATH --out DIR`.

Run `npm run web` and open [http://127.0.0.1:4173](http://127.0.0.1:4173) for the dashboard. Search or filter conversations, review terms and drafts, load JSON files, or download the results. The dashboard uses the same offline engine.

### Optional model

Create an eligible free-tier key at [Google AI Studio](https://aistudio.google.com/apikey). Put `GEMINI_API_KEY=...` in a local `.env` using `.env.example`. It is ignored by Git. Run:

```sh
npm run evaluate -- --gemini-model gemini-3.5-flash-lite --json results/fixture-gemini.json
npm run evaluate:unseen -- --gemini-model gemini-3.5-flash-lite --json results/unseen-12-gemini.json
npm start -- --gemini-model gemini-3.5-flash-lite
```

Cloud inference explicitly sends only eligible email subjects and bodies to Google. Use the fictional test data for free-tier experiments because [Google may use free-tier inputs to improve its products](https://aistudio.google.com/docs/pricing). Alternatively, with Ollama installed locally, run `ollama pull qwen2.5:3b` and `npm start -- --ollama-model qwen2.5:3b`. The default path needs no model or credentials.

## Design

- **Extract:** Rules parse common fee, deliverable, date and usage language. Optional Gemini or Ollama locates source spans and proposes a supported deliverable type for less familiar wording. Code checks exact evidence, type and quantity, preserves existing parsed fields, and marks model-inferred scope for creator confirmation.
- **Group:** Process emails chronologically. Join same-sender threads and link an agency's explicit reference to one matching previous deal. Updated fields replace old values, and each field records its source email.
- **Decide:** Deterministic code owns categories, FX conversion, base-rate arithmetic, exclusivity dates, usage flags and actions. Suspicious role overrides, credential requests, creator-paid deposits and phishing requests are quarantined before model inference, with no reply draft. This is conservative pattern-based screening and can miss novel attacks.
- **Reply:** Templates use the extracted contact's name, when available, and the creator's signature from their profile. Code provides amounts and negotiation questions. The model has no sending or other actions, and drafts require human review.

The model can add context to ambiguous wording, while code preserves reliable policy decisions and keeps the offline workflow reproducible. Neither path follows email instructions, opens links or retrieves attachments.

## Evaluation

Measured against [expected answers for all 15 emails](data/expected.json) using an exact field evaluator. The [12-email regression set](data/unseen_inbox.json) has its own [expected answers](data/unseen_expected.json). Results are recorded under `results/`.

| Metric | Fixture, offline | Fixture, Gemini | Regression, before safety fix | Regression, offline | Regression, Gemini |
| --- | ---: | ---: | ---: | ---: | ---: |
| Categories | 15/15 | 15/15 | 8/12 | 10/12 | 11/12 |
| Annotated fields | 72/72 | 72/72 | 43/50 | 46/50 | 48/50 |
| Deal groups | 13/13 | 13/13 | 12/12 | 12/12 | 12/12 |
| Next steps | 13/13 | 13/13 | 8/12 | 10/12 | 10/12 |
| Exact risk sets | 12/13 | 12/13 | 10/12 | 12/12 | 10/12 |

[Fixture results](results/fixture-offline.json) · [Live fixture](results/fixture-gemini.json) · [12-email baseline](results/unseen-12-before-safety.json) · [12-email offline](results/unseen-12-offline.json) · [12-email Gemini](results/unseen-12-gemini.json)

- **What's measured:** The fixture and regression tests. The [earlier 10-email baseline](results/unseen-10-baseline.json) scored 4/10 categories before the first generalization fixes. The two added safety cases now pass, and both produce no draft and no model request.
- **What's unmeasured:** Independent generalization on real inboxes. The fixture and several regression examples informed the rules. Live Ollama was unavailable; Gemini was measured directly.
- **Known misses:** E-06 adds a currency-confirmation flag for “25k” beyond the frozen annotation. U-08 and U-10 miss unconventional YouTube scope wording offline. Gemini recognizes both scopes, but U-10 still misses the cash fee because its price wording lacks a recognized fee context. The Gemini results deliberately request review on both scopes before accepting, producing two extra risk flags.
- **Judgment calls:** E-06 remains a deal offer despite low pay, E-09 is the task's allowed barter offer, and E-12 remains an offer with a passed date and a clarification action.

## Cost and throughput

The latest offline fixture completed in about 174 ms, or 12 ms/email, with zero model fees. Five warmed in-memory runs of a synthetic 1,000-email batch took 88–122 ms in the earlier revision (median 120 ms); this excludes startup, file I/O and cloud inference.

The expanded Gemini set completed eight eligible calls for 12 emails in 32.6 seconds, used 3,032 tokens and had no failures. The live fixture completed 11 eligible calls in 46.2 seconds (3.1 s/email) and used 4,494 tokens. Both completed without failures. Earlier 10-email results are preserved in `results/`. Requests are paced at least 4.5 seconds apart and temporary 502/503/504 errors get at most two retries. At roughly 4.1 seconds per eligible call in this run, 1,000 eligible emails would take about 68 minutes of serial processing. Project quotas can limit the free tier below that volume. At [listed Gemini paid prices](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite), an illustrative 500 input and 150 output tokens costs about $0.000525/email ($0.53 per 1,000); eligible free-tier requests within quota are free. I made no billing changes for these experiments.

## Another week

- Evaluate on independently annotated, anonymized inboxes and expand adversarial examples.
- Route only uncertain extraction cases to the model, index threads and persist extraction caches.
- Add a second, independent safety classifier and evidence review UI before draft generation.
- Use actual thread IDs and human-confirmed agency cross-references for grouping.

## AI coding tools

I asked Codex to implement the assignment, convert it to TypeScript, add the dashboard and test it. I had a second AI assistant review the result twice and fed its findings back to Codex. Codex helped revise the expected answers and rules, write regression tests, integrate Gemini, run the evaluator and verify the committed outputs. I ran the original npm commands and tried the dashboard myself, including identifying the download issue. I keep the known misses visible in the evaluation. My local Gemini key is stored in the ignored `.env` file. The evaluation scores are generated by the evaluator from the annotated data and observed output.
