import { describe, expect, it } from "vitest";
import { parseSse } from "./sse";

describe("parseSse", () => {
  it("parses complete events and keeps the partial remainder", () => {
    const { events, rest } = parseSse('event: delta\ndata: {"text":"a"}\n\nevent: done\ndata: {"x":1}\n\nevent: del');
    expect(events).toEqual([
      { event: "delta", data: { text: "a" } },
      { event: "done", data: { x: 1 } },
    ]);
    expect(rest).toBe("event: del");
  });

  it("reassembles an event split across chunks", () => {
    const first = parseSse('event: delta\ndata: {"te');
    const second = parseSse(first.rest + 'xt":"b"}\n\n');
    expect(first.events).toEqual([]);
    expect(second.events).toEqual([{ event: "delta", data: { text: "b" } }]);
  });

  it("skips malformed data", () => {
    expect(parseSse("event: delta\ndata: {oops\n\n").events).toEqual([]);
  });
});
