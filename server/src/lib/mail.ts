// Optional email. Only works when SMTP_URL is set in .env (for example a Gmail app password or
// your college mail server). Without it the app works exactly as before: admins hand out passwords.
import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.js';

let transport: Transporter | null = null;
export const mailEnabled = () => !!config.SMTP_URL;

export async function sendMail(to: string, subject: string, text: string) {
  if (!config.SMTP_URL) throw new Error('Email is not set up (SMTP_URL is empty).');
  transport ??= nodemailer.createTransport(config.SMTP_URL);
  await transport.sendMail({ from: config.SMTP_FROM, to, subject, text });
}

/** The welcome email with a student's sign-in details. */
export function loginEmail(name: string, email: string, password: string) {
  return {
    subject: 'Your Vision Club exam account',
    text: [
      `Hello ${name},`,
      '',
      'An account has been made for you on the Vision Club exam platform.',
      '',
      `Website:  ${config.WEB_ORIGIN}`,
      `Email:    ${email}`,
      `Password: ${password}`,
      '',
      'You will be asked to choose your own password the first time you sign in.',
      `Before the exam, open ${config.WEB_ORIGIN}/system-check to test your browser and camera.`,
      '',
      'Vision Club',
    ].join('\n'),
  };
}

/**
 * Sends many emails one after another in the background, so the admin's page does not wait.
 * Returns straight away; failures are counted and written to the admin log by the caller's callback.
 */
export function sendInBackground(list: { to: string; subject: string; text: string }[], done: (sent: number, failed: string[]) => void) {
  void (async () => {
    let sent = 0;
    const failed: string[] = [];
    for (const m of list) {
      try { await sendMail(m.to, m.subject, m.text); sent++; } catch { failed.push(m.to); }
    }
    done(sent, failed);
  })();
}
