import Anthropic from '@anthropic-ai/sdk';
import type { ClaimType } from '@truthlayer/types';
import { CLASSIFIER_SYSTEM_PROMPT } from './prompts.js';
import { TOPIC_INFERENCE_SYSTEM_PROMPT } from '../topic/prompts.js';

const DEFAULT_MODEL = 'claude-haiku-4-5-20251001';
const MAX_TOKENS = 2048;
const TOPIC_MAX_TOKENS = 80;

export type Classification = {
  isClaim: boolean;
  claimType: ClaimType;
  checkWorthiness: number;
  extractedClaim: string;
};

export type ClassifierUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
};

export type ClassifyResult = {
  classifications: Classification[];
  usage: ClassifierUsage;
};

export type ClaudeHaikuClassifierOptions = {
  apiKey: string;
  model?: string;
};

export class ClaudeHaikuClassifier {
  private readonly client: Anthropic;
  private readonly model: string;

  constructor(options: ClaudeHaikuClassifierOptions) {
    this.client = new Anthropic({ apiKey: options.apiKey });
    this.model = options.model ?? DEFAULT_MODEL;
  }

  async classify(
    sentences: string[],
    options: { context?: string; topic?: string | null } = {},
  ): Promise<ClassifyResult> {
    if (sentences.length === 0) {
      return {
        classifications: [],
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
        },
      };
    }

    const userMessage = buildUserMessage(
      sentences,
      options.context,
      options.topic ?? undefined,
    );

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: MAX_TOKENS,
      temperature: 0,
      system: [
        {
          type: 'text',
          text: CLASSIFIER_SYSTEM_PROMPT,
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages: [
        {
          role: 'user',
          content: userMessage,
        },
      ],
    });

    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim();

    const classifications = parseClassifications(text, sentences.length);

    return {
      classifications,
      usage: {
        inputTokens: response.usage.input_tokens ?? 0,
        outputTokens: response.usage.output_tokens ?? 0,
        cacheReadInputTokens: response.usage.cache_read_input_tokens ?? 0,
        cacheCreationInputTokens: response.usage.cache_creation_input_tokens ?? 0,
      },
    };
  }

  /**
   * Summarise what a live transcript slice is about, in one sentence, for
   * downstream disambiguation. Uses the same Haiku model + client so no
   * extra SDK instance is created. Returns empty string on blank input.
   */
  async inferTopic(transcript: string): Promise<string> {
    const trimmed = transcript.trim();
    if (!trimmed) return '';

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: TOPIC_MAX_TOKENS,
      temperature: 0,
      system: [
        {
          type: 'text',
          text: TOPIC_INFERENCE_SYSTEM_PROMPT,
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages: [
        {
          role: 'user',
          content: `Transcript:\n${trimmed}`,
        },
      ],
    });

    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();

    // Strip any stray wrapping quotes the model sometimes adds.
    return text.replace(/^["'“”]+|["'“”]+$/g, '').trim();
  }
}

export function buildUserMessage(
  sentences: string[],
  context: string | undefined,
  topic: string | undefined = undefined,
): string {
  const parts: string[] = [];
  if (topic && topic.trim().length > 0) {
    parts.push(`Conversation topic: ${topic.trim()}`);
  }
  if (context && context.trim().length > 0) {
    parts.push(
      `Conversation context (prior transcript, for disambiguation only — do NOT classify these):\n${context}`,
    );
  }
  parts.push(
    parts.length > 0
      ? `Input sentences (classify these only):\n${JSON.stringify(sentences)}`
      : `Input sentences:\n${JSON.stringify(sentences)}`,
  );
  return parts.join('\n\n');
}

function parseClassifications(text: string, expected: number): Classification[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFences(text));
  } catch (err) {
    throw new Error(
      `classifier: failed to parse JSON response: ${
        err instanceof Error ? err.message : String(err)
      }. Raw: ${text.slice(0, 200)}`,
    );
  }

  if (!Array.isArray(parsed)) {
    throw new Error('classifier: expected a JSON array of classifications');
  }
  if (parsed.length !== expected) {
    throw new Error(
      `classifier: expected ${expected} classifications, got ${parsed.length}`,
    );
  }

  return parsed.map((raw, i) => normaliseClassification(raw, i));
}

function stripCodeFences(text: string): string {
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return fenced?.[1]?.trim() ?? text;
}

const CLAIM_TYPES: ReadonlySet<ClaimType> = new Set([
  'statistic',
  'historical',
  'attribution',
  'scientific',
  'other',
]);

function normaliseClassification(raw: unknown, index: number): Classification {
  if (!isRecord(raw)) {
    throw new Error(`classifier: item ${index} is not an object`);
  }
  const { is_claim, claim_type, check_worthiness, extracted_claim } = raw;

  return {
    isClaim: Boolean(is_claim),
    claimType: CLAIM_TYPES.has(claim_type as ClaimType)
      ? (claim_type as ClaimType)
      : 'other',
    checkWorthiness: clamp(Number(check_worthiness) || 0, 0, 100),
    extractedClaim: typeof extracted_claim === 'string' ? extracted_claim : '',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
