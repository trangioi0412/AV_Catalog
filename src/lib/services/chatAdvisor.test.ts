import { afterEach, describe, expect, it, vi } from "vitest";
import { getChatAdvisorModel, getChatAdvisorProvider } from "./chatAdvisor";

describe("chat advisor provider", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("prefers GPT with CHATBOX_GPT_SECRET and defaults to gpt-6-luna", () => {
    vi.stubEnv("CHAT_AI_PROVIDER", "");
    vi.stubEnv("CHAT_AI_GPT_MODEL", "");
    vi.stubEnv("CHATBOX_GPT_SECRET", "sk-chat");
    vi.stubEnv("GEMINI_API_KEY", "g-key");
    expect(getChatAdvisorProvider()).toBe("gpt");
    expect(getChatAdvisorModel()).toBe("gpt-6-luna");
  });

  it("does not use the writer's key", () => {
    vi.stubEnv("CHAT_AI_PROVIDER", "");
    vi.stubEnv("CHATBOX_GPT_SECRET", "");
    vi.stubEnv("AV_WRITE_SECRET", "sk-writer");
    vi.stubEnv("GEMINI_API_KEY", "g-key");
    expect(getChatAdvisorProvider()).toBe("gemini");
  });
});
