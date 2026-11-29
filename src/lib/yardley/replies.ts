/** Application-owned reply blocks shared by server conversation and offline fallback. */
import { knowledge, matchingFacts, mentionedModels, compareModels, type KnowledgeFact } from '../../data/knowledge';
import { fitJob } from '../../data/fit';
import { CAVEAT_COPY, POTENTIAL_FIT_NOTE, REASON_COPY } from '../../data/guide';
import { modelById } from '../../data/models';
import type { YardleyJob } from '../../data/yardley-job';
import type { ConversationInput, ConversationPlan, ConversationResponse } from '../../data/yardley-conversation';
import { confirmPatch, conversationFocus, proposeFromText, STEP_TITLES, summaryRows, type IntakeStep, type JobPatch } from './intake';
function fitFact(input: ConversationInput): KnowledgeFact {
  const fit = fitJob(input.job);
  const primary = fit.primaryId ? modelById(fit.primaryId) : undefined;
  const lines = primary ? [`The current provisional starting point is ${primary.name}.`, ...fit.reasonIds.map((id) => REASON_COPY[id])]
    : ['The current details need clarification or a configuration review before naming a machine.'];
  if (fit.status === 'configuration-review') lines.push('A base machine shown is for discussion; Paul must review the required configuration before it is a workable setup.');
  lines.push(...fit.caveatIds.filter((id) => ['latex-configuration', 'chopper-air', 'sprayed-configuration', 'reload-required', 'option-unconfirmed'].includes(id)).map((id) => CAVEAT_COPY[id]));
  return { id: 'fit-reasons', title: 'Why this starting point', text: lines.join(' '), sources: primary ? [{ title: `${primary.name} US specifications`, url: primary.source.specificationsUrl }] : [] };
}

const SPOKEN_CAVEATS = ['latex-configuration', 'chopper-air', 'sprayed-configuration', 'reload-required', 'chassis-needed', 'range-quantity', 'option-unconfirmed'] as const;

/** Names the application’s current fit. Returns nothing until a unit can be named or the job needs configuration review. */
export function recommendationCopy(job: YardleyJob): string | undefined {
  const fit = fitJob(job);
  if (fit.status === 'configuration-review' && !fit.primaryId) {
    return `I can’t name a unit from these details yet. ${POTENTIAL_FIT_NOTE}`;
  }
  if (!fit.primaryId) return;
  const primary = modelById(fit.primaryId)!;
  const alternate = fit.alternateId ? modelById(fit.alternateId) : undefined;
  const named = alternate
    ? `A potential starting point is the ${primary.name}, with the ${alternate.name} worth comparing.`
    : `A potential starting point is the ${primary.name}.`;
  const reasons = fit.reasonIds.filter((id) => id !== 'required-options').map((id) => REASON_COPY[id]);
  const review = fit.status === 'configuration-review'
    ? 'Treat this as a base machine to discuss. Paul has to review the configuration before it is a workable setup.'
    : '';
  const caveats = fit.caveatIds.filter((id) => (SPOKEN_CAVEATS as readonly string[]).includes(id)).map((id) => CAVEAT_COPY[id]);
  return [named, ...reasons, review, ...caveats, POTENTIAL_FIT_NOTE].filter(Boolean).join(' ');
}

export function captureCopy(before: YardleyJob, proposal: JobPatch): string | undefined {
  const after = confirmPatch(before, proposal);
  if (!after) return;
  const previous = new Map(summaryRows(before).map((row) => [row.label, row.value]));
  const changes = summaryRows(after).filter((row) => previous.get(row.label) !== row.value && row.value !== 'Not sure yet');
  if (!changes.length) return;
  return `I’ve added this to your brief — ${changes.map((row) => `${row.label}: ${row.value}`).join('; ')}. You can change any of it in the summary.`;
}

export function focusPrompt(focus: IntakeStep | 'rest' | undefined, job: YardleyJob): string {
  switch (focus) {
    case 'work': return 'What will you build — bridge or overlay work, rapid-set, shotcrete or gunite, municipal, mining, or smaller pours?';
    case 'mix': return 'What mix does that work call for? Standard, rapid-set, latex-modified, shotcrete or gunite, fiber, or a specification you can name?';
    case 'quantity': return job.quantity.kind !== 'unknown' && 'scope' in job.quantity && job.quantity.scope !== 'placement'
      ? 'What is the largest single placement? I’ll keep the daily total separate.'
      : 'How much concrete is the largest single placement?';
    case 'process': return 'Is this wet-mix shotcrete or dry-mix gunite?';
    case 'specification': return 'What does the mix specification say?';
    case 'options': return 'You mentioned fiber. Is that a fiber feeder, a fiber chopper, or something else? A chopper needs high-volume air and a larger base machine.';
    case 'replenishment': return 'Can you replenish aggregates, cement, and water on site? That decides whether a placement larger than one bin is practical.';
    case 'pace': return 'How long is the placement window, or is there a required yards per hour?';
    case 'setup': return 'Truck-mounted or towable? If you know how often you’d use it, when you need it, and whether a truck is already in hand, tell me that too.';
    case 'feed': return 'What feeds the nozzle, if you know the pump or gun?';
    case 'air': return 'Will high-volume air be available for the fiber chopper?';
    case 'detail': return 'What’s the main job within that work?';
    case 'rest': return 'A few details still help Paul: weekly use, timing, a truck you already have, replenishment, pace, and any add-ons. Share whatever you know. You can send the brief whenever you want.';
    default: return 'That’s enough to send. Add anything else Paul should know, or review the brief.';
  }
}

const ACKNOWLEDGEMENTS: Record<ConversationPlan['acknowledgement'], string> = {
  start: 'That’s a useful place to start. The job comes before the model number.',
  details: 'I’ve picked out the job details below. Check them before I use them.',
  question: 'Here’s the useful distinction.',
  uncertain: 'No need to guess. We can leave that open and work with what you know.',
  paul: 'That’s a conversation for Paul. I can help get the right details together.',
  'off-topic': 'My desk is StarMix mixer fit and job preparation. Tell me about the work, mix or machine you’re considering.',
};

export function renderResponse(input: ConversationInput, plan: ConversationPlan, proposal: JobPatch, mode: ConversationResponse['mode'], reason: ConversationResponse['reason']): ConversationResponse {
  const preview = Object.keys(proposal).length ? confirmPatch(input.job, proposal) ?? input.job : input.job;
  const placementKnown = preview.quantity.kind !== 'unknown' && preview.quantity.scope === 'placement';
  const facts: KnowledgeFact[] = [...new Set([...matchingFacts(input.message), ...plan.facts])]
    .filter((id) => !(placementKnown && (id === 'slab-quantity' || id === 'pool-quantity')))
    .slice(0, 3)
    .map((id) => id === 'fit-reasons' ? fitFact(input) : knowledge[id]);
  const fit = fitJob(preview);
  const permitted = new Set([...mentionedModels(input.message), fit.primaryId, fit.alternateId]);
  const requested = mentionedModels(input.message);
  const comparison = compareModels(requested.length ? requested : plan.comparisons.filter((id) => permitted.has(id)));
  if (comparison) facts.unshift(comparison);
  // The application chooses the next ask from what is still blocking a recommendation. Skipped steps stay closed.
  const skipped = new Set(input.skipped);
  const focus = conversationFocus(preview, skipped);
  const question = focus && focus !== 'rest' ? focus : null;
  const acknowledgement = plan.acknowledgement === 'details' ? 'question' : plan.acknowledgement;
  const captured = Object.keys(proposal).length ? captureCopy(input.job, proposal) : undefined;
  const recommendation = recommendationCopy(preview);
  const lines = [captured ?? ACKNOWLEDGEMENTS[acknowledgement], recommendation, ...facts.filter((fact) => fact.id !== 'fit-reasons' || !recommendation).map((fact) => fact.text)];
  if (!facts.length && !Object.keys(proposal).length && mode === 'guided') lines.push('I’ve kept your message in the brief. Use the choices to add details, or leave an open question for Paul.');
  lines.push(focusPrompt(focus, preview));
  const sources = [...new Map(facts.flatMap((fact) => fact.sources).map((source) => [source.url || source.title, source])).values()].slice(0, 6);
  const saveMessage = !Object.keys(proposal).length && !facts.length && plan.acknowledgement !== 'question' && plan.acknowledgement !== 'off-topic';
  return { version: 2, requestId: input.requestId, mode, reason, reply: lines.filter((line): line is string => !!line).join('\n\n'), proposal, question, sources, saveMessage };
}

export function scriptedConversation(input: ConversationInput, reason: ConversationResponse['reason']): ConversationResponse {
  return renderResponse(input, { acknowledgement: matchingFacts(input.message).length || mentionedModels(input.message).length ? 'question' : 'uncertain', facts: [], comparisons: [], question: null, updates: [] }, proposeFromText(input.message, input.step ?? undefined), 'guided', reason);
}
