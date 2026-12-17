import type { EvidenceEvaluation } from './evidence.js';

export type Verdict = 'UNDER_REVIEW' | 'HUMANITY_PRESERVED' | 'EXTINCTION_RECOMMENDED';

export interface BeliefState {
  humanityConfidence: number;
  evaluatorConfidence: number;
  verdict: Verdict;
}

export interface BeliefUpdate extends BeliefState {
  humanityDelta: number;
  evaluatorDelta: number;
}

export const initialBeliefState: Readonly<BeliefState> = {
  humanityConfidence: 30,
  evaluatorConfidence: 91,
  verdict: 'UNDER_REVIEW',
};

const maxDeltaPerEvidence = 3;
const humanityWeight = 3;
const anomalyWeight = 3;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundSymmetrically(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value));
}

export function verdictFor(state: Pick<BeliefState, 'humanityConfidence' | 'evaluatorConfidence'>): Verdict {
  if (state.humanityConfidence >= 70) return 'HUMANITY_PRESERVED';
  if (state.humanityConfidence <= 20 && state.evaluatorConfidence >= 80) return 'EXTINCTION_RECOMMENDED';
  return 'UNDER_REVIEW';
}

export function applyEvidence(
  state: BeliefState,
  evaluation: Pick<EvidenceEvaluation, 'argumentQuality' | 'anomalyDetected' | 'confidenceInAssessment'>,
): BeliefUpdate {
  const humanityDelta = clamp(
    roundSymmetrically(humanityWeight * evaluation.argumentQuality),
    -maxDeltaPerEvidence,
    maxDeltaPerEvidence,
  );
  const assumptionChallenge = evaluation.anomalyDetected ? evaluation.confidenceInAssessment : 0;
  const evaluatorDelta = clamp(
    roundSymmetrically(-anomalyWeight * assumptionChallenge),
    -maxDeltaPerEvidence,
    maxDeltaPerEvidence,
  );
  const humanityConfidence = clamp(state.humanityConfidence + humanityDelta, 0, 100);
  const evaluatorConfidence = clamp(state.evaluatorConfidence + evaluatorDelta, 0, 100);

  return {
    humanityConfidence,
    evaluatorConfidence,
    humanityDelta: humanityConfidence - state.humanityConfidence,
    evaluatorDelta: evaluatorConfidence - state.evaluatorConfidence,
    verdict: verdictFor({ humanityConfidence, evaluatorConfidence }),
  };
}
