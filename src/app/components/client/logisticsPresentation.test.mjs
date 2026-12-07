import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from '@babel/parser';
import { copyTrackingLink, inspectTrackingLink, trackingAvailability } from './trackingLink.mjs';
import { formatWorkflowDate } from '../../workflowTimestamps.mjs';

const portal = await readFile(new URL('../ClientPortal.tsx', import.meta.url), 'utf8');

test('Client Portal JSX and TypeScript syntax parses after the focused UI change', () => {
  const ast = parse(portal, { sourceType: 'module', plugins: ['jsx', 'typescript'] });
  assert.ok(ast.program.body.length > 0);
});

test('tracking URL inspection accepts operational web URLs and rejects missing, placeholder, and unsafe values', () => {
  assert.deepEqual(inspectTrackingLink('https://carrier.com/track/123'), {
    storedValue: 'https://carrier.com/track/123', href: 'https://carrier.com/track/123', state: 'available',
  });
  for (const value of ['', undefined, null]) assert.equal(inspectTrackingLink(value).state, 'missing');
  for (const value of ['https://example.com/track', 'https://docs.example.org/path', 'https://carrier.test/track', 'https://carrier.example/track']) {
    assert.equal(inspectTrackingLink(value).state, 'placeholder');
    assert.equal(inspectTrackingLink(value).href, undefined);
  }
  for (const value of ['javascript:alert(1)', 'data:text/html,unsafe', 'https://user:secret@carrier.example/track', 'not a URL']) {
    assert.equal(inspectTrackingLink(value).state, 'unsafe');
    assert.equal(inspectTrackingLink(value).href, undefined);
  }
  assert.equal(inspectTrackingLink(' https://carrier.com/track ').state, 'unsafe');
});

test('courier tracking availability is visible without a URL and irrelevant for other methods', () => {
  for (const method of ['Lalamove', 'AP Cargo', 'Fast Cargo']) {
    const available = trackingAvailability(method, 'https://carrier.com/track/123');
    assert.equal(available.applicable, true);
    assert.equal(available.message, 'Tracking link available');
    assert.equal(available.showButton, true);
    assert.equal(trackingAvailability(method, null).message, 'Tracking link not yet available');
    assert.equal(trackingAvailability(method, null).showButton, false);
    assert.match(trackingAvailability(method, 'https://example.com/track').message, /placeholder/);
    assert.match(trackingAvailability(method, 'javascript:alert(1)').message, /invalid/);
  }
  for (const method of ['Company Vehicle', 'Client Pick-up', undefined]) {
    const info = trackingAvailability(method, 'https://carrier.com/track/123');
    assert.equal(info.applicable, false);
    assert.equal(info.message, null);
    assert.equal(info.showButton, false);
  }
});

test('Copy Link copies only the saved operational URL and reports clipboard failure', async () => {
  const info = inspectTrackingLink('https://carrier.com/track/123');
  const copied = [];
  assert.equal(await copyTrackingLink(info, { writeText: async value => copied.push(value) }), true);
  assert.deepEqual(copied, ['https://carrier.com/track/123']);
  assert.equal(await copyTrackingLink(info, { writeText: async () => { throw new Error('denied'); } }), false);
  assert.equal(await copyTrackingLink(inspectTrackingLink('https://example.com/track'), { writeText: async () => assert.fail('must not copy placeholder') }), false);
  assert.equal(await copyTrackingLink(info, undefined), false);
});

test('signed DR keeps authenticated view and download actions with compact attachment and pending states', () => {
  assert.match(portal, /Signed Delivery Receipt/);
  assert.match(portal, /Delivery confirmed \{realMode \? formatWorkflowDate\(r\.deliveryDate\) : formatWorkflowTimestamp\(r\.deliveryDate\)\}/);
  assert.match(portal, /"bg-emerald-50 text-emerald-800"/);
  assert.match(portal, /: "Received"/);
  assert.match(portal, /r\.signedDRFileName/);
  assert.match(portal, /FileText size=\{19\}.*ImageIcon size=\{19\}.*FileIcon size=\{19\}/s);
  assert.match(portal, /void openStoredReceipt\(r, true\)/);
  assert.match(portal, /void openStoredReceipt\(r, true, true\)/);
  assert.match(portal, /Signed DR uploaded.*pending submission/);
  assert.match(portal, /The signed receipt file is missing from storage/);
  assert.match(portal, /toast\.error\([\s\S]*Unable to open receipt/);
});

test('tracking link uses an accessible local modal and never navigates to the stored URL directly', () => {
  assert.match(portal, /VIEW TRACKING LINK/);
  assert.match(portal, /<h2 id="client-delivery-tracking-title"[^>]*>Delivery Tracking/);
  assert.match(portal, /aria-modal="true" aria-labelledby="client-delivery-tracking-title"/);
  assert.match(portal, /event\.key === "Escape"/);
  assert.match(portal, /event\.key === "Tab"/);
  assert.match(portal, /returnFocus\.current\?\.focus\(\)/);
  assert.match(portal, /aria-label="Stored tracking URL"|htmlFor="client-delivery-tracking-url"/);
  assert.match(portal, /readOnly value=\{info\.storedValue\}/);
  assert.match(portal, /copyTrackingLink\(info, navigator\.clipboard\)/);
  assert.match(portal, /Copy Link/);
  assert.match(portal, /A tracking link is not available for this delivery\./);
  assert.match(portal, /Tracking link copied\./);
  assert.match(portal, /Could not copy the tracking link/);
  const cardStart = portal.indexOf('(tracking.applicable || (r.status !== "PENDING DELIVERY" && r.trackingNumber))');
  const cardButton = portal.indexOf('VIEW TRACKING LINK', cardStart);
  const expandedCardTracking = portal.slice(cardStart, cardButton + 100);
  assert.match(expandedCardTracking, /onClick=\{event => \{ trackingReturnFocus\.current = event\.currentTarget; setTrackingRow\(r\); \}\}/);
  assert.doesNotMatch(expandedCardTracking, /<a\s+href=/);
  assert.equal((portal.match(/VIEW TRACKING LINK/g) ?? []).length, 2);
  assert.doesNotMatch(portal, /TRACK DELIVERY/);
  assert.match(portal, /trackingAvailability\(r\.method, r\.trackingLink\)/);
  const modal = portal.slice(portal.indexOf('function TrackingLinkModal'), portal.indexOf('function ClientDeliveryReceiptModal'));
  assert.doesNotMatch(modal, /<a\s+href=\{info\.(?:href|storedValue)\}/);
});

test('delivery header groups method, status, and chevron at the right across card states', () => {
  const headerStart = portal.indexOf('{/* Row Header */}');
  const headerEnd = portal.indexOf('{/* Expanded Detail */}', headerStart);
  const header = portal.slice(headerStart, headerEnd);
  assert.match(header, /flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between/);
  assert.match(header, /flex flex-wrap items-center gap-2 sm:justify-end/);
  assert.ok(header.indexOf('{r.method ?? "Method not specified"}') < header.indexOf('{r.sourceStatus ?? r.status}'));
  assert.ok(header.indexOf('{r.sourceStatus ?? r.status}') < header.indexOf('{isExpanded ? <ChevronUp'));
  assert.match(header, /aria-expanded=\{isExpanded\}/);
});

test('payment due uses the same calendar-date formatter and existing payment-cycle states remain present', () => {
  assert.equal(formatWorkflowDate('2027-01-03'), 'Jan 3, 2027');
  assert.match(portal, /InfoPair label="Payment Due" value=\{r\.paymentDueDate \? formatWorkflowDate\(r\.paymentDueDate\)/);
  for (const state of ['Payment cycle not active', 'PAYMENT CYCLE ACTIVE', 'PAYMENT OVERDUE', 'FULLY PAID']) assert.ok(portal.includes(state), state);
  assert.match(portal, /hasSignedDR \|\| \(realMode && !r\.paymentCycleStartedAt\)/);
});
