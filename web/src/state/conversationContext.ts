import type { OntologySeed } from '../types';

export interface SuspendedPlan {
  goal: string;
  originalQuery: string;
  entityId?: string;
  remainingSteps: { title: string; command: string; optional?: boolean }[];
  completedSummary: string[];
  ranCommands: string[];
}

/**
 * 1:1 port of Android's ConversationContext.kt:
 * Tracks human-like working memory across turns — active focus entity, topic stack for
 * mid-flow topic switches ("back to Infosys"), and suspended multi-step plans ("continue").
 */
export class ConversationContext {
  private focusStack: OntologySeed[] = [];
  private suspended: SuspendedPlan | null = null;
  private recentCommands: string[] = [];

  recordTurn(entities: OntologySeed[], command?: string): void {
    for (const e of entities) {
      this.focusStack = [e, ...this.focusStack.filter((x) => x.id !== e.id)].slice(0, 8);
    }
    if (command) {
      this.recentCommands = [command, ...this.recentCommands.filter((c) => c !== command)].slice(0, 20);
    }
  }

  get active(): OntologySeed | undefined {
    return this.focusStack[0];
  }

  get stack(): readonly OntologySeed[] {
    return this.focusStack;
  }

  get seenCommandIds(): Set<string> {
    return new Set(this.recentCommands.map((c) => c.replace(/^\//, '').split(' ')[0].toLowerCase()));
  }

  suspendPlan(plan: SuspendedPlan): void {
    this.suspended = plan;
  }

  get suspendedPlan(): SuspendedPlan | null {
    return this.suspended;
  }

  clearSuspended(): void {
    this.suspended = null;
  }

  /** Detects "continue" / "resume" or "back to <topic>" mid-flow. */
  detectResumeIntent(text: string): { kind: 'continue' } | { kind: 'back'; target: OntologySeed } | null {
    const t = text.trim().toLowerCase();
    if (/^(continue|resume|go on|keep going|finish that|where were we)\b/.test(t) && this.suspended) {
      return { kind: 'continue' };
    }
    const m = /^(?:go )?back to\s+(.+)$/i.exec(t);
    if (m) {
      const q = m[1].trim().toLowerCase();
      const hit = this.focusStack.find(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.shortName.toLowerCase().includes(q) ||
          (e.symbol && e.symbol.toLowerCase() === q),
      );
      if (hit) return { kind: 'back', target: hit };
    }
    return null;
  }

  resumePills(currentEntityId?: string): string[] {
    const out: string[] = [];
    if (this.suspended) {
      out.push(`▶ Resume ${this.suspended.goal.slice(0, 22)}`);
    }
    const prev = this.focusStack.find((e) => e.id !== currentEntityId);
    if (prev) out.push(`↩ Back to ${prev.shortName}`);
    return out;
  }

  workingMemoryNote(): string {
    const parts: string[] = [];
    if (this.focusStack.length) {
      parts.push(`Active focus: ${this.focusStack.slice(0, 3).map((e) => `${e.shortName}${e.symbol ? ` (${e.symbol})` : ''}`).join(' → ')}`);
    }
    if (this.suspended) {
      parts.push(`Paused workflow: "${this.suspended.goal}" (${this.suspended.remainingSteps.length} steps left)`);
    }
    return parts.join(' | ');
  }

  clear(): void {
    this.focusStack = [];
    this.suspended = null;
    this.recentCommands = [];
  }
}
