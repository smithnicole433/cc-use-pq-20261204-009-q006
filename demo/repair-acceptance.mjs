import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { hash } from '../lib/shape.mjs';
import { keyPair, seal } from '../lib/proof.mjs';
import { at, authorizeRun, calibration, delivery, enroll, gateway, openTrial,
  reinstallProposal, reinstatementProposal, registry, signedReading, signedTrial,
  suspectMeter, trialDelivery } from './sample.mjs';

const command = fileURLToPath(new URL('../bin/desk.mjs', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'watershed-repair-'));
try {
  const database = join(work, 'repair.sqlite');
  const call = (args, input, code = 0) => {
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', command, database, ...args],
      { encoding: 'utf8', input: input === undefined ? '' : JSON.stringify(input) });
    assert.equal(result.status, code, result.stderr);
    return JSON.parse(code === 0 ? result.stdout : result.stderr);
  };
  const put = (request, actor, sec, input) => call(['submit', actor, at(sec), request, '-'], input).result;
  const read = (view, args, sec, who = 'auditor') => call(['query', who, at(sec), '-'], { view, args });

  call(['init', 'registrar', at(0), 'init', '-'], registry());
  const cabinet = gateway(put, 'north-desk', 'pool');
  const meter = enroll(put, 'oxygen-1', 'meter');
  put('calibration', 'inspector', 7, calibration(meter));
  put('formal-batch', 'receiver', 20, delivery('formal-batch', cabinet, 20,
    [signedReading(meter, cabinet, 1, 14)]));
  suspectMeter(put, meter, 29);

  const trialKey = keyPair();
  const permit = openTrial(put, 'repair', meter, 30, trialKey);
  const run = authorizeRun(put, 'one', permit, 40);
  const batchId = 'trial-batch-one';
  const trialFrames = [signedTrial(permit, run, 1, 41, 6100), signedTrial(permit, run, 2, 42, 6200)];
  const trialBatch = put(batchId, 'maintainer', 43, trialDelivery(batchId, permit, run, 43, trialFrames));
  assert.equal(trialBatch.head, 2);
  put('review-one', 'pool-reviewer', 44, { kind: 'review-trial-run', run: run.run,
    decision: 'accepted', note: '模拟读数与实物、当次授权核对一致' });
  assert.equal(read('trial-batch-proof', { batch: batchId }, 44).verified, true);

  const weak = authorizeRun(put, 'weak', permit, 45);
  const weakId = 'trial-batch-weak';
  put(weakId, 'maintainer', 46, trialDelivery(weakId, permit, weak, 46, [signedTrial(permit, weak, 1, 46)]));
  const insufficient = put('review-weak', 'pool-reviewer', 47, { kind: 'review-trial-run', run: weak.run,
    decision: 'insufficient', note: '材料不足，需要再试' });
  assert.equal(insufficient.status, 'insufficient');
  assert.equal(read('trial-batch-proof', { batch: weakId }, 47).outcomes[0].review, 'insufficient');
  assert.equal(read('trial-batch-proof', { batch: batchId }, 47).outcomes[0].review, 'accepted');

  put('claim', 'maintainer', 51, reinstatementProposal(permit));
  const returned = put('return', 'pool-reviewer', 52, { kind: 'decide-reinstatement',
    reinstatement: 'claim', decision: 'approve', run: run.run, note: '采用第一次真实试验及其结论' });
  assert.equal(returned.run, run.run);

  const formalKey = keyPair();
  const request = put('reinstall', 'installer', 53, reinstallProposal(meter, formalKey, 'claim', { starts: 54 }));
  put('reinstall-proof', 'installer', 54, { kind: 'prove-installation', proposal: request.proposal,
    envelope: seal(formalKey.priv, 'enrollment', meter.instrument, request) });
  const back = put('reinstall-decide', 'inspector', 55, { kind: 'decide-installation',
    proposal: request.proposal, decision: 'accept', note: '站点验收与新正式持有证明' });
  assert.equal(back.generation, 2);
  assert.equal(read('trial-permit', { permit: permit.permit }, 55).status, 'terminated');

  const fresh = { ...back, ...formalKey, channel: meter.channel, site: 'pool' };
  put('new-calibration', 'inspector', 56, calibration(fresh, {
    starts: at(57), ends: at(300), reference: hash('返岗后新正式安装自有校准'),
  }));
  put('first-formal', 'receiver', 62, delivery('first-formal', cabinet, 62,
    [signedReading(fresh, cabinet, 1, 60, 6000)]));
  const rows = read('readings', { installation: back.installation }, 62).items;
  assert.equal(rows[0].disposition, 'eligible');

  const history = read('custody', { instrument: meter.instrument }, 62);
  assert.equal(history.trials[0].verified, true);
  assert.equal(history.reinstatements[0].decision.status, 'approved');
  assert.equal(history.items[0].closure.mode, 'suspect');
  const verify = call(['verify-state', 'auditor']);
  assert.equal(verify.status, 'consistent');
  const audit = call(['audit', 'auditor']);
  assert.equal(audit.status, 'verified');
  console.log(JSON.stringify({ trialFrames: trialBatch.head, retried: insufficient.status,
    adoptedRun: returned.run, newGeneration: back.generation,
    firstPublishable: rows[0].disposition, evidenceLines: history.trials.length + history.items.length,
    events: audit.sequence }));
} finally {
  rmSync(work, { recursive: true, force: true });
}
