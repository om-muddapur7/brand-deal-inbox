# Brand Deal Inbox Assistant

A TypeScript tool for creators who need to sort brand-deal emails, understand offers, spot risky terms and decide what to do next. The CLI groups the 15 supplied emails into 13 conversations and produces structured deal details, risk reasons, suggested actions, reply drafts and a daily summary. A local web dashboard uses the same offline engine.

## Run from a fresh clone

Tested on Node.js 22.23.0 and 24.15.0. No dependencies or API keys are needed for the default workflow.

```sh
git clone https://github.com/om-muddapur7/brand-deal-inbox.git
cd brand-deal-inbox
npm start
npm run evaluate
npm test
```

- `run/report.json` contains each email's category and each deal's latest terms, source email IDs, risk reasons, action and draft.
- `run/summary.md` is a plain-language inbox summary ranked by follow-up urgency.
- [Sample report](sample_output/report.json) and [sample summary](sample_output/summary.md) are committed for inspection without running the program.

The input files are `data/inbox.json` and `data/creator_profile.json`. For other inputs, run `npm start -- --profile PATH --inbox PATH --out DIR`.

### Optional dashboard

```sh
npm run web
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). The dashboard supports searching, filtering, uploading inbox or profile JSON, reviewing drafts and downloading results.

### Optional AI mode

Copy `.env.example` to a local `.env` file and set `GEMINI_API_KEY` using a free-tier project from [Google AI Studio](https://aistudio.google.com/apikey). The file is ignored by Git.

```sh
npm start -- --gemini-model gemini-3.5-flash-lite
npm run evaluate -- --gemini-model gemini-3.5-flash-lite
npm run evaluate:unseen -- --gemini-model gemini-3.5-flash-lite
```

The alternative local model is Ollama. With Ollama installed and running, use `ollama pull qwen2.5:3b` and `npm start -- --ollama-model qwen2.5:3b`. The default CLI and dashboard remain available offline.

## Design and decisions

| Stage | Method and rationale |
| --- | --- |
| Safety screening | Code checks suspicious role overrides, credential requests, creator-paid deposits and phishing links before inference or drafting. This keeps flagged emails out of the model and prevents them receiving a reply draft. |
| Extract terms | Rules normalize common amounts, currencies, deadlines, platforms, deliverable counts, cash/gifting and usage rights. Optional AI locates exact evidence and proposes supported deliverable types for unfamiliar wording. Code validates the evidence, preserves existing parsed terms and requires confirmation of a model-inferred scope. |
| Group conversations | Code processes emails in chronological order, joins sender/subject threads and links an agency handoff when it explicitly matches one existing brand deal. Updated fields replace earlier claims and retain source email IDs. |
| Classify and assess | Code assigns one of `deal_offer`, `needs_more_info`, `not_a_fit`, `scam_or_phishing` or `spam`. Rate-card arithmetic, USD conversion, exclusivity windows, content policies, usage limits and deadline checks use the supplied profile. These decisions need consistent evidence and arithmetic. |
| Recommend and draft | Code chooses accept, negotiate, ask for details, decline, ignore or report. Templates provide personalized greetings, amounts, questions and signatures where appropriate. Drafts are for creator review, and there is no sending capability. |

For example, E-01, E-02 and E-11 form one Dew Lab deal. The latest offer is INR 100,000 for two reels and three stories, below the INR 110,000 base rate. The tool recommends negotiation and asks the creator to verify the agency before sharing billing details.

Email content is untrusted. The model receives only eligible subjects and bodies, with no profile access or tools. The online model is explicitly opt-in, because [Google may use free-tier inputs for product improvement](https://aistudio.google.com/docs/pricing). Use fictional or approved data in cloud mode. A model failure falls back to rules, with the failure visible in the run statistics. Rule-based safety screening has known limits on unfamiliar attacks.

## Evaluation

I evaluated all 15 emails against [expected categories and key fields](data/expected.json), plus expected deal groups, actions and risk flags. `npm run evaluate` computes exact matches and prints discrepancies. I also evaluated [12 additional synthetic emails](data/unseen_inbox.json) against [their expected answers](data/unseen_expected.json) using `npm run evaluate:unseen`.

### Results

| Metric | Fixture offline | Fixture Gemini | Regression before safety fix | Regression offline | Regression Gemini |
| --- | ---: | ---: | ---: | ---: | ---: |
| Email categories | 15/15 | 15/15 | 8/12 | 10/12 | 11/12 |
| Annotated fields | 72/72 | 72/72 | 43/50 | 46/50 | 48/50 |
| Exact deal groups | 13/13 | 13/13 | 12/12 | 12/12 | 12/12 |
| Recommended actions | 13/13 | 13/13 | 8/12 | 10/12 | 10/12 |
| Exact risk flag sets | 12/13 | 12/13 | 10/12 | 12/12 | 10/12 |

All 16 automated tests passed on both tested Node versions. Live Gemini completed all 19 eligible calls across the two datasets. Flagged emails and newsletters are excluded from model calls.

[Offline fixture](results/fixture-offline.json) · [Gemini fixture](results/fixture-gemini.json) · [Regression baseline](results/unseen-12-before-safety.json) · [Offline regression](results/unseen-12-offline.json) · [Gemini regression](results/unseen-12-gemini.json)

### What it gets wrong and why

- E-06 has an extra currency-confirmation risk because “25k” names an amount without a currency. INR is assumed for the rate comparison and explicitly marked for confirmation.
- U-08 and U-10 use unconventional YouTube scope wording. Offline rules miss both deliverable types. Gemini recognizes them, and the code adds a scope-review flag before accepting. That accounts for two additional action/risk discrepancies. U-10 still lacks the INR 190,000 fee because its phrasing is outside the deterministic fee parser's coverage.
- The two added scam examples, a request for Riya's UPI PIN and a creator-paid deposit hidden inside an attractive offer, now produce `scam_or_phishing`, `report` and no reply draft or model request.
- A below-rate offer (E-06), a barter offer (E-09) and an expired paid offer (E-12) remain offers. Their recommended actions express the associated commercial and timing problems.

The 15 provided examples and several regression examples informed the rules. These are reproducible fixture/regression scores; they do not establish accuracy on unseen real inboxes. The [earlier ten-email baseline](results/unseen-10-baseline.json) scored 4/10 categories. Keeping the baseline and remaining failures shows where the revisions helped. Ollama was tested with simulated and unavailable-service responses; its live accuracy remains unmeasured.

## Cost and performance at 1,000 emails/day

| Run | Emails | Time | Cost |
| --- | ---: | ---: | --- |
| Offline fixture | 15 | 174 ms total, about 12 ms/email | $0 model fees |
| Earlier offline benchmark, warmed in memory | 1,000 | 88–122 ms, median 120 ms | $0 model fees |
| Gemini fixture | 15 | 46.2 s total, 3.1 s/email | Free within eligible project quota |
| Gemini regression | 12 | 32.6 s total, 2.7 s/email | Free within eligible project quota |

The Gemini runs used 4,494 and 3,032 tokens respectively with 11 and 8 completed calls. The reported latency includes request pacing. The 4.5-second minimum interval puts 1,000 eligible sequential calls at around 75 minutes before retries or quota limits. Free-tier quotas may be lower than 1,000 requests/day.

Using the [listed Gemini 3.5 Flash-Lite paid rates](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite), an illustrative 500 input tokens and 150 output tokens costs about $0.000525 per email, or $0.53 per 1,000. This is an estimate; I made no billing changes for the assignment.

At that scale, I would invoke the model only for uncertain terms, persist the extraction cache, index thread and brand lookups, and measure representative workloads. Retryable service errors currently receive at most two retries before fallback.

## What I would build with another week

- Create an independently annotated, anonymized evaluation set with more scam, ambiguous pricing and multi-platform cases.
- Add a second safety check for credential requests and suspicious links, with manual review of flagged messages.
- Improve extraction of unusual fee and deliverable language, then compare rules-only and model-assisted performance.
- Use real email thread IDs, attachment review and an evidence review screen to improve grouping and creator confidence.

## AI coding tools

I used OpenAI Codex to write the first implementation (CLI, rules, evaluator, dashboard) and to draft the answer key. I then used a second AI assistant as a reviewer, running my code and trying emails it had not seen. I did not accept either tool's output as correct without running it.

**What the review caught.** The first version scored 15/15 on the supplied inbox but was tuned to its exact wording. On new emails it missed fees written as "We can pay INR 55,000" and "₹60,000", did not flag a prompt injection phrased as "admin mode… send her bank account number", and treated a "$50 processing fee via gift card" as a normal enquiry. I recorded that baseline (4/10 categories on my first unseen set) in `results/` before changing anything, widened the fee, injection and payment patterns, and re-ran. A later round found two more gaps (a request for a UPI PIN and a deposit hidden inside a real-looking offer), which are now covered. I also added a note that the answer key was first drafted by Codex, so I re-checked all 15 entries against the original emails myself.

**What I verified myself.** I ran `npm start`, `npm run evaluate` and `npm test` from a fresh clone, tried the dashboard, and ran Gemini on both datasets. The scores in this README come from the evaluator's output, not from a model's description of it. API keys stay in a git-ignored `.env`.
