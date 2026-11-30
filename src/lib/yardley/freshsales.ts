import { createHash } from 'node:crypto';
import { z } from 'zod';

const TIMEOUT_MS = 4_500;
const record = z.object({ id: z.number().int().positive() });
const accountResult = z.object({ sales_account: record });
const contactResult = z.object({ contact: record });
const dealResult = z.object({ deal: record });

export interface WebsiteInquiry {
  reference: string;
  source: 'quote-form' | 'mixer-guide';
  name: string;
  company: string;
  email: string;
  phone: string;
  subject: string;
  brief: string;
}

export class FreshsalesSyncError extends Error {
  constructor(readonly operation: string, readonly status?: number) {
    super('Freshsales sync failed');
  }
}

export function createFreshsalesSync(key: string, workspace: string, ownerId?: number, fetcher = fetch) {
  return async (inquiry: WebsiteInquiry): Promise<void> => {
    const host = /^https:\/\/([a-z0-9-]+\.myfreshworks\.com)(?:\/crm\/sales)?\/?$/i.exec(workspace.trim())?.[1];
    if (!host) throw new FreshsalesSyncError('workspace-configuration');
    const apiRoot = `https://${host}/crm/sales/api/`;
    const signal = AbortSignal.timeout(TIMEOUT_MS);

    async function post<T>(path: string, payload: object, result: z.ZodType<T>): Promise<T> {
      try {
        const response = await fetcher(new URL(path, apiRoot), {
          method: 'POST',
          redirect: 'error',
          headers: { Authorization: `Token token=${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal,
        });
        if (!response.ok) throw new FreshsalesSyncError(path, response.status);
        return result.parse(await response.json());
      } catch (error) {
        if (error instanceof FreshsalesSyncError) throw error;
        throw new FreshsalesSyncError(path);
      }
    }

    const company = inquiry.company.trim();
    const account = company ? await post('sales_accounts/upsert', {
      unique_identifier: { name: company },
      sales_account: { name: company },
    }, accountResult) : undefined;

    const [firstName, ...remainingNames] = inquiry.name.trim().split(/\s+/);
    const lastName = remainingNames.join(' ');
    const email = inquiry.email.trim().toLowerCase();
    const digits = inquiry.phone.replace(/\D/g, '');
    const mobile = digits.length === 10 ? `+1${digits}`
      : digits && (inquiry.phone.startsWith('+') || (digits.length === 11 && digits.startsWith('1'))) ? `+${digits}`
      : digits;
    // Mobile can be non-unique in Freshsales. Use its unique external ID for
    // email-free website contacts without changing the workspace's Mobile rules.
    if (!email && !mobile) throw new FreshsalesSyncError('contact-identity');
    const externalId = email ? undefined
      : `esg-web-phone-${createHash('sha256').update(mobile).digest('hex')}`;
    const contact = await post('contacts/upsert', {
      unique_identifier: externalId ? { external_id: externalId } : { emails: email },
      contact: {
        first_name: firstName,
        ...(lastName ? { last_name: lastName } : {}),
        ...(email ? { email } : {}),
        ...(mobile ? { mobile_number: mobile } : {}),
        ...(externalId ? { external_id: externalId } : {}),
      },
    }, contactResult);

    const deal = {
      name: inquiry.subject.slice(0, 180),
      contacts_added_list: [contact.contact.id],
      ...(account ? { sales_account_id: account.sales_account.id } : {}),
      custom_field: {
        cf_esg_inquiry_reference: inquiry.reference,
        cf_esg_inquiry_source: inquiry.source,
        cf_esg_inquiry_brief: inquiry.brief,
      },
    };
    try {
      // Freshsales requires a value on creation. The inquiry has no quoted price yet.
      await post('deals', { deal: { ...deal, amount: 0, ...(ownerId ? { owner_id: ownerId } : {}) } }, dealResult);
    } catch (error) {
      if (!(error instanceof FreshsalesSyncError) || ![400, 409, 422].includes(error.status ?? 0)) throw error;
      // A repeat create can fail uniqueness validation. Update by the unique reference
      // without setting stage, amount or owner on an existing deal.
      await post('deals/upsert', {
        unique_identifier: { cf_esg_inquiry_reference: inquiry.reference },
        deal,
      }, dealResult);
    }
  };
}
