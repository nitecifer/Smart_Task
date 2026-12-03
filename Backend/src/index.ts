// Entry point: starts the HTTP server.
import { app } from "./app.js";
import { env } from "./config/env.js";
import { emailService } from "./container.js";
import { SmtpEmailService } from "./services/smtp-email.service.js";

app.listen(env.PORT, () => {
  console.log(`API running at http://localhost:${env.PORT}`);

  // Say clearly how email will behave, and catch bad SMTP settings early.
  if (emailService instanceof SmtpEmailService) {
    emailService
      .verify()
      .then(() => console.log(`Email: sending through ${env.SMTP!.host}:${env.SMTP!.port} as ${env.EMAIL_FROM}`))
      .catch((err) => console.error(`Email: can't connect to ${env.SMTP!.host}:${env.SMTP!.port} (${err.message}). Check SMTP_* in .env.`));
  } else {
    console.log("Email: SMTP_HOST not set, so emails are printed here instead of sent.");
  }
});
