import type { APIRoute } from 'astro';
import { createHash } from 'node:crypto';

export const prerender = false;
const authorized = () => process.env.VERCEL_ENV === 'preview'
  && process.env.VERCEL_GIT_COMMIT_REF === 'codex/freshsales-lead-handoff';
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
export const GET: APIRoute = () => authorized()
  ? new Response('<!doctype html><title>Freshsales preview check</title><form method="post"><button>Run CRM-only synthetic test</button></form>', { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
  : new Response(null, { status: 404, headers });

export const POST: APIRoute = async ({ request }) => {
  if (!authorized() || request.headers.get('origin') !== new URL(request.url).origin) return new Response(null, { status: 404, headers });
  const key = process.env.FRESHSALES_API_KEY;
  const workspace = process.env.FRESHSALES_WORKSPACE_URL;
  if (!key || !workspace || !/^https:\/\/[a-z0-9-]+\.myfreshworks\.com\/crm\/sales\/?$/i.test(workspace)) {
    return Response.json({ configured: false }, { status: 503, headers });
  }
  const mobile = '+15155550102';
  const externalId = `esg-web-phone-${createHash('sha256').update(mobile).digest('hex')}`;
  const contact = { first_name: 'TEST', last_name: 'ONLY Freshsales Yardley', mobile_number: mobile, external_id: externalId };
  const root = `${workspace.replace(/\/$/, '')}/api/`;
  const signal = AbortSignal.timeout(9000);
  async function attempt(path: string, payload: object) {
    const result = await fetch(new URL(path, root), {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: `Token token=${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (result.ok) return { operation: path, status: result.status };
    const body = await result.json() as { errors?: { code?: unknown; message?: unknown }; message?: unknown };
    const error = JSON.stringify({ code: body.errors?.code, message: body.errors?.message ?? body.message })
      .replaceAll(key!, '[redacted]').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
      .replace(/\d{6,}/g, '[number]').slice(0, 750);
    return { operation: path, status: result.status, error };
  }
  const upsert = await attempt('contacts/upsert', { unique_identifier: { external_id: externalId }, contact });
  const create = upsert.status >= 400 ? await attempt('contacts', { contact }) : undefined;
  return Response.json({ upsert, create }, { headers });
};
