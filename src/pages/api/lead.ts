import type { APIRoute } from 'astro';
import { createLeadRoute } from '../../lib/yardley/lead-route';
import { createFreshsalesSync } from '../../lib/yardley/freshsales';

export const prerender = false;
// Read private settings explicitly in Astro; runtime values allow hosted rotation.
export const POST: APIRoute = (context) => {
  const crmKey = process.env.FRESHSALES_API_KEY ?? import.meta.env.FRESHSALES_API_KEY;
  const crmWorkspace = process.env.FRESHSALES_WORKSPACE_URL ?? import.meta.env.FRESHSALES_WORKSPACE_URL ?? '';
  const ownerId = Number(process.env.FRESHSALES_OWNER_ID ?? import.meta.env.FRESHSALES_OWNER_ID);
  const sync = crmKey ? createFreshsalesSync(crmKey, crmWorkspace, Number.isSafeInteger(ownerId) && ownerId > 0 ? ownerId : undefined) : undefined;
  return createLeadRoute({
    key: process.env.RESEND_API_KEY ?? import.meta.env.RESEND_API_KEY,
    sync,
  })(context);
};
