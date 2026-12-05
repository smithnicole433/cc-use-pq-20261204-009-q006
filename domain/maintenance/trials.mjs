import { checkEnvelope } from '../../lib/proof.mjs';
import { array, hash, id, integer, object, own, requireValue, time } from '../../lib/shape.mjs';
import { staff } from '../asset/sites.mjs';
import { calibrationBounds } from '../quality/calibration.mjs';
import { permitOf, runOf, workshopOf } from './permits.mjs';

function decodeTrialFrame(raw, channel) {
  object(raw, ['key', 'body', 'signature']);
  const body = raw.body;
  object(body, ['permit', 'run', 'instrument', 'workshop', 'channel', 'position', 'observed', 'value']);
  const [minimum, maximum] = calibrationBounds(channel);
  return { raw, body, permit: id(body.permit), run: id(body.run),
    position: integer(body.position, 1, 1000000000),
    observed: time(body.observed), value: integer(body.value, minimum, maximum) };
}

export function receiveTrial(state, actor, raw, ctx) {
  object(raw, ['kind', 'packet']);
  object(raw.packet, ['key', 'body', 'signature']);
  object(raw.packet.body, ['id', 'workshop', 'run', 'sent', 'frames']);
  const body = raw.packet.body;
  requireValue(id(body.id) === ctx.id, 'trial_batch_identity', '试验交送编号与本地请求号不同');
  const run = runOf(state, body.run);
  const permit = permitOf(state, run.permit);
  requireValue(!permit.terminated && ctx.now < permit.ends, 'trial_permit_closed', '试验身份已终止或超过试验期间');
  requireValue(!run.review, 'trial_run_closed', '当次试验已经核定，不能再追加试验材料');
  const room = workshopOf(state, body.workshop);
  requireValue(room.id === permit.workshop && run.workshop === room.id, 'trial_workshop', '试验交送不属于授权工作间');
  const source = state.installations[permit.source];
  staff(state, actor, 'maintainer', source.site);
  const sent = time(body.sent);
  requireValue(permit.starts <= sent && sent <= ctx.now, 'trial_sent_time', '试验交送时间不在试验期间内');
  checkEnvelope(raw.packet, 'trial-transport', permit.id, permit.pub);
  const input = array(body.frames, 1, 32, (entry) => decodeTrialFrame(entry, permit.channel),
    (entry) => entry.run + ':' + entry.position);
  state.trialFrames[permit.id] ??= {};
  const frames = state.trialFrames[permit.id];
  frames[run.id] ??= {};
  const runFrames = frames[run.id];
  const saved = [];
  let duplicates = 0;
  for (const entry of input) {
    requireValue(entry.permit === permit.id && entry.run === run.id &&
      entry.body.instrument === permit.instrument && entry.body.workshop === room.id &&
      entry.body.channel === permit.channel, 'trial_binding', '试验读数未指向同一实物、工作间或当次授权');
    const former = own(runFrames, String(entry.position));
    const digestValue = hash(entry.raw);
    if (former) {
      requireValue(former.digest === digestValue && former.run === run.id,
        'trial_position_conflict', '试验序号已由不同材料占用');
      duplicates += 1;
      continue;
    }
    requireValue(entry.position <= run.head + 24, 'trial_gap', '试验序号超出可暂存的间断范围');
    checkEnvelope(entry.raw, 'trial-reading', permit.id, permit.pub);
    requireValue(permit.starts <= entry.observed && entry.observed <= sent &&
      entry.observed <= permit.ends, 'trial_observed_time', '模拟读数时间不在试验期间内');
    runFrames[entry.position] = { permit: permit.id, run: run.id, workshop: room.id, instrument: permit.instrument,
      channel: permit.channel, position: entry.position, observed: entry.observed, value: entry.value,
      digest: digestValue, batch: ctx.id, signed: entry.raw };
    saved.push({ run: run.id, position: entry.position });
  }
  while (own(runFrames, String(run.head + 1))) {
    run.head += 1;
  }
  const brief = { batch: ctx.id, permit: permit.id, run: run.id, workshop: room.id, received: ctx.now,
    digest: hash(raw.packet), saved, duplicates, head: run.head };
  state.trialBatches[ctx.id] = { ...brief, packet: raw.packet };
  run.deliveries.push(ctx.id);
  return brief;
}

export function attestTrialBatch(state, actor, raw) {
  object(raw, ['batch']);
  const record = own(state.trialBatches, id(raw.batch));
  requireValue(record, 'trial_batch', '试验交送未收录');
  const permit = permitOf(state, record.permit);
  const source = state.installations[permit.source];
  staff(state, actor, ['auditor', 'inspector'], source.site);
  const material = checkEnvelope(record.packet, 'trial-transport', permit.id, permit.pub);
  requireValue(permit.workshop === record.workshop && record.workshop === material.workshop &&
    record.run === material.run && record.batch === material.id &&
    hash(record.packet) === record.digest, 'trial_batch_binding', '原试验交送与身份、工作间或当次授权不符');
  const frames = state.trialFrames[permit.id] ?? {};
  const outcomes = [];
  for (const signed of material.frames) {
    const reading = checkEnvelope(signed, 'trial-reading', permit.id, permit.pub);
    const row = own(frames[record.run] ?? {}, String(reading.position));
    requireValue(row && row.digest === hash(signed) && row.run === record.run &&
      row.instrument === permit.instrument && reading.run === record.run &&
      reading.instrument === permit.instrument && reading.permit === permit.id,
    'trial_member', '试验材料与真实收录记录不同');
    const run = runOf(state, record.run);
    outcomes.push({ run: run.id, position: row.position, firstReceipt: row.batch,
      duplicateAtReceipt: row.batch !== record.batch, review: run.review?.status ?? null });
  }
  return { batch: record.batch, permit: permit.id, run: record.run, workshop: record.workshop,
    fingerprint: permit.fingerprint, evidence: record.digest, outcomes,
    terminated: permit.terminated !== null, verified: true };
}
