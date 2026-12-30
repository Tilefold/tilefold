/**
 * Copyright (c) 2026 Tilefold
 * Author: Tilefold
 * All rights reserved.
 *
 * Label sync tests
 *
 * The script refuses bad label lists, plans and applies label changes
 * correctly, logs each one and never deletes a label. GitHub is faked.
 */
import { describe, expect, it } from "vitest";
import {
  applyPlan,
  listLabels,
  planLabelChanges,
  readWantedLabels,
  validateLabels,
} from "../scripts/sync-labels.mjs";

describe("labels.json", () => {
  it("is valid", () => {
    expect(() => validateLabels(readWantedLabels())).not.toThrow();
  });

  it("refuses duplicates (ignoring case), bad colors and long descriptions", () => {
    const ok = { name: "a", color: "aabbcc", description: "" };
    expect(() => validateLabels([])).toThrow(/non-empty/);
    expect(() => validateLabels([ok, { ...ok, name: "A" }])).toThrow(/twice/);
    expect(() => validateLabels([{ ...ok, color: "#aabbcc" }])).toThrow(/hex/);
    expect(() => validateLabels([{ ...ok, color: "AABBCC" }])).toThrow(/hex/);
    expect(() => validateLabels([{ ...ok, description: "x".repeat(101) }])).toThrow(/100/);
    expect(() => validateLabels([{ ...ok, name: " " }])).toThrow(/name/);
  });
});

describe("planLabelChanges", () => {
  const a = { name: "type: bug", color: "d73a4a", description: "Broken" };
  const b = { name: "type: idea", color: "a2eeef", description: "New" };

  it("creates what is missing and leaves what matches", () => {
    const plan = planLabelChanges([a, b], [{ ...a }]);
    expect(plan.create).toEqual([b]);
    expect(plan.update).toEqual([]);
    expect(plan.unchanged).toEqual(["type: bug"]);
    expect(plan.unknown).toEqual([]);
  });

  it("corrects color, description and the spelling of the name", () => {
    expect(planLabelChanges([a], [{ ...a, color: "000000" }]).update).toEqual([
      { from: a.name, label: a },
    ]);
    expect(planLabelChanges([a], [{ ...a, description: null }]).update).toHaveLength(1);
    expect(planLabelChanges([a], [{ ...a, name: "Type: Bug" }]).update).toEqual([
      { from: "Type: Bug", label: a },
    ]);
  });

  it("treats GitHub's upper-case colors as the same color", () => {
    expect(planLabelChanges([a], [{ ...a, color: "D73A4A" }]).unchanged).toEqual([a.name]);
  });

  it("reports labels it doesn't know about without deleting them", () => {
    const plan = planLabelChanges([a], [a, { name: "good first issue", color: "7057ff" }]);
    expect(plan.unknown).toEqual(["good first issue"]);
  });
});

/** A fake fetch that records requests and answers from a list of responses. */
function fakeFetch(responses = []) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({
      url,
      method: init.method,
      body: init.body ? JSON.parse(init.body) : undefined,
      headers: init.headers,
    });
    const next = responses.shift() ?? { status: 200, body: {} };
    return {
      ok: next.status < 400,
      status: next.status,
      json: async () => next.body,
      text: async () => JSON.stringify(next.body),
    };
  };
  return { impl, calls };
}

describe("listLabels", () => {
  it("pages through 100 labels at a time with the token", async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({ name: `l${i}`, color: "000000" }));
    const { impl, calls } = fakeFetch([
      { status: 200, body: page1 },
      { status: 200, body: [{ name: "last", color: "000000" }] },
    ]);
    const labels = await listLabels("t0k", "Tilefold/tilefold", impl);
    expect(labels).toHaveLength(101);
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.github.com/repos/Tilefold/tilefold/labels?per_page=100&page=1",
      "https://api.github.com/repos/Tilefold/tilefold/labels?per_page=100&page=2",
    ]);
    expect(calls[0].headers.Authorization).toBe("Bearer t0k");
  });

  it("names the request and status when GitHub refuses", async () => {
    const { impl } = fakeFetch([{ status: 403, body: { message: "nope" } }]);
    await expect(listLabels("t", "o/r", impl)).rejects.toThrow(/GET .*labels.*403/);
  });
});

describe("applyPlan", () => {
  const plan = {
    create: [{ name: "type: bug", color: "d73a4a", description: "Broken" }],
    update: [
      { from: "Old Name", label: { name: "type: idea", color: "a2eeef", description: "New" } },
    ],
    unchanged: ["status: triage"],
    unknown: ["wontfix"],
  };

  it("creates and patches labels, never deletes, and logs one JSON line each", async () => {
    const { impl, calls } = fakeFetch();
    const lines = [];
    await applyPlan(plan, {
      token: "t",
      repo: "o/r",
      log: (l) => lines.push(JSON.parse(l)),
      fetchImpl: impl,
    });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST https://api.github.com/repos/o/r/labels",
      "PATCH https://api.github.com/repos/o/r/labels/Old%20Name",
    ]);
    expect(calls[1].body).toEqual({ new_name: "type: idea", color: "a2eeef", description: "New" });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(lines.map((l) => l.event)).toEqual([
      "label.create",
      "label.update",
      "label.unknown",
      "label.sync.done",
    ]);
    expect(lines.at(-1)).toMatchObject({
      created: 1,
      updated: 1,
      unchanged: 1,
      unknown: 1,
      dryRun: false,
    });
  });

  it("changes nothing on a dry run but still logs the plan", async () => {
    const { impl, calls } = fakeFetch();
    const lines = [];
    await applyPlan(plan, {
      token: "t",
      repo: "o/r",
      dryRun: true,
      log: (l) => lines.push(l),
      fetchImpl: impl,
    });
    expect(calls).toEqual([]);
    expect(lines).toHaveLength(4);
  });
});
