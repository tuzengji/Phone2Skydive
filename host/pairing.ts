// How a phone gets in. `./p2s pair` makes one offer: a ticket, carried by the QR code,
// and a six-digit code to type. Each works once, both lapse after five minutes, and
// five wrong codes end the offer. Neither is the key itself, so a photo of the QR code
// or the link left in a browser's history opens nothing afterwards.
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export function same(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

type Offer = { code: string | null; ticket: string | null; expires: number; misses: number };

export function pairingDesk(now: () => number = Date.now, life = 5 * 60_000, guesses = 5) {
  let offer: Offer | null = null;
  const open = () => (offer && now() <= offer.expires ? offer : (offer = null));
  return {
    offer() {
      offer = { code: String(randomInt(0, 1_000_000)).padStart(6, "0"), ticket: randomBytes(16).toString("base64url"), expires: now() + life, misses: 0 };
      return { code: offer.code!, ticket: offer.ticket! };
    },
    redeemCode(input: unknown) {
      const current = open();
      if (!current?.code || typeof input !== "string") return false;
      if (same(input, current.code)) return (current.code = null, true);
      if (++current.misses >= guesses) offer = null;
      return false;
    },
    redeemTicket(input: unknown) {
      const current = open();
      if (!current?.ticket || typeof input !== "string" || !same(input, current.ticket)) return false;
      return (current.ticket = null, true);
    },
    close() { offer = null; },
  };
}
