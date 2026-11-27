// CONTRACT for "something that can send an email".
// Today it's ConsoleEmailService (prints to the terminal, as the PRD allows).
// Swap in a real provider (Resend, SendGrid, SMTP) in container.ts later.
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface IEmailService {
  send(message: EmailMessage): Promise<void>;
}
