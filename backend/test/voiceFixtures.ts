import polly = require('@aws-sdk/client-polly');
import s3 = require('@aws-sdk/client-s3');
import { config } from './helpers';

export const pollyClient = new polly.PollyClient({ region: config.aws.region });
export const s3Client = new s3.S3Client({ region: config.aws.region });

export const ENGLISH_SENTENCE = 'My son is wearing a red t-shirt and blue jeans. He has a green backpack.';
// "My son is wearing a red t-shirt and blue jeans. He has a green backpack."
export const HINDI_SENTENCE = 'मेरे बेटे ने लाल टी-शर्ट और नीली जींस पहनी है। उसके पास हरा बैग है।';

/** Real speech from Amazon Polly (Kajal, bilingual neural voice), as an Ogg container. Input fixture only. */
export async function speak(text: string, languageCode: 'hi-IN' | 'en-IN'): Promise<Buffer> {
  const res = await pollyClient.send(
    new polly.SynthesizeSpeechCommand({ Text: text, VoiceId: 'Kajal', Engine: 'neural', LanguageCode: languageCode, OutputFormat: 'ogg_vorbis' }),
  );
  return Buffer.from(await res.AudioStream!.transformToByteArray());
}

export async function keysUnder(prefix: string): Promise<string[]> {
  const res = await s3Client.send(new s3.ListObjectsV2Command({ Bucket: config.aws.bucket, Prefix: prefix }));
  return (res.Contents ?? []).map((o) => o.Key!);
}

export const prefixOf = (jobId: string) => `transcribe/${jobId.slice('safehaven-'.length)}/`;
