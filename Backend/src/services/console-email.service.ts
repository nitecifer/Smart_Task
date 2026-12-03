// Implements IEmailService by printing the email to the terminal.
// Used when SMTP isn't configured: nothing is actually sent. Copy links
// (invites, password resets) from the backend terminal.
import type { EmailMessage, IEmailService } from "../interfaces/IEmailService.js";

export class ConsoleEmailService implements IEmailService {
  async send({ to, subject, text }: EmailMessage): Promise<void> {
    console.log(
      ["", "──────── EMAIL (not sent, development only) ────────", `To: ${to}`, `Subject: ${subject}`, "", text, "─".repeat(52), ""].join("\n"),
    );
  }
}
