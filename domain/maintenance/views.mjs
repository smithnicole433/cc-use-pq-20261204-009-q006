import { id, object, own, page, requireValue } from '../../lib/shape.mjs';
import { installationOf, instrumentOf } from '../asset/installations.mjs';
import { staff } from '../asset/sites.mjs';
import { checkEnvelope } from '../../lib/proof.mjs';
import { permitBody, permitOf } from './permits.mjs';
import { reinstatementOf } from './reinstatement.mjs';

export function permitView(state, actor, raw) {
  object(raw, ['permit'], ['after', 'limit']);
  const permit = permitOf(state, raw.permit);
  const source = installationOf(state, permit.source);
  staff(state, actor, ['maintainer', 'inspector', 'auditor'], source.site);
  const runs = Object.values(state.trialRuns).filter((row) => row.permit === permit.id)
    .sort((a, b) => a.at - b.at).map((run) => ({
      id: run.id, issuer: run.issuer, at: run.at, head: run.head,
      deliveries: run.deliveries, review: run.review,
    }));
  const applications = Object.values(state.reinstatements).filter((row) => row.permit === permit.id)
    .sort((a, b) => a.at - b.at).map((entry) => ({
      id: entry.id, applicant: entry.applicant, at: entry.at, decision: entry.decision, consumed: entry.consumed,
    }));
  return { id: permit.id, instrument: permit.instrument, serial: permit.serial, channel: permit.channel,
    workshop: permit.workshop, source: permit.source, fingerprint: permit.fingerprint,
    starts: permit.starts, ends: permit.ends, issuer: permit.issuer,
    status: permit.terminated ? 'terminated' : permit.decision ? 'authorized' : permit.evidence ? 'proved' : 'open',
    evidenceAt: permit.evidence?.at ?? null, decision: permit.decision, terminated: permit.terminated,
    runs, applications };
}

export function instrumentTrials(state, actor, raw) {
  object(raw, ['instrument'], ['after', 'limit']);
  const instrument = instrumentOf(state, raw.instrument);
  const scope = staff(state, actor, ['inspector', 'auditor', 'maintainer']);
  const rows = Object.values(state.trialPermits).filter((row) => row.instrument === instrument.id)
    .filter((row) => scope.sites.includes(state.installations[row.source].site));
  requireValue(rows.length > 0, 'role_scope', '没有可核对的辖内维修试验记录');
  const items = rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((permit) => permitView(state, actor, { permit: permit.id }));
  return { instrument: instrument.id, ...page(items, raw) };
}

export function reinstatementView(state, actor, raw) {
  object(raw, ['reinstatement']);
  const entry = reinstatementOf(state, raw.reinstatement);
  const source = installationOf(state, entry.source);
  staff(state, actor, ['maintainer', 'inspector', 'auditor'], source.site);
  const permit = permitOf(state, entry.permit);
  const run = entry.decision?.run ? own(state.trialRuns, entry.decision.run) : null;
  return { id: entry.id, permit: entry.permit, instrument: entry.instrument, source: entry.source,
    workshop: entry.workshop, applicant: entry.applicant, at: entry.at, note: entry.note,
    decision: entry.decision, consumed: entry.consumed,
    permitTerminated: permit.terminated !== null, adoptedRun: run ? {
      id: run.id, review: run.review, frames: run.head, deliveries: run.deliveries,
    } : null };
}

export function checkTrialPermit(state, permit) {
  requireValue(permit.evidence && permit.decision, 'trial_permit_review', '试验身份缺少实物核对或独立核准');
  const body = checkEnvelope(permit.evidence.envelope, 'trial-enrollment', permit.id, permit.pub);
  const expected = permitBody(state, permit);
  object(body, Object.keys(expected));
  requireValue(Object.entries(expected).every(([key, value]) => body[key] === value),
    'trial_binding', '试验身份与原绑定材料不一致');
  const source = installationOf(state, permit.source);
  const instrument = instrumentOf(state, permit.instrument);
  requireValue(permit.serial === instrument.serial && source.instrument === permit.instrument &&
    permit.evidence.at <= permit.decision.at && permit.evidence.at >= permit.starts,
    'trial_custody', '试验实物、时间或来源处置对不上');
  return { id: permit.id, instrument: permit.instrument, serial: permit.serial, workshop: permit.workshop,
    source: source.id, fingerprint: permit.fingerprint, issuer: permit.issuer,
    authorizer: permit.decision.actor, proofAt: permit.evidence.at, authorizedAt: permit.decision.at,
    terminated: permit.terminated, verified: true };
}
