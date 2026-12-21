import { expect, it } from "vite-plus/test";
import { zipSync, strToU8, strFromU8 } from "fflate";
import { safePath, pack, unpack } from "./archive.ts";

it("round trips original bytes and nested international paths", async () => {
  const content = strToU8("你好");
  const zip = await pack(
    new Map([
      ["archive/地图.json", async () => content],
      ["a.glb", async () => new Uint8Array([0, 255])],
    ]),
  );
  const data = unpack(new Uint8Array(await zip.arrayBuffer()));
  expect(strFromU8(data["archive/地图.json"])).toEqual("你好");
  expect(data["a.glb"]).toEqual(new Uint8Array([0, 255]));
});
it("rejects directory traversal, prototype names, empty and oversized entries", () => {
  for (const path of [
    "../a",
    "..",
    "a/./x",
    "/a",
    "a\\b",
    "a\0b",
    "c:/x",
    "__proto__",
    "a//file",
    "constructor/a",
  ]) {
    expect(safePath(path)).toBe(false);
  }
  expect(() => unpack(zipSync({ "../bad": strToU8("bad") }))).toThrow();
  expect(() => unpack(zipSync({}))).toThrow();
  const bytes = zipSync({ a: strToU8("small") }, { level: 0 });
  const start = bytes.length - 22 - 47;
  new DataView(bytes.buffer).setUint32(start + 24, 70 * 1024 * 1024, true);
  expect(() => unpack(bytes)).toThrow("limit");
});
it("cancels before reading an export", async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(
    pack(
      new Map([
        [
          "data",
          async () => {
            throw new Error("Unexpected read");
          },
        ],
      ]),
      controller.signal,
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
});
