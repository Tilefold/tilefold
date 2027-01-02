/**
 * Copyright (c) 2027 Tilefold
 * Author: Tilefold
 * All rights reserved.
 *
 * Issue tracker tests
 *
 * The forms parse as GitHub issue forms, apply only labels that labels.json
 * defines, keep private details and blank issues out, and nothing in the
 * repository names a private repository or person.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { readWantedLabels } from "../scripts/sync-labels.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FORMS_DIR = join(ROOT, ".github", "ISSUE_TEMPLATE");
const read = (...parts) => readFileSync(join(ROOT, ...parts), "utf8");
const files = readdirSync(FORMS_DIR).filter((f) => f !== "config.yml");
const forms = files.map((file) => {
  const text = readFileSync(join(FORMS_DIR, file), "utf8");
  return { file, text, form: parse(text) };
});
const labels = readWantedLabels().map((l) => l.name);
const field = (form, id) => form.body.find((item) => item.id === id);

describe("issue chooser", () => {
  const config = parse(read(".github", "ISSUE_TEMPLATE", "config.yml"));

  it("offers one bug form and one idea form, and no blank issues", () => {
    expect(files.sort()).toEqual(["1-bug.yml", "2-idea.yml"]);
    expect(config.blank_issues_enabled).toBe(false);
  });

  it("sends security problems, questions and Tile Tools elsewhere", () => {
    const urls = config.contact_links.map((l) => l.url);
    expect(urls).toContain("https://github.com/Tilefold/tilefold/security/advisories/new");
    expect(urls).toContain("https://github.com/Tilefold/tilefold/discussions");
    expect(urls).toContain("https://github.com/Tilefold/tile-tools/issues/new/choose");
    for (const link of config.contact_links) {
      expect(link.name && link.about && link.url.startsWith("https://")).toBeTruthy();
    }
  });
});

describe.each(forms)("issue form $file", ({ text, form }) => {
  it("has what GitHub requires and a copyright header", () => {
    expect(text).toMatch(/^# Copyright \(c\) \d{4} Tilefold\n# Author: Tilefold\n/);
    expect(form.name).toBeTruthy();
    expect(form.description).toBeTruthy();
  });

  it("applies one type and the triage status, both defined in labels.json", () => {
    expect(form.labels.filter((l) => l.startsWith("type: "))).toHaveLength(1);
    expect(form.labels).toContain("status: triage");
    for (const label of form.labels) expect(labels).toContain(label);
  });

  it("gives every field a unique id, a label and a required flag", () => {
    const fields = form.body.filter((item) => item.type !== "markdown");
    expect(new Set(fields.map((f) => f.id)).size).toBe(fields.length);
    for (const f of fields) {
      expect(f.id).toMatch(/^[a-z][a-z-]*$/);
      expect(f.attributes.label).toBeTruthy();
      if (f.type !== "checkboxes") expect(typeof f.validations?.required).toBe("boolean");
      if (f.type === "dropdown") {
        const { options } = f.attributes;
        expect(options.length).toBeGreaterThan(1);
        expect(new Set(options).size).toBe(options.length);
      }
    }
  });

  it("asks for a search first, welcomes any language and says issues are public", () => {
    expect(field(form, "checks").attributes.options[0]).toMatchObject({ required: true });
    expect(text).toMatch(/whichever language/);
    expect(text).toMatch(/Issues are public/);
  });
});

describe("the forms together", () => {
  const bug = forms.find((f) => f.file === "1-bug.yml").form;
  const idea = forms.find((f) => f.file === "2-idea.yml").form;

  it("list the same parts of Tilefold", () => {
    expect(field(bug, "part").attributes.options).toEqual(field(idea, "part").attributes.options);
  });

  it("ask a bug's version, system and steps, and that private details are removed", () => {
    for (const id of ["version", "system", "system-version", "what-happened", "steps"]) {
      expect(field(bug, id).validations.required).toBe(true);
    }
    const checks = field(bug, "checks").attributes.options;
    expect(checks.find((o) => /removed anything private/.test(o.label))?.required).toBe(true);
  });
});

describe("Mac, Windows and Linux", () => {
  const options = field(forms.find((f) => f.file === "1-bug.yml").form, "system").attributes
    .options;

  it.each([
    ["Mac", "system: macOS"],
    ["Windows", "system: Windows"],
    ["Linux", "system: Linux"],
  ])("%s can be picked in the bug form, has a label and a download", (system, label) => {
    expect(options.some((o) => o.startsWith(system))).toBe(true);
    expect(labels).toContain(label);
    expect(read("README.md")).toContain(`- **${system}:**`);
    expect(read("SECURITY.md")).toContain(system);
  });

  it("links all four Linux downloads", () => {
    for (const file of ["amd64.deb", "amd64.AppImage", "arm64.deb", "aarch64.AppImage"]) {
      expect(read("README.md")).toContain(
        `https://releases.tilefold.com/downloads/Tilefold-${file})`,
      );
    }
  });
});

describe("the repository", () => {
  // Everything git would publish, tracked or not yet added.
  const tracked = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .filter((f) => f && existsSync(join(ROOT, f)));

  it("names no private repository, organization or person", () => {
    const self = "test/issue-tracker.test.mjs";
    for (const file of tracked.filter((f) => f !== self)) {
      expect(read(file), file).not.toMatch(/kdtech|@gmail|bitbucket|\/Users\//i);
    }
  });

  it("holds no app source code", () => {
    expect(tracked.filter((f) => /\.(rs|tsx?|jsx|css|html)$/.test(f))).toEqual([]);
  });

  it("carries no open source license", () => {
    expect(tracked.filter((f) => /^(licen[sc]e|copying)/i.test(f))).toEqual([]);
    expect(JSON.parse(read("package.json")).license).toBe("UNLICENSED");
    expect(read("README.md")).toMatch(/Copyright \(c\) \d{4} Tilefold\. All rights reserved\./);
  });

  it("says in the idea form that shared ideas may be used", () => {
    expect(read(".github", "ISSUE_TEMPLATE", "2-idea.yml")).toMatch(
      /you agree that we may use it in Tilefold without payment/,
    );
  });

  it("links only to files that are there", () => {
    for (const file of tracked.filter((f) => f.endsWith(".md"))) {
      for (const [, target] of read(file).matchAll(/\]\((?!https?:|mailto:)([^)#]+)\)/g)) {
        expect(existsSync(join(ROOT, file, "..", target)), `${file} → ${target}`).toBe(true);
      }
    }
  });
});
