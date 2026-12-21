import { describe, expect, it } from "vite-plus/test";
import { tool, numberField, choice, transformFields, transformPatch } from "./webmcp.ts";

describe("WebMCP input boundaries", () => {
  const move = tool(
    "test_move",
    "Move an item",
    {
      id: { type: "string" },
      ...transformFields,
      action: choice(["move", "add"]),
      index: numberField(0, 50, true),
    },
    ["id", "action"],
    false,
    (input) => transformPatch(input),
  );
  it("turns degrees into radians without resetting unspecified coordinates", async () => {
    expect(await move.execute({ id: "plant", action: "move", x: 0, rotation: 90 })).toEqual({
      x: 0,
      yaw: Math.PI / 2,
    });
  });
  it("keeps inactive editor actions inaccessible", async () => {
    const inactive = tool("edit_model", "Edit the open model", { id: { type: "string" } }, ["id"]);
    expect(inactive.annotations.readOnlyHint).toBe(false);
    expect(inactive.inputSchema.additionalProperties).toBe(false);
    await expect(inactive.execute({ id: "studio/cast/06-Moon.glb" })).rejects.toThrow(
      "Tool unavailable",
    );
  });
  it("rejects invalid tool calls before they reach the editor", async () => {
    for (const patch of [
      { x: "1" },
      { scale: 0 },
      { z: Infinity },
      { rotation: 361 },
      { index: 1.2 },
      { action: "delete" },
      { id: null },
      { yaw: 4 },
    ]) {
      await expect(move.execute({ id: "plant", action: "move", ...patch })).rejects.toThrow();
    }
    await expect(move.execute({})).rejects.toThrow();
    const controller = new AbortController();
    controller.abort();
    await expect(
      move.execute({ id: "plant", action: "move" }, { signal: controller.signal }),
    ).rejects.toThrow();
  });
});
