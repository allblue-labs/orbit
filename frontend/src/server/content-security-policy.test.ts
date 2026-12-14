import { describe, expect, it } from "vitest";
import {
  contentSecurityPolicy,
  storageApiOrigin,
} from "./content-security-policy";

describe("storage previews in the content security policy", () => {
  it("permits only the configured HTTP origin, and only for image previews", () => {
    const origin = "http://127.0.0.1:6001";
    const policy = contentSecurityPolicy({
      nonce: "test-nonce",
      allowSameOriginFrame: false,
      development: false,
      storageOrigin: storageApiOrigin(`${origin}/api/v1/storage/objects`),
    });
    const directives = policy.split("; ");
    expect(
      directives.filter((directive) => directive.includes(origin)),
    ).toEqual([expect.stringMatching(/^img-src /)]);
    expect(policy).not.toContain("/api/v1/storage/objects");
  });

  it.each([undefined, "", "https://", "file:///tmp", "javascript:alert(1)"])(
    "ignores unusable storage endpoint %s",
    (value) => expect(storageApiOrigin(value)).toBeNull(),
  );
});

it("allows Turnstile frames and connections only on pages that request it", () => {
  const args = {
    nonce: "test-nonce",
    allowSameOriginFrame: false,
    development: false,
  };
  const host = "https://challenges.cloudflare.com";
  expect(contentSecurityPolicy(args)).not.toContain(host);
  const directives = contentSecurityPolicy({
    ...args,
    allowTurnstile: true,
  }).split("; ");
  expect(directives.filter((directive) => directive.includes(host))).toEqual([
    expect.stringMatching(/^connect-src /),
    expect.stringMatching(/^frame-src /),
  ]);
  expect(
    directives.find((directive) => directive.startsWith("script-src ")),
  ).toContain("'nonce-test-nonce' 'strict-dynamic'");
});
