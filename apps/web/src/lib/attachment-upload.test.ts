import { describe, expect, test } from "bun:test";
import { insertOnOwnLine, uploadAttachment } from "./attachment-upload.ts";

describe("attachment upload", () => {
  test("a snippet lands on its own line at the cursor", () => {
    expect(insertOnOwnLine("", 0, 0, "![a](/x)")).toEqual({ text: "![a](/x)\n", cursor: 9 });
    expect(insertOnOwnLine("see this", 8, 8, "![a](/x)")).toEqual({
      text: "see this\n![a](/x)\n",
      cursor: 18,
    });
    expect(insertOnOwnLine("one\ntwo", 4, 4, "S").text).toBe("one\nS\ntwo");
    expect(insertOnOwnLine("replace ME here", 8, 10, "S").text).toBe("replace \nS\n here");
  });

  test("the upload posts the raw file and surfaces the server’s message on failure", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const ok = async (url: string | URL | Request, init?: RequestInit) => {
      calls.push([String(url), init]);
      return Response.json({ markdown: "![a b.png](/attachments/1/a%20b.png)" }, { status: 201 });
    };
    const file = new File(["x"], "a b.png", { type: "image/png" });
    expect(await uploadAttachment("TAIL", file, ok as typeof fetch)).toEqual({
      markdown: "![a b.png](/attachments/1/a%20b.png)",
    });
    expect(calls[0]?.[0]).toBe("/projects/TAIL/attachments?filename=a%20b.png");
    const refused = async (_url: string | URL | Request, _init?: RequestInit) =>
      Response.json({ error: { message: "Attachments can be at most 25 MiB." } }, { status: 413 });
    await expect(uploadAttachment("TAIL", file, refused as typeof fetch)).rejects.toThrow(
      "at most 25 MiB",
    );
  });
});
