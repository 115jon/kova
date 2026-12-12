import { expect, it, vi } from "vitest";
import { loadStartHandler } from "./index";

it("loads the Start handler once, and retries after a failed load", async () => {
  const handler = { fetch: () => new Response("ssr") };
  const load = vi.fn()
    .mockRejectedValueOnce(new Error("chunk fetch failed"))
    .mockResolvedValue(handler);

  await expect(loadStartHandler(load)).rejects.toThrow("chunk fetch failed");
  expect(await loadStartHandler(load)).toBe(handler);
  expect(await loadStartHandler(load)).toBe(handler);
  expect(load).toHaveBeenCalledTimes(2);
});
