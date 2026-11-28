import type { IncomingMessage, ServerResponse } from 'node:http';
import type { HandlerContext, HandlerEvent } from '@netlify/functions';
import { handler as netlifyAgentHandler } from '../netlify/functions/agent';

type VercelRequest = IncomingMessage & {
  body?: unknown;
  query?: Record<string, string | string[]>;
};

function syncVercelOriginEnv(): void {
  if (!process.env.URL && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    process.env.URL = `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (!process.env.DEPLOY_PRIME_URL && process.env.VERCEL_URL) {
    process.env.DEPLOY_PRIME_URL = `https://${process.env.VERCEL_URL}`;
  }
}

function normalizeHeaders(headers: IncomingMessage['headers']): Record<string, string | undefined> {
  const normalized: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      normalized[key] = value.join(', ');
    } else if (value !== undefined) {
      normalized[key] = value;
    }
  }
  return normalized;
}

async function readRawBody(req: VercelRequest): Promise<string> {
  if (typeof req.body === 'string') return req.body;
  if (req.body !== undefined && req.body !== null) return JSON.stringify(req.body);

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Adaptador Vercel Serverless que delega en el handler de Netlify
 * para mantener idéntica lógica de CORS, rate limit, anti-inyección y Gemini/fallback.
 */
export default async function handler(req: VercelRequest, res: ServerResponse): Promise<void> {
  syncVercelOriginEnv();

  const rawBody = await readRawBody(req);
  const event = {
    httpMethod: req.method || 'GET',
    headers: normalizeHeaders(req.headers),
    body: rawBody || null,
    rawUrl: req.url || '/api/agent',
    rawQuery: '',
    path: req.url || '/api/agent',
    isBase64Encoded: false,
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    multiValueHeaders: {},
  } as unknown as HandlerEvent;

  const response = await netlifyAgentHandler(event, {} as HandlerContext);
  const statusCode = response?.statusCode ?? 500;
  const responseHeaders = response?.headers ?? {};

  for (const [key, value] of Object.entries(responseHeaders)) {
    if (value !== undefined) {
      res.setHeader(key, String(value));
    }
  }

  res.statusCode = statusCode;
  res.end(response?.body ?? '');
}
