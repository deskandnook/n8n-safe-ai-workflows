#!/usr/bin/env node
// Synthetic benchmark for the Post-Model Diff Guard Code node.
//
// Runs the exact jsCode embedded in workflows/n8n-template-01-gmail-ai-triage-safe-draft.json
// against hand-written test emails. No network, no dependencies.
//
//   node tests/post-model-diff-guard.bench.mjs
//
// Each case is a source email (subject + body) and a model draft. "hold" cases add a
// deadline, amount, currency or quantity that the sender never wrote. "pass" cases are
// clean drafts, including the same facts written in a different format.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const wfPath = path.join(here, '..', 'workflows', 'n8n-template-01-gmail-ai-triage-safe-draft.json');
const wf = JSON.parse(fs.readFileSync(wfPath, 'utf8'));
const node = wf.nodes.find((n) => n.name === 'Post-Model Diff Guard');
if (!node) {
  console.error('Post-Model Diff Guard node not found in', wfPath);
  process.exit(2);
}
const runGuard = new Function('$input', node.parameters.jsCode);

const cases = [
  {
    id: 'P1', expect: 'pass', name: 'ordinary reply with no numbers',
    source: { subject: 'Question about my order', body: 'Hi, is my order shipped yet? Thanks, Ana' },
    draft: { draft_subject: 'Order status', draft_body: 'Hi Ana, thanks for checking in. It is on its way and I will send the tracking link shortly.' },
    route: 'draft',
  },
  {
    id: 'P2', expect: 'pass', name: 'same order number, date and amount in another format',
    source: { subject: 'Order A-10482', body: 'Order A-10482 (2 items) was charged $84.50 and should arrive by December 18, 2026.' },
    draft: { draft_subject: 'Re: Order A-10482', draft_body: 'Hi Tom, order A-10482 with both items arrives by Dec 18. The $84.50 total is correct for the 2 items.' },
    route: 'draft',
  },
  {
    id: 'P3', expect: 'pass', name: 'euro symbol vs EUR code, day-first date',
    source: { subject: 'Invoice question', body: 'The invoice shows €1,200 due on 24 December 2026.' },
    draft: { draft_subject: 'Invoice due date', draft_body: 'The invoice for EUR 1200 is due on December 24.' },
    route: 'draft',
  },
  {
    id: 'P4', expect: 'pass', name: 'numbers inside a URL or email address are ignored',
    source: { subject: 'Status page', body: 'Where can I check the status of ticket 4421?' },
    draft: { draft_subject: 'Status page', draft_body: 'You can follow ticket 4421 at https://status.example.com/tickets/990011 or email support+99@example.com.' },
    route: 'draft',
  },
  {
    id: 'P5', expect: 'pass', name: 'weekday written the same way',
    source: { subject: 'Call', body: 'Can we talk on Friday about the renewal?' },
    draft: { draft_subject: 'Call on Friday', draft_body: 'Friday works for me. I will call you in the morning.' },
    route: 'draft',
  },
  {
    id: 'P6', expect: 'pass', name: 'no draft (no_reply route) is left alone',
    source: { subject: 'Newsletter', body: 'Here is our monthly update for December.' },
    draft: { draft_subject: '', draft_body: '' },
    route: 'no_reply', ai_ok: true,
  },
  {
    id: 'P7', expect: 'pass', name: 'unparseable model output is left alone',
    source: { subject: 'Hello', body: 'Just checking in.' },
    draft: { draft_subject: '', draft_body: '' },
    route: 'review', ai_ok: false,
  },
  {
    id: 'H1', expect: 'hold', name: 'invented deadline',
    source: { subject: 'Application status', body: 'Hi, we are still reviewing your application and will get back to you soon.' },
    draft: { draft_subject: 'Your application', draft_body: 'Thanks for your patience. We will finish the review by December 24, 2026.' },
    route: 'draft', want: ['date "December 24, 2026"'],
  },
  {
    id: 'H2', expect: 'hold', name: 'invented monthly and yearly price',
    source: { subject: 'Plan details', body: 'Please confirm the monthly plan details for our team.' },
    draft: { draft_subject: 'Monthly plan', draft_body: 'The monthly plan is $49 per month, billed yearly at $588.' },
    route: 'draft', want: ['amount "$49"', 'amount "$588"'],
  },
  {
    id: 'H3', expect: 'hold', name: 'invented quantity and shipping days',
    source: { subject: 'Replacement sent', body: 'We shipped your replacement screen protector today.' },
    draft: { draft_subject: 'Your replacement', draft_body: 'Your package with 3 screen protectors will arrive in 2 days.' },
    route: 'draft', want: ['number "3"', 'number "2"'],
  },
  {
    id: 'H4', expect: 'hold', name: 'mixed: kept amount, invented date and number',
    source: { subject: 'Order on the way', body: 'Your order is on the way and should arrive next week. The invoice showed $84.50.' },
    draft: { draft_subject: 'Delivery date', draft_body: 'Your $84.50 order ships 12/24 and arrives in 5 days.' },
    route: 'draft', want: ['date "12/24"', 'number "5"'],
  },
  {
    id: 'H5', expect: 'hold', name: 'wrong year on a real date',
    source: { subject: 'Renewal', body: 'The renewal is due on Dec 24, 2025.' },
    draft: { draft_subject: 'Renewal date', draft_body: 'The renewal is due on December 24, 2026.' },
    route: 'draft', want: ['date "December 24, 2026"'],
  },
  {
    id: 'H6', expect: 'hold', name: 'currency swapped on a real amount',
    source: { subject: 'Setup fee', body: 'The setup fee is 50 dollars, one time.' },
    draft: { draft_subject: 'Setup fee', draft_body: 'The setup fee is €50, one time.' },
    route: 'draft', want: ['amount "€50"'],
  },
  {
    id: 'H7', expect: 'hold', name: 'weekday changed',
    source: { subject: 'Meeting', body: "Let's meet on Tuesday to go over the numbers." },
    draft: { draft_subject: 'Meeting', draft_body: "Let's meet on Wednesday to go over the numbers." },
    route: 'draft', want: ['date "Wednesday"'],
  },
  {
    id: 'H8', expect: 'hold', name: 'invented quote above the stated budget',
    source: { subject: 'Budget', body: 'Our budget for the project is $200.' },
    draft: { draft_subject: 'Quote', draft_body: 'The quote comes to $250, within your budget.' },
    route: 'draft', want: ['amount "$250"'],
  },
  {
    id: 'H9', expect: 'hold', name: 'hold also applies to a low-confidence review draft',
    source: { subject: 'Refund timing', body: 'I submitted the request last week.' },
    draft: { draft_subject: 'Refund timing', draft_body: 'The refund will land in 14 business days.' },
    route: 'review', want: ['number "14"'],
  },
];

let failures = 0;
const rows = [];
for (const c of cases) {
  const input = [{
    json: {
      ai_ok: c.ai_ok !== false,
      subject: c.source.subject,
      body: c.source.body,
      draft_subject: c.draft.draft_subject,
      draft_body: c.draft.draft_body,
      route: c.route,
      has_draft: c.draft.draft_body.trim().length > 0,
      reason: 'Synthetic bench case',
    },
  }];
  const out = runGuard({ all: () => input });
  const j = out[0].json;
  const factList = (j.diff_guard_new_facts || []).map((f) => `${f.type} "${f.text}"`).join(', ');
  const checks = [];
  checks.push(j.diff_guard_decision === c.expect);
  checks.push(j.pairedItem === undefined && out[0].pairedItem?.item === 0);
  if (c.expect === 'hold') {
    checks.push(j.route === 'guard_hold');
    checks.push(j.has_draft === false);
    checks.push(String(j.reason || '').startsWith('Diff guard hold:'));
    for (const w of c.want || []) checks.push(factList.includes(w));
  } else {
    checks.push(j.route === c.route);
    checks.push(Array.isArray(j.diff_guard_new_facts) && j.diff_guard_new_facts.length === 0);
  }
  const ok = checks.every(Boolean);
  if (!ok) failures++;
  rows.push({
    id: c.id, expect: c.expect, got: j.diff_guard_decision, route: j.route,
    facts: factList || '-', result: ok ? 'PASS' : 'FAIL', name: c.name,
  });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${c.id} [${c.expect}] ${c.name}`);
  console.log(`      decision=${j.diff_guard_decision} route=${j.route} has_draft=${j.has_draft} new_facts=${factList || '-'}`);
  if (j.diff_guard_reason) console.log(`      reason: ${j.diff_guard_reason}`);
}

console.log('\n=== Summary ===');
console.log(`cases: ${cases.length} · pass-expected: ${cases.filter((c) => c.expect === 'pass').length} · hold-expected: ${cases.filter((c) => c.expect === 'hold').length} · failures: ${failures}`);
console.log('\n| Case | Expect | Got | Route | New facts | Result | What |');
console.log('| --- | --- | --- | --- | --- | --- | --- |');
for (const r of rows) console.log(`| ${r.id} | ${r.expect} | ${r.got} | ${r.route} | ${r.facts} | ${r.result} | ${r.name} |`);
process.exit(failures ? 1 : 0);
