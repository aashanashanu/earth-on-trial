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
  assert.equal(report.humanityConfidence, 44);
  assert.equal(report.evaluatorConfidence, 89);
  assert.equal(first.evidence.humanityBefore, 42);
  assert.equal(first.evidence.humanityAfter, 44);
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
  assert.equal(report.humanityConfidence, 41);
});

test('expired call and evidence records disappear and report returns to fictional baseline', async () => {
  let now = Date.parse('2026-01-01T00:00:00.000Z');
  const repository = new InMemoryReportRepository({ clock: () => now });
  await repository.recordCallStart({
    callId: 'call-hash',
    experimentId: 'E002',
    startedAt: new Date(now).toISOString(),
  });
  await repository.commitEvidence(commitInput('evidence-1', 'call-hash', new Date(now).toISOString()));
  now += 31 * 24 * 60 * 60 * 1_000;

  const report = await repository.getReport();
  assert.equal(report.totalCalls, 0);
  assert.equal(report.totalEvidence, 0);
  assert.equal(report.humanityConfidence, 42);
  assert.equal(report.evaluatorConfidence, 91);
  assert.equal(await repository.listEvidence(20).then((items) => items.length), 0);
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
  now = Date.parse('2026-02-01T00:00:00.000Z');

  const report = await repository.getReport();
  const evidence = await repository.listEvidence(20);
  assert.equal(report.totalEvidence, 1);
  assert.equal(report.humanityConfidence, 43);
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].humanityDelta, 1);
});
