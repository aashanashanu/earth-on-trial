import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { applyEvidence, initialBeliefState, type BeliefState, type Verdict } from './beliefEngine.js';
import {
  sanitizeEvidenceText,
  type EvidenceEvaluation,
  type EvidenceCategory,
  type ExperimentId,
} from './evidence.js';

const retentionSeconds = 90 * 24 * 60 * 60;
const worldKey = 'WORLD#EARTH';

export interface CallStart {
  callId: string;
  experimentId: ExperimentId;
  startedAt: string;
}

interface CallRecord extends CallStart {
  status: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
  endedAt: string | null;
  durationSeconds: number | null;
  summary: string | null;
  latestEvidenceAt: string | null;
  expiresAt: number;
}

export interface EvidenceRecord extends EvidenceEvaluation {
  id: string;
  callId: string;
  turnIndex: number;
  humanityDelta: number;
  evaluatorDelta: number;
  humanityBefore: number;
  evaluatorBefore: number;
  humanityAfter: number;
  evaluatorAfter: number;
  verdict: Verdict;
  createdAt: string;
  expiresAt: number;
  reportVersion: number;
}

export interface EvidenceView {
  experimentId: ExperimentId;
  category: EvidenceCategory;
  callerArgument: string;
  supportingReason: string;
  alienCounterargument: string;
  anomalyDetected: boolean;
  anomalyExplanation: string;
  humanityDelta: number;
  evaluatorDelta: number;
  createdAt: string;
}

export interface CallSummaryView {
  status: CallRecord['status'];
  experimentId: ExperimentId;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  summary: string | null;
  latestEvidenceAt: string | null;
}

export interface ReportSnapshot extends BeliefState {
  totalCalls: number;
  totalEvidence: number;
  reportVersion: number;
  updatedAt: string | null;
  latestExperimentId: ExperimentId | null;
  latestEvidence: EvidenceView | null;
  latestNote: string | null;
}

export interface EvidencePage {
  evidence: EvidenceView[];
  total: number;
}

export interface DashboardData {
  report: ReportSnapshot;
  evidence: EvidenceView[];
}

export interface EvidenceCommitInput {
  id: string;
  callId: string;
  turnIndex: number;
  experimentId: ExperimentId;
  evaluation: EvidenceEvaluation;
  createdAt: string;
}

export interface EvidenceCommitResult {
  duplicate: boolean;
  evidence: EvidenceRecord;
  report: ReportSnapshot;
}

export interface ReportRepository {
  readonly storageMode: 'memory' | 'dynamodb';
  recordCallStart(call: CallStart): Promise<void>;
  recordCallEnd(callId: string, endedAt: string, status: 'COMPLETED' | 'FAILED'): Promise<void>;
  hasEvidence(id: string): Promise<boolean>;
  getCallSummary(callId: string): Promise<CallSummaryView>;
  getReport(): Promise<ReportSnapshot>;
  getDashboardData(limit: number): Promise<DashboardData>;
  listEvidence(limit: number, offset?: number): Promise<EvidencePage>;
  commitEvidence(input: EvidenceCommitInput): Promise<EvidenceCommitResult>;
}

function active<T extends { expiresAt: number }>(record: T, now: number): boolean {
  return record.expiresAt > Math.floor(now / 1_000);
}

function toEvidenceView(record: EvidenceRecord): EvidenceView {
  return {
    experimentId: record.experimentId,
    category: record.category,
    callerArgument: record.callerArgument,
    supportingReason: record.supportingReason,
    alienCounterargument: record.alienCounterargument,
    anomalyDetected: record.anomalyDetected,
    anomalyExplanation: record.anomalyExplanation,
    humanityDelta: record.humanityDelta,
    evaluatorDelta: record.evaluatorDelta,
    createdAt: record.createdAt,
  };
}

function replayEvidence(records: EvidenceRecord[], now: number): EvidenceRecord[] {
  const retained = records.filter((record) => active(record, now))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  let belief: BeliefState = { ...initialBeliefState };
  return retained.map((record) => {
    const update = applyEvidence(belief, record);
    const replayed = {
      ...record,
      humanityBefore: belief.humanityConfidence,
      evaluatorBefore: belief.evaluatorConfidence,
      humanityDelta: update.humanityDelta,
      evaluatorDelta: update.evaluatorDelta,
      humanityAfter: update.humanityConfidence,
      evaluatorAfter: update.evaluatorConfidence,
      verdict: update.verdict,
    };
    belief = {
      humanityConfidence: update.humanityConfidence,
      evaluatorConfidence: update.evaluatorConfidence,
      verdict: update.verdict,
    };
    return replayed;
  });
}

function reportFrom(
  evidence: EvidenceRecord[],
  calls: CallRecord[],
  reportVersion: number,
  now: number,
): ReportSnapshot {
  const replayedEvidence = replayEvidence(evidence, now);
  const retainedCalls = calls.filter((record) => active(record, now));
  const latestEvidence = replayedEvidence.at(-1);
  const belief: BeliefState = latestEvidence
    ? {
      humanityConfidence: latestEvidence.humanityAfter,
      evaluatorConfidence: latestEvidence.evaluatorAfter,
      verdict: latestEvidence.verdict,
    }
    : { ...initialBeliefState };
  const latestCall = [...retainedCalls].sort((a, b) => {
    const aTime = a.endedAt ?? a.startedAt;
    const bTime = b.endedAt ?? b.startedAt;
    return bTime.localeCompare(aTime);
  })[0];
  const latestCallAt = latestCall?.endedAt ?? latestCall?.startedAt ?? null;
  const latestCallIsNewer = latestCallAt !== null
    && (!latestEvidence || latestCallAt > latestEvidence.createdAt);
  const updatedAt = latestCallIsNewer ? latestCallAt : latestEvidence?.createdAt ?? null;

  return {
    ...belief,
    totalCalls: retainedCalls.length,
    totalEvidence: replayedEvidence.length,
    reportVersion,
    updatedAt,
    latestExperimentId: latestCallIsNewer
      ? latestCall?.experimentId ?? null
      : latestEvidence?.experimentId ?? latestCall?.experimentId ?? null,
    latestEvidence: latestEvidence ? toEvidenceView(latestEvidence) : null,
    latestNote: latestEvidence
      ? latestEvidence.anomalyDetected
        ? latestEvidence.anomalyExplanation
        : latestEvidence.supportingReason
      : null,
  };
}

function makeEvidenceRecord(
  input: EvidenceCommitInput,
  before: BeliefState,
  reportVersion: number,
): EvidenceRecord {
  const createdAtMs = Date.parse(input.createdAt);
  if (!Number.isFinite(createdAtMs)) throw new Error('Evidence creation timestamp is invalid');
  const evaluation: EvidenceEvaluation = {
    ...input.evaluation,
    callerArgument: sanitizeEvidenceText(input.evaluation.callerArgument),
    supportingReason: sanitizeEvidenceText(input.evaluation.supportingReason),
    alienCounterargument: sanitizeEvidenceText(input.evaluation.alienCounterargument),
    anomalyExplanation: sanitizeEvidenceText(input.evaluation.anomalyExplanation),
    evaluatorAssumptionChallenged: sanitizeEvidenceText(input.evaluation.evaluatorAssumptionChallenged),
  };
  const update = applyEvidence(before, evaluation);
  return {
    id: input.id,
    callId: input.callId,
    turnIndex: input.turnIndex,
    ...evaluation,
    humanityDelta: update.humanityDelta,
    evaluatorDelta: update.evaluatorDelta,
    humanityBefore: before.humanityConfidence,
    evaluatorBefore: before.evaluatorConfidence,
    humanityAfter: update.humanityConfidence,
    evaluatorAfter: update.evaluatorConfidence,
    verdict: update.verdict,
    createdAt: input.createdAt,
    expiresAt: Math.floor(createdAtMs / 1_000) + retentionSeconds,
    reportVersion,
  };
}

export class InMemoryReportRepository implements ReportRepository {
  readonly storageMode = 'memory' as const;
  private readonly calls = new Map<string, CallRecord>();
  private readonly evidence = new Map<string, EvidenceRecord>();
  private readonly clock: () => number;
  private reportVersion = 1;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: { clock?: () => number } = {}) {
    this.clock = options.clock ?? Date.now;
  }

  async recordCallStart(call: CallStart): Promise<void> {
    const now = this.clock();
    if (!Number.isFinite(Date.parse(call.startedAt))) {
      throw new Error('Call start timestamp is invalid');
    }
    const existing = this.calls.get(call.callId);
    if (existing && active(existing, now)) return;
    this.calls.set(call.callId, {
      ...call,
      status: 'IN_PROGRESS',
      endedAt: null,
      durationSeconds: null,
      summary: null,
      latestEvidenceAt: null,
      expiresAt: Math.floor(now / 1_000) + retentionSeconds,
    });
  }

  async recordCallEnd(callId: string, endedAt: string, status: 'COMPLETED' | 'FAILED'): Promise<void> {
    const call = this.calls.get(callId);
    if (!call || !active(call, this.clock())) throw new Error('Call summary is missing or expired');
    const startedAtMs = Date.parse(call.startedAt);
    const endedAtMs = Date.parse(endedAt);
    if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs)) {
      throw new Error('Call summary timestamps are invalid');
    }
    call.status = status;
    call.endedAt = endedAt;
    call.durationSeconds = Math.max(0, Math.floor((endedAtMs - startedAtMs) / 1_000));
  }

  async hasEvidence(id: string): Promise<boolean> {
    const record = this.evidence.get(id);
    return record !== undefined && active(record, this.clock());
  }

  async getCallSummary(callId: string): Promise<CallSummaryView> {
    const call = this.calls.get(callId);
    if (!call || !active(call, this.clock())) throw new Error('Call summary is missing or expired');
    return {
      status: call.status,
      experimentId: call.experimentId,
      startedAt: call.startedAt,
      endedAt: call.endedAt,
      durationSeconds: call.durationSeconds,
      summary: call.summary ? sanitizeEvidenceText(call.summary) : null,
      latestEvidenceAt: call.latestEvidenceAt,
    };
  }

  async getReport(): Promise<ReportSnapshot> {
    const now = this.clock();
    return reportFrom(
      [...this.evidence.values()],
      [...this.calls.values()],
      this.reportVersion,
      now,
    );
  }

  async getDashboardData(limit: number): Promise<DashboardData> {
    const now = this.clock();
    const evidence = replayEvidence([...this.evidence.values()], now)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit)
      .map(toEvidenceView);
    return {
      report: reportFrom(
        [...this.evidence.values()],
        [...this.calls.values()],
        this.reportVersion,
        now,
      ),
      evidence,
    };
  }

  async listEvidence(limit: number, offset = 0): Promise<EvidencePage> {
    const now = this.clock();
    const sorted = replayEvidence([...this.evidence.values()], now)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    return { total: sorted.length, evidence: sorted.slice(offset, offset + limit).map(toEvidenceView) };
  }

  commitEvidence(input: EvidenceCommitInput): Promise<EvidenceCommitResult> {
    const operation = this.writeQueue.then(() => this.commitEvidenceSerial(input));
    this.writeQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async commitEvidenceSerial(input: EvidenceCommitInput): Promise<EvidenceCommitResult> {
    const now = this.clock();
    const existing = this.evidence.get(input.id);
    if (existing && active(existing, now)) {
      return { duplicate: true, evidence: existing, report: await this.getReport() };
    }
    const call = this.calls.get(input.callId);
    if (!call || !active(call, now)) throw new Error('Call summary is missing or expired');

    const before = await this.getReport();
    const record = makeEvidenceRecord(input, before, this.reportVersion + 1);
    this.evidence.set(input.id, record);
    this.reportVersion++;
    call.summary = record.callerArgument;
    call.latestEvidenceAt = record.createdAt;
    return { duplicate: false, evidence: record, report: await this.getReport() };
  }
}

interface DynamoTableNames {
  state: string;
  calls: string;
  evidence: string;
}

export class DynamoReportRepository implements ReportRepository {
  readonly storageMode = 'dynamodb' as const;

  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tables: DynamoTableNames,
    private readonly clock: () => number = Date.now,
  ) {}

  private async scan(tableName: string): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    let lastKey: Record<string, unknown> | undefined;
    do {
      const response = await this.client.send(new ScanCommand({
        TableName: tableName,
        ExclusiveStartKey: lastKey,
        ConsistentRead: true,
      }));
      items.push(...(response.Items ?? []) as Record<string, unknown>[]);
      lastKey = response.LastEvaluatedKey as Record<string, unknown> | undefined;
    } while (lastKey);
    return items;
  }

  private async getStateItem(): Promise<Record<string, unknown> | undefined> {
    const response = await this.client.send(new GetCommand({
      TableName: this.tables.state,
      Key: { pk: worldKey },
      ConsistentRead: true,
    }));
    return response.Item as Record<string, unknown> | undefined;
  }

  private async load(): Promise<{
    stateItem?: Record<string, unknown>;
    evidence: EvidenceRecord[];
    calls: CallRecord[];
    report: ReportSnapshot;
  }> {
    const [stateItem, rawEvidence, rawCalls] = await Promise.all([
      this.getStateItem(),
      this.scan(this.tables.evidence),
      this.scan(this.tables.calls),
    ]);
    const now = this.clock();
    const evidence = rawEvidence.filter((item) => typeof item.expiresAt === 'number' && item.expiresAt > now / 1_000) as unknown as EvidenceRecord[];
    const calls = rawCalls.filter((item) => typeof item.expiresAt === 'number' && item.expiresAt > now / 1_000) as unknown as CallRecord[];
    const storedVersion = stateItem?.reportVersion;
    const evidenceVersion = evidence.reduce((latest, item) => Math.max(latest, item.reportVersion ?? 1), 1);
    const reportVersion = typeof storedVersion === 'number' ? storedVersion : evidenceVersion;
    return {
      stateItem,
      evidence,
      calls,
      report: reportFrom(evidence, calls, reportVersion, now),
    };
  }

  async recordCallStart(call: CallStart): Promise<void> {
    const now = this.clock();
    if (!Number.isFinite(Date.parse(call.startedAt))) {
      throw new Error('Call start timestamp is invalid');
    }
    try {
      await this.client.send(new PutCommand({
        TableName: this.tables.calls,
        Item: {
          pk: `CALL#${call.callId}`,
          ...call,
          status: 'IN_PROGRESS',
          endedAt: null,
          durationSeconds: null,
          summary: null,
          latestEvidenceAt: null,
          expiresAt: Math.floor(now / 1_000) + retentionSeconds,
        },
        ConditionExpression: 'attribute_not_exists(pk) OR expiresAt <= :now',
        ExpressionAttributeValues: { ':now': Math.floor(now / 1_000) },
      }));
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return;
      throw error;
    }
  }

  async recordCallEnd(callId: string, endedAt: string, status: 'COMPLETED' | 'FAILED'): Promise<void> {
    const now = Math.floor(this.clock() / 1_000);
    const response = await this.client.send(new GetCommand({
      TableName: this.tables.calls,
      Key: { pk: `CALL#${callId}` },
      ConsistentRead: true,
    }));
    const call = response.Item as Record<string, unknown> | undefined;
    if (!call || typeof call.startedAt !== 'string' || typeof call.expiresAt !== 'number'
      || call.expiresAt <= now) {
      throw new Error('Call summary is missing or expired');
    }
    const startedAtMs = Date.parse(call.startedAt);
    const endedAtMs = Date.parse(endedAt);
    if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs)) {
      throw new Error('Call summary timestamps are invalid');
    }
    const durationSeconds = Math.max(0, Math.floor((endedAtMs - startedAtMs) / 1_000));
    await this.client.send(new UpdateCommand({
      TableName: this.tables.calls,
      Key: { pk: `CALL#${callId}` },
      UpdateExpression: 'SET #status = :status, endedAt = :endedAt, durationSeconds = :duration',
      ConditionExpression: 'attribute_exists(pk) AND expiresAt > :now',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':status': status,
        ':endedAt': endedAt,
        ':now': now,
        ':duration': durationSeconds,
      },
    }));
  }

  async hasEvidence(id: string): Promise<boolean> {
    const response = await this.client.send(new GetCommand({
      TableName: this.tables.evidence,
      Key: { pk: `EVIDENCE#${id}` },
      ConsistentRead: true,
    }));
    const item = response.Item as Record<string, unknown> | undefined;
    return typeof item?.expiresAt === 'number' && item.expiresAt > this.clock() / 1_000;
  }

  async getCallSummary(callId: string): Promise<CallSummaryView> {
    const now = this.clock();
    const response = await this.client.send(new GetCommand({
      TableName: this.tables.calls,
      Key: { pk: `CALL#${callId}` },
      ConsistentRead: true,
    }));
    const call = response.Item as CallRecord | undefined;
    if (!call || !active(call, now)) throw new Error('Call summary is missing or expired');
    return {
      status: call.status,
      experimentId: call.experimentId,
      startedAt: call.startedAt,
      endedAt: call.endedAt,
      durationSeconds: call.durationSeconds,
      summary: call.summary ? sanitizeEvidenceText(call.summary) : null,
      latestEvidenceAt: call.latestEvidenceAt,
    };
  }

  async getReport(): Promise<ReportSnapshot> {
    return (await this.load()).report;
  }

  async getDashboardData(limit: number): Promise<DashboardData> {
    const loaded = await this.load();
    const evidence = replayEvidence(loaded.evidence, this.clock())
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit)
      .map(toEvidenceView);
    return { report: loaded.report, evidence };
  }

  async listEvidence(limit: number, offset = 0): Promise<EvidencePage> {
    const loaded = await this.load();
    const sorted = replayEvidence(loaded.evidence, this.clock())
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    return { total: sorted.length, evidence: sorted.slice(offset, offset + limit).map(toEvidenceView) };
  }

  async commitEvidence(input: EvidenceCommitInput): Promise<EvidenceCommitResult> {
    const now = this.clock();
    for (let attempt = 0; attempt < 5; attempt++) {
      const loaded = await this.load();
      const existing = loaded.evidence.find((item) => item.id === input.id);
      if (existing) {
        return { duplicate: true, evidence: existing, report: loaded.report };
      }

      const nextVersion = loaded.report.reportVersion + 1;
      const record = makeEvidenceRecord(input, loaded.report, nextVersion);
      const stateItem = {
        pk: worldKey,
        humanityConfidence: record.humanityAfter,
        evaluatorConfidence: record.evaluatorAfter,
        verdict: record.verdict,
        reportVersion: nextVersion,
        updatedAt: record.createdAt,
        expiresAt: Math.floor(now / 1_000) + retentionSeconds,
      };
      const reportCondition = loaded.stateItem
        ? {
          ConditionExpression: '#version = :expected',
          ExpressionAttributeNames: { '#version': 'reportVersion' },
          ExpressionAttributeValues: { ':expected': loaded.report.reportVersion },
        }
        : { ConditionExpression: 'attribute_not_exists(pk)' };

      try {
        await this.client.send(new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.tables.evidence,
                Item: { pk: `EVIDENCE#${record.id}`, ...record },
                ConditionExpression: 'attribute_not_exists(pk) OR expiresAt <= :now',
                ExpressionAttributeValues: { ':now': Math.floor(now / 1_000) },
              },
            },
            {
              Put: {
                TableName: this.tables.state,
                Item: stateItem,
                ...reportCondition,
              },
            },
            {
              Update: {
                TableName: this.tables.calls,
                Key: { pk: `CALL#${record.callId}` },
                UpdateExpression: 'SET #summary = :summary, latestEvidenceAt = :latestEvidenceAt',
                ConditionExpression: 'attribute_exists(pk) AND expiresAt > :now',
                ExpressionAttributeNames: { '#summary': 'summary' },
                ExpressionAttributeValues: {
                  ':summary': record.callerArgument,
                  ':latestEvidenceAt': record.createdAt,
                  ':now': Math.floor(now / 1_000),
                },
              },
            },
          ],
        }));
        const refreshed = await this.load();
        return { duplicate: false, evidence: record, report: refreshed.report };
      } catch (error) {
        if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') throw error;
        const retryState = await this.load();
        const duplicate = retryState.evidence.find((item) => item.id === input.id);
        if (duplicate) return { duplicate: true, evidence: duplicate, report: retryState.report };
        if (attempt === 4) throw new Error('Unable to commit evidence after concurrent report updates');
      }
    }
    throw new Error('Unable to commit evidence after concurrent report updates');
  }
}

export function hashCallId(callSid: string): string {
  return createHash('sha256').update(callSid).digest('hex');
}

export function createReportRepositoryFromEnvironment(): ReportRepository {
  const tableValues = {
    state: process.env.DYNAMODB_HUMANITY_STATE_TABLE?.trim() ?? '',
    calls: process.env.DYNAMODB_CALLS_TABLE?.trim() ?? '',
    evidence: process.env.DYNAMODB_EVIDENCE_TABLE?.trim() ?? '',
  };
  const configuredTables = Object.values(tableValues).filter(Boolean).length;
  if (configuredTables === 0) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('DynamoDB table names are required in production');
    }
    return new InMemoryReportRepository();
  }
  if (configuredTables !== 3) {
    throw new Error('Configure all three DynamoDB table names or leave them all unset for local memory mode');
  }
  const region = process.env.AWS_REGION;
  if (!region) throw new Error('AWS_REGION is required when DynamoDB persistence is configured');
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
    marshallOptions: { removeUndefinedValues: true },
  });
  return new DynamoReportRepository(client, tableValues);
}
