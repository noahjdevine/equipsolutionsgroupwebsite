import type { APIRoute } from 'astro';
import { emptyJob } from '../../data/yardley-job';
import { createFreshsalesSync, FreshsalesSyncError } from '../../lib/yardley/freshsales';
import { createLeadRoute } from '../../lib/yardley/lead-route';

export const prerender = false;
const authorized = () => process.env.VERCEL_ENV === 'preview'
  && process.env.VERCEL_GIT_COMMIT_REF === 'codex/freshsales-lead-handoff'
  && Date.now() < Date.parse('2026-11-30T21:05:00Z');
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
export const GET: APIRoute = () => authorized()
  ? new Response('<!doctype html><title>Freshsales preview check</title><form method="post"><button>Replay synthetic Yardley brief to CRM only</button></form>', { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
  : new Response(null, { status: 404, headers });

export const POST: APIRoute = async (context) => {
  const { request } = context;
  if (!authorized() || request.headers.get('origin') !== new URL(request.url).origin) return new Response(null, { status: 404, headers });
  const key = process.env.FRESHSALES_API_KEY;
  const workspace = process.env.FRESHSALES_WORKSPACE_URL;
  if (!key || !workspace) return Response.json({ configured: false }, { status: 503, headers });

  const adapter = createFreshsalesSync(key, workspace, Number(process.env.FRESHSALES_OWNER_ID) || undefined);
  let outcome: { synced: boolean; operation?: string; status?: number } = { synced: false };
  const route = createLeadRoute({
    send: async () => ({ data: { id: 'preview-crm-only-no-email' } }),
    sync: async (inquiry) => {
      try {
        await adapter(inquiry);
        outcome = { synced: true };
      } catch (error) {
        if (error instanceof FreshsalesSyncError) outcome = { synced: false, operation: error.operation, status: error.status };
        throw error;
      }
    },
  });
  const submissionId = 'b63dbcd0-d47d-490b-a556-c15b577fd8cf';
  const payload = {
    source: 'mixer-guide', version: 2, submissionId,
    contact: {
      name: 'TEST ONLY Freshsales Yardley', company: 'TEST ONLY ESG Preview QA',
      email: '', phone: '5155550102', state: 'IA', preferredContact: 'whatsapp', preferredLanguage: 'es',
    },
    brief: {
      version: 1,
      job: {
        ...emptyJob(),
        workTypes: { state: 'reported', value: ['bridge-deck'] },
        mixTypes: { state: 'reported', value: ['latex-modified'] },
        notes: 'TEST ONLY — Freshsales Preview verification retry. Simulated bridge-deck overlay with a latex-modified mix. No customer follow-up required.',
      },
    },
  };
  const result = await route({
    ...context,
    request: new Request(new URL('/api/lead', request.url), {
      method: 'POST', headers: { 'Content-Type': 'application/json', origin: new URL(request.url).origin },
      body: JSON.stringify(payload),
    }),
  });
  return Response.json({ reference: submissionId, acceptedPayload: result.ok, ...outcome }, { headers });
};
