import twilio from 'twilio';

type CallStatus = string | null;

export interface CallControl {
  end(callSid: string): Promise<CallStatus>;
  status(callSid: string): Promise<CallStatus>;
}

interface ActiveCall {
  channel: 'phone' | 'browser';
  identity?: string;
  source?: string;
  deadline: number;
  deadlineTimer: NodeJS.Timeout;
  pollTimer: NodeJS.Timeout;
  ending: boolean;
}

interface BrowserGrant {
  expiresAt: number;
  callSid?: string;
}

const terminalStatuses = new Set(['completed', 'busy', 'failed', 'no-answer', 'canceled']);
const pollIntervalMs = 5_000;

export function createTwilioCallControl(accountSid: string, authToken: string): CallControl {
  const client = twilio(accountSid, authToken, { timeout: 5000 });
  return {
    async end(callSid) {
      return (await client.calls(callSid).update({ status: 'completed' })).status;
    },
    async status(callSid) {
      return (await client.calls(callSid).fetch()).status;
    },
  };
}

export class CallGuard {
  private readonly active = new Map<string, ActiveCall>();
  private readonly grants = new Map<string, BrowserGrant>();
  private readonly finished = new Map<string, number>();
  private readonly sourceAdmissions = new Map<string, number[]>();
  private readonly sourceWindowMs = 60_000;
  private readonly maxSourceAdmissions = 3;

  constructor(
    private readonly maxDurationSeconds: number,
    private readonly maxConcurrentCalls: number,
    private readonly control: CallControl,
    private readonly reportError: (message: string) => void,
  ) {
    if (!Number.isSafeInteger(maxDurationSeconds) || maxDurationSeconds < 1 || maxDurationSeconds > 86400
      || !Number.isSafeInteger(maxConcurrentCalls) || maxConcurrentCalls < 1) {
      throw new Error('Call limits must be positive integers; duration must not exceed 86400 seconds');
    }
  }

  registerBrowserGrant(identity: string, expiresAt: number): void {
    this.prune();
    this.grants.set(identity, { expiresAt });
  }

  remainingMs(callSid: string): number | undefined {
    const call = this.active.get(callSid);
    return call ? Math.max(0, call.deadline - Date.now()) : undefined;
  }

  admit(callSid: string, channel: 'phone' | 'browser', identity?: string, source?: string): boolean {
    this.prune();
    const existing = this.active.get(callSid);
    if (existing) {
      return existing.channel === channel && existing.identity === identity;
    }
    if (this.finished.has(callSid) || this.active.size >= this.maxConcurrentCalls) return false;

    const grant = identity ? this.grants.get(identity) : undefined;
    if (channel === 'browser' && (!grant || grant.callSid || grant.expiresAt <= Date.now())) return false;
    if (source) {
      const now = Date.now();
      const recent = (this.sourceAdmissions.get(source) ?? []).filter((time) => time > now - this.sourceWindowMs);
      if (recent.length >= this.maxSourceAdmissions) return false;
      recent.push(now);
      this.sourceAdmissions.set(source, recent);
    }
    if (grant) grant.callSid = callSid;

    const deadline = Date.now() + this.maxDurationSeconds * 1000;
    const deadlineTimer = setTimeout(() => { void this.end(callSid); }, this.maxDurationSeconds * 1000);
    const pollTimer = setInterval(() => { void this.reconcile(callSid); }, pollIntervalMs);
    deadlineTimer.unref();
    pollTimer.unref();
    this.active.set(callSid, { channel, identity, source, deadline, deadlineTimer, pollTimer, ending: false });
    return true;
  }

  async reconcile(callSid: string): Promise<void> {
    const call = this.active.get(callSid);
    if (!call) return;
    if (Date.now() >= call.deadline) {
      await this.end(callSid);
      return;
    }
    try {
      const status = await this.control.status(callSid);
      if (status && terminalStatuses.has(status)) this.finish(callSid);
    } catch {
      this.reportError('Unable to verify call status; retaining its concurrency slot.');
    }
  }

  async end(callSid: string): Promise<void> {
    const call = this.active.get(callSid);
    if (!call || call.ending) return;
    call.ending = true;
    try {
      const status = await this.control.end(callSid);
      if (status && terminalStatuses.has(status)) this.finish(callSid);
      else this.reportError('Twilio did not confirm the call ended; retaining its concurrency slot.');
    } catch {
      this.reportError('Unable to end call at its deadline; retaining its concurrency slot and retrying.');
      try {
        const status = await this.control.status(callSid);
        if (status && terminalStatuses.has(status)) this.finish(callSid);
      } catch {
        this.reportError('Unable to verify call status after termination failed.');
      }
    } finally {
      call.ending = false;
    }
  }

  confirmEnded(callSid: string): void {
    if (this.active.has(callSid)) this.finish(callSid);
  }

  async close(): Promise<void> {
    await Promise.all([...this.active.keys()].map((callSid) => this.end(callSid)));
    for (const call of this.active.values()) {
      clearTimeout(call.deadlineTimer);
      clearInterval(call.pollTimer);
    }
  }

  private finish(callSid: string): void {
    const call = this.active.get(callSid);
    if (!call) return;
    clearTimeout(call.deadlineTimer);
    clearInterval(call.pollTimer);
    this.active.delete(callSid);
    this.finished.set(callSid, Date.now() + 300_000);
  }

  private prune(): void {
    const now = Date.now();
    for (const [identity, grant] of this.grants) {
      if (grant.expiresAt <= now) this.grants.delete(identity);
    }
    for (const [callSid, expiresAt] of this.finished) {
      if (expiresAt <= now) this.finished.delete(callSid);
    }
    for (const [source, admissions] of this.sourceAdmissions) {
      const recent = admissions.filter((time) => time > now - this.sourceWindowMs);
      if (recent.length === 0) this.sourceAdmissions.delete(source);
      else this.sourceAdmissions.set(source, recent);
    }
  }
}
