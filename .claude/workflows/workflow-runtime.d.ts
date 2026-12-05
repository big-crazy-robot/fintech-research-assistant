/**
 * Ambient declarations for the Workflow script runtime.
 *
 * A file in this folder is NOT an ES module, however much it looks like one. The
 * Workflow tool reads the script, strips the `meta` export, and runs the rest as the
 * body of an async function with these values injected as parameters. Nothing here is
 * imported and nothing here exists at module scope.
 *
 * Without this file an editor analyses the script as an ordinary module and reports
 * every injected global as an undefined name — around 40 errors per workflow, none of
 * them real, which is enough noise to hide a genuine one. `.claude` is in no tsconfig,
 * so the jsconfig.json beside the scripts puts this file in scope for them.
 *
 * The one diagnostic this cannot silence is the top-level `return` (TS1108). It is
 * legal — the script body IS a function body — but it is a grammar-level error that no
 * declaration or comment suppresses. One per top-level return, and they are expected.
 *
 * Source of truth for these signatures is the `workflow-authoring` skill. If the two
 * disagree, the skill is right and this file is stale.
 */

declare global {
  /** Reasoning effort for one agent call. Omit to inherit the session's. */
  type WorkflowEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

  interface WorkflowAgentOptions {
    /** Display label in the progress tree. */
    label?: string;
    /** Progress group. Set explicitly inside parallel()/pipeline() stages to avoid racing on phase() state. */
    phase?: string;
    /** JSON Schema. Supplied → the agent is forced to return a validated object instead of text. */
    schema?: Record<string, unknown>;
    /** Model override. Omit to inherit the session model — that is almost always right. */
    model?: string;
    /** Reasoning effort override. 'low' for mechanical stages, higher only for the hardest ones. */
    effort?: WorkflowEffort;
    /** Runs the agent in a fresh git worktree. Expensive — only when agents mutate files in parallel. */
    isolation?: 'worktree';
    /** A custom subagent type from the same registry the Agent tool uses. */
    agentType?: string;
  }

  /**
   * Spawn a subagent. Returns its final text, or the validated object when `schema` is
   * given. Returns null if the user skipped it or it died after retries — filter before use.
   */
  function agent(prompt: string, opts?: WorkflowAgentOptions): Promise<any>;

  /**
   * Run each item through every stage independently, with NO barrier between stages.
   * The default for multi-stage work. Each stage receives (prevResult, originalItem, index).
   */
  function pipeline(
    items: any[],
    ...stages: Array<(prev: any, item: any, index: number) => any>
  ): Promise<any[]>;

  /**
   * Run thunks concurrently and await all of them. A BARRIER — only correct when a later
   * stage genuinely needs every earlier result at once. A thunk that throws resolves to null.
   */
  function parallel(thunks: Array<() => Promise<any>>): Promise<any[]>;

  /** Emit a progress line above the progress tree. */
  function log(message: string): void;

  /** Start a new phase; later agent() calls group under this title. */
  function phase(title: string): void;

  /** Run another workflow inline and return its result. Nesting is one level only. */
  function workflow(nameOrRef: string | { scriptPath: string }, args?: any): Promise<any>;

  /** Whatever was passed as the Workflow tool's `args` input, verbatim. */
  const args: any;

  /**
   * The turn's token target. `total` is null when the user set none, in which case
   * `remaining()` is Infinity — guard on `total` before looping on it.
   */
  const budget: {
    total: number | null;
    spent(): number;
    remaining(): number;
  };
}

export {};
