// Email templates. Each returns a subject, a plain-text version (always sent)
// and an HTML version for email apps that show designs.
//
// Email HTML is old-fashioned on purpose: tables and inline styles are what
// Gmail, Outlook and Apple Mail all render the same way.
// Anything a person typed (names, org names) is escaped before going in.

const BRAND = "#0f766e"; // teal-700, the app's brand colour
const APP_NAME = "Task Manager";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function layout({ preheader, heading, body, button, footer }: { preheader: string; heading: string; body: string; button: { label: string; url: string }; footer: string }) {
  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
<span style="display:none;max-height:0;overflow:hidden;">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 16px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
      <tr><td style="padding:0 4px 16px;font-size:16px;font-weight:600;">
        <span style="display:inline-block;width:28px;height:28px;line-height:28px;text-align:center;border-radius:8px;background:${BRAND};color:#ffffff;margin-right:8px;">&#10003;</span>${APP_NAME}
      </td></tr>
      <tr><td style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;">
        <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;">${heading}</h1>
        <div style="font-size:15px;line-height:1.6;color:#334155;">${body}</div>
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px;"><tr><td style="border-radius:8px;background:${BRAND};">
          <a href="${escapeHtml(button.url)}" style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">${escapeHtml(button.label)}</a>
        </td></tr></table>
        <p style="margin:16px 0 0;font-size:12px;line-height:1.5;color:#64748b;">Button not working? Copy this link into your browser:<br><a href="${escapeHtml(button.url)}" style="color:${BRAND};word-break:break-all;">${escapeHtml(button.url)}</a></p>
      </td></tr>
      <tr><td style="padding:16px 4px;font-size:12px;line-height:1.5;color:#64748b;">${footer}</td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

export function inviteEmail(p: { orgName: string; inviterName: string; roleName: string; acceptUrl: string; signupUrl: string; email: string }) {
  const org = escapeHtml(p.orgName), who = escapeHtml(p.inviterName), role = escapeHtml(p.roleName), email = escapeHtml(p.email);
  return {
    subject: `${p.inviterName} invited you to ${p.orgName} on ${APP_NAME}`,
    text:
      `${p.inviterName} invited you to join "${p.orgName}" on ${APP_NAME} as ${p.roleName}.\n\n` +
      `Already have an account? Sign in and accept the invitation:\n${p.acceptUrl}\n\n` +
      `New to ${APP_NAME}? Create an account with this email address (${p.email}), then accept:\n${p.signupUrl}\n\n` +
      `If you weren't expecting this, you can ignore this email.`,
    html: layout({
      preheader: `${p.inviterName} invited you to ${p.orgName} as ${p.roleName}.`,
      heading: `Join ${org} on ${APP_NAME}`,
      body:
        `<p style="margin:0 0 12px;"><strong>${who}</strong> invited you to join <strong>${org}</strong> as <strong>${role}</strong>.</p>` +
        `<p style="margin:0;">Sign in and accept the invitation to see its projects and tasks. ` +
        `New here? First <a href="${escapeHtml(p.signupUrl)}" style="color:${BRAND};">create an account</a> using <strong>${email}</strong>.</p>`,
      button: { label: "View invitation", url: p.acceptUrl },
      footer: `You got this email because someone invited ${email}. If you weren't expecting it, you can ignore it.`,
    }),
  };
}

export function projectAssignedEmail(p: {
  name: string;
  projectName: string;
  description: string | null;
  orgName: string;
  assignerName: string;
  projectUrl: string;
  email: string;
}) {
  const project = escapeHtml(p.projectName), org = escapeHtml(p.orgName), who = escapeHtml(p.assignerName);
  return {
    subject: `${p.assignerName} added you to "${p.projectName}" on ${APP_NAME}`,
    text:
      `Hi ${p.name},\n\n` +
      `${p.assignerName} added you to the project "${p.projectName}" in ${p.orgName}.\n` +
      (p.description ? `\nAbout the project: ${p.description}\n` : "") +
      `\nOpen it here:\n${p.projectUrl}\n\n` +
      `You got this email because you were assigned to this project.`,
    html: layout({
      preheader: `${p.assignerName} added you to ${p.projectName} in ${p.orgName}.`,
      heading: `You're on ${project}`,
      body:
        `<p style="margin:0 0 12px;">Hi ${escapeHtml(p.name)},</p>` +
        `<p style="margin:0 0 12px;"><strong>${who}</strong> added you to the project <strong>${project}</strong> in <strong>${org}</strong>. ` +
        `You can now see it and be given its tasks.</p>` +
        (p.description
          ? `<p style="margin:0;padding:12px 14px;border-left:3px solid ${BRAND};background:#f8fafc;color:#475569;">${escapeHtml(p.description)}</p>`
          : ""),
      button: { label: "Open project", url: p.projectUrl },
      footer: `This email was sent only to ${escapeHtml(p.email)} because you were assigned to this project.`,
    }),
  };
}

export function resetEmail(p: { name: string; resetUrl: string; minutes: number }) {
  return {
    subject: `Reset your ${APP_NAME} password`,
    text:
      `Hi ${p.name},\n\nSomeone asked to reset the password for this account. To choose a new password, open:\n\n${p.resetUrl}\n\n` +
      `The link works once and expires in ${p.minutes} minutes. If you didn't ask for this, ignore this email; your password won't change.`,
    html: layout({
      preheader: `Reset your password. The link expires in ${p.minutes} minutes.`,
      heading: "Reset your password",
      body:
        `<p style="margin:0 0 12px;">Hi ${escapeHtml(p.name)},</p>` +
        `<p style="margin:0;">Someone asked to reset the password for your account. The link works once and expires in <strong>${p.minutes} minutes</strong>.</p>`,
      button: { label: "Choose a new password", url: p.resetUrl },
      footer: "Didn't ask for this? Ignore this email and your password won't change.",
    }),
  };
}
