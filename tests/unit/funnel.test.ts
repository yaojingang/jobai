import { describe, expect, it } from "vitest";
import {
  formatFunnelStatusLabel,
  normalizeFunnelStatus,
  normalizeRejectStage,
  restoreStageFromReject,
  toRejectStageFromStatus,
} from "../../src/contracts/funnel.js";

describe("funnel stage helpers", () => {
  it("normalizes canonical statuses and legacy aliases", () => {
    expect(normalizeFunnelStatus("pending_agent")).toBe("pending_agent");
    expect(normalizeFunnelStatus("pending_interview")).toBe("pending_agent");
    expect(normalizeFunnelStatus("new")).toBe("agent_done");
    expect(normalizeFunnelStatus("hold")).toBe("agent_done");
    expect(normalizeFunnelStatus("invite")).toBe("first_pending");
    expect(normalizeFunnelStatus("first_done")).toBe("first_done");
    expect(normalizeFunnelStatus("second_round")).toBe("second_round");
    expect(normalizeFunnelStatus("reject")).toBe("rejected");
    expect(normalizeFunnelStatus("hired")).toBe("hired");
    expect(normalizeFunnelStatus("unknown")).toBeNull();
  });

  it("maps each active stage to the exact rejected_stage attribution", () => {
    expect(toRejectStageFromStatus("pending_agent")).toBe("resume");
    expect(toRejectStageFromStatus("agent_done")).toBe("agent_done");
    expect(toRejectStageFromStatus("first_pending")).toBe("first_pending");
    expect(toRejectStageFromStatus("first_done")).toBe("first_done");
    expect(toRejectStageFromStatus("second_round")).toBe("second_round");
  });

  it("restores rejected candidates back to their original stage (and upgrades resume-pass if later submitted)", () => {
    expect(restoreStageFromReject("resume", false)).toBe("pending_agent");
    expect(restoreStageFromReject("resume", true)).toBe("agent_done");
    expect(restoreStageFromReject("agent_done", true)).toBe("agent_done");
    expect(restoreStageFromReject("first_pending", true)).toBe("first_pending");
    expect(restoreStageFromReject("first_done", true)).toBe("first_done");
    expect(restoreStageFromReject("second_round", true)).toBe("second_round");
  });

  it("formats concise stage labels and Pass attribution tags", () => {
    expect(formatFunnelStatusLabel("pending_agent")).toBe("待Agent面");
    expect(formatFunnelStatusLabel("agent_done")).toBe("已Agent面");
    expect(formatFunnelStatusLabel("first_pending")).toBe("待初试");
    expect(formatFunnelStatusLabel("first_done")).toBe("已初试");
    expect(formatFunnelStatusLabel("second_round")).toBe("复试中");
    expect(formatFunnelStatusLabel("hired")).toBe("已录用");
    expect(formatFunnelStatusLabel("rejected", "resume")).toBe("简历Pass");
    expect(formatFunnelStatusLabel("rejected", "agent_done")).toBe("Agent面Pass");
    expect(formatFunnelStatusLabel("rejected", "first_pending")).toBe("初试前Pass");
    expect(formatFunnelStatusLabel("rejected", "first_done")).toBe("初试Pass");
    expect(formatFunnelStatusLabel("rejected", "second_round")).toBe("复试Pass");
    expect(normalizeRejectStage("pending_interview")).toBe("resume");
  });
});
