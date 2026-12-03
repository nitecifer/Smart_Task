// Implements IEmailService over SMTP with nodemailer.
// SMTP is the common language of email servers, so this one class works with
// Gmail, Outlook, Brevo, Resend, Mailtrap, SendGrid and most other providers;
// only the settings in .env change.
import nodemailer, { type Transporter } from "nodemailer";
import type { EmailMessage, IEmailService } from "../interfaces/IEmailService.js";

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string; // e.g. "Task Manager <no-reply@yourdomain.com>"
}

export class SmtpEmailService implements IEmailService {
  private readonly transport: Transporter;

  constructor(private readonly settings: SmtpSettings) {
    this.transport = nodemailer.createTransport({
      host: settings.host,
      port: settings.port,
      secure: settings.secure,
      auth: settings.user ? { user: settings.user, pass: settings.pass } : undefined,
      // Fail fast instead of hanging a request when the server is unreachable.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send({ to, subject, text, html }: EmailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.settings.from, to, subject, text, html });
  }

  /** Checks the server is reachable and the login works. */
  async verify(): Promise<void> {
    await this.transport.verify();
  }
}
