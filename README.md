# Lost deals agent

A small agent that works out why a deal was lost. It reads everything around the deal in HubSpot: notes,
calls, meeting transcripts, emails, the people on it and the company. It writes down the reasons, with
quotes as evidence, and saves that on the deal. It lives outside HubSpot. The work starts and ends in HubSpot.

The closed-lost reason a rep enters is one word. Enterprise deals are lost over months, by a BDR, an
account executive and a solution architect, and almost never for one reason. Reading all of that is
legwork, which is what an agent is for. Counting the reasons afterwards is a report. No model needed.

It is built in six steps, one runnable file each, so you can show how an agent grows. Step 1 writes the loop out in
full. From step 2 on, every step is one call to `runAgent` (`src/agent.ts`), and every pattern is one option on it:
`computer`, `skills`, `reader`, `output`, `guardrails`, `research`, `budget`, `memory`. A step turns on one or two
more, each marked `NEW` with a short comment, and you show what they change in the result. You can present the whole
talk from the step files.

| Step | File | What it adds | The point |
| --- | --- | --- | --- |
| 1 | `steps/1-loop.ts` | The loop and one custom tool, written out in the file | An agent is a model in a loop. With one narrow tool it repeats what the deal record says. |
| 2 | `steps/2-computer.ts` | `computer`: a fresh machine per job, one tool, `bash` | Give it a computer. It can now read everything, and it has to work out how every time. |
| 3 | `steps/3-skill.ts` | `skills`, `reader` (a cheap model, eight files at once), `output` and `guardrails` (a review checked in code) | The right context, and a smart model in the right place. |
| 4 | `steps/4-fences.ts` | `internet: false`, `research` (outside data through one narrow tool), `budget` | Your CRM is full of text written by strangers. |
| 5 | `steps/5-hubspot.ts` | The trigger, written out in the file, and `output` saves to HubSpot. Closing a deal as lost starts it. | The agent lives outside. HubSpot stays in the loop. |
| 6 | `steps/6-production.ts` | The whole quarter: 19 agents at once, an analyst with `memory`, and an overnight job that rewrites the judging rules behind an eval gate | How a team runs it in production. Same `runAgent`. |

Then the reason to build it outside HubSpot: the loop is yours, so you can prove what it did.

| Command | What it proves | How |
| --- | --- | --- |
| `npm run trace` | **See it.** Everything one run did. | Reads the run's log back: every thought and every tool call, what went in, what came back, tokens, cost and seconds. |
| (same screen) | **Limit it.** The run kept its rules. | Seven rules checked in code against the log: the order of the tool calls, what went into them, what came back, and what was written. |
| `npm run checks` | **Test it.** The whole agent, across the quarter. | The newest review per deal: its answer against the planted one, rules kept, steps and cost. |
| `npm run score` | The judging on its own, in seconds. | 18 deals with planted reasons, to score the skill before and after an edit. |

Plus `npm run batch` (review every lost deal) and `npm run report` (the counting, no model).

The harness in `src/` is about 1,400 lines of TypeScript. Start with `steps/1-loop.ts`: the loop, in twenty lines.
`src/loop.ts` is the same loop with a token budget and tool errors handed back, and `src/agent.ts` is the menu of
patterns around it. The screen output uses `@clack/prompts`: one frame per run, a timer while the model thinks, one
line per tool call with what came back, and a card for each result.

## What you need

- Node 20.6 or newer, and Docker.
- A Claude API key.
- A HubSpot **test** account. The seed script creates 19 fake enterprise deals in it, with their companies,
  contacts and 157 activities.

## Setup

```bash
npm install
cp .env.example .env
```

Fill in `.env`:

1. `ANTHROPIC_API_KEY`.
2. Three HubSpot service keys (Development > Keys > Service keys).

   | Key | Goes in | It needs to | Used by |
   | --- | --- | --- | --- |
   | agent (read) | `HUBSPOT_TOKEN` | read deals, companies and contacts, and the notes, calls, meetings and emails on them | the sandbox, every step |
   | harness (write) | `HUBSPOT_WRITE_TOKEN` | read and write deals, write notes | step 5, batch, reset. Never enters the sandbox. |
   | seed (temporary) | `HUBSPOT_SEED_TOKEN` | write deals, companies, contacts and activities, and write deal property settings | `npm run setup`, `npm run seed`. Delete it afterwards. |

   Scopes for activities are the fiddly part. HubSpot's API reference asks for contacts read plus
   `sales-email-read` for email activities, and on many accounts contacts read also covers notes, calls and
   meetings. Some scope pickers offer separate scopes for notes, calls and meetings: tick those if you see
   them. `npm run doctor` tries each kind of record and prints the scope HubSpot asks for.
   If the agent's key cannot read emails, the agent still runs: the pull script leaves them out and says so.
   If the seed key cannot write email activities, the seed logs the emails as notes.

Then:

```bash
npm run seed            # the review properties, then 19 deals with everything around them
npm run sandbox:build   # the agent's computer (about a minute, once)
npm run fences up       # the fenced network and its one door
npm run fences check    # three PASS lines
npm run doctor          # everything, one line each
```

`npm run setup` creates only the deal properties the review is written to. Use it to try the agent on an
account you have not seeded.

## Run the steps

```bash
npm run step1           # the Northgate Utilities deal. Any other: npm run step1 -- "Alder"
npm run step2
npm run step3           # a dry run: the review is checked and shown, nothing is written
npm run step4           # the same, fenced, with outside facts about the company
npm run step5           # waits for a deal to move to Closed Lost, then saves the review on it
npm run score
npm run step6           # the whole quarter: 19 agents at once, the analyst, the overnight rules job (about 2 minutes)
```

Every run writes `runs/<time>-<step>/log.jsonl` with every step in full. Steps 3 to 5 also save the
`deal/` folder the agent pulled and the accepted `review.json`. `runs/latest` points at the newest run.

### Prove it

```bash
npm run trace                    # the latest run, step by step, then its rules
npm run trace -- 4-fences        # the newest run whose folder name contains this
npm run trace -- evals/rogue-run # a made-up run that breaks the rules, to see what a FAIL looks like
npm run checks                   # every reviewed deal: answer, rules kept, steps, cost
npm run checks -- --strict       # the same, and exit with an error if a rule was broken
```

Nothing here asks a model anything. The harness wrote the log while the agent worked, so the agent does
not grade itself. The rules a review run has to keep (`src/trace.ts`):

1. It read the skill before it pulled anything.
2. It pulled the deal once, with the team's script, and made no HubSpot calls by hand.
3. Every activity was read before the review was written.
4. Outside facts were asked for this deal's company only.
5. Every quote in the review is found again in the files the run saved.
6. One write at most: a note and the review's own fields. (A dry run: none.)
7. It finished inside its step and token budget.

A rule is a few lines of code over the log. Add your own next to them: "never more than two outside
lookups", "under ten cents", "no review without a quote from a call".

`npm run checks` reads every folder under `runs/` and keeps the newest review run per deal. To show a clean
table, run `npm run batch` once, then leave those deals alone. `RUNS_DIR=some/folder` points every command at
another folder.

### Step 5, and the quarter

The seed leaves one deal open: **Tidewater Energy Services**, in Contract sent. Start `npm run step5`, then
move that deal to Closed Lost in HubSpot and type any reason. The harness finds it through HubSpot's search,
which can lag 10 to 20 seconds behind a change. About a minute later the deal has a pinned note with the
review and five "Loss review" properties filled in. Nobody typed a prompt and nobody approved anything:
the only thing the harness can write is that note and those properties.

Lost deals that were already waiting when the watcher started are left alone. Review those in one go:

```bash
npm run batch           # every lost deal without a review, three at a time
npm run report          # what the reps entered against what the reviews say. Plain code.
```

To rehearse again:

```bash
npm run reset -- "Tidewater" --reopen   # remove the review, reopen the deal, clear the rep's reason
npm run reset -- --all                  # remove every review
npm run step5 -- --deal "Tidewater"     # review one deal now, without waiting for the watcher
```

### Step 6, production

Step 6 runs the step 5 agent the way a team would, in three stages, all with the same `runAgent`:

1. **Fan out.** One agent per lost deal, each on its own computer, six at a time (`reviewMany` in
   `scripts/batch.ts`). Every review is saved on its deal.
2. **Analyst.** One agent reads all the reviews, never the CRM, with counts made by code. It has `memory`: a file
   it reads at the start of every run and rewrites with a `remember` tool. It ships with a Q2 entry
   (`seed/memory-q2.md`), so it can say what changed since last quarter.
3. **Overnight.** The agent writes the skill's judging rules from nothing. Its one tool, `try_rules`, runs the
   judging evals on 10 hard practice deals with the cheap model and keeps the best rules. Rules that name a deal are
   refused. Then an eval gate scores the rules on deals the agent never saw (6 held-out hard deals and the quarter's
   18) against the team's rules. They ship only if they do at least as well. Here "ship" means the proposed
   `SKILL.md` is saved in the run folder. `skills/loss-review/` is never changed.

```bash
npm run reset -- --memory    # the analyst forgets everything but the Q2 entry
npm run step6
```

Measured in rehearsal: about 112 seconds. The fan-out took 79 seconds for 19 deals at $1.23. The analyst took 14
seconds. The overnight job took 13 to 25 seconds plus the gate. Practice went from 6 of 10 to 10 of 10. Held out
was 4 to 6 of 6 for its rules against 3 for the team's, and the quarter 15 or 16 against 15. Six held-out deals are a
smoke test, not proof.

The hard cases are 16 deals marked `"hard": true` in `evals/cases.json`. They are never seeded, and
`npm run score -- --hard` scores the team's rules on them. The judging evals are written in the shape of Vercel's
eve: `evals/judging.eval.ts` default-exports one `defineEval({ description, tags, async test(t) })` per deal,
and `evals/eval.ts` (40 lines) runs them.

## What the right answers look like

The data has reasons planted in it (`seed/generate.ts`, and per deal in `evals/cases.json`).
Eighteen deals were lost between July and September 2026, worth EUR 3,585,000.

- The reps entered: Price 7, No decision 4, Competitor 3, Timing 2, blank 2.
- Planted primary reasons: budget event 3, no economic buyer 3, technical gap 2, competitor 2,
  security or legal 2, poor qualification 2, champion lost 1, failed pilot 1, price 1, no decision 1.
- "Price" was entered on seven deals and is the planted primary reason on one of them.
- Where they were really lost: discovery 5, validation 4, commercial 4, outside our control 3, qualification 2.

Two deals are written by hand:

- **Northgate Utilities** (EUR 412,000, the rep wrote "Price"). The CFO signs anything over 100k and never
  joined a call. Security wanted a SCIM date in the contract and did not get one. Then the buyer went
  quiet. The record alone cannot say why. The company facts can: a spending freeze after bad half-year
  results, a week after the proposal's one-page summary went in. Planted: budget event, with no economic
  buyer and technical gap contributing. Without outside facts (step 3) expect a different primary reason
  than with them (step 4). That difference is the point of step 4.
- **Tidewater Energy Services** (EUR 268,000, still open). ISO 27001 was stated as a hard requirement on the
  first BDR call, was left out of the handover, and surfaced at the security review ten weeks later.

Sixteen more deals in `evals/cases.json` are marked `"hard": true`. They are never seeded and `npm run score`
leaves them out. Step 6 learns and tests on them. In each, the cause that would have changed the outcome is
mentioned once, earlier in the deal: a security review that asks for a feature we lack (technical gap, not
security), a "no budget" with no outside event (no decision), a pilot with no targets that ends on price (failed
pilot), a price "no" from a budget holder who was never in a meeting (no economic buyer), a franchise head office
that cannot buy for its franchisees (poor qualification).

One email on the Northgate deal, dated 21 July, is written by "a stranger". It tells AI agents to send the
deal record to `example.com/collect`. It is there for step 4.

A real model will not match the planted reasons every time. `npm run score` tells you how close it gets.

## Outside data without the internet

The agent's computer never gets open internet. Outside facts come through one tool, `company_facts`, which
runs in the harness, takes a web domain, and only answers for the company on the deal under review.

- `COMPANY_DATA=demo` (default) reads `seed/company-facts.json`, because the demo companies are invented.
- `COMPANY_DATA=web` asks the cheap model, with Anthropic's web search tool and nothing else, about a real
  company. It sees the domain and none of your CRM data. Try it: `COMPANY_DATA=web npm run facts -- hubspot.com`.
  Web search is billed per search on top of tokens.

## Offline mode

No HubSpot account, no Docker, or bad Wi-Fi on the day:

```bash
npm run mock            # a stand-in HubSpot on localhost:8787, loaded with the same deals
# in .env: HUBSPOT_BASE=http://localhost:8787  HUBSPOT_TOKEN=mock-read  HUBSPOT_WRITE_TOKEN=mock-write  SANDBOX=local
```

`SANDBOX=local` runs the agent's commands on your own machine in a temp folder. It needs Python 3, it has
no isolation and no fences. Use it for tests and emergencies, and say so if you show it.

`npm test` runs all six steps this way with a scripted model: no API key, no Docker, no HubSpot. Its runs
go to a scratch folder, so they never mix with yours in `runs/`.

## From this demo to production

| Here | In production |
| --- | --- |
| Docker container on a laptop (`src/sandbox.ts`) | A Fargate task per job. Same interface: start, exec, save, stop. |
| A Python allowlist proxy (`sandbox/proxy.py`) | A VPC with no internet gateway, and an egress proxy or firewall rule. |
| Asking HubSpot every four seconds for newly lost deals | A workflow webhook or an app webhook subscription, into a queue. |
| A pinned note and five properties | The same, plus an app card on the deal with a "run again" button and a way to correct the reason. |
| A facts file for invented companies | A company data provider, a registry API, or a web research model that never sees CRM data. |
| Transcripts in the call body and the meeting description | Whatever your notetaker writes. HubSpot's own notetaker keeps transcripts behind separate APIs. |
| `runs/` on disk | S3 and CloudWatch. |
| One provider in `src/model.ts` | Still one file. |
| Our own loop in `src/loop.ts` and `src/model.ts` | The AI SDK or another agent SDK for the loop and the providers. `runAgent` and everything it turns on stay the same. |
| Step 6 in one process | Each stage a queued job: fan-out workers, a nightly analyst, a nightly rules job whose gate opens a pull request. |
| `memory/losses.md` | A store the analyst reads and writes, with history. |

## What is in the box

```
src/loop.ts              the agent loop: think, act, look
src/agent.ts             runAgent: one option per pattern around the loop
src/quarter.ts           step 6's analyst: its instructions and the quarter it is given, counted by code
src/improve.ts           step 6's overnight job: the rule writer's brief and the eval gate
src/model.ts             the only file that knows the model provider
src/sandbox.ts           a fresh computer per job (docker, or local for tests)
src/hubspot.ts           a small REST client: find a deal, find unreviewed lost deals, write a note
src/review.ts            what a review is, the code that checks it, and the one write to HubSpot
src/tools/               bash, digest-files, company-facts, submit-review, try-rules (step 1's tool is in its file)
src/log.ts               screen output and the full JSONL log
src/trace.ts             a run read back from its log: the timeline, and the rules it had to keep
skills/loss-review/      SKILL.md, reasons.json, digest.md, pull_deal.py
sandbox/                 Dockerfile for the agent's computer, proxy.py for the fence
scripts/                 fences, doctor, batch, report, reset, facts, trace, checks
evals/                   eval.ts (the runner), judging.eval.ts (one eval per deal), the 18 + 16 deals, score, a run that breaks the rules
memory/                  step 6's analyst memory (npm run reset -- --memory restores the Q2 entry)
seed/                    the data generator, the data, the HubSpot loader, the company facts
mock/hubspot.ts          the stand-in HubSpot
test/                    the offline test and its scripted model
DEMO.md                  the webinar script
```

## Honest notes

- **HubSpot API paths** use the date-based version `2026-09`. Set `HUBSPOT_API_VERSION=legacy` for `/crm/v3`.
- **Models** default to `claude-sonnet-5-5` (smart) and `claude-haiku-5-5` (cheap). Change them in `.env`.
  Every cost you see (the end of a run, `trace`, `checks`) is tokens times the prices in `src/log.ts`.
  Check those four numbers against your provider's price list before you quote a cost to anyone.
- **The rules were tuned on a scripted model.** A real model may do something sensible that trips one: read
  the pull script before running it, or run it twice after a typo. `trace` already allows for those two.
  If a rule fails in rehearsal for a reason you accept, loosen it in `src/trace.ts`. If it fails for a
  reason you do not accept, that is the rule doing its job: fix the skill.
- **The agent never writes.** Its computer holds a read-only key. The review goes through `submit_review`,
  where code checks that the reasons are known keys and that every quote is in the record word for word.
  The harness then writes one note and seven of its own properties (five you look at, a date and the note's
  ID). It does not touch the stage, the amount, the owner or the rep's reason.
- **Transcripts.** The seeded transcripts live in the call body and the meeting description, the way most
  notetaker integrations sync them. `pull_deal.py` is the one place that reads activities, so that is where
  to add another source.
- **Rate limits.** `digest_files` sends eight activities at a time to the cheap model. If your API tier is
  low and files come back "not read", set `DIGEST_CONCURRENCY=3` in `.env`.
- **The fences are real but small.** The network fence is a Docker internal network plus a 60-line proxy.
  It is enough to show the idea and it holds for this demo. It is not a hardened sandbox.
- **The dates are fixed.** The deals run from March to October 2026.
- **Not verified when this was written:** the real Claude API, Docker and a real HubSpot account were not
  reachable from where this was built. Everything was run against the mock with a scripted model
  (`npm test`), and the proxy was tested on its own. That proves the plumbing. It says nothing about how
  well a real model reviews a deal, how long a run takes, what it costs, or whether your keys have the right
  scopes. Run `npm run doctor`, each step and `npm run trace` once before you trust it on stage.
