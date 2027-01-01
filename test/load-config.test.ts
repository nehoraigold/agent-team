import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidConfigError, loadConfig } from "../src/config/load-config.ts";
import { CONFIGS, SCHEMA, fixtureConfig, textSource } from "./support/team.ts";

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
    ["custom roles", "version: 1\nroles: { data-engineer: {} }", /\/roles must NOT be valid/],
  ];
  for (const [what, text, problem] of invalid) it(`rejects ${what}`, () => rejects(text, problem));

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
