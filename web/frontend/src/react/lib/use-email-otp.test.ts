import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { UNREACHABLE } from "@/react/rac/form";
import {
  RESEND_COOLDOWN_S,
  UNREACHED,
  sendOtpErrorMessage,
  settleOtpCall,
  useEmailOtpCooldown,
  useEmailOtpState,
  verifyOtpErrorMessage,
} from "./use-email-otp";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("sendOtpErrorMessage", () => {
  it("maps UNREACHED to the standard unreachable message", () => {
    expect(sendOtpErrorMessage(UNREACHED)).toBe(UNREACHABLE);
  });

  it("maps 429 to the rate-limit message", () => {
    expect(sendOtpErrorMessage({ status: 429 })).toBe(
      "Too many codes requested. Wait a minute, then try again."
    );
  });

  it("maps other errors to the generic send message", () => {
    expect(sendOtpErrorMessage({ status: 500 })).toBe(
      "Could not send the code. Check the address and try again."
    );
    expect(sendOtpErrorMessage({})).toBe(
      "Could not send the code. Check the address and try again."
    );
  });
});

describe("verifyOtpErrorMessage", () => {
  it("maps UNREACHED to the standard unreachable message", () => {
    expect(verifyOtpErrorMessage(UNREACHED)).toBe(UNREACHABLE);
  });

  it("maps OTP_EXPIRED", () => {
    expect(verifyOtpErrorMessage({ code: "OTP_EXPIRED" })).toBe(
      "That code has expired. Send yourself a new one."
    );
  });

  it("maps TOO_MANY_ATTEMPTS", () => {
    expect(verifyOtpErrorMessage({ code: "TOO_MANY_ATTEMPTS" })).toBe(
      "Too many attempts with that code. Send yourself a new one."
    );
  });

  it("maps 429 when code is not more specific", () => {
    expect(verifyOtpErrorMessage({ status: 429 })).toBe(
      "Too many tries in a row. Wait a minute, then try again."
    );
  });

  it("gives specific codes precedence over 429", () => {
    expect(verifyOtpErrorMessage({ code: "OTP_EXPIRED", status: 429 })).toBe(
      "That code has expired. Send yourself a new one."
    );
  });

  it("maps other errors to the generic verify message", () => {
    expect(verifyOtpErrorMessage({ code: "INVALID_OTP" })).toBe(
      "That code didn't work. Check it and try again."
    );
    expect(verifyOtpErrorMessage({})).toBe(
      "That code didn't work. Check it and try again."
    );
  });
});

describe("settleOtpCall", () => {
  it("returns null when the call succeeds without error", async () => {
    await expect(settleOtpCall(async () => ({ error: null }))).resolves.toBeNull();
  });

  it("returns the error object when the call returns a refusal", async () => {
    const err = { status: 429 };
    await expect(settleOtpCall(async () => ({ error: err }))).resolves.toBe(err);
  });

  it("returns UNREACHED when the call throws", async () => {
    await expect(
      settleOtpCall(async () => {
        throw new Error("network down");
      })
    ).resolves.toBe(UNREACHED);
  });
});

describe("useEmailOtpCooldown", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("counts down once per second to zero and supports startCooldown", () => {
    let api!: ReturnType<typeof useEmailOtpCooldown>;
    function Probe() {
      api = useEmailOtpCooldown(2);
      return null;
    }

    act(() => root.render(createElement(Probe)));
    expect(api.cooldown).toBe(2);

    act(() => void vi.advanceTimersByTime(1000));
    expect(api.cooldown).toBe(1);

    act(() => void vi.advanceTimersByTime(1000));
    expect(api.cooldown).toBe(0);

    act(() => void vi.advanceTimersByTime(5000));
    expect(api.cooldown).toBe(0);

    act(() => api.startCooldown());
    expect(api.cooldown).toBe(RESEND_COOLDOWN_S);
  });
});

describe("useEmailOtpState", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("focuses otpRef only when in the code step and not busy", () => {
    function Probe({ inCodeStep, busy }: { inCodeStep: boolean; busy: boolean }) {
      const { otpRef } = useEmailOtpState(inCodeStep, busy);
      return createElement("input", { ref: otpRef, "data-testid": "otp" });
    }

    act(() => root.render(createElement(Probe, { inCodeStep: false, busy: false })));
    const input = container.querySelector("input")!;
    expect(document.activeElement).not.toBe(input);

    act(() => root.render(createElement(Probe, { inCodeStep: true, busy: true })));
    expect(document.activeElement).not.toBe(input);

    act(() => root.render(createElement(Probe, { inCodeStep: true, busy: false })));
    expect(document.activeElement).toBe(input);
  });
});
