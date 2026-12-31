export function answer(task: string, user: string): any;
export function startMockOllama(options?: { model?: string; behave?: (body: any) => any }): Promise<{ url: string; requests: any[]; close(): Promise<void> }>;
