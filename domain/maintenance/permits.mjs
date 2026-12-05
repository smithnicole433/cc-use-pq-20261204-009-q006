import { checkEnvelope } from '../../lib/proof.mjs';
import { choice, digest, id, lookup, note, object, own, requireValue } from '../../lib/shape.mjs';
import { assertNewKey } from '../asset/keys.mjs';
import { instrumentOf, installationOf } from '../asset/installations.mjs';
import { staff, windowOf } from '../asset/sites.mjs';

export function permitOf(state, key) {
  return lookup(state.trialPermits, id(key), 'trial_permit', '工作间试验身份');
}

export function runOf(state, key) {
  return lookup(state.trialRuns, id(key), 'trial_run', '当次试验授权');
}

export function permitBody(state, row) {
  return {
    registry: state.registry.name, permit: row.id, instrument: row.instrument, serial: row.serial,
    workshop: row.workshop, channel: row.channel, source: row.source, challenge: row.challenge,
    pub: row.pub, starts: row.starts, ends: row.ends,
  };
}

export function workshopOf(state, key) {
  return lookup(state.registry.workshops, id(key), 'workshop', '工作间');
}

function sourceSuspect(state, instrument, ctx) {
  const current = instrumentOf(state, instrument);
  const source = own(state.installations, current.latest);
  requireValue(source && source.closure?.mode === 'suspect', 'trial_source',
    '只有来源存疑的仪器可办理工作间试验身份');
  requireValue(!Object.values(state.reinstatements ?? {}).some((row) =>
    row.permit && own(state.trialPermits, row.permit)?.instrument === instrument &&
    row.decision?.status === 'approved' && !row.consumed),
  'reinstatement_open', '该仪器已获核准返岗，应办理新正式安装');
  return source;
}

export function openTrialPermit(state, actor, raw, ctx) {
  object(raw, ['kind', 'instrument', 'workshop', 'pub', 'starts', 'ends', 'name']);
  const instrument = instrumentOf(state, id(raw.instrument));
  const source = sourceSuspect(state, instrument.id, ctx);
  staff(state, actor, 'maintainer', source.site);
  const room = workshopOf(state, raw.workshop);
  const span = windowOf(raw, ctx.now, 30 * 86400000);
  requireValue(!Object.values(state.trialPermits).some((row) =>
    row.instrument === instrument.id && !row.terminated && ctx.now < row.ends),
  'trial_permit_exists', '该仪器已有仍在试验期间的独立试验身份');
  const row = { id: ctx.id, instrument: instrument.id, serial: instrument.serial, channel: instrument.channel,
    workshop: room.id, source: source.id, sourceFindingCount: source.sourceFindings?.length ?? 0, issuer: actor, ...span,
    pub: raw.pub, fingerprint: assertNewKey(state, raw.pub), challenge: digest(ctx.entropy),
    name: note(raw.name), evidence: null, decision: null, terminated: null };
  state.trialPermits[row.id] = row;
  return { permit: row.id, instrument: row.instrument, serial: row.serial, workshop: row.workshop,
    channel: row.channel, source: row.source, fingerprint: row.fingerprint, challenge: row.challenge,
    pub: row.pub, starts: row.starts, ends: row.ends, issuer: row.issuer };
}

function openPermit(state, key, now) {
  const row = permitOf(state, key);
  requireValue(!row.terminated && now < row.ends, 'trial_permit_closed', '试验身份已终止或超过试验期间');
  return row;
}

export function proveTrialPermit(state, actor, raw, ctx) {
  object(raw, ['kind', 'permit', 'envelope']);
  const row = openPermit(state, raw.permit, ctx.now);
  const source = installationOf(state, row.source);
  staff(state, actor, 'maintainer', source.site);
  requireValue(actor === row.issuer && !row.evidence, 'trial_proof', '原经办人才能提交一次实物核对证明');
  const body = checkEnvelope(raw.envelope, 'trial-enrollment', row.id, row.pub);
  const expected = permitBody(state, row);
  object(body, Object.keys(expected));
  requireValue(Object.entries(expected).every(([key, value]) => body[key] === value),
    'trial_binding', '试验实物证明未绑定同一仪器、工作间与本次授权');
  row.evidence = { at: ctx.now, envelope: raw.envelope };
  return { permit: row.id, status: 'proved', fingerprint: row.fingerprint };
}

export function authorizeTrialPermit(state, actor, raw, ctx) {
  object(raw, ['kind', 'permit', 'note']);
  const row = openPermit(state, raw.permit, ctx.now);
  const source = installationOf(state, row.source);
  staff(state, actor, 'inspector', source.site);
  requireValue(actor !== row.issuer, 'trial_review', '试验身份须由非经办人独立核准');
  requireValue(row.evidence && !row.decision && row.evidence.at < ctx.now,
    'trial_permit_review', '缺少实物核对证明或已完成核准');
  requireValue(row.serial === instrumentOf(state, row.instrument).serial,
    'trial_binding', '实物序列号与原仪器不符');
  row.decision = { actor, at: ctx.now, note: note(raw.note) };
  return { permit: row.id, status: 'authorized', workshop: row.workshop, ends: row.ends };
}

function permitReady(state, row, now) {
  openPermit(state, row.id, now);
  requireValue(row.decision && row.evidence, 'trial_permit_review', '试验身份尚未取得实物核对与独立核准');
  return row;
}

export function authorizeTrialRun(state, actor, raw, ctx) {
  object(raw, ['kind', 'permit', 'note']);
  const permit = permitReady(state, permitOf(state, raw.permit), ctx.now);
  const source = installationOf(state, permit.source);
  staff(state, actor, 'inspector', source.site);
  const run = { id: ctx.id, permit: permit.id, instrument: permit.instrument, workshop: permit.workshop,
    channel: permit.channel, issuer: actor, at: ctx.now, note: note(raw.note),
    head: 0, deliveries: [], review: null };
  state.trialRuns[run.id] = run;
  return { run: run.id, permit: run.permit, workshop: run.workshop, status: 'open' };
}

export function reviewTrialRun(state, actor, raw, ctx) {
  object(raw, ['kind', 'run', 'decision', 'note']);
  const run = runOf(state, raw.run);
  const permit = openPermit(state, run.permit, ctx.now);
  const source = installationOf(state, permit.source);
  staff(state, actor, 'inspector', source.site);
  requireValue(actor !== run.issuer && !run.review, 'trial_run_review', '当次试验须由另一名检查员核定一次');
  const decision = choice(raw.decision, ['accepted', 'insufficient']);
  requireValue(run.deliveries.length > 0, 'trial_material', '没有已收录的真实试验材料');
  run.review = { status: decision, actor, at: ctx.now, note: note(raw.note),
    frames: run.head };
  return { run: run.id, permit: permit.id, status: decision, frames: run.head };
}

export function terminateTrialPermit(state, actor, raw, ctx) {
  object(raw, ['kind', 'permit', 'reason']);
  const row = permitOf(state, raw.permit);
  const source = installationOf(state, row.source);
  staff(state, actor, 'inspector', source.site);
  requireValue(!row.terminated, 'trial_permit_closed', '试验身份已经终止');
  row.terminated = { actor, at: ctx.now, reason: note(raw.reason) };
  for (const run of Object.values(state.trialRuns).filter((item) => item.permit === row.id && !item.review)) {
    run.review = { status: 'terminated', actor, at: ctx.now, note: row.terminated.reason, frames: run.head };
  }
  return { permit: row.id, status: 'terminated', runs: Object.values(state.trialRuns)
    .filter((item) => item.permit === row.id).map((item) => ({ run: item.id, review: item.review?.status ?? null })) };
}
