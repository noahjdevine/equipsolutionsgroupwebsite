import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { createFreshsalesSync, FreshsalesSyncError, type WebsiteInquiry } from '../../src/lib/yardley/freshsales';

const workspace = 'https://example.myfreshworks.com/crm/sales';
const inquiry = (): WebsiteInquiry => ({
  reference: randomUUID(), source: 'mixer-guide', name: 'Test Customer', company: 'Example Company',
  email: '', phone: '(515) 555-0100', subject: 'StarMix guide', brief: 'Reviewed brief',
});

test('an email-free inquiry creates a deal linked to the company and contact', async () => {
  const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
  const responses = [{ sales_account: { id: 2 } }, { contact: { id: 3 } }, { deal: { id: 4 } }];
  const mockFetch: typeof fetch = async (request, init) => {
    const url = new URL(String(request));
    assert.equal(url.origin, 'https://example.myfreshworks.com');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Token token=test-key');
    assert.equal(init?.redirect, 'error');
    const body = JSON.parse(String(init?.body));
    requests.push({ path: url.pathname, body });
    return Response.json(responses[requests.length - 1]);
  };
  const lead = inquiry();
  await createFreshsalesSync('test-key', workspace, 7, mockFetch)(lead);
  assert.deepEqual(requests.map((request) => request.path), [
    '/crm/sales/api/sales_accounts/upsert', '/crm/sales/api/contacts/upsert', '/crm/sales/api/deals',
  ]);
  const externalId = `esg-web-phone-${createHash('sha256').update('+15155550100').digest('hex')}`;
  assert.deepEqual(requests[1].body, {
    unique_identifier: { external_id: externalId },
    contact: { first_name: 'Test', last_name: 'Customer', mobile_number: '+15155550100', external_id: externalId },
  });
  assert.deepEqual(requests[2].body, {
    deal: {
      name: 'StarMix guide', contacts_added_list: [3], sales_account_id: 2, amount: 0, owner_id: 7,
      custom_field: {
        cf_esg_inquiry_reference: lead.reference,
        cf_esg_inquiry_source: 'mixer-guide',
        cf_esg_inquiry_brief: 'Reviewed brief',
      },
    },
  });
});

test('retrying a known reference does not send deal stage, owner or amount values', async () => {
  const lead = { ...inquiry(), company: '', email: 'TEST@example.com' };
  const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
  const mockFetch: typeof fetch = async (request, init) => {
    const path = new URL(String(request)).pathname;
    requests.push({ path, body: JSON.parse(String(init?.body)) });
    if (path.endsWith('/contacts/upsert')) return Response.json({ contact: { id: 3 } });
    if (path.endsWith('/deals')) return Response.json({}, { status: 422 });
    return Response.json({ deal: { id: 4 } });
  };
  await createFreshsalesSync('test-key', workspace, 7, mockFetch)(lead);
  assert.deepEqual(requests[0].body.unique_identifier, { emails: 'test@example.com' });
  assert.equal(requests[2].path, '/crm/sales/api/deals/upsert');
  assert.deepEqual(requests[2].body.unique_identifier, { cf_esg_inquiry_reference: lead.reference });
  const deal = requests[2].body.deal as Record<string, unknown>;
  for (const field of ['deal_stage_id', 'amount', 'owner_id']) assert.equal(field in deal, false);
});

test('a Freshsales error exposes the operation and status without customer data', async () => {
  const mockFetch: typeof fetch = async () => Response.json({ data: 'private' }, { status: 403 });
  await assert.rejects(createFreshsalesSync('test-key', workspace, undefined, mockFetch)(inquiry()), (error: unknown) =>
    error instanceof FreshsalesSyncError && error.operation === 'sales_accounts/upsert'
      && error.status === 403 && error.message === 'Freshsales sync failed');
});

test('the CRM key is not sent to an invalid workspace host', async () => {
  const mockFetch: typeof fetch = async () => { throw new Error('unexpected request'); };
  await assert.rejects(createFreshsalesSync('test-key', 'https://myfreshworks.com.example.net', undefined, mockFetch)(inquiry()), (error: unknown) =>
    error instanceof FreshsalesSyncError && error.operation === 'workspace-configuration');
});
