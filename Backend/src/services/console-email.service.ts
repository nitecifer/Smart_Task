// Implements IEmailService by printing the email to the terminal.
// Development only: nothing is actually sent. Copy the link from the
// backend terminal to finish a password reset.
import type { EmailMessage, IEmailService } from "../interfaces/IEmailService.js";

export class ConsoleEmailService implements IEmailService {
  async send({ to, subject, text }: EmailMessage): Promise<void> {
    console.log(
      ["", "──────── EMAIL (not sent, development only) ────────", `To: ${to}`, `Subject: ${subject}`, "", text, "─".repeat(52), ""].join("\n"),
    );
  }
}
