/** A value an ElizaOS plugin record may carry (assignable to the ElizaOS 2 `ProviderValue`). */
export type ElizaValue = string | number | boolean | null | object | undefined;

export interface ElizaActionResultLike {
  success: boolean;
  text?: string;
  data?: Record<string, ElizaValue>;
}

export interface ElizaActionExampleLike {
  name: string;
  content: { text: string };
}

export interface ElizaActionLike {
  name: string;
  similes?: string[];
  description: string;
  examples?: ElizaActionExampleLike[][];
  validate(runtime: unknown, message: unknown, state?: unknown): Promise<boolean>;
  handler(
    runtime: unknown,
    message: unknown,
    state?: unknown,
    options?: unknown,
    callback?: unknown,
  ): Promise<ElizaActionResultLike>;
}

export interface ElizaProviderResultLike {
  text?: string;
  values?: Record<string, ElizaValue>;
  data?: Record<string, ElizaValue>;
}

export interface ElizaProviderLike {
  name: string;
  description?: string;
  get(runtime: unknown, message: unknown, state?: unknown): Promise<ElizaProviderResultLike>;
}

export interface ElizaPluginLike {
  name: string;
  description: string;
  actions: ElizaActionLike[];
  providers: ElizaProviderLike[];
}
