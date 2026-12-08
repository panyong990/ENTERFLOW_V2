import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { parse } from '@babel/parser';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatWorkflowTimestamp } from '../../workflowTimestamps.mjs';

const source = readFileSync(new URL('../ClientPortal.tsx', import.meta.url), 'utf8');
const program = parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'] }).program;
const card = program.body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'ClientOrderCard');
const slice = node => source.slice(node.start, node.end);
const historyVars = card.body.body.filter(node => node.type === 'VariableDeclaration' &&
  ['revisionHistory', 'quotationHistoryCount'].includes(node.declarations[0].id.name));
function findHistory(node, condition) {
  if (!node || typeof node !== 'object') return undefined;
  if (node.type === 'LogicalExpression' && node.right.type === 'JSXElement' &&
    node.right.openingElement.name.name === 'details' && slice(node.left).includes(condition)) return node;
  return Object.values(node).flatMap(value => Array.isArray(value) ? value : [value]).map(value => findHistory(value, condition)).find(Boolean);
}
const history = findHistory(card.body, 'quotationHistoryCount > 0');
const cancellations = findHistory(card.body, 'resolvedCancellations.length > 0');
const cancellationVar = card.body.body.find(node => node.type === 'VariableDeclaration' && node.declarations[0].id.name === 'resolvedCancellations');
assert(history);
assert(cancellations && cancellationVar);
const fixture = new Module('client-quotation-history.fixture.cjs');
const require = createRequire(import.meta.url);
fixture.require = name => name === 'timestamps' ? { formatWorkflowTimestamp } : require(name);
fixture._compile(transformSync(`
  import { ChevronDown } from 'lucide-react';
  import { formatWorkflowTimestamp } from 'timestamps';
  const poReviewStatus = inquiry => inquiry.poStatus;
  export function History({ inquiry, setShowQuotationDoc, setHistoricalQuotationDoc }) {
    ${historyVars.map(slice).join('\n')}
    return ${slice(history)};
  }
  export function CancellationHistory({ inquiry }) {
    ${slice(cancellationVar)}
    return ${slice(cancellations)};
  }
`, { loader: 'tsx', format: 'cjs', jsx: 'automatic' }).code, fixture.id);
const { History, CancellationHistory } = fixture.exports;

test('resolved cancellation history is closed by default and leaves pending requests out of the disclosure', () => {
  const inquiry = { cancellationHistory: [
    { resolution: 'pending', reason: 'Pending request stays in the status panel' },
    { resolution: 'approved', reason: 'Approved reason', requestedAt: 'Nov 27', resolvedAt: 'Nov 28' },
    { resolution: 'declined', reason: 'Declined reason', requestedAt: 'Nov 25', resolvedAt: 'Nov 26' }
  ] };
  const markup = renderToStaticMarkup(React.createElement(CancellationHistory, { inquiry }));
  assert.match(markup, /^<details[^>]*><summary[^>]*>.*Cancellation Request History.*2 requests.*group-open:rotate-180/);
  assert.doesNotMatch(markup, /^<details[^>]*\bopen(?:=|\s|>)|Pending request/);
  assert.match(markup, /data-client-history-entry="cancellation"(?:(?!data-client-history-entry="cancellation")[\s\S])*?Cancellation approved(?:(?!data-client-history-entry="cancellation")[\s\S])*?Requested Nov 27(?:(?!data-client-history-entry="cancellation")[\s\S])*?Resolved Nov 28(?:(?!data-client-history-entry="cancellation")[\s\S])*?Reason:(?:(?!data-client-history-entry="cancellation")[\s\S])*?Approved reason/);
  assert.match(markup, /data-client-history-entry="cancellation"(?:(?!data-client-history-entry="cancellation")[\s\S])*?Cancellation declined(?:(?!data-client-history-entry="cancellation")[\s\S])*?Requested Nov 25(?:(?!data-client-history-entry="cancellation")[\s\S])*?Resolved Nov 26(?:(?!data-client-history-entry="cancellation")[\s\S])*?Reason:(?:(?!data-client-history-entry="cancellation")[\s\S])*?Declined reason/);
});

const document = { quotationNo: 'QT-official', revisionDisplayReference: 'QT-001-R04', revisionNumber: 4 };
const first = { poStatus: 'Rejected', revisionRequests: [
  { id: '11', status: 'pending', quotationNo: 'QT-001-R05', note: 'Revise material specification', requestedAt: '2026-11-28T01:00:00Z' },
  { id: '12', status: 'processed', quotationNo: 'QT-001-R04', note: 'Earlier request reason', requestedAt: '2026-11-27T01:00:00Z' }
], quotationHistory: [document] };
const second = { revisionNote: 'Only this order has this note' };

test('each order renders a separate native keyboard disclosure, closed by default, with its own history count', () => {
  const markup = renderToStaticMarkup(React.createElement('main', null,
    React.createElement(History, { inquiry: first }), React.createElement(History, { inquiry: second })));
  const disclosures = [...markup.matchAll(/<details([^>]*)>\s*<summary([^>]*)>(.*?)<\/summary>(.*?)<\/details>/gs)];
  assert.equal(disclosures.length, 2);
  for (const [, attrs, summaryAttrs, summary] of disclosures) {
    assert.doesNotMatch(attrs, /\b(?:open|name)=/);
    assert.match(attrs, /transparent/);
    assert.match(summaryAttrs, /focus-visible:outline/);
    assert.match(summary, /Quotation Revision History/);
    assert.match(summary, /group-open:rotate-180/);
  }
  assert.match(disclosures[0][3], /3 entries/);
  assert.match(disclosures[1][3], /1 entry/);
  assert.match(disclosures[1][4], /Only this order has this note/);
  assert.doesNotMatch(disclosures[0][4], /Only this order has this note/);
});

test('history retains reasons, statuses, formatted timestamps and the exact document preview', () => {
  const actions = [];
  const tree = History({ inquiry: first, setShowQuotationDoc: value => actions.push(value), setHistoricalQuotationDoc: value => actions.push(value) });
  const markup = renderToStaticMarkup(tree);
  for (const request of first.revisionRequests) {
    assert(markup.includes(request.note));
    assert(markup.includes(request.quotationNo));
    assert(markup.includes(formatWorkflowTimestamp(request.requestedAt)));
  }
  assert.match(markup, /Awaiting Sales review/);
  assert.match(markup, /Processed/);
  assert.match(markup, /Previous Quotation Documents/);
  assert.match(markup, /View QT-001-R04 · Revision 4/);
  const walk = item => !React.isValidElement(item) ? [] :
    [item, ...React.Children.toArray(item.props.children).flatMap(walk)];
  walk(tree).find(item => item.type === 'button').props.onClick();
  assert.deepEqual(actions, [false, document]);
  assert.equal(History({ inquiry: { ...first, poStatus: 'Approved' } }), false);
});
