import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { sketchBytes } from './auth-cross-module-fixture.mjs';

const product = {
  type: 'HYDFIL', filterName: 'HYD-100-250-10', quantity: 15,
  specifications: {
    od1: '100', od2: '100', id1: '50', id2: '50', height: '240', overallHeight: '240',
    media: 'Glass Fiber', filtrationRating: '10-micron',
  },
};

export async function runInquiryMultipart({ request, login, adm, runtime, runId, password, pass, storageDir }) {
  assert.ok(storageDir);
  const username = `hyd_${runId}`;
  await request('/api/auth/register', { method: 'POST', status: 201, body: {
    companyName: `Hydraulic Fixture ${runId}`, username, password,
    email: `hyd-${runId}@registration-fixture.enterflow-qa.dev`, phone: '09175551211',
    representativeFirstName: 'Ana', representativeMiddleName: 'Santos', representativeLastName: 'Cruz',
    industry: 'Manufacturing', companyAddress: '100 Test Road, San Isidro, Quezon City, Metro Manila 0123',
    addressComponents: {
      addressLine1: '100 Test Road', province: 'Metro Manila', cityMunicipality: 'Quezon City',
      barangay: 'San Isidro', postalCode: '0123',
    },
  } });
  const [[application]] = await runtime.execute(
    'SELECT CAST(application_id AS CHAR) id FROM client_applications WHERE username=?', [username]);
  const {data:{data:approved}} = await request(`/api/client-applications/${application.id}/approve`,
    { method: 'POST', cookie: adm, body: {} });
  const cookie = (await login(username, 'client')).cookie;
  const {data:{data:profile}} = await request('/api/client/profile', { cookie });
  assert.equal(profile.id, approved.clientId);
  assert.equal(profile.contactPerson, 'Ana Santos Cruz');
  await runtime.execute('INSERT INTO filter_type(filter_type_name,template_group) VALUES (?,?)', ['Hydraulic Filter', 'cylindrical']);
  pass('registered, approved and authenticated the synthetic client');

  const submit = async (payload, { key = randomUUID(), bytes = sketchBytes, status = 201 } = {}) => {
    const body = new FormData();
    const sketchLines = payload.products.map((_, index) => index + 1);
    body.append('inquiry', JSON.stringify({ payload, sketchLines }));
    for (const line of sketchLines) body.append(`sketch:${line}`, new Blob([bytes], { type: 'image/png' }), `hydraulic-${line}.png`);
    const response = await request('/api/documents/client/inquiries',
      { method: 'POST', cookie, body, status, headers: { 'Idempotency-Key': key } });
    return response.data;
  };
  const rows = async () => (await runtime.execute(`SELECT CAST(inquiry_id AS CHAR) id, contact_person contact,
    payment_terms terms, required_by_date requestedDate, status, general_notes notes
    FROM inquiry WHERE client_id=? ORDER BY inquiry_id`, [approved.clientId]))[0];
  const documents = async () => (await runtime.execute(`SELECT CAST(it.inquiry_id AS CHAR) inquiryId,
    CAST(it.inquiry_item_id AS CHAR) itemId, CAST(d.document_id AS CHAR) fileId, it.line_no line,
    it.filter_name name, it.quantity, it.od1_mm od1, it.od2_mm od2, it.id1_mm id1, it.id2_mm id2,
    it.height_mm height, it.overall_height_mm overallHeight, it.filter_media media, it.filtration_rating rating,
    d.mime_type mime, d.sha256 hash, d.storage_bucket bucket, d.storage_status documentStatus
    FROM inquiry_item it JOIN inquiry i USING(inquiry_id) JOIN document d ON d.document_id=it.sketch_document_id
    WHERE i.client_id=? ORDER BY it.inquiry_id,it.line_no`, [approved.clientId]))[0];
  const counts = async () => {
    const [[result]] = await runtime.query(`SELECT (SELECT COUNT(*) FROM inquiry) inquiries,
      (SELECT COUNT(*) FROM inquiry_item) items, (SELECT COUNT(*) FROM document) documents,
      (SELECT COUNT(*) FROM audit_event WHERE action='inquiry.submitted') receipts`);
    const files = (await readdir(storageDir, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile());
    return { ...result, files: files.length };
  };

  const payload = { paymentTermCode: 'NET30', products: [product] };
  const key = randomUUID();
  const first = (await submit(payload, { key })).data;
  const [[record], [link]] = await Promise.all([rows(), documents()]);
  assert.deepEqual(record, { id: first.id, contact: 'Ana Santos Cruz', terms: 'NET30', requestedDate: null, status: 'inquiry', notes: null });
  assert.equal(link.inquiryId, first.id);
  assert.equal(link.line, 1);
  assert.equal(link.name, product.filterName);
  assert.equal(link.quantity, 15);
  assert.deepEqual([link.od1, link.od2, link.id1, link.id2, link.height, link.overallHeight].map(Number), [100, 100, 50, 50, 240, 240]);
  assert.equal(link.media, 'Glass Fiber');
  assert.equal(link.rating, '10-micron');
  assert.equal(link.mime, 'image/png');
  assert.equal(link.hash, createHash('sha256').update(sketchBytes).digest('hex'));
  assert.equal(link.bucket, 'local');
  assert.equal(link.documentStatus, 'available');
  const downloaded = await request(`/api/documents/client/orders/${first.id}/items/${link.itemId}/sketches/${link.fileId}`, { cookie, binary: true });
  assert.deepEqual(downloaded.data, sketchBytes);
  const afterFirst = await counts();
  assert.deepEqual((await submit({ ...payload, contactPerson: 'Injected Contact' }, { key })).data, first);
  assert.deepEqual(await counts(), afterFirst);
  const recovery = await request(`/api/documents/client/inquiry-submissions/${key}`, { cookie });
  assert.deepEqual(recovery.data.data, first);
  pass('reported hydraulic PNG submission persisted, downloaded byte-for-byte and replayed without duplicates');

  await runtime.execute('UPDATE client SET representative_middle_name=NULL, representative_first_name=?, contact_person=? WHERE client_id=?',
    ['Maria', 'Maria Cruz', approved.clientId]);
  const reorder = (await submit({
    ...payload, clientId: '999999', contactPerson: 'Injected Contact', generalNotes: `Reorder of ${first.reference}`,
    products: [product, { ...product, filterName: 'HYD-100-250-11' }],
  })).data;
  assert.equal(reorder.itemCount, 2);
  assert.deepEqual((await rows()).map(row => row.contact), ['Ana Santos Cruz', 'Maria Cruz']);
  assert.deepEqual((await documents()).filter(row => row.inquiryId === reorder.id).map(row => row.line), [1, 2]);
  pass('two-filter reorder used the current authorized client name and preserved historical contact');

  const beforeFailures = await counts();
  const invalid = await submit(payload, { bytes: Buffer.from('not a PNG'), status: 400 });
  assert.equal(invalid.code, 'INVALID_DOCUMENT');
  await runtime.execute('UPDATE client SET contact_person=NULL, representative_first_name=NULL, representative_last_name=NULL WHERE client_id=?', [approved.clientId]);
  const missingKey = randomUUID();
  const missing = await submit({ ...payload, contactPerson: 'Injected Contact' }, { status: 422, key: missingKey });
  assert.equal(missing.code, 'INQUIRY_CONTACT_REQUIRED');
  assert.match(missing.message, /Ask your administrator/);
  assert.deepEqual(await counts(), beforeFailures);
  const noReceipt = await request(`/api/documents/client/inquiry-submissions/${missingKey}`, { cookie });
  assert.equal(noReceipt.data.data, null);
  await runtime.execute('UPDATE client SET contact_person=? WHERE client_id=?', ['Legacy Unsplit Name', approved.clientId]);
  const legacy = (await submit(payload, { key: missingKey })).data;
  assert.equal((await rows()).find(row => row.id === legacy.id).contact, 'Legacy Unsplit Name');
  pass('invalid PNG and missing contact left no rows or objects, and retry used the preserved legacy name');
}
