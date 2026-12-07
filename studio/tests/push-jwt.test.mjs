import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { apnsHost, apnsPushRequest, buildApnsJwt, shouldDisableToken } from "../lib/push/apns.ts";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" });

function decode(part) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

test("ES256 JWT is signed by the test key and carries only iss and iat", async () => {
  const token = await buildApnsJwt({
    teamId: "228YD3D6YC",
    keyId: "ABC123DEFG",
    privateKeyPem: pem,
    nowSeconds: 1_700_000_000,
  });
  const [headerPart, payloadPart, signaturePart] = token.split(".");
  assert.equal(token.split(".").length, 3);
  assert.deepEqual(decode(headerPart), { alg: "ES256", kid: "ABC123DEFG" });
  assert.deepEqual(decode(payloadPart), { iss: "228YD3D6YC", iat: 1_700_000_000 });
  const raw = Buffer.from(signaturePart, "base64url");
  assert.equal(raw.length, 64);
  const verify = createVerify("SHA256");
  verify.update(`${headerPart}.${payloadPart}`);
  verify.end();
  assert.equal(verify.verify({ key: publicKey, dsaEncoding: "ieee-p1363" }, raw), true);
  assert.doesNotMatch(token, /BEGIN PRIVATE/);
  assert.equal(token.includes(pem), false);
});

test("a PEM stored with escaped newlines still verifies", async () => {
  const escaped = pem.replaceAll("\n", "\\n");
  const token = await buildApnsJwt({
    teamId: "228YD3D6YC",
    keyId: "ABC123DEFG",
    privateKeyPem: escaped,
    nowSeconds: 1_700_000_100,
  });
  const [headerPart, payloadPart, signaturePart] = token.split(".");
  const verify = createVerify("SHA256");
  verify.update(`${headerPart}.${payloadPart}`);
  verify.end();
  assert.equal(verify.verify({ key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signaturePart, "base64url")), true);
  await assert.rejects(() => buildApnsJwt({
    teamId: "228YD3D6YC",
    keyId: "ABC123DEFG",
    privateKeyPem: "not-a-key",
    nowSeconds: 1,
  }));
});

test("sandbox and production hosts are fixed, and 410 or BadDeviceToken disables the token", () => {
  assert.equal(apnsHost("development"), "https://api.sandbox.push.apple.com");
  assert.equal(apnsHost("production"), "https://api.push.apple.com");
  const device = "ab".repeat(32);
  const request = apnsPushRequest({
    env: "development",
    topic: "com.wake.tradinghub",
    deviceToken: device,
    jwt: "header.payload.sig",
    message: "BTCUSDT touch long @ $100",
  });
  assert.equal(request.url, `https://api.sandbox.push.apple.com/3/device/${device}`);
  assert.equal(request.headers.authorization, "bearer header.payload.sig");
  assert.equal(request.headers["apns-topic"], "com.wake.tradinghub");
  assert.equal(request.headers["apns-push-type"], "alert");
  assert.equal(request.headers["apns-priority"], "10");
  const body = JSON.parse(request.body);
  assert.equal(body.aps.alert.title, "Trading Hub");
  assert.equal(body.aps.alert.body, "BTCUSDT touch long @ $100");
  assert.equal(body.aps.sound, "default");
  assert.equal(JSON.stringify(body).includes(device), false);
  assert.equal(shouldDisableToken(410, ""), true);
  assert.equal(shouldDisableToken(400, JSON.stringify({ reason: "BadDeviceToken" })), true);
  assert.equal(shouldDisableToken(410, JSON.stringify({ reason: "Unregistered" })), true);
  assert.equal(shouldDisableToken(400, JSON.stringify({ reason: "BadTopic" })), false);
  assert.equal(shouldDisableToken(403, JSON.stringify({ reason: "BadDeviceToken" })), false);
  assert.equal(shouldDisableToken(200, ""), false);
});
