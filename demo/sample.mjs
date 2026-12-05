import { keyPair, seal } from '../lib/proof.mjs';
import { hash } from '../lib/shape.mjs';

export function at(n) {
  return new Date(Date.UTC(2026, 11, 4, 12, 0, n)).toISOString();
}

export function registry() {
  return {
    name: '合成流域观察组',
    sites: [
      { id: 'pool', name: '合成水池', channels: ['oxygen', 'temperature'], maxDelay: 90 },
      { id: 'inlet', name: '合成进水口', channels: ['oxygen'], maxDelay: 120 },
    ],
    workshops: [
      { id: 'bench', name: '合成维修工作间' },
      { id: 'bench-2', name: '合成比对工作间' },
    ],
    team: [
      ...['registrar', 'installer', 'maintainer', 'inspector', 'receiver', 'publisher', 'auditor']
        .map((id) => ({ id, role: id, sites: ['pool', 'inlet'] })),
      { id: 'inlet-inspector', role: 'inspector', sites: ['inlet'] },
      { id: 'inlet-audit', role: 'auditor', sites: ['inlet'] },
      { id: 'pool-reviewer', role: 'inspector', sites: ['pool'] },
    ],
  };
}

export function gateway(put, key, site, sec = 1, pair = keyPair(), ends = 900) {
  const added = put(key, 'registrar', sec, { kind: 'register-gateway', site, name: '合成采集柜 ' + key,
    pub: pair.pub, starts: at(sec), ends: at(ends) });
  return { ...added, ...pair };
}

export function proposal(instrument, options = {}) {
  const site = options.site ?? 'pool';
  return {
    kind: 'propose-installation', instrument, site, channel: options.channel ?? 'oxygen',
    serial: options.serial ?? instrument + '-serial', pub: options.key.pub, starts: at(options.starts ?? 5),
    ends: at(options.ends ?? 700), prior: options.prior ?? null, name: '合成仪器 ' + instrument,
  };
}

export function enroll(put, name, instrument, seconds = 3, options = {}) {
  const key = options.key ?? keyPair();
  const pending = put('proposal-' + name, 'installer', seconds, proposal(instrument, {
    starts: seconds + 2, ...options, key,
  }));
  put('proof-' + name, 'installer', seconds + 1, { kind: 'prove-installation', proposal: pending.proposal,
    envelope: seal(key.priv, 'enrollment', instrument, pending) });
  const accepted = put(name, 'inspector', seconds + 2, { kind: 'decide-installation', proposal: pending.proposal,
    decision: 'accept', note: '独立核对现场合成材料' });
  return { ...accepted, ...key, channel: pending.channel };
}

export function calibration(record, options = {}) {
  return {
    kind: 'register-calibration', installation: record.installation,
    lower: 100, upper: 15000, offset: 5, starts: at(8), ends: at(500),
    reference: hash('合成校准' + record.installation), note: '仪器基准检查', ...options,
  };
}

export function signedReading(inst, cabinet, seq, observed, value = 6000, changes = {}) {
  const body = {
    installation: inst.installation, instrument: inst.instrument, site: inst.site,
    gateway: cabinet.gateway, channel: inst.channel, position: seq, observed: at(observed), value, ...changes,
  };
  return seal(inst.priv, 'reading', inst.installation, body);
}

export function delivery(key, cabinet, seconds, frames, details = {}) {
  const body = { id: key, site: cabinet.site, sent: at(seconds), frames, ...details };
  return { kind: 'receive', packet: seal(cabinet.priv, 'transport', cabinet.gateway, body) };
}

export function brief(options = {}) {
  return { kind: 'draft-bulletin', site: 'pool', starts: at(8), ends: at(24), readings: [],
    mode: 'partial', predecessor: null, note: '核验合成观测', ...options };
}

export const ref = (inst, position) => ({ installation: inst.installation, position });

export function suspectMeter(put, meter, sec) {
  return put('suspect-close', 'inspector', sec, { kind: 'close-installation',
    installation: meter.installation, mode: 'suspect', reason: '核实仪器出处存疑' });
}

export function trialPermitRequest(instrument, key, options = {}) {
  return {
    kind: 'open-trial-permit', instrument, workshop: options.workshop ?? 'bench', pub: key.pub,
    starts: at(options.starts ?? 30), ends: at(options.ends ?? 400), name: '试验身份 ' + instrument,
  };
}

export function openTrial(put, name, meter, sec, key = keyPair(), options = {}) {
  const opened = put('permit-' + name, 'maintainer', sec,
    trialPermitRequest(meter.instrument, key, { starts: sec + 1, ...options }));
  const body = {
    registry: '合成流域观察组', permit: opened.permit, instrument: opened.instrument, serial: opened.serial,
    workshop: opened.workshop, channel: opened.channel, source: opened.source, challenge: opened.challenge,
    pub: opened.pub, starts: opened.starts, ends: opened.ends,
  };
  put('permit-proof-' + name, 'maintainer', sec + 1, { kind: 'prove-trial-permit',
    permit: opened.permit, envelope: seal(key.priv, 'trial-enrollment', opened.permit, body) });
  put('permit-auth-' + name, 'inspector', sec + 2, { kind: 'authorize-trial-permit', permit: opened.permit,
    note: '独立核准工作间试验身份' });
  return { ...opened, ...key };
}

export function authorizeRun(put, name, permit, sec) {
  return put('run-' + name, 'inspector', sec, { kind: 'authorize-trial-run',
    permit: permit.permit, note: '当次模拟读数授权 ' + name });
}

export function signedTrial(permit, run, seq, observed, value = 6000, changes = {}) {
  const body = {
    permit: permit.permit, run: run.run, instrument: permit.instrument, workshop: permit.workshop,
    channel: permit.channel, position: seq, observed: at(observed), value, ...changes,
  };
  return seal(permit.priv, 'trial-reading', permit.permit, body);
}

export function trialDelivery(key, permit, run, seconds, frames) {
  const body = { id: key, workshop: permit.workshop, run: run.run, sent: at(seconds), frames };
  return { kind: 'receive-trial', packet: seal(permit.priv, 'trial-transport', permit.permit, body) };
}

export function reinstatementProposal(permit, noteText = '维修后申请返岗') {
  return { kind: 'apply-reinstatement', permit: permit.permit, note: noteText };
}

export function reinstallProposal(meter, key, reinstatement, options = {}) {
  return {
    kind: 'propose-installation', instrument: meter.instrument, site: options.site ?? meter.site ?? 'pool',
    channel: options.channel ?? meter.channel, serial: options.serial ?? meter.instrument + '-serial',
    pub: key.pub, starts: at(options.starts ?? 60), ends: at(options.ends ?? 800),
    prior: meter.installation, reinstatement, name: '返岗仪器 ' + meter.instrument,
  };
}
