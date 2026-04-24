import Anthropic from '@anthropic-ai/sdk';
import type {
  Claim,
  Verdict,
  VerdictLabel,
  VerdictSource,
  VerdictSynthesisSource,
} from '@truthlayer/types';
import type { Passage } from '../retrieval/types.js';
import { VERDICT_SYSTEM_PROMPT } from './prompts.js';

export type RelatedPrior = {
  claim: Claim;
  verdict: Verdict;
  synthesisedBy: VerdictSynthesisSource;
};

const DEFAULT_MODEL = 'claude-sonnet-4-6';
const MAX_TOKENS = 2048;
const SNIPPET_LIMIT = 600;

const VERDICT_LABELS: ReadonlySet<VerdictLabel> = new Set([
  'true',
  'mostly_true',
  'mixed',
  'mostly_false',
  'false',
  'unverifiable',
]);

export type SynthesiserUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
};

export type SynthesiseResult = {
  verdict: Verdict;
  usage: SynthesiserUsage;
};

export type ClaudeSonnetSynthesiserOptions = {
  apiKey: string;
  model?: string;
  client?: Anthropic;
};

export class ClaudeSonnetSynthesiser {
  private readonly client: Anthropic;
  private readonly model: string;

  constructor(options: ClaudeSonnetSynthesiserOptions) {
    this.client = options.client ?? new Anthropic({ apiKey: options.apiKey });
    this.model = options.model ?? DEFAULT_MODEL;
  }

  async synthesise(
    claim: Claim,
    passages: Passage[],
    options: {
      context?: string;
      topic?: string | null;
      relatedPriors?: RelatedPrior[];
    } = {},
  ): Promise<SynthesiseResult> {
    if (passages.length === 0) {
      return {
        verdict: unverifiableWithoutEvidence(claim.id),
        usage: zeroUsage(),
      };
    }

    const userMessage = buildUserMessage(
      claim,
      passages,
      options.context,
      options.topic ?? undefined,
      options.relatedPriors ?? [],
    );

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: MAX_TOKENS,
      temperature: 0,
      system: [
        {
          type: 'text',
          text: VERDICT_SYSTEM_PROMPT,
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages: [{ role: 'user', content: userMessage }],
    });

    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();

    const verdict = parseVerdict(text, claim.id, passages);

    return {
      verdict,
      usage: {
        inputTokens: response.usage.input_tokens ?? 0,
        outputTokens: response.usage.output_tokens ?? 0,
        cacheReadInputTokens: response.usage.cache_read_input_tokens ?? 0,
        cacheCreationInputTokens:
          response.usage.cache_creation_input_tokens ?? 0,
      },
    };
  }
}

export function buildUserMessage(
  claim: Claim,
  passages: Passage[],
  context: string | undefined = undefined,
  topic: string | undefined = undefined,
  relatedPriors: RelatedPrior[] = [],
): string {
  const lines: string[] = [];
  lines.push(`Claim: "${claim.normalisedClaim || claim.rawSentence}"`);
  lines.push('');
  if (topic && topic.trim().length > 0) {
    lines.push(`Conversation topic: ${topic.trim()}`);
    lines.push('');
  }
  if (context && context.trim().length > 0) {
    lines.push('Conversation context (prior transcript — for disambiguation only):');
    lines.push(context);
    lines.push('');
  }
  if (relatedPriors.length > 0) {
    lines.push('Related prior verdicts (for consistency / dissent checks — do NOT treat as evidence):');
    relatedPriors.forEach((rp, i) => {
      const n = i + 1;
      const priorClaim = rp.claim.normalisedClaim || rp.claim.rawSentence;
      lines.push(
        `(${n}) [${rp.verdict.verdict} conf=${rp.verdict.confidence} via=${rp.synthesisedBy}] "${priorClaim}" — ${rp.verdict.oneLineJustification}`,
      );
    });
    lines.push('');
  }
  lines.push('Retrieved passages:');
  passages.forEach((p, i) => {
    const idx = i + 1;
    const meta = [
      p.publisher,
      p.publishedAt ?? 'no date',
      p.url,
      `tier=${p.tier}`,
    ].join(' | ');
    const snippet = p.snippet.slice(0, SNIPPET_LIMIT);
    lines.push(`[${idx}] ${meta}`);
    lines.push(snippet);
    lines.push('');
  });
  return lines.join('\n');
}

export function parseVerdict(
  text: string,
  claimId: string,
  passages: Passage[],
): Verdict {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFences(text));
  } catch (err) {
    throw new Error(
      `synthesiser: failed to parse JSON response: ${
        err instanceof Error ? err.message : String(err)
      }. Raw: ${text.slice(0, 300)}`,
    );
  }
  if (!isRecord(parsed)) {
    throw new Error('synthesiser: expected a JSON object');
  }

  const label = VERDICT_LABELS.has(parsed.verdict as VerdictLabel)
    ? (parsed.verdict as VerdictLabel)
    : 'unverifiable';

  const confidence = clamp(Number(parsed.confidence) || 0, 0, 100);

  const oneLineJustification =
    typeof parsed.one_line_justification === 'string'
      ? parsed.one_line_justification.trim()
      : '';

  const reasoningBullets = Array.isArray(parsed.reasoning_bullets)
    ? parsed.reasoning_bullets
        .filter(
          (s): s is string => typeof s === 'string' && s.trim().length > 0,
        )
        .map((s) => s.trim())
    : [];

  const sourceIndices = Array.isArray(parsed.sources) ? parsed.sources : [];
  const sources = resolveSources(sourceIndices, passages);

  const missingContext =
    typeof parsed.missing_context === 'string' && parsed.missing_context.trim()
      ? parsed.missing_context.trim()
      : null;

  const caveats =
    typeof parsed.caveats === 'string' && parsed.caveats.trim()
      ? parsed.caveats.trim()
      : null;

  return {
    claimId,
    verdict: label,
    confidence,
    oneLineJustification,
    reasoningBullets,
    sources,
    missingContext,
    caveats,
    synthesisedAt: Date.now(),
  };
}

function resolveSources(
  indices: unknown[],
  passages: Passage[],
): VerdictSource[] {
  const seen = new Set<number>();
  const out: VerdictSource[] = [];
  for (const raw of indices) {
    const idx = Number(raw);
    if (!Number.isInteger(idx)) continue;
    if (idx < 1 || idx > passages.length) continue;
    if (seen.has(idx)) continue;
    seen.add(idx);
    const p = passages[idx - 1];
    if (!p) continue;
    out.push({
      url: p.url,
      publisher: p.publisher,
      title: p.title,
      publishedAt: p.publishedAt,
      snippet: p.snippet,
      tier: p.tier,
    });
  }
  return out;
}

function unverifiableWithoutEvidence(claimId: string): Verdict {
  return {
    claimId,
    verdict: 'unverifiable',
    confidence: 0,
    oneLineJustification: 'No supporting passages retrieved.',
    reasoningBullets: [
      'Retrieval returned no passages; evidence is insufficient to rule on the claim.',
    ],
    sources: [],
    missingContext: null,
    caveats: null,
    synthesisedAt: Date.now(),
  };
}

function zeroUsage(): SynthesiserUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
  };
}

function stripCodeFences(text: string): string {
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return fenced?.[1]?.trim() ?? text;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
