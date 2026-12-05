import { choice, id, note, object, own, requireValue } from '../../lib/shape.mjs';
import { installationOf, instrumentOf } from '../asset/installations.mjs';
import { staff } from '../asset/sites.mjs';
import { permitOf, runOf } from './permits.mjs';

export function reinstatementOf(state, key) {
  const row = own(state.reinstatements, id(key));
  requireValue(row, 'reinstatement', '返岗申请未登记');
  return row;
}

export function applyReinstatement(state, actor, raw, ctx) {
  object(raw, ['kind', 'permit', 'note']);
  const permit = permitOf(state, raw.permit);
  const source = installationOf(state, permit.source);
  staff(state, actor, 'maintainer', source.site);
  requireValue(actor === permit.issuer, 'reinstatement_owner', '只有试验经办人可据此提交返岗申请');
  requireValue(!permit.terminated && ctx.now < permit.ends, 'trial_permit_closed',
    '试验资格已终止，不能再以它办理返岗');
  requireValue(instrumentOf(state, permit.instrument).latest === source.id &&
    source.closure?.mode === 'suspect', 'trial_source', '仪器来源处置已经改变');
  requireValue(!Object.values(state.reinstatements).some((row) =>
    row.permit === permit.id && !row.decision), 'reinstatement_open', '该试验身份已有在办返岗申请');
  const acceptedRuns = Object.values(state.trialRuns).filter((row) =>
    row.permit === permit.id && row.review?.status === 'accepted');
  requireValue(acceptedRuns.length > 0, 'reinstatement_evidence', '缺少已核定通过的真实试验');
  const entry = { id: ctx.id, permit: permit.id, instrument: permit.instrument, source: source.id,
    workshop: permit.workshop, applicant: actor, at: ctx.now, note: note(raw.note),
    decision: null, consumed: null };
  state.reinstatements[entry.id] = entry;
  return { reinstatement: entry.id, permit: permit.id, instrument: entry.instrument,
    acceptedRuns: acceptedRuns.map((row) => row.id), status: 'submitted' };
}

export function decideReinstatement(state, actor, raw, ctx) {
  object(raw, ['kind', 'reinstatement', 'decision', 'run', 'note']);
  const entry = reinstatementOf(state, raw.reinstatement);
  const permit = permitOf(state, entry.permit);
  const source = installationOf(state, entry.source);
  staff(state, actor, 'inspector', source.site);
  requireValue(!entry.decision, 'reinstatement_review', '返岗申请已经核定');
  requireValue(actor !== entry.applicant, 'reinstatement_review', '返岗核定须由不同的人独立办理');
  const decision = choice(raw.decision, ['approve', 'reject']);
  if (decision === 'reject') {
    entry.decision = { status: 'rejected', actor, at: ctx.now, run: null, note: note(raw.note) };
    return { reinstatement: entry.id, status: 'rejected' };
  }
  requireValue(!permit.terminated, 'trial_permit_closed', '试验资格中途终止，不能核准返岗');
  requireValue(instrumentOf(state, entry.instrument).latest === source.id &&
    source.closure?.mode === 'suspect', 'trial_source', '仪器来源处置已经改变');
  requireValue((source.sourceFindings?.length ?? 0) === permit.sourceFindingCount,
    'trial_source', '新发现的试验来源问题不能由在办返岗申请绕过');
  const run = runOf(state, raw.run);
  requireValue(run.permit === permit.id && run.review?.status === 'accepted',
    'reinstatement_evidence', '只能采用本试验身份下已核定通过的真实试验');
  entry.decision = { status: 'approved', actor, at: ctx.now, run: run.id,
    conclusion: run.review.note, note: note(raw.note) };
  return { reinstatement: entry.id, status: 'approved', run: run.id, permit: permit.id };
}
