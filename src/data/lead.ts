/**
 * Quote payload. Mixer field names are the sizing-tool subset — keep them.
 * source is quote-form from the quote form, or mixer-guide from /job/.
 */

import { applications } from './applications';
import { fitModel, fitJob, type FitResult } from './fit';
import { modelById, models } from './models';
import { z } from 'zod';
import { explainFit, REASON_COPY, CAVEAT_COPY, QUESTION_COPY, POTENTIAL_FIT_NOTE } from './guide';
import { MIX_TYPES, yardleyJobSchema, type MixType, type YardleyJob, type JobError } from './yardley-job';
import { summaryRows, type SummaryRow } from '../lib/yardley/intake';
import { calculateVolume } from '../lib/yardley/volume';

export { MIX_TYPES, type MixType } from './yardley-job';

export const LEAD_SOURCES = ['quote-form', 'mixer-guide'] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];
export const LEAD_SOURCE = 'quote-form' satisfies LeadSource;

export const INTENTS = ['mixer', 'parts', 'sourcing'] as const;
export type LeadIntent = (typeof INTENTS)[number];

export const POUR_SIZE_STEPS = [
  { value: 'under-5', label: 'Under 5 yd³' },
  { value: '5-10', label: '5–10 yd³' },
  { value: '10-20', label: '10–20 yd³' },
  { value: '20-40', label: '20–40 yd³' },
  { value: '40-plus', label: '40+ yd³' },
] as const;

export const POURS_PER_WEEK_STEPS = [
  { value: '1-2', label: '1–2' },
  { value: '3-5', label: '3–5' },
  { value: '6-10', label: '6–10' },
  { value: '10-plus', label: '10+' },
] as const;

export const CHASSIS_OPTIONS = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
  { value: 'not-sure', label: 'Not sure' },
] as const;

export const MIXER_TIMELINES = [
  { value: 'immediate', label: 'Immediate' },
  { value: '1-3-mo', label: '1–3 months' },
  { value: '3-6-mo', label: '3–6 months' },
  { value: 'researching', label: 'Researching' },
] as const;

export const PARTS_URGENCY = [
  { value: 'down-now', label: 'Down now' },
  { value: 'scheduled', label: 'Scheduled maintenance' },
  { value: 'stocking', label: 'Stocking' },
] as const;

export const SOURCING_TIMELINES = MIXER_TIMELINES;

export const PREFERRED_CONTACT = [
  { value: 'phone', label: 'Phone' },
  { value: 'email', label: 'Email' },
  { value: 'whatsapp', label: 'WhatsApp' },
] as const;

export const PREFERRED_LANGUAGE = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Spanish' },
] as const;

export const applicationSlugs = applications.map((a) => a.slug);
export const modelIds: readonly string[] = models.map((m) => m.id);
export const MODEL_NOT_SURE = 'not-sure';

export interface FieldError {
  field: string;
  message: string;
}

export interface LeadContact {
  name: string;
  company: string;
  email: string;
  phone: string;
  state: string;
  preferredContact: (typeof PREFERRED_CONTACT)[number]['value'];
  preferredLanguage: (typeof PREFERRED_LANGUAGE)[number]['value'];
}

export interface MixerFields {
  applicationSlug: string;
  pourSizeYd3: string;
  poursPerWeek: string;
  mixTypes: MixType[];
  chassis: (typeof CHASSIS_OPTIONS)[number]['value'];
  timeline: (typeof MIXER_TIMELINES)[number]['value'];
}

export interface PartsFields {
  modelId: string;
  partNeeded: string;
  urgency: (typeof PARTS_URGENCY)[number]['value'];
}

export interface SourcingFields {
  whatSought: string;
  quantity: string;
  timeline: (typeof SOURCING_TIMELINES)[number]['value'];
  destinationRegion: string;
}

export interface LeadPayload extends LeadContact {
  source: LeadSource;
  intent: LeadIntent;
  mixer?: MixerFields;
  parts?: PartsFields;
  sourcing?: SourcingFields;
}

type ParseOk = { ok: true; spam: boolean; lead: LeadPayload };
type ParseFail = { ok: false; errors: FieldError[] };
export type ParseResult = ParseOk | ParseFail;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function oneOf<T extends string>(value: string, allowed: readonly T[]): T | '' {
  return (allowed as readonly string[]).includes(value) ? (value as T) : '';
}

function asRecord(input: unknown): Record<string, unknown> {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    return input as Record<string, unknown>;
  }
  return {};
}

export function formDataToObject(data: FormData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  data.forEach((value, key) => {
    if (typeof value !== 'string') return;
    if (key === 'mixTypes') {
      const prev = out[key];
      out[key] = Array.isArray(prev) ? [...prev, value] : [value];
      return;
    }
    out[key] = value;
  });
  return out;
}

export function parseLead(input: unknown): ParseResult {
  const raw = asRecord(input);
  if (str(raw.website)) {
    return {
      ok: true,
      spam: true,
      lead: {
        source: LEAD_SOURCE,
        intent: 'mixer',
        name: '',
        company: '',
        email: '',
        phone: '',
        state: '',
        preferredContact: 'email',
        preferredLanguage: 'en',
      },
    };
  }

  const errors: FieldError[] = [];
  const sourceRaw = str(raw.source);
  const source = oneOf(sourceRaw || LEAD_SOURCE, LEAD_SOURCES);
  if (!source) errors.push({ field: 'source', message: 'The request could not be sent. Call or email instead.' });

  const intent = oneOf(str(raw.intent), INTENTS);
  if (!intent) errors.push({ field: 'intent', message: 'Choose what we can help with.' });

  const name = str(raw.name);
  if (!name) errors.push({ field: 'name', message: 'Enter your name.' });

  const email = str(raw.email).toLowerCase();
  if (!email) errors.push({ field: 'email', message: 'Enter an email address.' });
  else if (!EMAIL_RE.test(email)) errors.push({ field: 'email', message: 'Enter a valid email address.' });

  const preferredContact = oneOf(
    str(raw.preferredContact),
    PREFERRED_CONTACT.map((o) => o.value),
  );
  if (!preferredContact) {
    errors.push({ field: 'preferredContact', message: 'Choose how you want to be reached.' });
  }

  const preferredLanguage = oneOf(
    str(raw.preferredLanguage),
    PREFERRED_LANGUAGE.map((o) => o.value),
  );
  if (!preferredLanguage) {
    errors.push({ field: 'preferredLanguage', message: 'Choose English or Spanish.' });
  }

  const phone = str(raw.phone);
  if ((preferredContact === 'phone' || preferredContact === 'whatsapp') && !phone) {
    errors.push({ field: 'phone', message: 'Enter a phone number for that contact method.' });
  }

  let mixer: MixerFields | undefined;
  let parts: PartsFields | undefined;
  let sourcing: SourcingFields | undefined;

  if (intent === 'mixer') {
    const applicationSlug = str(raw.applicationSlug);
    if (!applicationSlugs.includes(applicationSlug)) {
      errors.push({ field: 'applicationSlug', message: 'Choose the type of work.' });
    }
    const pourSizeYd3 = oneOf(str(raw.pourSizeYd3), POUR_SIZE_STEPS.map((o) => o.value));
    if (!pourSizeYd3) errors.push({ field: 'pourSizeYd3', message: 'Choose a typical pour size.' });
    const poursPerWeek = oneOf(str(raw.poursPerWeek), POURS_PER_WEEK_STEPS.map((o) => o.value));
    if (!poursPerWeek) errors.push({ field: 'poursPerWeek', message: 'Choose pours per week.' });
    const mixRaw = raw.mixTypes;
    const mixList = Array.isArray(mixRaw) ? mixRaw.map(str) : mixRaw ? [str(mixRaw)] : [];
    const mixTypes = mixList.filter((v): v is MixType =>
      MIX_TYPES.some((o) => o.value === v),
    );
    if (!mixTypes.length) errors.push({ field: 'mixTypes', message: 'Select at least one mix type.' });
    const chassis = oneOf(str(raw.chassis), CHASSIS_OPTIONS.map((o) => o.value));
    if (!chassis) errors.push({ field: 'chassis', message: 'Say whether you already have a chassis.' });
    const timeline = oneOf(str(raw.timeline), MIXER_TIMELINES.map((o) => o.value));
    if (!timeline) errors.push({ field: 'timeline', message: 'Choose a timeline.' });
    if (applicationSlug && pourSizeYd3 && poursPerWeek && mixTypes.length && chassis && timeline) {
      mixer = { applicationSlug, pourSizeYd3, poursPerWeek, mixTypes, chassis, timeline };
    }
  }

  if (intent === 'parts') {
    const modelId = str(raw.modelId);
    if (modelId !== MODEL_NOT_SURE && !modelIds.includes(modelId)) {
      errors.push({ field: 'modelId', message: 'Choose a model, or Not sure.' });
    }
    const partNeeded = str(raw.partNeeded);
    if (!partNeeded) errors.push({ field: 'partNeeded', message: 'Describe the part you need.' });
    const urgency = oneOf(str(raw.urgency), PARTS_URGENCY.map((o) => o.value));
    if (!urgency) errors.push({ field: 'urgency', message: 'Choose how urgent this is.' });
    if ((modelId === MODEL_NOT_SURE || modelIds.includes(modelId)) && partNeeded && urgency) {
      parts = { modelId, partNeeded, urgency };
    }
  }

  if (intent === 'sourcing') {
    const whatSought = str(raw.whatSought);
    if (!whatSought) errors.push({ field: 'whatSought', message: 'Say what you are looking for.' });
    const quantity = str(raw.quantity);
    if (!quantity) errors.push({ field: 'quantity', message: 'Enter a quantity.' });
    const timeline = oneOf(
      str(raw.sourcingTimeline) || str(raw.timeline),
      SOURCING_TIMELINES.map((o) => o.value),
    );
    if (!timeline) errors.push({ field: 'sourcingTimeline', message: 'Choose a timeline.' });
    const destinationRegion = str(raw.destinationRegion);
    if (!destinationRegion) {
      errors.push({ field: 'destinationRegion', message: 'Enter a destination state or region.' });
    }
    if (whatSought && quantity && timeline && destinationRegion) {
      sourcing = { whatSought, quantity, timeline, destinationRegion };
    }
  }

  if (source === 'mixer-guide' && intent && intent !== 'mixer') {
    errors.push({ field: 'intent', message: 'Choose what we can help with.' });
  }

  if (errors.length || !intent || !source || !preferredContact || !preferredLanguage) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    spam: false,
    lead: {
      source,
      intent,
      name,
      company: str(raw.company),
      email,
      phone,
      state: str(raw.state),
      preferredContact,
      preferredLanguage,
      mixer,
      parts,
      sourcing,
    },
  };
}

export function formatLeadEmail(lead: LeadPayload): { subject: string; text: string } {
  const intentLabel =
    lead.intent === 'mixer' ? 'volumetric mixer' :
    lead.intent === 'parts' ? 'parts' :
    'sourcing';

  const lines: string[] = [
    `Source: ${lead.source}`,
    `Intent: ${intentLabel}`,
    '',
    `Name: ${lead.name}`,
    `Company: ${lead.company || '—'}`,
    `Email: ${lead.email}`,
    `Phone: ${lead.phone || '—'}`,
    `State: ${lead.state || '—'}`,
    `Preferred contact: ${lead.preferredContact}`,
    `Preferred language: ${lead.preferredLanguage === 'es' ? 'Spanish' : 'English'}`,
  ];

  if (lead.mixer) {
    const app = applications.find((a) => a.slug === lead.mixer!.applicationSlug);
    const pour = POUR_SIZE_STEPS.find((o) => o.value === lead.mixer!.pourSizeYd3);
    const week = POURS_PER_WEEK_STEPS.find((o) => o.value === lead.mixer!.poursPerWeek);
    const chassis = CHASSIS_OPTIONS.find((o) => o.value === lead.mixer!.chassis);
    const timeline = MIXER_TIMELINES.find((o) => o.value === lead.mixer!.timeline);
    const mixes = lead.mixer.mixTypes
      .map((v) => MIX_TYPES.find((o) => o.value === v)?.label ?? v)
      .join(', ');
    lines.push(
      '',
      'Mixer',
      `Type of work: ${app?.title ?? lead.mixer.applicationSlug}`,
      `Pour size: ${pour?.label ?? lead.mixer.pourSizeYd3}`,
      `Pours / week: ${week?.label ?? lead.mixer.poursPerWeek}`,
      `Mix types: ${mixes}`,
      `Chassis: ${chassis?.label ?? lead.mixer.chassis}`,
      `Timeline: ${timeline?.label ?? lead.mixer.timeline}`,
    );
    if (lead.source === 'mixer-guide') {
      const fit = fitModel(lead.mixer);
      const primary = fit.primaryId ? modelById(fit.primaryId) : undefined;
      const alternate = fit.alternateId ? modelById(fit.alternateId) : undefined;
      lines.push(
        `Guide status: ${fit.status}`,
        `Guide primary: ${primary?.name ?? 'Pending clarification / configuration review'}`,
        `Guide alternate: ${alternate?.name ?? '—'}`,
        `Guide notes: ${explainFit(fit)}`,
      );
    }
  }

  if (lead.parts) {
    const model =
      lead.parts.modelId === MODEL_NOT_SURE
        ? 'Not sure'
        : models.find((m) => m.id === lead.parts!.modelId)?.name ?? lead.parts.modelId;
    const urgency = PARTS_URGENCY.find((o) => o.value === lead.parts!.urgency);
    lines.push(
      '',
      'Parts',
      `Model: ${model}`,
      `Part needed: ${lead.parts.partNeeded}`,
      `Urgency: ${urgency?.label ?? lead.parts.urgency}`,
    );
  }

  if (lead.sourcing) {
    const timeline = SOURCING_TIMELINES.find((o) => o.value === lead.sourcing!.timeline);
    lines.push(
      '',
      'Sourcing',
      `What is sought: ${lead.sourcing.whatSought}`,
      `Quantity: ${lead.sourcing.quantity}`,
      `Timeline: ${timeline?.label ?? lead.sourcing.timeline}`,
      `Destination region: ${lead.sourcing.destinationRegion}`,
    );
  }

  const subject = lead.source === 'mixer-guide'
    ? `Quote request — mixer guide — ${lead.name}`
    : `Quote request — ${intentLabel} — ${lead.name}`;

  return {
    subject,
    text: lines.join('\n'),
  };
}

/** Prepared contract for the new review step; legacy parseLead is unchanged. */
const yardleyBriefInputSchema = z.strictObject({ version: z.literal(1), job: yardleyJobSchema });
export interface YardleyBrief { version: 1; job: YardleyJob; fit: FitResult }

export function prepareYardleyBrief(input: unknown):
  | { ok: true; brief: YardleyBrief }
  | { ok: false; errors: JobError[] } {
  const parsed = yardleyBriefInputSchema.safeParse(input);
  if (!parsed.success) return {
    ok: false, errors: parsed.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
  };
  return { ok: true, brief: { version: 1, job: parsed.data.job, fit: fitJob(parsed.data.job) } };
}

const singleLine = (max: number) => z.string().trim().max(max).refine((s) => !/[\u0000-\u001f\u007f]/.test(s), 'Use one line without control characters.');
export const guideContactSchema = z.strictObject({
  name: singleLine(100).refine(Boolean, 'Enter your name.'),
  company: singleLine(160).default(''),
  email: singleLine(254).transform((s) => s.toLowerCase()).default(''),
  phone: singleLine(40).default(''),
  state: singleLine(80).default(''),
  preferredContact: z.enum(['phone', 'email', 'whatsapp']),
  preferredLanguage: z.enum(['en', 'es']),
}).superRefine((contact, ctx) => {
  if ((contact.email && !EMAIL_RE.test(contact.email)) || (contact.preferredContact === 'email' && !contact.email)) {
    ctx.addIssue({ code: 'custom', path: ['email'], message: 'Enter a valid email address for email contact.' });
  }
  if ((contact.phone && (!/^[+\d() .\-x#]+$/i.test(contact.phone) || contact.phone.replace(/\D/g, '').length < 7)) || (contact.preferredContact !== 'email' && !contact.phone)) {
    ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Enter a phone number for phone or WhatsApp contact.' });
  }
});
export type GuideContact = z.infer<typeof guideContactSchema>;
export const guideSubmissionSchema = z.strictObject({
  version: z.literal(2), source: z.literal('mixer-guide'),
  submissionId: z.string().uuid(),
  contact: guideContactSchema,
  brief: yardleyBriefInputSchema,
  website: z.string().max(300).default(''),
}).superRefine((submission, ctx) => {
  for (const [field, answer] of Object.entries(submission.brief.job)) {
    if (answer && typeof answer === 'object' && (('state' in answer && answer.state === 'proposed') || ('kind' in answer && answer.kind === 'proposed'))) {
      ctx.addIssue({ code: 'custom', path: ['brief', 'job', field], message: 'Confirm or discard suggested answers before sending.' });
    }
  }
});
export type GuideSubmission = z.infer<typeof guideSubmissionSchema>;
export function parseGuideSubmission(input: unknown): { ok: true; submission: GuideSubmission } | { ok: false; errors: FieldError[] } {
  const parsed = guideSubmissionSchema.safeParse(input);
  return parsed.success ? { ok: true, submission: parsed.data } : {
    ok: false, errors: parsed.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
  };
}

/** Every supplied detail remains visible even if another answer changes its relevance. */
export function briefRows(job: YardleyJob): SummaryRow[] {
  const rows = summaryRows(job);
  const extras: SummaryRow[] = [
    { label: 'Process', value: job.process.state === 'reported' ? ({ conventional: 'Conventional', 'wet-shotcrete': 'Wet-mix shotcrete', 'dry-gunite': 'Dry-mix gunite' })[job.process.value] : 'Not sure yet', step: 'process' },
    { label: 'Feed equipment', value: job.feedSetup.state === 'reported' ? job.feedSetup.value : 'Not sure yet', step: 'feed' },
    { label: 'Mix specification', value: job.mixSpecification.state === 'reported' ? job.mixSpecification.value : 'Not sure yet', step: 'specification' },
    { label: 'High-volume air', value: job.highVolumeAir.state === 'reported' ? job.highVolumeAir.value ? 'Available · integration to review' : 'Not available' : 'Not sure yet', step: 'air' },
  ];
  const answers = { Process: job.process, 'Feed equipment': job.feedSetup, 'Mix specification': job.mixSpecification, 'High-volume air': job.highVolumeAir };
  return [...rows, ...extras.filter((extra) => answers[extra.label as keyof typeof answers].state === 'reported' && !rows.some((row) => row.label === extra.label))];
}
export function formatYardleyBrief(brief: YardleyBrief): string {
  const { job } = brief;
  const fit = fitJob(job);
  const lines = ['Yardley — job brief for Paul', 'Provisional discussion; Paul confirms the final machine and configuration.', '', ...briefRows(job).map((row) => `${row.label}: ${row.value}`)];
  if (job.quantity.kind === 'dimensions') {
    const result = calculateVolume(job.quantity.inputs);
    if (result.ok) lines.push(`Estimate: ${result.estimate.label}`, `Calculation: ${result.estimate.formula}; no waste allowance added.`);
  }
  lines.push('', `Notes: ${job.notes || 'None'}`, '', `Fit status: ${fit.status}`,
    `Provisional machine: ${fit.primaryId ? modelById(fit.primaryId)!.name : 'Pending clarification / configuration review'}`,
    `Alternate: ${fit.alternateId ? modelById(fit.alternateId)!.name : 'None yet'}`,
    POTENTIAL_FIT_NOTE,
    '', 'Reasons:', ...fit.reasonIds.map((id) => REASON_COPY[id]),
    '', 'Qualifications:', ...fit.caveatIds.map((id) => CAVEAT_COPY[id]),
    '', 'Open questions:', ...fit.questionIds.map((id) => QUESTION_COPY[id]), ...job.openQuestions);
  if (!fit.questionIds.length && !job.openQuestions.length) lines.push('Confirm machine, usable yield, chassis and options on the written quote.');
  lines.push('', 'Known answers are customer-reported; dimension-based quantities are labeled estimates. Unknown answers remain open.');
  return lines.join('\n');
}
/** Shared by the exact-send preview, server mail and immutable receipt. Plain text only. */
export function formatGuideEmail(submission: GuideSubmission): { subject: string; text: string } {
  const c = submission.contact;
  return {
    subject: `Quote request — Yardley mixer guide — ${c.name}`,
    text: [`Source: mixer-guide`, `Reference: ${submission.submissionId}`, '', `Name: ${c.name}`, `Company: ${c.company || 'Not supplied'}`,
      `Email: ${c.email || 'Not supplied'}`, `Phone: ${c.phone || 'Not supplied'}`, `State: ${c.state || 'Not supplied'}`,
      `Preferred contact: ${PREFERRED_CONTACT.find((entry) => entry.value === c.preferredContact)!.label}`,
      `Preferred language: ${c.preferredLanguage === 'es' ? 'Spanish' : 'English'}`, '',
      formatYardleyBrief({ ...submission.brief, fit: fitJob(submission.brief.job) })].join('\n'),
  };
}
export const guideReceiptSchema = z.strictObject({
  version: z.literal(1), submissionId: z.string().uuid(), messageId: z.string().min(1).max(200),
  subject: z.string().max(300), text: z.string().max(24000),
});
export type GuideReceipt = z.infer<typeof guideReceiptSchema>;
