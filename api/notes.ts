import { Redis } from '@upstash/redis';

/**
 * Keeps sent notes for 30 days, so a link can be short: misted.vercel.app/n/<id>.
 *
 *   POST /api/notes          body: the encoded note (text) → 201 { "id": "aB3xK9pQ" }
 *   GET  /api/notes?id=<id>  → 200 the encoded note, or 404 once it has evaporated
 *
 * Only the note's text is stored. Senders' addresses are hashed and kept for an hour,
 * just to count how many notes they sent.
 */

const DAYS = 30;
/** The app refuses notes longer than 6000 characters; leave a little room. */
const MAX_LENGTH = 8000;
/** Notes per address per hour. */
const RATE_LIMIT = 30;
const ID = /^[A-Za-z0-9]{8}$/;
/** What lz-string's compressToEncodedURIComponent can produce. */
const NOTE = /^[A-Za-z0-9+\-$]+$/;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Vercel's Upstash integration sets KV_*; a database connected by hand sets UPSTASH_*. */
function database(): Redis | null {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  // Notes are stored as plain text, never parsed as JSON.
  return url && token ? new Redis({ url, token, automaticDeserialization: false }) : null;
}

const reply = (status: number, body: string) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

function newId(): string {
  let id = '';
  while (id.length < 8) {
    for (const byte of crypto.getRandomValues(new Uint8Array(12))) {
      // 248 = 4 × 62: higher bytes would make some letters more likely than others.
      if (byte < 248 && id.length < 8) id += ALPHABET[byte % 62];
    }
  }
  return id;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function POST(request: Request): Promise<Response> {
  const db = database();
  if (!db) return reply(503, 'Storage is not set up.');
  if (Number(request.headers.get('content-length')) > MAX_LENGTH) return reply(413, 'Note too long.');
  const note = await request.text();
  if (note.length > MAX_LENGTH) return reply(413, 'Note too long.');
  if (!NOTE.test(note)) return reply(400, 'Not a note.');

  // Vercel sets x-real-ip itself, so a sender can't fake it.
  const ip = request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? '?';
  const hour = Math.floor(Date.now() / 3_600_000);
  const counter = `rate:${await sha256(ip)}:${hour}`;
  const sent = await db.incr(counter);
  if (sent === 1) await db.expire(counter, 3600);
  if (sent > RATE_LIMIT) return reply(429, 'Too many notes. Try again in an hour.');

  for (let attempt = 0; attempt < 5; attempt++) {
    const id = newId();
    if (await db.set(`note:${id}`, note, { nx: true, ex: DAYS * 86_400 })) {
      return Response.json({ id }, { status: 201, headers: { 'cache-control': 'no-store' } });
    }
  }
  return reply(500, 'Could not find a free id.');
}

export async function GET(request: Request): Promise<Response> {
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!ID.test(id)) return reply(404, 'No such note.');
  const db = database();
  if (!db) return reply(503, 'Storage is not set up.');
  const note = await db.get<string>(`note:${id}`);
  if (!note) return reply(404, 'This note has evaporated.');
  // A note never changes, so browsers may keep it for a few minutes.
  return new Response(note, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}
