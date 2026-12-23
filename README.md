# Safe AI Workflows for n8n

Two import-ready n8n workflow templates that keep AI steps on a short leash. The model reads, extracts and drafts, a deterministic layer decides what gets written, and every failure lands in Slack instead of disappearing.

Both are free and self-contained: no API keys, account IDs, emails or pinned data inside the JSON. Code is MIT licensed (see [LICENSE](LICENSE)).

## What's inside

| File | Workflow | Writes to | Credentials |
| --- | --- | --- | --- |
| [`workflows/n8n-template-01-gmail-ai-triage-safe-draft.json`](workflows/n8n-template-01-gmail-ai-triage-safe-draft.json) | Safe Gmail AI Triage & Draft Replies (audit log, duplicate guard, post-model diff guard) | Gmail drafts only, one Google Sheets audit row per email, Slack messages | Gmail, OpenAI, Slack, Google Sheets |
| [`workflows/n8n-template-02-meeting-3bucket-slack-notion.json`](workflows/n8n-template-02-meeting-3bucket-slack-notion.json) | Safe Meeting Notes: 3-Bucket Router | One Notion page + Slack messages | OpenAI, Slack, Notion (Google Docs optional) |

## Architecture comparison

| Step | Template 01: Gmail triage | Template 02: Meeting notes 3-bucket router |
| --- | --- | --- |
| Trigger | Gmail Trigger, every minute, unread mail without `-from:me` and promotions/social/forums | Webhook `POST /meeting-3bucket`, Manual Trigger with built-in sample text, optional Google Docs document by `doc_id` |
| Input normalization | `Normalize Email` Code node: strips quoted replies, signatures and HTML, dedupes `Re:`/`Fwd:` | `Normalize Meeting Input` Code node: strips HTML, caps at 12,000 characters, sets the meeting date anchor |
| Duplicate guard | `Skip Already Seen Emails` (Remove Duplicates, workflow scope) on the Gmail message ID, so repeated polls do nothing | — |
| Guard before the model | `Keyword Guard`: legal, refund, cancellation, security, invoice, press, contract keywords + no-reply senders + empty body + draft/sent loop labels -> Slack hold, zero AI calls | `Privacy Guard`: legal or HR dispute, pay and layoffs, medical detail, credentials, card numbers + short transcript -> Slack hold, zero AI calls |
| Structured output | 7-field schema: `category`, `confidence`, `risk`, `needs_reply`, `reason`, `draft_subject`, `draft_body` | 6-field schema: `summary`, `decisions`, `open_questions`, `action_items` (`task`, `owner`, `due_date`, `due_date_text`), `confidence`, `reason` |
| Validation in code | `Validate AI Output`: category whitelist, score clamp, safe risk default, HTML-escaped draft | `Validate AI Output`: dedupes items, rebuilds relative due dates from the meeting date, flags corrections, builds Notion blocks and Slack text |
| Post-model diff guard | `Post-Model Diff Guard` Code node: extracts numbers, dates and money amounts from the draft and compares them with the source email (subject + body). An invented fact sets `route = guard_hold` and blocks the draft | not used; `Validate AI Output` recomputes relative due dates from the meeting date instead |
| Confidence gate | Switch: confidence >= 0.7, risk low, reply needed, non-empty draft, route still `draft` | Switch: confidence >= 0.7, JSON parsed, at least one bucket item |
| Action | Gmail draft in the original thread (there is no Send node) | Notion database page with a title and four plain-text blocks |
| Audit log | `Log Triage Decision` writes one row to Google Sheets before the gate (includes the final `route` and `reason`); `Update Log: Draft Created` fills in `draft_id` and `draft_status` | — |
| Notification | Slack note per draft and per escalation | Slack note after page creation with counts, action items and the Notion link |
| Failure paths | Keyword guard hold, diff guard hold, low confidence, AI error output, draft error output, Error Trigger | AI error output, Notion error output, guard hold, low confidence or empty buckets, Error Trigger |
| Size | 25 operational nodes + 4 sticky notes (29 nodes total) | 23 operational nodes + 4 sticky notes (27 nodes total) |

## The five safety devices

1. **Screen before the model.** A Code node checks the incoming text against sensitive-topic rules before any API call. Flagged items go straight to Slack, so the model never sees them and no tokens are spent. Both guards are plain arrays you can edit.
2. **Structured output, validated in code.** The LLM chain is wired to a Structured Output Parser with a fixed JSON schema. The next Code node parses the object again (or a fenced JSON string), drops missing or out-of-range values, and falls back to review instead of guessing.
3. **Diff the draft against the source.** After validation, `Post-Model Diff Guard` pulls every number, date and currency amount out of the draft with regexes and checks each one against the subject and body of the source email. The same fact written another way passes (`$1,200` vs `1200 USD`, `Dec 18` vs `December 18`, `Friday` vs `Friday`). A deadline, price or quantity the sender never wrote sets `route = guard_hold`, clears `has_draft`, writes the reason into the same audit log row and sends the email to Slack for review instead of creating a draft. It is a deterministic guardrail, not proof that a draft is true.
4. **Confidence gate with deterministic checks.** A Switch node lets a result through only at 0.7 or higher confidence, only when the required fields are actually usable, and, in template 01, only while the route is still `draft`. Template 02 also recomputes relative due dates such as "by Friday" from the meeting date and flags changes, so the model's date arithmetic is not the last word.
5. **Self-contained error handling and human in the loop.** Every AI step, write step and the workflow itself has an error path that posts to Slack. Each workflow carries its own Error Trigger alert, so nothing points at a second workflow ID. Template 01 has no Send module at all. Template 02 never sends anything: it creates one Notion page and posts Slack messages.

### Template 01 routes

`Validate AI Output` picks one of three routes and `Post-Model Diff Guard` can replace `draft` or `review` with `guard_hold`. The Switch gate only lets `draft` reach Gmail.

| `route` in Triage_Log | Meaning | Next step |
| --- | --- | --- |
| `draft` | confidence >= 0.7, risk low, reply needed, draft non-empty, no new numbers/dates/amounts | Gmail draft created; slack note |
| `no_reply` | confident, low risk, no reply needed | No Reply Needed (no action) |
| `review` | low confidence, high risk or missing draft | Slack: Needs a human |
| `guard_hold` | a draft was proposed, but the post-model diff guard found a number, date or amount that is not in the source email | Slack: Needs a human, no draft created |

Keyword guard holds never reach the AI step; they are logged separately by `Log Guard Hold` with the same `guard_hold` route value.

## How to import

1. In n8n, open the workflow menu (the `...` button) and choose **Import from File**, or open a blank workflow and paste the JSON.
2. Connect credentials on the nodes that need them: OpenAI, Slack, Notion, Google Sheets for template 01, and Gmail for template 01.
3. Open **Config - Edit These First** and set your values:
   - Template 01: `slack_channel`, `confidence_floor` (0.7), `max_body_chars` (6000), `log_spreadsheet_id`, `log_sheet_name`.
   - Template 02: `slack_channel`, `confidence_floor` (0.7), `max_transcript_chars` (12000), `notion_database_id`. Edit `Sample Meeting Notes (Edit This)` to change the sample text.
4. Prepare the sheet for template 01: create a Google Sheet with a tab named `Triage_Log` and this header row in row 1: `processed_at`, `message_id`, `thread_id`, `sender`, `subject`, `category`, `confidence`, `risk`, `needs_reply`, `route`, `reason`, `draft_id`, `draft_status`, `updated_at`. Share the sheet with your Google Sheets credential and paste its spreadsheet ID into `log_spreadsheet_id` in Config.
5. Save and publish the workflow. An Error Trigger inside a workflow makes n8n use that workflow as its own error workflow, so it only fires while the workflow is active.
6. Test once before pointing real mail or transcripts at it:
   - Template 01: send yourself a normal question (expect a Gmail draft, a Slack note and a `Triage_Log` row with route `draft`), then one that mentions a refund (expect a Slack hold, a row with route `guard_hold` and no AI call), then a short normal question where the model adds a date or amount the sender never wrote (expect no Gmail draft and a row whose route is `guard_hold` with the diff guard reason).
   - Template 02: press **Test workflow** on the sample (expect a Notion page and a Slack note), then add a line about salaries to the sample (expect a guard hold and no AI call).

### Sending a meeting transcript to template 02

```bash
curl -X POST "https://YOUR-N8N-HOST/webhook/meeting-3bucket" \
  -H "Content-Type: application/json" \
  -d '{
    "meeting_title": "Weekly pricing page sync",
    "meeting_date": "2026-12-21",
    "transcript": "Maya: Priya will update the comparison table by Friday."
  }'
```

Send `"doc_id"` instead of `"transcript"` to fetch the text from a Google Doc (`documentURL` accepts the document ID or its URL). `meeting_date` is the anchor for relative dates; it defaults to today when omitted.

### Notion setup for template 02

Create a Notion database with a title property (the default **Name** column is enough), share it with your Notion integration, then copy the 32-character database ID from its URL into `notion_database_id` in Config. The workflow writes the notes as page content blocks, so no extra columns are required.

## Local checks

The repository ships the tests that were used to build template 01. They read the workflow JSON and run its Code node JavaScript directly in Node (no n8n, no network, no dependencies):

```bash
node tests/post-model-diff-guard.bench.mjs   # 16 synthetic emails: 7 pass cases, 9 hold cases
node tests/code-nodes.test.mjs               # unit tests for all five Code nodes + Validate -> Diff Guard -> Reload pipeline
```

The recorded benchmark results (which fact was detected in each case) are in [docs/post-model-diff-guard-bench.md](docs/post-model-diff-guard-bench.md).

## Limits and notes

- Run each workflow once with sample data after import. n8n changes node fields between versions, so check the canvas after upgrading.
- The guards are first filters, not a compliance or legal review. Skip template 02 for meetings about terminations, legal matters or medical leave that cannot go to your AI provider.
- `Post-Model Diff Guard` is string and regex comparison. It catches a number, date or amount that is missing from the source email; it does not catch a fact that is a wrong reading of a sentence the sender did write, and it does not check whether a matching number belongs to the same noun. Digits inside URLs and email addresses are ignored. It only runs when there is a draft, and it is disabled for empty drafts and failed model output.
- Template 01 writes one row per email to your own Google Sheet. Clear that sheet or set `log_sheet_name` to another tab if you do not want an audit trail.
- Template 02 keeps the transcript in the n8n execution data once a run completes. Check your n8n data retention settings if transcripts are sensitive.
- Notion blocks are plain text, which keeps the note easy to edit; formatting is not preserved.

## Not self-hosting n8n?

If you would rather not run n8n at all, the same pattern is available in Make.com and as written guides:

- **[The Desk & Nook AI Ops Pack ($15)](https://nookdesk.gumroad.com/l/ai-ops-pack)** — both workflows as importable Make.com blueprints (email triage drafts and 3-bucket meeting notes), the exact prompts and setup guides. Covers template 01 and template 02.
- **[The 3-Bucket Meeting AI Blueprint Pack ($9)](https://nookdesk.gumroad.com/l/three-bucket-meeting-ai)** — the meeting workflow only: the importable Make.com scenario, the exact 3-bucket prompt and a 10-minute setup guide.
- **[Make.com's free plan](https://www.make.com/en/register?pc=deskandnook)** includes 1,000 operations a month, which is enough for a weekly meeting or a small inbox.
- More measured desk, small-space and workflow guides, plus free fit calculators, at **[deskandnook.com](https://deskandnook.com/)**.

> Disclosure: the Make.com link is an affiliate link and the Gumroad pack is our own product. They support Desk & Nook at no extra cost to you.

## License

MIT. See [LICENSE](LICENSE).
