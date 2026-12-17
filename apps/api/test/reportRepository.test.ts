import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InMemoryReportRepository } from '../src/reportRepository.js';
import type { EvidenceEvaluation } from '../src/evidence.js';

const evaluation: EvidenceEvaluation = {
  experimentId: 'E002',
  category: 'COOPERATION',
  callerArgument: 'People help strangers without expecting a reward. Contact 555-123-4567 or test@example.com.',
  argumentQuality: 0.8,
  supportingReason: 'A concrete example supports cooperation.',
  alienCounterargument: 'Some cooperation can have indirect benefits.',
  anomalyDetected: true,
  anomalyExplanation: 'It challenges an individual-survival assumption.',
  evaluatorAssumptionChallenged: 'Individuals always prioritize their own survival.',
  confidenceInAssessment: 0.82,
};

function commitInput(id: string, callId: string, createdAt: string) {
  return {
    id,
    callId,
    turnIndex: Number(id.replace(/\D/g, '')) || 1,
    experimentId: 'E002' as const,
    evaluation,
    createdAt,
  };
}

test('evidence commits are idempotent and preserve an audit trail', async () => {
  const repository = new InMemoryReportRepository();
  const startedAt = new Date().toISOString();
  await repository.recordCallStart({ callId: 'call-hash', experimentId: 'E002', startedAt });
  const input = commitInput('evidence-1', 'call-hash', startedAt);

  const first = await repository.commitEvidence(input);
  const duplicate = await repository.commitEvidence(input);
  const report = await repository.getReport();

  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(report.totalCalls, 1);
  assert.equal(report.totalEvidence, 1);
  assert.equal(report.humanityConfidence, 32);
  assert.equal(report.evaluatorConfidence, 89);
  assert.equal(first.evidence.humanityBefore, 30);
  assert.equal(first.evidence.humanityAfter, 32);
  assert.equal(report.latestEvidence?.callerArgument.includes('555-123-4567'), false);
  assert.equal(report.latestEvidence?.callerArgument.includes('test@example.com'), false);
});

test('concurrent in-memory commits serialize without losing score updates', async () => {
  const now = Date.now();
  const repository = new InMemoryReportRepository({ clock: () => now });
  const baseTime = new Date(now).toISOString();
  await repository.recordCallStart({
    callId: 'call-hash',
    experimentId: 'E002',
    startedAt: baseTime,
  });
  const positive = commitInput('evidence-1', 'call-hash', baseTime);
  const negative = {
    ...commitInput('evidence-2', 'call-hash', new Date(now + 1_000).toISOString()),
    evaluation: { ...evaluation, argumentQuality: -1, anomalyDetected: false, anomalyExplanation: '', evaluatorAssumptionChallenged: '' },
  };

  await Promise.all([
    repository.commitEvidence(positive),
    repository.commitEvidence(negative),
  ]);
  const report = await repository.getReport();

  assert.equal(report.totalEvidence, 2);
  assert.equal(report.humanityConfidence, 29);
});

test('call and evidence records remain for 90 days and expire at the boundary', async () => {
  let now = Date.parse('2026-01-01T00:00:00.000Z');
  const repository = new InMemoryReportRepository({ clock: () => now });
  await repository.recordCallStart({
    callId: 'call-hash',
    experimentId: 'E002',
    startedAt: new Date(now).toISOString(),
  });
  await repository.commitEvidence(commitInput('evidence-1', 'call-hash', new Date(now).toISOString()));
  now += 90 * 24 * 60 * 60 * 1_000 - 1_000;

  const retained = await repository.getReport();
  assert.equal(retained.totalCalls, 1);
  assert.equal(retained.totalEvidence, 1);
  assert.equal(retained.humanityConfidence, 32);

  now += 1_000;

  const report = await repository.getReport();
  assert.equal(report.totalCalls, 0);
  assert.equal(report.totalEvidence, 0);
  assert.equal(report.humanityConfidence, 30);
  assert.equal(report.evaluatorConfidence, 91);
  assert.equal(await repository.listEvidence(20).then((page) => page.evidence.length), 0);
});

test('report is reconstructed from only evidence that remains within retention', async () => {
  let now = Date.parse('2026-01-01T00:00:00.000Z');
  const repository = new InMemoryReportRepository({ clock: () => now });
  const callId = 'retained-call';
  await repository.recordCallStart({
    callId,
    experimentId: 'E002',
    startedAt: new Date(now).toISOString(),
  });
  await repository.commitEvidence(commitInput('old-evidence', callId, new Date(now).toISOString()));

  now = Date.parse('2026-01-20T00:00:00.000Z');
  await repository.commitEvidence({
    ...commitInput('recent-evidence', callId, new Date(now).toISOString()),
    evaluation: { ...evaluation, argumentQuality: 0.4, anomalyDetected: false, anomalyExplanation: '', evaluatorAssumptionChallenged: '' },
  });
  now = Date.parse('2026-04-01T00:00:00.000Z');

  const report = await repository.getReport();
  const { evidence, total } = await repository.listEvidence(20);
  assert.equal(total, 1);
  assert.equal(report.totalEvidence, 1);
  assert.equal(report.humanityConfidence, 31);
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].humanityDelta, 1);
});

test('listEvidence pages newest-first with offset and reports the total', async () => {
  const repository = new InMemoryReportRepository();
  const callId = 'paged-call';
  const base = Date.now();
  await repository.recordCallStart({ callId, experimentId: 'E002', startedAt: new Date(base).toISOString() });
  for (let index = 0; index < 5; index++) {
    await repository.commitEvidence(commitInput(`paged-${index}`, callId, new Date(base + index * 1_000).toISOString()));
  }
  const first = await repository.listEvidence(2, 0);
  const last = await repository.listEvidence(2, 4);
  assert.equal(first.total, 5);
  assert.equal(first.evidence.length, 2);
  assert.equal(last.evidence.length, 1);
  assert.ok(first.evidence[0].createdAt > first.evidence[1].createdAt);
  assert.ok(first.evidence[1].createdAt > last.evidence[0].createdAt);
});
