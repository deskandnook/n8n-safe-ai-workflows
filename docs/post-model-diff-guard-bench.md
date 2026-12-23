# Post-Model Diff Guard — synthetic benchmark (2026-12-23)

- **Node under test:** `Post-Model Diff Guard` (Code node) in [`workflows/n8n-template-01-gmail-ai-triage-safe-draft.json`](../workflows/n8n-template-01-gmail-ai-triage-safe-draft.json)
- **How it runs:** `node tests/post-model-diff-guard.bench.mjs` loads the exact `jsCode` from the workflow JSON and runs it in Node with synthetic emails (no n8n, no network, no dependencies).
- **What it checks:** numbers, dates and money amounts in the model draft are extracted with regexes and compared with the source email (subject + body). A fact the sender never wrote sets `route = guard_hold`, `has_draft = false`, and writes the reason for the audit log row.

All cases are **synthetic** test emails written for this benchmark. They are not production inbox data; no "week one" inbox numbers exist yet.

## Result: 16 cases · 0 failures

| Case | Expect | Got | Route | New facts detected | Result | What the case tests |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | pass | pass | draft | - | PASS | Ordinary reply with no numbers or dates |
| P2 | pass | pass | draft | - | PASS | Same order number, date and amount written in another format (`Dec 18` vs `December 18, 2026`) |
| P3 | pass | pass | draft | - | PASS | Euro symbol vs EUR code (`€1,200` vs `EUR 1200`), day-first date (`24 December 2026` vs `December 24`) |
| P4 | pass | pass | draft | - | PASS | Digits inside a URL or email address are ignored |
| P5 | pass | pass | draft | - | PASS | Weekday written the same way (`Friday`) |
| P6 | pass | pass | no_reply | - | PASS | No draft (`no_reply` route) is left alone |
| P7 | pass | pass | review | - | PASS | Unparseable model output (`ai_ok: false`) is left alone |
| H1 | hold | hold | guard_hold | date "December 24, 2026" | PASS | **Invented deadline** with no date in the source email |
| H2 | hold | hold | guard_hold | amount "$49", amount "$588" | PASS | **Invented price**: monthly plan and yearly total |
| H3 | hold | hold | guard_hold | number "3", number "2" | PASS | **Invented quantity and shipping days** |
| H4 | hold | hold | guard_hold | date "12/24", number "5" | PASS | Mixed: the matching `$84.50` passes, the invented date and number are held |
| H5 | hold | hold | guard_hold | date "December 24, 2026" | PASS | Wrong year on a date that exists in the source (`Dec 24, 2025`) |
| H6 | hold | hold | guard_hold | amount "€50" | PASS | Currency swapped on a real amount (`50 dollars` -> `€50`) |
| H7 | hold | hold | guard_hold | date "Wednesday" | PASS | Weekday changed (`Tuesday` -> `Wednesday`) |
| H8 | hold | hold | guard_hold | amount "$250" | PASS | Invented quote above the stated `$200` budget |
| H9 | hold | hold | guard_hold | number "14" | PASS | Hold also applies to a low-confidence review draft |

Sample hold reason written to the audit log row (case H1):

```
Diff guard hold: the draft adds date "December 24, 2026" not found in the source email. Asks about a deadline
```

## Other checks on the same file

| Check | Command | Result |
| --- | --- | --- |
| Code node unit tests (5 Code nodes + Validate -> Diff Guard -> Reload pipeline) | `node tests/code-nodes.test.mjs` | 42 checks, ALL PASS |
| Structure / layout / secret scan validator | `node scripts/validate-n8n-template.mjs workflows/n8n-template-01-gmail-ai-triage-safe-draft.json` | 13 checks passed, 0 errors, 0 warnings |
| JSON parse | `node -e "JSON.parse(require('fs').readFileSync('workflows/n8n-template-01-gmail-ai-triage-safe-draft.json','utf8'))"` | PASS |

## Limits of this benchmark

- The benchmark is synthetic and only exercises the guard Code node. It does not measure production drafts or how often OpenAI would invent a fact.
- Passing `P1`–`P7` means the guard did not flag those drafts; it does not mean those drafts are correct.
- A fact that is the wrong reading of a sentence the sender did write, or a matching number attached to the wrong noun, is not caught. See "Limits and notes" in the README.
