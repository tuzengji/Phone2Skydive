// Web Push with nothing but WebCrypto: the message encryption of RFC 8291 and the
// VAPID signature of RFC 8292 that tells the push service who is sending.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };
export type Vapid = { publicKey: string; privateKey: JsonWebKey };

const b64 = (data: ArrayBuffer | Uint8Array) => Buffer.from(data as ArrayBuffer).toString("base64url");
const bytes = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));
const utf8 = (text: string) => new TextEncoder().encode(text);
const join = (...parts: ArrayLike<number>[]) => Uint8Array.from(parts.flatMap((part) => Array.from(part)));
const ECDH = { name: "ECDH", namedCurve: "P-256" }, ECDSA = { name: "ECDSA", namedCurve: "P-256" };

async function hkdf(salt: Uint8Array, secret: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

// Only the phone that made the subscription can read the result; the push service
// in between cannot. `salt` and `sender` are fixed only by the test.
export async function encrypt(sub: Subscription, text: Uint8Array, salt = crypto.getRandomValues(new Uint8Array(16)), sender?: CryptoKeyPair) {
  sender ??= (await crypto.subtle.generateKey(ECDH, true, ["deriveBits"])) as CryptoKeyPair;
  const receiver = bytes(sub.keys.p256dh);
  const receiverKey = await crypto.subtle.importKey("raw", receiver, ECDH, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: receiverKey }, sender.privateKey, 256));
  const senderPublic = new Uint8Array(await crypto.subtle.exportKey("raw", sender.publicKey));
  const secret = await hkdf(bytes(sub.keys.auth), shared, join(utf8("WebPush: info\0"), receiver, senderPublic), 32);
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, secret, utf8("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const nonce = await hkdf(salt, secret, utf8("Content-Encoding: nonce\0"), 12);
  // A single record; the 0x02 after the text marks it as the last one.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(text, [2])));
  return join(salt, [0, 0, 16, 0], [senderPublic.length], senderPublic, sealed);
}

export async function loadVapid(file: string): Promise<Vapid> {
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const pair = (await crypto.subtle.generateKey(ECDSA, true, ["sign"])) as CryptoKeyPair;
  const vapid = { publicKey: b64(await crypto.subtle.exportKey("raw", pair.publicKey)), privateKey: await crypto.subtle.exportKey("jwk", pair.privateKey) };
  writeFileSync(file, JSON.stringify(vapid), { mode: 0o600 });
  return vapid;
}

export async function authorization(vapid: Vapid, endpoint: string, contact: string) {
  const key = await crypto.subtle.importKey("jwk", vapid.privateKey, ECDSA, false, ["sign"]);
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact };
  const unsigned = `${b64(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })))}.${b64(utf8(JSON.stringify(claims)))}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(unsigned));
  return `vapid t=${unsigned}.${b64(signature)}, k=${vapid.publicKey}`;
}

// Resolves to the push service's status: 201 is accepted, 404 and 410 mean the phone
// has unsubscribed and the subscription should be forgotten.
export async function push(vapid: Vapid, sub: Subscription, message: unknown, contact: string) {
  const response = await fetch(sub.endpoint, {
    method: "POST", redirect: "error",
    headers: {
      TTL: "3600", Urgency: "high", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
      Authorization: await authorization(vapid, sub.endpoint, contact),
    },
    body: await encrypt(sub, utf8(JSON.stringify(message))),
    signal: AbortSignal.timeout(10_000),
  });
  return response.status;
}
