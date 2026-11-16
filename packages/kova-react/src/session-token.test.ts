import { describe, expect, it } from "vitest";
import { shouldMintAppSessionToken, readConsentUrl, consentUrlReturningTo } from "./session-token";

describe("shouldMintAppSessionToken", () => {
  it("mints when the SDK has a publishable key and no bearer yet", () => {
    expect(
      shouldMintAppSessionToken({
        publishableKey: "pk_dev_test",
        sessionToken: null,
        isPending: false,
      }),
    ).toBe(true);
  });

  it("does not wait for get-session to already return a user", () => {
    expect(
      shouldMintAppSessionToken({
        publishableKey: "pk_dev_test",
        sessionToken: null,
        isPending: false,
      }),
    ).toBe(true);
  });

  it("skips while session lookup is in flight, when a bearer exists, or without a pk", () => {
    expect(
      shouldMintAppSessionToken({
        publishableKey: "pk_dev_test",
        sessionToken: null,
        isPending: true,
      }),
    ).toBe(false);
    expect(
      shouldMintAppSessionToken({
        publishableKey: "pk_dev_test",
        sessionToken: "tok_1",
        isPending: false,
      }),
    ).toBe(false);
    expect(
      shouldMintAppSessionToken({
        sessionToken: null,
        isPending: false,
      }),
    ).toBe(false);
  });
});

describe("consent", () => {
  it("reads the consent page from a consent_required answer only", () => {
    expect(readConsentUrl({ error: "consent_required", consentUrl: "https://auth.example/consent?pk=pk_1" }))
      .toBe("https://auth.example/consent?pk=pk_1");
    expect(readConsentUrl({ error: "not_authenticated", consentUrl: "https://auth.example/consent" })).toBeNull();
    expect(readConsentUrl({ error: "consent_required", consentUrl: "javascript:alert(1)" })).toBeNull();
    expect(readConsentUrl({ error: "consent_required" })).toBeNull();
    expect(readConsentUrl(null)).toBeNull();
  });

  it("adds where to come back to", () => {
    expect(consentUrlReturningTo("https://auth.example/consent?pk=pk_1", "https://app.example/x?y=1"))
      .toBe("https://auth.example/consent?pk=pk_1&return_to=https%3A%2F%2Fapp.example%2Fx%3Fy%3D1");
  });
});
