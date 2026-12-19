import bedrock = require('@aws-sdk/client-bedrock-runtime');
import polly = require('@aws-sdk/client-polly');
import type { AwsConfig, DetectionConfig } from '../utils/config';
import type { Portfolio } from './portfolioSchema';

export type AnnouncementResult =
  | { status: 'ok'; text: string; audioBase64: string; mimeType: 'audio/mpeg'; voiceId: string }
  | { status: 'failed'; stage: 'compose' | 'speech'; error: string; text?: string };

export interface AnnouncementInput {
  portfolio: Portfolio;
  zoneLabelHi?: string;
}

export interface AnnouncementService {
  /** Bedrock composes the Hindi text, then Polly speaks it. Any failure is reported as is; nothing is substituted. */
  announce(input: AnnouncementInput): Promise<AnnouncementResult>;
  /** Polly only: speaks the given Hindi text. */
  speak(text: string): Promise<{ audioBase64: string; mimeType: 'audio/mpeg'; voiceId: string }>;
}

const DEVANAGARI = /[\u0900-\u097F]/;

/**
 * The model sees only the structured Portfolio fields and the zone's Hindi label. It never sees the
 * photo, the Parent's email or the Parent's original words. The Portfolio has no name field, so no name
 * is announced.
 */
export function buildAnnouncementPrompt(input: AnnouncementInput): string {
  const p = input.portfolio;
  const facts = {
    zoneHindi: input.zoneLabelHi ?? null,
    clothing: p.clothing,
    jacketColour: p.jacketColour,
    backpack: p.backpack,
    heightCue: p.heightCue,
    approximateAge: p.approximateAge,
    hair: p.hair,
    otherDetails: p.otherDetails,
  };
  return [
    'You write a short public announcement in Hindi (Devanagari script) for an event loudspeaker.',
    'Announce that a child matching the description below has been found, say where (use the Hindi zone name exactly as given; if it is null, do not mention a place),',
    'describe the child using only the facts given, and ask the parent or guardian to contact the event staff.',
    'Rules: 2 to 4 short sentences. Use only the facts below; add no names, numbers, places or details that are not given. Skip fields that are null or empty.',
    'Reply with the Hindi announcement text only: no English, no quotes, no markdown, no explanation.',
    '',
    `Facts (English values): ${JSON.stringify(facts)}`,
  ].join('\n');
}

/** Validates the model reply. Throws with the reason when it is not a usable Hindi announcement. */
export function validateAnnouncementText(raw: string): string {
  const text = raw.trim().replace(/^["'“”]+|["'“”]+$/g, '').trim();
  if (!text) throw new Error('model returned an empty announcement');
  if (!DEVANAGARI.test(text)) throw new Error('model output contains no Hindi (Devanagari) text');
  if (text.length > 900) throw new Error('model output is too long for an announcement');
  return text;
}

export function createAnnouncementService(
  bedrockClient: bedrock.BedrockRuntimeClient,
  pollyClient: polly.PollyClient,
  aws: AwsConfig,
  detection: DetectionConfig,
): AnnouncementService {
  const voiceId = detection.pollyVoice;

  async function speak(text: string) {
    const res = await pollyClient.send(
      new polly.SynthesizeSpeechCommand({
        Text: text,
        VoiceId: voiceId as polly.VoiceId,
        Engine: aws.polly.engine as polly.Engine,
        LanguageCode: aws.polly.languageCode as polly.LanguageCode,
        OutputFormat: 'mp3',
      }),
    );
    if (!res.AudioStream) throw new Error('Polly returned no audio');
    const bytes = await res.AudioStream.transformToByteArray();
    if (bytes.length === 0) throw new Error('Polly returned empty audio');
    return { audioBase64: Buffer.from(bytes).toString('base64'), mimeType: 'audio/mpeg' as const, voiceId };
  }

  async function compose(input: AnnouncementInput): Promise<string> {
    const res = await bedrockClient.send(
      new bedrock.ConverseCommand({
        modelId: detection.bedrock.modelId,
        messages: [{ role: 'user', content: [{ text: buildAnnouncementPrompt(input) }] }],
        inferenceConfig: { temperature: detection.bedrock.temperature, maxTokens: 600 },
      }),
    );
    const text = (res.output?.message?.content ?? []).map((c) => c.text ?? '').join('');
    return validateAnnouncementText(text);
  }

  return {
    speak,
    async announce(input) {
      let text: string;
      try {
        text = await compose(input);
      } catch (err) {
        return { status: 'failed', stage: 'compose', error: errString(err) };
      }
      try {
        return { status: 'ok', text, ...(await speak(text)) };
      } catch (err) {
        return { status: 'failed', stage: 'speech', error: errString(err), text };
      }
    },
  };
}

function errString(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}
