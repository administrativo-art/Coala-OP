import "server-only";

import { resendAttachments, type EmailAttachmentInput } from "@/lib/email/resend-payload";

const RESEND_API_URL = "https://api.resend.com/emails";
export const EMAIL_SENDERS = {
  formalization:
    process.env.RESEND_FORMALIZATION_FROM?.trim() ||
    "RH Coala Shakes <formalizacao@coalashakes.com>",
  access:
    process.env.RESEND_ACCESS_FROM?.trim() ||
    "Zé da Senha | Coala One <acesso@coalashakes.com>",
} as const;

export type SendEmailInput = {
  from?: string;
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  attachments?: EmailAttachmentInput[];
  tags?: Array<{ name: string; value: string }>;
  /** RFC Message-ID of a received message, never the Resend email_id. */
  thread?: { inReplyTo: string; references?: string[] };
  /** Provider idempotency lasts 24h; callers must resolve uncertain sends before retrying later. */
  idempotencyKey?: string;
  /** Sinaliza o início da chamada depois da validação local. */
  onRequestStart?: () => void;
};

export type SendEmailResult = {
  id: string;
};

export class ResendHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

type ResendErrorPayload = {
  message?: string;
  name?: string;
};

function normalizeRecipients(to: string | string[]) {
  const recipients = (Array.isArray(to) ? to : [to])
    .map((email) => email.trim())
    .filter(Boolean);

  if (recipients.length === 0) {
    throw new Error("Informe ao menos um destinatário para o e-mail.");
  }

  return recipients;
}

function requireEmailConfiguration() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("RESEND_API_KEY não está configurada no servidor.");
  }

  return {
    apiKey,
  };
}

function messageId(value: string): string {
  if (value.length > 254 || !/^<[^<>\s\r\n@]+@[^<>\s\r\n@]+>$/.test(value)) throw new Error("Identificador de conversa inválido.");
  return value;
}

/** Only threading headers are accepted; user supplied arbitrary email headers are never forwarded. */
export function resendThreadHeaders(thread: SendEmailInput['thread']): Record<string, string> | undefined {
  if (!thread) return undefined;
  const inReplyTo = messageId(thread.inReplyTo);
  const references = thread.references ?? [];
  if (references.length > 20) throw new Error("Histórico de conversa excedeu o limite.");
  const ids = [...new Set([...references.map(messageId), inReplyTo])];
  if (ids.join(' ').length > 4096) throw new Error("Histórico de conversa excedeu o limite.");
  return { 'In-Reply-To': inReplyTo, References: ids.join(' ') };
}

function resendIdempotencyKey(value: string | undefined) {
  if (value === undefined) return undefined;
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(value)) throw new Error("Chave de envio inválida.");
  return value;
}

export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const recipients = normalizeRecipients(input.to);
  const subject = input.subject.trim();
  if (!subject) throw new Error("O assunto do e-mail é obrigatório.");
  if (!input.html.trim()) throw new Error("O conteúdo HTML do e-mail é obrigatório.");
  const threadHeaders = resendThreadHeaders(input.thread);
  const idempotencyKey = resendIdempotencyKey(input.idempotencyKey);
  if (threadHeaders && !/^Re:\s/i.test(subject)) throw new Error("Resposta na conversa exige assunto iniciado por Re:.");

  const { apiKey } = requireEmailConfiguration();
  const from = input.from?.trim() || EMAIL_SENDERS.formalization;
  const request: RequestInit = {
    method: "POST",
    headers: new Headers({
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "User-Agent": "Coala-One/1.0",
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    }),
    body: JSON.stringify({
      from,
      to: recipients,
      subject,
      html: input.html,
      ...(input.text ? { text: input.text } : {}),
      ...(input.replyTo ? { reply_to: input.replyTo } : {}),
      ...(input.attachments?.length ? {
        attachments: resendAttachments(input.attachments),
      } : {}),
      ...(input.tags?.length ? { tags: input.tags } : {}),
      ...(threadHeaders ? { headers: threadHeaders } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  };
  input.onRequestStart?.();
  const response = await fetch(RESEND_API_URL, request);

  const payload = (await response.json().catch(() => ({}))) as
    | SendEmailResult
    | ResendErrorPayload;

  if (!response.ok) {
    const detail = "message" in payload && payload.message ? `: ${payload.message}` : "";
    throw new ResendHttpError(response.status, `O Resend recusou o envio (${response.status})${detail}`);
  }

  if (!("id" in payload) || typeof payload.id !== "string") {
    throw new Error("O Resend não retornou o identificador do e-mail.");
  }

  return { id: payload.id };
}
