#!/usr/bin/env node
// Unit tests for the five Code nodes in n8n template 01 (zero dependencies).
//
//   node tests/code-nodes.test.mjs
//
// Covers Normalize Email, Keyword Guard, Validate AI Output, Reload Triage Fields
// and a Validate -> Post-Model Diff Guard -> Reload pipeline check (the diff guard
// benchmark lives in tests/post-model-diff-guard.bench.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const wf = JSON.parse(fs.readFileSync(path.join(here, '..', 'workflows', 'n8n-template-01-gmail-ai-triage-safe-draft.json'), 'utf8'));
const byName = Object.fromEntries(wf.nodes.map((n) => [n.name, n]));
const codeOf = (name) => byName[name].parameters.jsCode;

let failures = 0;
function check(cond, msg) {
  if (!cond) {
    failures++;
    console.log('  FAIL', msg);
  } else console.log('  ok  ', msg);
}

// --- Normalize Email -------------------------------------------------------
console.log('\n[1] Normalize Email');
{
  const run = new Function('$input', codeOf('Normalize Email'));
  const items = [
    {
      json: {
        id: 'msg-1',
        threadId: 'thr-1',
        labelIds: ['INBOX', 'UNREAD'],
        headers: { from: 'Ana Ruiz <ana@test.invalid>', subject: 'Re: Order status' },
        text: 'Hi, is my order shipped?\n\n-- \nAna Ruiz\nACME\n\nOn Mon, Dec 21, 2026 at 10:00 AM Desk wrote:\n> quoted line\n',
        max_body_chars: 6000,
      },
    },
    { json: { id: '', threadId: 'thr-2', subject: 'No id', html: '<p>Hello <b>there</b></p><br><p>second line</p>', labelIds: ['INBOX'] } },
    {
      json: {
        id: 'msg-3',
        threadId: 'thr-3',
        labelIds: ['INBOX'],
        subject: 'Clamp fit',
        from: { value: [{ address: 'mina@brightlampstudio.com', name: 'Mina Park' }], text: 'Mina Park <mina@brightlampstudio.com>' },
        headers: { from: 'From: Mina Park <mina@brightlampstudio.com>' },
        text: 'Does the clamp fit a 1.3 inch desk?',
      },
    },
    { json: { id: 'msg-4', threadId: 'thr-4', labelIds: ['INBOX'], from: { address: 'tom@acme-shop.example', name: 'Tom Reed' }, text: 'hello there' } },
    { json: { id: 'msg-5', threadId: 'thr-5', labelIds: ['INBOX'], headers: { from: 'From: Lee Hana <lee@nookworks.example>' }, text: 'shipping question' } },
  ];
  const out = run({ all: () => items });
  check(out.length === 5, 'returns one item per input');
  check(out[0].json.sender_email === 'ana@test.invalid' && out[0].json.from_name === 'Ana Ruiz', 'parses Name <email> from headers');
  check(out[2].json.sender_email === 'mina@brightlampstudio.com' && out[2].json.from_name === 'Mina Park' && out[2].json.from_display === 'Mina Park <mina@brightlampstudio.com>', 'parses mailparser AddressObject from (Gmail trigger simple:false)');
  check(out[3].json.sender_email === 'tom@acme-shop.example' && out[3].json.from_name === 'Tom Reed', 'parses plain { name, address } object');
  check(out[4].json.sender_email === 'lee@nookworks.example' && out[4].json.from_name === 'Lee Hana', 'parses headers.from with From: prefix');
  check(out[0].json.subject === 'Re: Order status' && out[0].json.reply_subject === 'Re: Order status', 'normalizes reply subject without double Re:');
  check(out[0].json.body === 'Hi, is my order shipped?', 'strips signature and quoted reply');
  check(out[0].json.dedupe_key === 'msg-1', 'dedupe key from message id');
  check(out[1].json.dedupe_key === 'thr-2:No id', 'dedupe key fallback from thread + subject');
  check(out[1].json.body === 'Hello there\n\nsecond line', 'strips HTML when no plain text');
  check(out.every((o, i) => o.pairedItem && o.pairedItem.item === i), 'sets pairedItem by index');
  check(typeof out[0].json.processed_at === 'string' && out[0].json.processed_at.includes('T'), 'sets processed_at ISO timestamp');
}

// --- Keyword Guard ---------------------------------------------------------
console.log('\n[2] Keyword Guard');
{
  const run = new Function('$input', codeOf('Keyword Guard'));
  const base = { from_display: 'Ana <ana@test.invalid>', subject: 'Hello', body: 'Can you tell me when my order ships?', labels: ['INBOX'] };
  const cases = [
    ['passes ordinary support mail', { ...base }, 'pass'],
    ['holds refund request', { ...base, body: 'I want a refund for my last order.' }, 'hold'],
    ['holds no-reply sender', { ...base, sender_email: 'no-reply@test.invalid' }, 'hold'],
    ['holds auto-submitted header', { ...base, headers: { 'auto-submitted': 'auto-replied' } }, 'hold'],
    ['ignores auto-submitted: no', { ...base, headers: { 'auto-submitted': 'no' } }, 'pass'],
    ['holds DRAFT label (loop guard)', { ...base, labels: ['DRAFT'] }, 'hold'],
    ['holds SENT label (loop guard)', { ...base, labels: ['SENT'] }, 'hold'],
    ['holds empty body', { ...base, body: '   ' }, 'hold'],
  ];
  const out = run({ all: () => cases.map(([, json]) => ({ json })) });
  cases.forEach(([label, , expected], i) => check(out[i].json.guard_decision === expected, label + ' -> ' + out[i].json.guard_decision + ' (' + out[i].json.guard_reason + ')'));
  check(out.every((o, i) => o.pairedItem && o.pairedItem.item === i), 'sets pairedItem by index');
}

// --- Validate AI Output ----------------------------------------------------
console.log('\n[3] Validate AI Output');
{
  const run = new Function('$input', '$', codeOf('Validate AI Output'));
  const emails = [{ from_display: 'Ana <ana@test.invalid>', sender_email: 'ana@test.invalid', subject: 'Order status', body: 'It ships today.', reply_subject: 'Re: Order status', thread_id: 'thr-1', message_id: 'msg-1', processed_at: '2026-12-22T00:00:00.000Z' }];
  const $ = (name) => {
    if (name.startsWith('Config')) return { first: () => ({ json: { confidence_floor: 0.7 } }) };
    return { itemMatching: () => ({ json: emails[0] }), all: () => emails.map((e) => ({ json: e })) };
  };
  const make = (output) => [{ json: output === undefined ? { text: 'not json' } : { output }, pairedItem: { item: 0 } }];
  const run1 = (output) => run({ all: () => make(output) }, $)[0].json;

  const good = run1({ category: 'support', confidence: 0.91, risk: 'low', needs_reply: true, reason: 'Asks for status', draft_subject: 'Order status', draft_body: 'Hi Ana, it ships today.' });
  check(good.route === 'draft' && good.has_draft === true && good.final_subject === 'Re: Order status', 'valid output routes to draft');

  const strFalse = run1({ category: 'support', confidence: 0.9, risk: 'low', needs_reply: 'false', reason: 'x', draft_body: 'You are welcome.' });
  check(strFalse.needs_reply === false && strFalse.route === 'no_reply', 'string "false" is not treated as true (routes to no_reply)');

  const boolConf = run1({ category: 'support', confidence: true, risk: 'low', needs_reply: true, reason: 'x', draft_body: 'Hi' });
  check(boolConf.confidence === 0 && boolConf.route === 'review', 'boolean confidence is rejected (0)');

  const strConf = run1({ category: 'support', confidence: ' 0.9 ', risk: 'low', needs_reply: true, reason: 'x', draft_body: 'Hi' });
  check(strConf.confidence === 0.9 && strConf.route === 'draft', 'numeric string confidence is coerced');

  const highRisk = run1({ category: 'support', confidence: 0.95, risk: 'high', needs_reply: true, reason: 'x', draft_body: 'Hi' });
  check(highRisk.route === 'review', 'high risk routes to review');

  const upperRisk = run1({ category: 'support', confidence: 0.95, risk: 'LOW', needs_reply: true, reason: 'x', draft_body: 'Hi' });
  check(upperRisk.risk === 'low' && upperRisk.route === 'draft', 'uppercase LOW normalized to low');

  const unknownRisk = run1({ category: 'support', confidence: 0.95, risk: 'medium', needs_reply: true, reason: 'x', draft_body: 'Hi' });
  check(unknownRisk.risk === 'high' && unknownRisk.route === 'review', 'unknown risk defaults to high');

  const clamp = run1({ category: 'support', confidence: 1.4, risk: 'low', needs_reply: true, reason: 'x', draft_body: 'Hi' });
  check(clamp.confidence === 1, 'confidence clamped to 0..1');

  const whitespace = run1({ category: 'support', confidence: 0.9, risk: 'low', needs_reply: true, reason: 'x', draft_body: '   ' });
  check(whitespace.has_draft === false && whitespace.route === 'review', 'whitespace draft body is not a draft');

  const noReply = run1({ category: 'newsletter', confidence: 0.95, risk: 'low', needs_reply: false, reason: 'x', draft_body: '' });
  check(noReply.route === 'no_reply', 'no reply routes to no_reply');

  const broken = run1(undefined);
  check(broken.ai_ok === false && broken.confidence === 0 && broken.route === 'review', 'unparseable output falls back to review');

  const boolTrue = run1({ category: 'support', confidence: 0.9, risk: 'low', needs_reply: 'true', reason: 'x', draft_body: 'Hi' });
  check(boolTrue.needs_reply === true && boolTrue.route === 'draft', 'string "true" is accepted');
}

// --- Pipeline: Validate -> Post-Model Diff Guard -> Reload ------------------
console.log('\n[4] Validate -> Post-Model Diff Guard -> Reload Triage Fields');
{
  const validate = new Function('$input', '$', codeOf('Validate AI Output'));
  const guard = new Function('$input', codeOf('Post-Model Diff Guard'));
  const reload = new Function('$input', '$', codeOf('Reload Triage Fields'));
  const email = {
    from_display: 'Ana <ana@test.invalid>', sender_email: 'ana@test.invalid', subject: 'Order status',
    body: 'It ships today and should arrive by Friday.', reply_subject: 'Re: Order status',
    thread_id: 'thr-1', message_id: 'msg-1', processed_at: '2026-12-22T00:00:00.000Z',
  };
  const $ = (name) => {
    if (name.startsWith('Config')) return { first: () => ({ json: { confidence_floor: 0.7 } }) };
    if (name === 'Validate AI Output') return validate.$out || { all: () => [] };
    return { itemMatching: () => ({ json: email }), all: () => [{ json: email }] };
  };
  const aiOut = (draftBody) => [{ json: { output: { category: 'support', confidence: 0.92, risk: 'low', needs_reply: true, reason: 'Status question', draft_subject: 'Order status', draft_body: draftBody } }, pairedItem: { item: 0 } }];

  // Clean draft: no new facts, route stays draft.
  const cleanValidated = validate({ all: () => aiOut('Hi Ana, it ships today and should arrive by Friday.') }, $);
  const cleanGuarded = guard({ all: () => cleanValidated });
  check(cleanGuarded[0].json.route === 'draft' && cleanGuarded[0].json.diff_guard_decision === 'pass' && cleanGuarded[0].json.has_draft === true, 'clean draft keeps route=draft');

  // Invented deadline: held, no draft, reason recorded for the audit log.
  const badValidated = validate({ all: () => aiOut('Hi Ana, it ships today and should arrive by Monday, December 28.') }, $);
  const badGuarded = guard({ all: () => badValidated });
  const g = badGuarded[0].json;
  check(g.route === 'guard_hold' && g.diff_guard_decision === 'hold' && g.has_draft === false, 'invented deadline sets route=guard_hold and has_draft=false');
  check(/Diff guard hold:/.test(g.reason) && /December 28/.test(g.reason), 'reason carries the diff guard detail for the Triage_Log row');

  // Reload Triage Fields restores the guarded object (not the pre-guard one), so the Switch sees route=guard_hold.
  const $reload = (name) => ({ all: () => (name === 'Post-Model Diff Guard' ? badGuarded : badValidated) });
  const reloaded = reload({ all: () => [{ json: { message_id: 'msg-1' } }] }, $reload);
  check(reloaded[0].json.route === 'guard_hold' && reloaded[0].json.has_draft === false, 'Reload Triage Fields reads Post-Model Diff Guard, so the gate receives guard_hold');
}

// --- all Code nodes parse --------------------------------------------------
console.log('\n[5] Syntax');
for (const n of wf.nodes.filter((x) => x.type === 'n8n-nodes-base.code')) {
  try {
    new Function('$input', '$', n.parameters.jsCode);
    check(true, n.name + ' parses');
  } catch (e) {
    check(false, n.name + ' parse error: ' + e.message);
  }
}

console.log('\n' + (failures ? `FAILED: ${failures}` : 'ALL PASS'));
process.exit(failures ? 1 : 0);
