import { createHash } from 'node:crypto';
import { isMeaningfulTurn, type EvidenceEvaluator, type ExperimentId } from './evidence.js';
import type { EvidenceCommitResult, ReportRepository } from './reportRepository.js';
import { hashCallId } from './reportRepository.js';

export interface CompletedCallerTurn {
  callSid: string;
  experimentId: ExperimentId;
  turnIndex: number;
  callerTurn: string;
}

export function createEvidenceProcessor(options: {
  evaluator: EvidenceEvaluator;
  repository: ReportRepository;
  timeoutMs?: number;
}) {
  return {
    async process(turn: CompletedCallerTurn): Promise<EvidenceCommitResult | undefined> {
      if (!isMeaningfulTurn(turn.callerTurn)) return undefined;
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(new Error('Evidence evaluation timed out')),
        options.timeoutMs ?? 20_000,
      );
      const callId = hashCallId(turn.callSid);
      const id = createHash('sha256')
        .update(`${callId}:${turn.turnIndex}`)
        .digest('hex');
      try {
        if (await options.repository.hasEvidence(id)) return undefined;
        const evaluation = await options.evaluator.evaluate({
          experimentId: turn.experimentId,
          callerTurn: turn.callerTurn.slice(0, 1_200),
          signal: controller.signal,
        });
        return await options.repository.commitEvidence({
          id,
          callId,
          turnIndex: turn.turnIndex,
          experimentId: turn.experimentId,
          evaluation,
          createdAt: new Date().toISOString(),
        });
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
