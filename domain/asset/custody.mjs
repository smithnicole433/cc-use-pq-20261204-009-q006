import { checkEnvelope, identity } from '../../lib/proof.mjs';
import { requireValue, object, lookup, page } from '../../lib/shape.mjs';
import { enrollmentBody, installationOf, instrumentOf } from './installations.mjs';
import { staff } from './sites.mjs';
import { checkTrialPermit } from '../maintenance/views.mjs';

export function checkInstallation(state, item) {
  const proposed = lookup(state.proposals, item.proposal, 'custody_proposal', '原安装申请');
  const acceptance = proposed.decision;
  requireValue(proposed.evidence && acceptance?.status === 'accepted' && acceptance.installation === item.id &&
    acceptance.actor === item.inspector && staff(state, item.inspector, 'inspector', item.site).id !== proposed.issuer,
  'custody_review', '安装缺少原材料及独立验收');
  const body = checkEnvelope(proposed.evidence.envelope, 'enrollment', item.instrument, item.pub);
  const expected = enrollmentBody(state, proposed);
  object(body, Object.keys(expected));
  requireValue(Object.entries(expected).every(([key, value]) => body[key] === value) &&
    proposed.site === item.site && proposed.instrument === item.instrument && item.channel === proposed.channel &&
    item.serial === proposed.serial && item.pub === proposed.pub && item.fingerprint === identity(item.pub).fingerprint,
  'custody_binding', '已登记的安装与原绑定材料不一致');
  requireValue(proposed.evidence.at <= acceptance.at && acceptance.at < proposed.expires &&
    item.registered === acceptance.at && item.starts === Math.max(proposed.starts, acceptance.at) &&
    item.ends === proposed.ends, 'custody_time', '安装的实际办理时间与来件不一致');
  const authority = staff(state, proposed.issuer, 'installer', item.site);
  return { id: item.id, site: item.site, instrument: item.instrument, proposal: proposed.id, predecessor: proposed.prior,
    serial: item.serial, fingerprint: item.fingerprint, generation: item.generation, installer: authority.id,
    inspector: acceptance.actor, proofAt: proposed.evidence.at, registeredAt: item.registered, verified: true };
}

export function historyOfInstrument(state, actor, raw) {
  object(raw, ['instrument'], ['after', 'limit']);
  const instrument = instrumentOf(state, raw.instrument);
  const scope = staff(state, actor, ['auditor', 'inspector']);
  const rows = Object.values(state.installations).filter((row) =>
    row.instrument === instrument.id && scope.sites.includes(row.site)).map((row) => ({
    ...checkInstallation(state, row), closure: row.closure, ends: row.ends,
  }));
  const trials = Object.values(state.trialPermits)
    .filter((row) => row.instrument === instrument.id && scope.sites.includes(state.installations[row.source].site))
    .map((row) => checkTrialPermit(state, row));
  const reinstatements = Object.values(state.reinstatements)
    .filter((row) => row.instrument === instrument.id && scope.sites.includes(state.installations[row.source].site))
    .map((entry) => ({ id: entry.id, permit: entry.permit, source: entry.source, applicant: entry.applicant,
      at: entry.at, decision: entry.decision, consumed: entry.consumed }));
  requireValue(rows.length > 0 || trials.length > 0, 'role_scope', '没有可核对的辖内安装记录');
  return { instrument: instrument.id, ...page(rows, raw), trials, reinstatements };
}

export function installationProof(state, actor, raw) {
  object(raw, ['installation']);
  const item = installationOf(state, raw.installation);
  staff(state, actor, 'auditor', item.site);
  return { ...checkInstallation(state, item), closure: item.closure };
}
