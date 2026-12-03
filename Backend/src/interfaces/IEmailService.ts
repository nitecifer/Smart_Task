// CONTRACT for "something that can send an email".
// SmtpEmailService really sends (Gmail, Outlook, Brevo, Resend, Mailtrap...);
// ConsoleEmailService prints to the terminal when SMTP isn't configured.
// container.ts picks one from the .env settings.
export interface EmailMessage {
  to: string;
  subject: string;
  text: string; // plain-text version, always included
  html?: string; // designed version for email apps that show HTML
}

export interface IEmailService {
  /** Throws if the email couldn't be handed to the mail server. */
  send(message: EmailMessage): Promise<void>;
}
