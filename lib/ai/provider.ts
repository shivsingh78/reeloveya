/** Vendor boundary: implement this to add another model provider. */
export interface LlmRequest { model: string; system: string; user: string; schemaName: string; schema: object; maxOutputTokens: number }
export interface LlmResult { text: string; inputTokens: number; outputTokens: number }
export interface LlmProvider { name: string; complete(req: LlmRequest): Promise<LlmResult> }

export class LlmError extends Error {
  billable: boolean; retryable: boolean;
  constructor(message: string, billable = false, retryable = false) { super(message); this.billable = billable; this.retryable = retryable; }
}
