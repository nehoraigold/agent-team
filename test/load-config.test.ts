import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { InvalidConfigError, loadConfig } from "../src/config/load-config.ts";
import { CONFIGS, SCHEMA, fixtureConfig, realCatalog, textSource } from "./support/team.ts";

const load = (text: string) => loadConfig(textSource(text), SCHEMA);

async function rejects(text: string, problem: RegExp) {
  await assert.rejects(load(text), (error: Error) => {
    assert.ok(error instanceof InvalidConfigError);
    assert.match(error.message, problem);
    return true;
  });
}

describe("loadConfig", () => {
  for (const name of CONFIGS)
    it(`accepts the ${name} fixture`, async () => assert.equal((await fixtureConfig(name)).version, 1));

  it("accepts every gate mode", async () => {
    for (const mode of ["off", "when-flagged", "always"]) await load(`version: 1\ngates: { tech-plan: ${mode} }`);
  });

  it("lets a repo switch off only reviews by a catalog role that has no stage (#10)", async () => {
    await load("version: 1\nreviews: { security-engineer: false }");
    const allowed = Object.keys(JSON.parse(await readFile(SCHEMA, "utf8")).properties.reviews.properties);
    const { roles, stages } = await realCatalog();
    for (const id of allowed) {
      assert.ok(
        roles.some((role) => role.id === id && role.reviews !== undefined),
        id,
      );
      assert.ok(!stages.some((stage) => stage.roleId === id), id);
    }
  });

  it("accepts a weekly tech debt limit from 0 to 10 (#5)", async () => {
    for (const limit of [0, 10]) {
      const config = await load(`version: 1\nlimits: { weekly-tech-debt: ${limit} }`);
      assert.equal(config.limits?.["weekly-tech-debt"], limit);
    }
  });

  const invalid: [string, string, RegExp][] = [
    ["an empty file", "", /must be object/],
    ["a missing version", "stages: {}", /must have required property 'version'/],
    ["a future version", "version: 2", /\/version must be equal to constant/],
    ["an unknown key", "version: 1\ncolor: red", /must NOT have additional properties/],
    ["a custom stage", "version: 1\nstages: { data: true }", /\/stages must NOT have additional properties/],
    ["a required stage switched off", "version: 1\nstages: { develop: false }", /\/stages must NOT have additional/],
    ["a non-boolean stage switch", "version: 1\nstages: { design: yes please }", /\/stages\/design must be boolean/],
    ["design on without paths", "version: 1\nstages: { design: true }", /must have required property 'design'/],
    ["empty design paths", "version: 1\nstages: { design: true }\ndesign: { paths: [] }", /paths must NOT have fewer/],
    ["an unknown gate mode", "version: 1\ngates: { tech-plan: sometimes }", /must be equal to one of the allowed/],
    ["a gate on an ungated stage", "version: 1\ngates: { develop: always }", /\/gates must NOT have additional/],
    [
      "a review that can't be switched off",
      "version: 1\nreviews: { architect: false }",
      /\/reviews must NOT have additional/,
    ],
    ["a non-boolean review switch", "version: 1\nreviews: { security-engineer: no thanks }", /must be boolean/],
    ["a negative limit", "version: 1\nlimits: { weekly-tech-debt: -1 }", /must be >= 0/],
    ["a limit over 10", "version: 1\nlimits: { weekly-tech-debt: 11 }", /must be <= 10/],
    ["a limit that isn't whole", "version: 1\nlimits: { weekly-tech-debt: 2.5 }", /must be integer/],
    ["a limit in quotes", 'version: 1\nlimits: { weekly-tech-debt: "3" }', /must be integer/],
    ["a limit a repo can't set", "version: 1\nlimits: { retries: 9 }", /\/limits must NOT have additional/],
    ["an unknown intake", "version: 1\nintake: { authors: friends }", /must be equal to one of the allowed/],
    ["a CI workflow that isn't a file name", "version: 1\nci: { workflow: ../ci.yml }", /must match pattern/],
    ["a CI section without a workflow", "version: 1\nci: {}", /must have required property 'workflow'/],
    ["a non-shell tool", 'version: 1\ntools: ["Read"]', /must match pattern/],
    ["a wildcard shell", 'version: 1\ntools: ["Bash(*)"]', /must match pattern/],
    ["bash itself", 'version: 1\ntools: ["Bash(bash:*)"]', /must NOT be valid/],
    ["sh", 'version: 1\ntools: ["Bash(sh -c x)"]', /must NOT be valid/],
    ["curl", 'version: 1\ntools: ["Bash(curl:*)"]', /must NOT be valid/],
    ["wget", 'version: 1\ntools: ["Bash(wget)"]', /must NOT be valid/],
    ["env", 'version: 1\ntools: ["Bash(env:*)"]', /must NOT be valid/],
    ["xargs", 'version: 1\ntools: ["Bash(xargs rm)"]', /must NOT be valid/],
    ["a bare interpreter", 'version: 1\ntools: ["Bash(node:*)"]', /must NOT be valid/],
    ["npx with any package", 'version: 1\ntools: ["Bash(npx:*)"]', /must NOT be valid/],
    ["a quote that would break --allowedTools", 'version: 1\ntools: ["Bash(npm run \\"x)"]', /must match pattern/],
    ["a comma that would add a tool", 'version: 1\ntools: ["Bash(npm ci),Bash(curl:*)"]', /must match pattern/],
    ["a command substitution", "version: 1\ntools: ['Bash(npm run $(id))']", /must match pattern/],
    ["a backtick", "version: 1\ntools: ['Bash(npm `id`)']", /must match pattern/],
    ["a tool without its closing parenthesis", 'version: 1\ntools: ["Bash(npm ci"]', /must match pattern/],
    ["custom roles", "version: 1\nroles: { data-engineer: {} }", /\/roles must NOT be valid/],
    ["empty protected paths", "version: 1\nprotected-paths: []", /protected-paths must NOT have fewer/],
    ["a blank protected path", 'version: 1\nprotected-paths: [""]', /must NOT have fewer than 1 characters/],
    ["a protected path starting with /", 'version: 1\nprotected-paths: ["/db/"]', /protected-paths\/0 must match/],
    ["a protected path starting with ./", 'version: 1\nprotected-paths: ["./db/"]', /protected-paths\/0 must match/],
    ["a protected path starting with ../", 'version: 1\nprotected-paths: ["../db/"]', /protected-paths\/0 must match/],
    ["a protected path with a leading space", 'version: 1\nprotected-paths: [" db/"]', /protected-paths\/0 must match/],
    [
      "a protected path with a trailing space",
      'version: 1\nprotected-paths: ["db/ "]',
      /protected-paths\/0 must match/,
    ],
  ];
  for (const [what, text, problem] of invalid) it(`rejects ${what}`, () => rejects(text, problem));

  it("accepts fixed commands, including an interpreter with a fixed command after it", async () => {
    const config = await load(
      'version: 1\ntools: ["Bash(npm ci)", "Bash(npm install:*)", "Bash(npx vitest:*)", "Bash(flutter:*)", "Bash(python3 -m pytest:*)"]',
    );
    assert.equal(config.tools?.length, 5);
  });

  it("accepts protected paths as folders, files, dotfiles and wildcards", async () => {
    const config = await load('version: 1\nprotected-paths: ["db/", "a", ".env", "**/*.sql", "my docs/"]');
    assert.equal(config["protected-paths"]?.length, 5);
  });

  it("lists every problem at once", async () => {
    await assert.rejects(load("version: 2\ncolor: red"), (error: Error) => {
      assert.match(error.message, /additional properties/);
      assert.match(error.message, /\/version must be equal/);
      return true;
    });
  });

  it("lets YAML syntax errors through", async () => {
    await assert.rejects(load("version: [1"), (error: Error) => !(error instanceof InvalidConfigError));
  });
});
