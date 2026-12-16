import { expect, test } from "bun:test";
import { pairingDesk } from "./pairing";

const MINUTE = 60_000;
function desk() {
  const clock = { now: 1_000_000 };
  return { clock, ...pairingDesk(() => clock.now) };
}

test("a ticket and a code each work once", () => {
  const d = desk(), { code, ticket } = d.offer();
  expect(code).toMatch(/^\d{6}$/);
  expect(Buffer.from(ticket, "base64url").length).toBe(16);
  expect(d.redeemTicket(ticket)).toBe(true);
  expect(d.redeemTicket(ticket)).toBe(false);
  expect(d.redeemCode(code)).toBe(true); // the phone's Home Screen copy still has to get in
  expect(d.redeemCode(code)).toBe(false);
});

test("both lapse after five minutes", () => {
  const d = desk(), { code, ticket } = d.offer();
  d.clock.now += 5 * MINUTE + 1;
  expect(d.redeemTicket(ticket)).toBe(false);
  expect(d.redeemCode(code)).toBe(false);
});

test("five wrong codes end the offer, ticket included", () => {
  const d = desk(), { code, ticket } = d.offer();
  const wrong = code === "000000" ? "000001" : "000000";
  for (let i = 0; i < 4; i++) expect(d.redeemCode(wrong)).toBe(false);
  expect(d.redeemCode(wrong)).toBe(false);
  expect(d.redeemCode(code)).toBe(false);
  expect(d.redeemTicket(ticket)).toBe(false);
});

test("a wrong ticket costs nothing, and odd input is just wrong", () => {
  const d = desk(), { code, ticket } = d.offer();
  for (let i = 0; i < 20; i++) expect(d.redeemTicket("x".repeat(22))).toBe(false);
  // Not text, so never a match and never a guess: {"code": 123456} cannot be used to probe.
  for (const odd of [undefined, null, Number(code), {}, [code], true]) expect(d.redeemCode(odd)).toBe(false);
  expect(d.redeemTicket(ticket)).toBe(true);
  expect(d.redeemCode(code)).toBe(true);
  expect(desk().redeemCode("000000")).toBe(false); // nothing on offer
});

test("a new offer replaces the old one, and closing ends it", () => {
  const d = desk(), old = d.offer(), next = d.offer();
  expect(d.redeemTicket(old.ticket)).toBe(false);
  expect(d.redeemTicket(next.ticket)).toBe(true);
  d.close();
  expect(d.redeemCode(next.code)).toBe(false);
});
