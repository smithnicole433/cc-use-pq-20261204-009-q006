import { checkInstallation } from '../asset/custody.mjs';
import { auditAll, staff } from '../asset/sites.mjs';
import { bulletinStatus, eligibleFrame, packetOf } from '../bulletin/desk.mjs';
import { checkPacket, verifyFrame } from '../bulletin/verify.mjs';
import { checkTrialPermit } from '../maintenance/views.mjs';
import { own, requireValue } from '../../lib/shape.mjs';

function noteProblem(problems, section, id, visit) {
  try {
    visit();
  } catch (error) {
    if (!error.code) throw error;
    problems.push({ section, id, code: error.code });
  }
}

function verifyInstall(state, install, problems) {
  noteProblem(problems, 'installation', install.id, () => {
    checkInstallation(state, install);
    const frames = state.frames[install.id];
    requireValue(frames, 'frame_table', '缺少观测序号表');
    const ordered = Object.values(frames).sort((a, b) => a.position - b.position);
    let lastAt = null;
    let head = 0;
    for (const row of ordered) {
      requireValue(row.installation === install.id && row.site === install.site, 'frame_owner', '读数归属不同');
      if (row.position === head + 1 && row.phase !== 'pending') head = row.position;
      requireValue(row.position > install.head || row.phase !== 'pending', 'pending_before_head', '已收前缀内仍有待定读数');
      requireValue(row.position <= install.head || row.phase !== 'accepted', 'accepted_after_gap', '断序外出现正式收录读数');
      if (row.phase === 'accepted') {
        requireValue(lastAt === null || row.observed >= lastAt, 'observed_order', '已收录的现场时间倒退');
        lastAt = row.observed;
      }
    }
    requireValue(head === install.head && lastAt === install.highestObservation,
      'head_progress', '前缀或已收录观测末尾不匹配');
    for (const row of ordered) {
      noteProblem(problems, 'reading', install.id + ':' + row.position, () => verifyFrame(state, row));
    }
  });
}

function verifyPublications(state, actor, problems) {
  for (const bulletin of Object.values(state.bulletins)) {
    noteProblem(problems, 'bulletin', bulletin.id, () => {
      if (bulletin.published) checkPacket(state, actor, { packet: packetOf(bulletin) });
      if (bulletinStatus(bulletin) === 'published') {
        requireValue(bulletin.items.every((ref) =>
          eligibleFrame(state, state.frames[ref.installation]?.[ref.position]) === 'eligible'),
        'bulletin_unsupported', '简报仍引用不合格读数');
      }
      if (bulletin.predecessor && bulletin.published) {
        const former = own(state.bulletins, bulletin.predecessor);
        requireValue(former?.supersession?.by === bulletin.id, 'bulletin_lineage', '更正未指向真实旧版');
      }
    });
  }
  for (const receipt of Object.values(state.receipts)) {
    noteProblem(problems, 'receipt', receipt.id, () => {
      const bulletin = own(state.bulletins, receipt.bulletin);
      requireValue(bulletin?.published && receipt.at >= bulletin.published.at && receipt.seal === bulletin.seal &&
        (!receipt.closed || receipt.closed.at >= receipt.at), 'receipt_lineage', '签收与已发行记录不符');
      staff(state, receipt.actor, 'receiver', bulletin.site);
    });
  }
}

function verifyMaintenance(state, problems) {
  const fingerprints = new Set([
    ...Object.values(state.gateways).map((row) => row.fingerprint),
    ...Object.values(state.instruments).map((row) => row.fingerprint),
    ...Object.values(state.proposals).map((row) => row.fingerprint),
  ]);
  for (const permit of Object.values(state.trialPermits)) {
    noteProblem(problems, 'trial-permit', permit.id, () => {
      checkTrialPermit(state, permit);
      requireValue(!fingerprints.has(permit.fingerprint), 'trial_identity', '试验密钥混入正式身份');
      const framesByRun = state.trialFrames[permit.id] ?? {};
      const runs = Object.values(state.trialRuns).filter((row) => row.permit === permit.id);
      for (const run of runs) {
        for (const batchId of run.deliveries) {
          const batch = own(state.trialBatches, batchId);
          requireValue(batch && batch.run === run.id && batch.permit === permit.id,
            'trial_batch', '试验交送与授权对不上');
        }
        if (run.review?.status === 'accepted') requireValue(run.head > 0, 'trial_material', '通过的试验没有真实材料');
      }
      for (const [runId, table] of Object.entries(framesByRun)) {
        requireValue(own(state.trialRuns, runId), 'trial_run', '试验序号表没有对应授权');
        for (const row of Object.values(table)) {
          requireValue(row.permit === permit.id && row.instrument === permit.instrument &&
            row.workshop === permit.workshop && own(state.trialRuns, row.run),
          'trial_frame_owner', '试验读数归属不同');
        }
      }
      const openApplication = Object.values(state.reinstatements)
        .filter((row) => row.permit === permit.id && !row.decision).length;
      requireValue(openApplication <= 1, 'reinstatement_open', '同一试验身份出现多个在办返岗申请');
    });
  }
  for (const entry of Object.values(state.reinstatements)) {
    noteProblem(problems, 'reinstatement', entry.id, () => {
      const permit = own(state.trialPermits, entry.permit);
      requireValue(permit && permit.instrument === entry.instrument, 'reinstatement', '返岗申请与试验身份不符');
      staff(state, entry.applicant, 'maintainer', state.installations[entry.source].site);
      if (entry.decision?.status === 'approved') {
        const run = own(state.trialRuns, entry.decision.run);
        requireValue(run && run.permit === permit.id && run.review?.status === 'accepted',
          'reinstatement_evidence', '核准采用的试验不存在或未通过');
        requireValue(entry.decision.actor !== entry.applicant, 'reinstatement_review', '返岗核定缺少独立性');
      }
      if (entry.consumed) {
        const install = own(state.installations, entry.consumed.installation);
        requireValue(install && install.reinstatement === entry.id && entry.decision?.status === 'approved',
          'reinstatement_consumed', '返岗核准的消费记录与正式安装不符');
      }
    });
  }
}

export function verifyState(state, actor) {
  auditAll(state, actor);
  const problems = [];
  for (const install of Object.values(state.installations)) verifyInstall(state, install, problems);
  verifyMaintenance(state, problems);
  verifyPublications(state, actor, problems);
  return { status: problems.length ? 'inconsistent' : 'consistent', problems,
    installations: Object.keys(state.installations).length,
    trialPermits: Object.keys(state.trialPermits ?? {}).length, bulletins: Object.keys(state.bulletins).length };
}
