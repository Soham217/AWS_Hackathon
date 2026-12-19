import sns = require('@aws-sdk/client-sns');
import sesv2 = require('@aws-sdk/client-sesv2');
import type { BuiltMessage } from './confirmationMessage';

/** Result of one delivery channel. `skipped` means nothing was attempted, `failed` carries the real error. */
export type Delivery =
  | { status: 'sent'; messageId?: string }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; error: string };

/**
 * Security channel: publishes to the SNS topic. Delivery depends on the topic's confirmed subscriptions;
 * publish succeeds even with none.
 */
export interface SecurityNotifier {
  notify(message: BuiltMessage): Promise<{ messageId: string }>;
}

/**
 * Parent channel. SNS cannot email an unsubscribed address (it needs a confirmation click), so the Parent's
 * email goes through Amazon SES behind this interface.
 */
export interface ParentNotifier {
  /** False when the notifier cannot send at all (for example no sender configured). */
  readonly ready: { ok: true } | { ok: false; reason: string };
  notify(to: string, message: BuiltMessage): Promise<{ messageId: string }>;
}

export function createSnsSecurityNotifier(client: sns.SNSClient, topicArn: string): SecurityNotifier {
  return {
    async notify(message) {
      const res = await client.send(new sns.PublishCommand({ TopicArn: topicArn, Subject: message.subject.slice(0, 100), Message: message.text }));
      if (!res.MessageId) throw new Error('SNS Publish returned no MessageId');
      return { messageId: res.MessageId };
    },
  };
}

/**
 * SES implementation. While the SES account is in the sandbox both the sender and the recipient must be
 * verified identities; otherwise SES rejects the call (MessageRejected) and that exact error is reported.
 */
export function createSesParentNotifier(client: sesv2.SESv2Client, senderEmail: string): ParentNotifier {
  return {
    ready: senderEmail ? { ok: true } : { ok: false, reason: 'sender not configured' },
    async notify(to, message) {
      if (!senderEmail) throw new Error('sender not configured');
      const res = await client.send(
        new sesv2.SendEmailCommand({
          FromEmailAddress: senderEmail,
          Destination: { ToAddresses: [to] },
          Content: {
            Simple: {
              Subject: { Data: message.subject, Charset: 'UTF-8' },
              Body: { Text: { Data: message.text, Charset: 'UTF-8' }, Html: { Data: message.html, Charset: 'UTF-8' } },
            },
          },
        }),
      );
      if (!res.MessageId) throw new Error('SES SendEmail returned no MessageId');
      return { messageId: res.MessageId };
    },
  };
}
