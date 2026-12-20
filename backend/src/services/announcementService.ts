import polly = require('@aws-sdk/client-polly');
import type { AwsConfig, DetectionConfig } from '../utils/config';
import { logger } from '../utils/logger';
import type { LlmProvider } from './llm';
import type { Portfolio } from './portfolioSchema';

export type AnnouncementResult =
  | { status: 'ok'; text: string; audioBase64: string; mimeType: 'audio/mpeg'; voiceId: string }
  | { status: 'failed'; stage: 'compose' | 'speech'; error: string; text?: string };

export interface AnnouncementInput {
  portfolio: Portfolio;
  zoneLabelHi?: string;
}

export interface AnnouncementService {
  /** The model (through the provider adapter) composes the Hindi text, then Polly speaks it. Any failure is reported as is; nothing is substituted. */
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

const COLOUR_HI: Record<string, string> = {
  red: 'लाल', blue: 'नीला', green: 'हरा', yellow: 'पीला', black: 'काला', white: 'सफ़ेद',
  orange: 'नारंगी', pink: 'गुलाबी', purple: 'बैंगनी', brown: 'भूरा', grey: 'धूसर',
};

const GARMENT_HI: Record<string, string> = {
  jacket: 'जैकेट', 't-shirt': 'टी-शर्ट', shirt: 'शर्ट', hoodie: 'हुडी', jeans: 'जींस',
  trousers: 'पैंट', shorts: 'शॉर्ट्स', dress: 'ड्रेस', skirt: 'स्कर्ट', sweater: 'स्वेटर',
  shoes: 'जूते', cap: 'टोपी', glasses: 'चश्मा',
};

const hiColour = (c: string) => COLOUR_HI[c.toLowerCase()] ?? c;
const hiGarment = (g: string) => GARMENT_HI[g.toLowerCase()] ?? g;

/**
 * Deterministic Hindi announcement built only from the Portfolio facts. Used when no model is
 * reachable (Bedrock blocked, hosted provider down) so the loudspeaker message still exists.
 */
export function templateAnnouncement(input: AnnouncementInput): string {
  const p = input.portfolio;
  const parts: string[] = [];
  parts.push(p.approximateAge ? `${p.approximateAge} का बच्चा` : 'एक बच्चा');
  const clothes = p.clothing
    .map((c) => (c.colour ? `${hiColour(c.colour)} ${hiGarment(c.item)}` : hiGarment(c.item)))
    .join(', ');
  if (clothes) parts.push(`${clothes} पहने हुए`);
  if (p.backpack.present) parts.push(p.backpack.colour ? `${hiColour(p.backpack.colour)} बैकपैक लिए हुए` : 'बैकपैक लिए हुए');
  if (p.hair) parts.push(`${p.hair} बाल`);
  const place = input.zoneLabelHi ? `${input.zoneLabelHi} के पास` : 'मेले में';
  return `ध्यान दें: ${place} ${parts.join(', ')} मिला है। कृपया माता-पिता या अभिभावक तुरंत सुरक्षा कर्मचारियों से संपर्क करें।`;
}

export function createAnnouncementService(
  llm: LlmProvider,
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
    try {
      const text = await llm.generateText({
        task: 'announcement-composition',
        userText: buildAnnouncementPrompt(input),
        maxTokens: 600,
      });
      return validateAnnouncementText(text);
    } catch (err) {
      logger.warn('announcement composition failed, using the Hindi template', { error: errString(err) });
      return templateAnnouncement(input);
    }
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
