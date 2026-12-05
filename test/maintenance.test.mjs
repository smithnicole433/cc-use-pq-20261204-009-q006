import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hash } from '../lib/shape.mjs';
import { at, authorizeRun, openTrial, reinstallProposal, reinstatementProposal,
  signedReading, signedTrial, suspectMeter, trialDelivery, trialPermitRequest } from '../demo/sample.mjs';
import { keyPair, seal } from '../lib/proof.mjs';
import { setup } from './support.mjs';

function repairCase(f, options = {}) {
  const cabinet = f.connect();
  const meter = f.bind();
  f.calibrate(meter);
  f.receive('formal-batch', cabinet, 20, [signedReading(meter, cabinet, 1, 14, 6000)]);
  suspectMeter(f.put, meter, 29);
  const permit = openTrial(f.put, 'repair', meter, 30, options.key ?? keyPair());
  return { cabinet, meter, permit };
}

function acceptedRun(f, permit, name, sec, frames) {
  const run = authorizeRun(f.put, name, permit, sec);
  const batch = 'trial-batch-' + name;
  f.put(batch, 'maintainer', sec + 1, trialDelivery(batch, permit, run, sec + 1, frames));
  f.put('review-' + name, 'pool-reviewer', sec + 2, { kind: 'review-trial-run', run: run.run,
    decision: 'accepted', note: '模拟读数核对通过 ' + name });
  return run;
}

test('workshop trial identity is independent, bounded and cannot pass as a formal installation', (t) => {
  const f = setup(t);
  const { meter, permit } = repairCase(f);
  assert.equal(f.read('trial-permit', { permit: permit.permit }, 32).status, 'authorized');
  assert.throws(() => f.put('permit-again', 'maintainer', 33,
    trialPermitRequest(meter.instrument, keyPair(), { starts: 34, ends: 350 })), { code: 'trial_permit_exists' });
  assert.throws(() => f.put('permit-publisher', 'publisher', 33,
    trialPermitRequest(meter.instrument, keyPair(), { starts: 34, ends: 350 })), { code: 'role_scope' });
  assert.throws(() => f.put('no-reinstatement-trial-key', 'installer', 34,
    reinstallProposal(meter, { pub: permit.pub }, null, { starts: 35 })), { code: 'reinstatement_required' });
  assert.throws(() => f.put('no-reinstatement-fresh-key', 'installer', 34,
    reinstallProposal(meter, keyPair(), null, { starts: 35 })), { code: 'reinstatement_required' });
  const trial = f.read('trial-permit', { permit: permit.permit }, 34);
  assert.equal(trial.workshop, 'bench');
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('trial consignments check physical item, current authorization and signed material in a separate sequence', (t) => {
  const f = setup(t);
  const { permit } = repairCase(f);
  const run = authorizeRun(f.put, 'a', permit, 40);
  const frame = signedTrial(permit, run, 1, 41);
  const packet = trialDelivery('trial-1', permit, run, 42, [frame]);
  const received = f.put('trial-1', 'maintainer', 42, packet);
  assert.deepEqual(received.saved, [{ run: run.run, position: 1 }]);
  const moved = trialDelivery('trial-wrong-room', permit, run, 42, [frame]);
  moved.packet.body.workshop = 'bench-2';
  moved.packet = seal(permit.priv, 'trial-transport', permit.permit, moved.packet.body);
  assert.throws(() => f.put('trial-wrong-room', 'maintainer', 42, moved), { code: 'trial_workshop' });
  const otherRun = authorizeRun(f.put, 'b', permit, 43);
  assert.throws(() => f.put('trial-wrong-run', 'maintainer', 43,
    trialDelivery('trial-wrong-run', permit, otherRun, 43, [frame])), { code: 'trial_binding' });
  const bad = trialDelivery('trial-bad-signature', permit, run, 43, [frame]);
  bad.packet = seal(permit.priv, 'transport', permit.permit, bad.packet.body);
  assert.throws(() => f.put('trial-bad-signature', 'maintainer', 43, bad), { code: 'signature' });
  assert.throws(() => f.read('readings', { installation: permit.permit }, 43), { code: 'installation' });
  const proof = f.read('trial-batch-proof', { batch: 'trial-1' }, 43);
  assert.equal(proof.verified, true);
  assert.equal(proof.outcomes[0].firstReceipt, 'trial-1');
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('insufficient material can be retried while previously accepted real trials stay verifiable', (t) => {
  const f = setup(t);
  const { permit } = repairCase(f);
  const runOne = acceptedRun(f, permit, 'one', 40, [signedTrial(permit, { run: 'run-one' }, 1, 41)]);
  assert.equal(runOne.run, 'run-one');
  const weak = authorizeRun(f.put, 'weak', permit, 44);
  const weakBatch = 'weak-batch';
  f.put(weakBatch, 'maintainer', 45, trialDelivery(weakBatch, permit, weak, 45, [signedTrial(permit, weak, 1, 45)]));
  assert.throws(() => f.put('weak-self', 'maintainer', 46, { kind: 'review-trial-run', run: weak.run,
    decision: 'accepted', note: '经办人不能自核' }), { code: 'role_scope' });
  assert.throws(() => f.put('weak-same-inspector', 'inspector', 46, { kind: 'review-trial-run', run: weak.run,
    decision: 'accepted', note: '授权人不能自核' }), { code: 'trial_run_review' });
  const refused = f.put('weak-review', 'pool-reviewer', 46, { kind: 'review-trial-run', run: weak.run,
    decision: 'insufficient', note: '材料不足，需要再试' });
  assert.equal(refused.status, 'insufficient');
  assert.throws(() => f.put('weak-again', 'maintainer', 47,
    trialDelivery('weak-again', permit, weak, 47, [signedTrial(permit, weak, 2, 47)])), { code: 'trial_run_closed' });
  const retry = authorizeRun(f.put, 'retry', permit, 48);
  const retryBatch = 'retry-batch';
  f.put(retryBatch, 'maintainer', 49, trialDelivery(retryBatch, permit, retry, 49,
    [signedTrial(permit, retry, 1, 49, 6100), signedTrial(permit, retry, 2, 49, 6200)]));
  f.put('retry-review', 'pool-reviewer', 50, { kind: 'review-trial-run', run: retry.run,
    decision: 'accepted', note: '补试后核对通过' });
  assert.equal(f.read('trial-batch-proof', { batch: weakBatch }, 50).outcomes[0].review, 'insufficient');
  assert.equal(f.read('trial-permit', { permit: permit.permit }, 50).runs
    .filter((row) => row.review?.status === 'accepted').length, 2);
  const claim = f.put('claim', 'maintainer', 51, reinstatementProposal(permit));
  assert.deepEqual(claim.acceptedRuns, ['run-one', retry.run]);
});

test('a different person verifies which real trial is adopted; trial identity cannot replace formal custody', (t) => {
  const f = setup(t);
  const { meter, permit } = repairCase(f);
  const run = acceptedRun(f, permit, 'one', 40, [signedTrial(permit, { run: 'run-one' }, 1, 41)]);
  f.put('claim', 'maintainer', 51, reinstatementProposal(permit));
  assert.throws(() => f.put('self-approve', 'maintainer', 52, { kind: 'decide-reinstatement',
    reinstatement: 'claim', decision: 'approve', run: run.run, note: '不能自核' }), { code: 'role_scope' });
  assert.throws(() => f.put('unknown-run', 'pool-reviewer', 52, { kind: 'decide-reinstatement',
    reinstatement: 'claim', decision: 'approve', run: 'other-run', note: '采用真实试验' }), { code: 'trial_run' });
  const approved = f.put('return', 'pool-reviewer', 52, { kind: 'decide-reinstatement',
    reinstatement: 'claim', decision: 'approve', run: run.run, note: '采用第一次真实试验及结论' });
  assert.equal(approved.status, 'approved');
  const detail = f.read('reinstatement', { reinstatement: 'claim' }, 52);
  assert.equal(detail.adoptedRun.id, run.run);
  assert.equal(detail.decision.actor, 'pool-reviewer');
  const formalKey = keyPair();
  const request = f.put('reinstall', 'installer', 53, reinstallProposal(meter, formalKey, 'claim', { starts: 54 }));
  f.put('reinstall-proof', 'installer', 54, { kind: 'prove-installation', proposal: request.proposal,
    envelope: seal(formalKey.priv, 'enrollment', meter.instrument, request) });
  const installed = f.put('reinstall-decide', 'inspector', 55, { kind: 'decide-installation',
    proposal: request.proposal, decision: 'accept', note: '站点验收与新正式持有证明' });
  assert.equal(installed.generation, 2);
  assert.equal(installed.reinstatement, 'claim');
  assert.equal(f.read('trial-permit', { permit: permit.permit }, 55).status, 'terminated');
  assert.equal(f.read('reinstatement', { reinstatement: 'claim' }, 55).consumed.installation,
    installed.installation);
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('first publishable reading after return must come from the new formal installation with its own calibration', (t) => {
  const f = setup(t);
  const { cabinet, meter, permit } = repairCase(f);
  const run = acceptedRun(f, permit, 'one', 40, [signedTrial(permit, { run: 'run-one' }, 1, 41)]);
  f.put('claim', 'maintainer', 51, reinstatementProposal(permit));
  f.put('return', 'pool-reviewer', 52, { kind: 'decide-reinstatement', reinstatement: 'claim',
    decision: 'approve', run: run.run, note: '采用第一次真实试验及结论' });
  const formalKey = keyPair();
  const request = f.put('reinstall', 'installer', 53, reinstallProposal(meter, formalKey, 'claim', { starts: 54 }));
  f.put('reinstall-proof', 'installer', 54, { kind: 'prove-installation', proposal: request.proposal,
    envelope: seal(formalKey.priv, 'enrollment', meter.instrument, request) });
  const back = f.put('reinstall-decide', 'inspector', 55, { kind: 'decide-installation',
    proposal: request.proposal, decision: 'accept', note: '站点验收' });
  const fresh = { ...back, ...formalKey, channel: meter.channel, site: 'pool' };
  f.calibrate(fresh, 57, { starts: at(57), ends: at(300), reference: hash('返岗后独立校准') });
  f.receive('uncalibrated', cabinet, 58, [signedReading(fresh, cabinet, 1, 56)]);
  let rows = f.read('readings', { installation: back.installation }, 58).items;
  assert.equal(rows[0].disposition, 'needs-calibration');
  assert.throws(() => f.draft('premature', 59, [{ installation: back.installation, position: 1 }],
    { starts: at(55), ends: at(59) }), { code: 'bulletin_evidence' });
  const second = f.receive('qualified-batch', cabinet, 62, [signedReading(fresh, cabinet, 2, 60, 6000)]);
  assert.equal(second.advanced[0].head, 2);
  rows = f.read('readings', { installation: back.installation }, 62).items;
  assert.deepEqual(rows.map((row) => row.disposition), ['needs-calibration', 'eligible']);
  const bulletin = f.draft('returned-report', 64, [{ installation: back.installation, position: 2 }],
    { starts: at(55), ends: at(64) });
  f.approve(bulletin, 65);
  f.publish(bulletin, 66);
  assert.equal(f.read('bulletin', { bulletin: bulletin.bulletin }, 66).status, 'published');
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('terminated trial qualification blocks further trials and cannot be bypassed by an open reinstatement', (t) => {
  const f = setup(t);
  const { permit } = repairCase(f);
  const run = acceptedRun(f, permit, 'one', 40, [signedTrial(permit, { run: 'run-one' }, 1, 41)]);
  f.put('claim', 'maintainer', 51, reinstatementProposal(permit));
  f.put('stop', 'inspector', 53, { kind: 'terminate-trial-permit', permit: permit.permit, reason: '试验资格中途终止' });
  assert.throws(() => authorizeRun(f.put, 'late', permit, 54), { code: 'trial_permit_closed' });
  assert.throws(() => f.put('return-anyway', 'pool-reviewer', 55, { kind: 'decide-reinstatement',
    reinstatement: 'claim', decision: 'approve', run: run.run, note: '试图绕过终止' }),
    { code: 'trial_permit_closed' });
  assert.throws(() => f.put('claim-again', 'maintainer', 56, reinstatementProposal(permit)),
    { code: 'trial_permit_closed' });
  const rejected = f.put('return-reject', 'pool-reviewer', 57, { kind: 'decide-reinstatement',
    reinstatement: 'claim', decision: 'reject', run: run.run, note: '资格终止，驳回返岗' });
  assert.equal(rejected.status, 'rejected');
  assert.equal(f.read('trial-batch-proof', { batch: 'trial-batch-one' }, 57).terminated, true);
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('a new source problem after an application is opened cannot be approved before a new formal installation', (t) => {
  const f = setup(t);
  const { meter, permit } = repairCase(f);
  const run = acceptedRun(f, permit, 'one', 40, [signedTrial(permit, { run: 'run-one' }, 1, 41)]);
  f.put('claim', 'maintainer', 51, reinstatementProposal(permit));
  f.put('new-suspect', 'inspector', 53, { kind: 'close-installation', installation: meter.installation,
    mode: 'suspect', reason: '新发现的试验来源问题' });
  assert.throws(() => f.put('return-anyway', 'pool-reviewer', 54, { kind: 'decide-reinstatement',
    reinstatement: 'claim', decision: 'approve', run: run.run, note: '试图绕过新问题' }),
    { code: 'trial_source' });
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('instrument custody view keeps both historical installation handling and maintenance trial evidence traceable', (t) => {
  const f = setup(t);
  const { meter, permit } = repairCase(f);
  const run = acceptedRun(f, permit, 'one', 40, [signedTrial(permit, { run: 'run-one' }, 1, 41)]);
  f.put('claim', 'maintainer', 51, reinstatementProposal(permit));
  f.put('return', 'pool-reviewer', 52, { kind: 'decide-reinstatement', reinstatement: 'claim',
    decision: 'approve', run: run.run, note: '采用第一次真实试验及结论' });
  const history = f.read('custody', { instrument: meter.instrument }, 52);
  assert.equal(history.trials[0].verified, true);
  assert.equal(history.trials[0].source, meter.installation);
  assert.equal(history.reinstatements[0].id, 'claim');
  assert.equal(history.items[0].closure.mode, 'suspect');
  assert.equal(f.read('instrument-trials', { instrument: meter.instrument }, 52).items[0].id, permit.permit);
});

test('trial readings stay in the trial sequence and can never be cited in a station bulletin', (t) => {
  const f = setup(t);
  const { meter, permit } = repairCase(f);
  const run = authorizeRun(f.put, 'one', permit, 40);
  f.put('trial-batch-one', 'maintainer', 43, trialDelivery('trial-batch-one', permit, run, 43,
    [signedTrial(permit, run, 1, 41, 6100)]));
  f.put('review-one', 'pool-reviewer', 44, { kind: 'review-trial-run', run: run.run,
    decision: 'accepted', note: '试验通过' });
  assert.throws(() => f.draft('leak', 45, [{ installation: permit.permit, position: 1 }],
    { starts: at(40), ends: at(45) }), { code: 'installation' });
  const formalRows = f.read('readings', { installation: meter.installation }, 45).items;
  assert.equal(formalRows.filter((row) => row.batch.startsWith('trial')).length, 0);
  const permitView = f.read('trial-permit', { permit: permit.permit }, 45);
  assert.deepEqual(permitView.runs[0].deliveries, ['trial-batch-one']);
  assert.equal(f.read('trial-batch-proof', { batch: 'trial-batch-one' }, 45).verified, true);
});

test('a permit past its trial window can no longer authorize runs or accept consignments', (t) => {
  const f = setup(t);
  const cabinet = f.connect();
  const meter = f.bind();
  f.calibrate(meter);
  f.receive('formal-batch', cabinet, 20, [signedReading(meter, cabinet, 1, 14, 6000)]);
  suspectMeter(f.put, meter, 29);
  const permit = openTrial(f.put, 'short', meter, 30, keyPair(), { ends: 36 });
  assert.throws(() => authorizeRun(f.put, 'late-run', permit, 37), { code: 'trial_permit_closed' });
  const run = authorizeRun(f.put, 'in-time', permit, 32);
  assert.throws(() => f.put('late-batch', 'maintainer', 37,
    trialDelivery('late-batch', permit, run, 37, [signedTrial(permit, run, 1, 33)])),
    { code: 'trial_permit_closed' });
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('terminated permits keep received real trials independently verifiable but reject new evidence', (t) => {
  const f = setup(t);
  const { permit } = repairCase(f);
  const run = authorizeRun(f.put, 'one', permit, 40);
  f.put('trial-batch-one', 'maintainer', 43, trialDelivery('trial-batch-one', permit, run, 43,
    [signedTrial(permit, run, 1, 41, 6100)]));
  f.put('stop', 'inspector', 53, { kind: 'terminate-trial-permit', permit: permit.permit, reason: '试验资格中途终止' });
  assert.equal(f.read('trial-batch-proof', { batch: 'trial-batch-one' }, 54).verified, true);
  assert.equal(f.read('trial-batch-proof', { batch: 'trial-batch-one' }, 54).terminated, true);
  assert.throws(() => authorizeRun(f.put, 'two', permit, 54), { code: 'trial_permit_closed' });
  const later = { run: 'run-two' };
  assert.throws(() => f.put('after-stop', 'maintainer', 55,
    trialDelivery('after-stop', permit, later, 55, [signedTrial(permit, later, 1, 54)])),
    { code: 'trial_run' });
  assert.equal(f.db.verify('auditor').status, 'consistent');
});
