import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import { InMemoryReportRepository } from '../src/reportRepository.js';
import type { EvidenceEvaluation } from '../src/evidence.js';

const evaluation: EvidenceEvaluation = {
  experimentId: 'E001',
  category: 'EMPATHY',
  callerArgument: 'People help strangers because they recognize shared vulnerability.',
  argumentQuality: 0.6,
  supportingReason: 'The caller gave a reason for helping outside their own group.',
  alienCounterargument: 'Empathy can be selective.',
  anomalyDetected: false,
  anomalyExplanation: '',
  evaluatorAssumptionChallenged: '',
  confidenceInAssessment: 0.75,
};

test('report API returns baseline, anonymized evidence, and validates timeline limits', async (t) => {
  const repository = new InMemoryReportRepository();
  const app = buildApp({ reportRepository: repository });
  t.after(() => app.close());

  const initial = await app.inject({ method: 'GET', url: '/api/report' });
  assert.equal(initial.statusCode, 200);
  assert.equal(initial.json().storageMode, 'memory');
  assert.equal(initial.json().report.humanityConfidence, 42);
  assert.equal(initial.json().report.verdict, 'UNDER_REVIEW');

  const invalidLimit = await app.inject({ method: 'GET', url: '/api/report/evidence?limit=0' });
  assert.equal(invalidLimit.statusCode, 400);

  const startedAt = new Date().toISOString();
  await repository.recordCallStart({ callId: 'private-call-sid', experimentId: 'E001', startedAt });
  await repository.commitEvidence({
    id: 'evidence-id',
    callId: 'private-call-sid',
    turnIndex: 1,
    experimentId: 'E001',
    evaluation,
    createdAt: startedAt,
  });

  const updated = await app.inject({ method: 'GET', url: '/api/report' });
  const timeline = await app.inject({ method: 'GET', url: '/api/report/evidence?limit=10' });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().report.totalEvidence, 1);
  assert.equal(updated.json().report.humanityConfidence, 44);
  assert.equal(timeline.json().evidence.length, 1);
  assert.doesNotMatch(timeline.body, /private-call-sid/);
});
