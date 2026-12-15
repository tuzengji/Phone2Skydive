import { expect, test } from "bun:test";
import { authorization, encrypt, loadVapid } from "./push";

const raw = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));

// The worked example of RFC 8291, section 5 and appendix A.
test("encrypts the RFC 8291 example byte for byte", async () => {
  const senderPublic = raw("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
  const jwk = {
    kty: "EC", crv: "P-256", d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
    x: Buffer.from(senderPublic.slice(1, 33)).toString("base64url"), y: Buffer.from(senderPublic.slice(33)).toString("base64url"),
  };
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const sender = {
    privateKey: await crypto.subtle.importKey("jwk", jwk, curve, true, ["deriveBits"]),
    publicKey: await crypto.subtle.importKey("raw", senderPublic, curve, true, []),
  };
  const subscription = {
    endpoint: "https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV",
    keys: { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
  };
  const body = await encrypt(subscription, new TextEncoder().encode("When I grow up, I want to be a watermelon"), raw("DGv6ra1nlYgDCS1FRnbzlw"), sender);
  expect(Buffer.from(body).toString("base64url")).toBe(
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

test("signs a VAPID token the public key verifies", async () => {
  const file = `${process.env.TMPDIR ?? "/tmp"}/p2s-vapid-${process.pid}.json`;
  const vapid = await loadVapid(file);
  expect(await loadVapid(file)).toEqual(vapid); // the second call reads the same key back
  const header = await authorization(vapid, "https://web.push.apple.com/abc", "https://example.com");
  const [, token, key] = header.match(/^vapid t=([\w.-]+), k=([\w-]+)$/)!;
  const [head, claims, signature] = token.split(".");
  expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({ aud: "https://web.push.apple.com", sub: "https://example.com" });
  const publicKey = await crypto.subtle.importKey("raw", raw(key), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, raw(signature), new TextEncoder().encode(`${head}.${claims}`))).toBe(true);
  expect(raw(signature).length).toBe(64);
  (await import("node:fs")).unlinkSync(file);
});
