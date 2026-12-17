import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEvidence, initialBeliefState, verdictFor } from '../src/beliefEngine.js';

test('positive evidence raises humanity confidence and anomaly evidence challenges evaluator confidence', () => {
  const update = applyEvidence(initialBeliefState, {
    argumentQuality: 0.8,
    anomalyDetected: true,
    confidenceInAssessment: 0.82,
  });

  assert.equal(update.humanityDelta, 2);
  assert.equal(update.evaluatorDelta, -2);
  assert.equal(update.humanityConfidence, 32);
  assert.equal(update.evaluatorConfidence, 89);
});

test('neutral and negative evidence are deterministic and bounded per item', () => {
  const neutral = applyEvidence(initialBeliefState, {
    argumentQuality: 0,
    anomalyDetected: false,
    confidenceInAssessment: 1,
  });
  const negative = applyEvidence(initialBeliefState, {
    argumentQuality: -1,
    anomalyDetected: false,
    confidenceInAssessment: 1,
  });

  assert.equal(neutral.humanityDelta, 0);
  assert.equal(neutral.evaluatorDelta, 0);
  assert.equal(negative.humanityDelta, -3);
  assert.equal(negative.evaluatorDelta, 0);
});

test('score boundaries and verdict bands are enforced', () => {
  const atFloor = applyEvidence({
    humanityConfidence: 0,
    evaluatorConfidence: 100,
    verdict: 'UNDER_REVIEW',
  }, {
    argumentQuality: -1,
    anomalyDetected: true,
    confidenceInAssessment: 1,
  });
  const atCeiling = applyEvidence({
    humanityConfidence: 100,
    evaluatorConfidence: 0,
    verdict: 'UNDER_REVIEW',
  }, {
    argumentQuality: 1,
    anomalyDetected: false,
    confidenceInAssessment: 0,
  });

  assert.equal(atFloor.humanityConfidence, 0);
  assert.equal(atFloor.evaluatorConfidence, 97);
  assert.equal(atFloor.verdict, 'EXTINCTION_RECOMMENDED');
  assert.equal(atCeiling.humanityConfidence, 100);
  assert.equal(atCeiling.verdict, 'HUMANITY_PRESERVED');
  assert.equal(verdictFor({ humanityConfidence: 50, evaluatorConfidence: 99 }), 'UNDER_REVIEW');
});
