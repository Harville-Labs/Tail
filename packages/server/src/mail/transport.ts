import nodemailer from 'nodemailer';
import type { MailConfig } from '../config.ts';

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
  /** Threads every email about one issue together in the recipient's mail client. */
  thread?: string;
};

export type Mailer = { send(message: MailMessage): Promise<void> };

/** Bounds each wait on the SMTP server, so a hung server can't outlive a delivery's lease. */
export const SMTP_TIMEOUTS = {
  connectionTimeout: 30_000,
  greetingTimeout: 30_000,
  socketTimeout: 60_000,
};

/** Sends through the configured SMTP server. Plain and HTML parts; no tracking of any kind. */
export function smtpMailer(config: MailConfig): Mailer {
  const transport = nodemailer.createTransport({
    ...SMTP_TIMEOUTS,
    ...('url' in config.transport
      ? { url: config.transport.url }
      : {
          host: config.transport.host,
          port: config.transport.port,
          secure: config.transport.secure,
          ...(config.transport.auth && { auth: config.transport.auth }),
        }),
  });
  return {
    async send(message) {
      await transport.sendMail({
        from: config.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        headers: { 'Auto-Submitted': 'auto-generated', ...message.headers },
        ...(message.thread && { references: [message.thread], inReplyTo: message.thread }),
      });
    },
  };
}

export type RecordingMailer = Mailer & { sent: MailMessage[] };

/** A mailer for tests that keeps what it would have sent. */
export function recordingMailer(): RecordingMailer {
  const sent: MailMessage[] = [];
  return {
    sent,
    async send(message) {
      sent.push(message);
    },
  };
}
