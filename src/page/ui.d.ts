export interface ConfigState {
  schema: any;
  stored: Record<string, unknown>;
  listeners: ((key: string | null, value: unknown, all: Record<string, unknown>) => void)[];
  actions: Map<string, () => unknown>;
}

export interface UiHandle {
  open(focusId?: string): Promise<void>;
  close(): void;
  helpers: Readonly<Record<string, (...args: any[]) => any>>;
}

export function installConfigUi(ctx: {
  bridge: any;
  version: string;
  problems: () => { id: string; title: string; message: string }[];
  state: (id: string) => ConfigState;
  effective: (st: ConfigState) => Record<string, unknown>;
  onChanged: (fn: (id: string, key: string | null) => void) => void;
}): UiHandle;
