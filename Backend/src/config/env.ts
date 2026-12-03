// Loads values from the .env file and checks they exist.
// If something important is missing, the server refuses to start
// (better to crash early than to run with a broken config).
import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const env = {
  PORT: Number(process.env.PORT ?? 5000),
  DATABASE_URL: required("DATABASE_URL"),
  JWT_SECRET: required("JWT_SECRET"),
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN ?? "7d",
  CLIENT_URL: process.env.CLIENT_URL ?? "http://localhost:3000",
  isProduction: process.env.NODE_ENV === "production",

  // Email. With SMTP_HOST set, emails are really sent; without it they are
  // printed in this terminal (handy in development). See .env.example.
  EMAIL_FROM: process.env.EMAIL_FROM ?? "Task Manager <no-reply@localhost>",
  SMTP: smtpConfig(),
};

function smtpConfig() {
  const host = process.env.SMTP_HOST;
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT ?? 587);
  return {
    host,
    port,
    // 465 = TLS from the start; 587 = upgrades to TLS (STARTTLS).
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465,
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  };
}
