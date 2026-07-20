import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { createLogTransformer, createManifest } from "../dist/transform.js";

test("injects a stable call-site ID and records its original location", () => {
  const source = [
    'import { log as appLog } from "@cheruvian/stampy";',
    'appLog.info("hello", 42);',
  ].join("\n");
  const manifest = createManifest();
  const result = ts.transpileModule(source, {
    fileName: "/project/src/app.ts",
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    transformers: { before: [createLogTransformer({ projectRoot: "/project", manifest })] },
  });

  assert.match(result.outputText, /appLog\.__emit\("info", \d+, "hello", 42\)/);
  assert.deepEqual(Object.values(manifest.calls), [
    { file: "src/app.ts", line: 2, column: 1, level: "info" },
  ]);
});

test("does not rewrite unrelated objects or imports", () => {
  const source = [
    'import { logger } from "another-package";',
    'logger.info("leave me alone");',
  ].join("\n");
  const manifest = createManifest();
  const result = ts.transpileModule(source, {
    fileName: "/project/src/app.ts",
    compilerOptions: { module: ts.ModuleKind.ESNext },
    transformers: { before: [createLogTransformer({ projectRoot: "/project", manifest })] },
  });

  assert.match(result.outputText, /logger\.info\("leave me alone"\)/);
  assert.deepEqual(manifest.calls, {});
});

test("the runtime preserves the ID without allocating location metadata", async () => {
  const { Logger, formatCallsite } = await import("../dist/index.js");
  const records = [];
  const logger = new Logger((record) => records.push(record));
  logger.__emit("warn", 123, "careful");
  assert.deepEqual(records, [{ level: "warn", callsite: 123, arguments: ["careful"] }]);
  assert.equal(formatCallsite(123), "[#3f]");
});

test("full mode injects readable source coordinates", () => {
  const source = 'import { log } from "@cheruvian/stampy";\nlog.error("boom");';
  const manifest = createManifest();
  const result = ts.transpileModule(source, {
    fileName: "/project/src/app.ts",
    compilerOptions: { module: ts.ModuleKind.ESNext },
    transformers: {
      before: [createLogTransformer({ projectRoot: "/project", manifest, location: "full" })],
    },
  });

  assert.match(result.outputText, /log\.__emit\("error", \{ id: \d+, file: "src\/app\.ts", line: 2, column: 1 \}, "boom"\)/);
});

test("optionally intercepts console calls and injects the logger import", () => {
  const source = [
    'console.log("hello");',
    'console.warn("careful");',
    'console.table([{ value: 1 }]);',
  ].join("\n");
  const manifest = createManifest();
  const result = ts.transpileModule(source, {
    fileName: "/project/src/legacy.ts",
    compilerOptions: { module: ts.ModuleKind.ESNext },
    transformers: {
      before: [createLogTransformer({
        projectRoot: "/project",
        manifest,
        interceptConsole: true,
      })],
    },
  });

  assert.match(result.outputText, /import \{ log as stampyConsole_\d+ \} from "@cheruvian\/stampy"/);
  assert.match(result.outputText, /stampyConsole_\d+\.__emit\("info", \d+, "hello"\)/);
  assert.match(result.outputText, /stampyConsole_\d+\.__emit\("warn", \d+, "careful"\)/);
  assert.match(result.outputText, /console\.table/);
  assert.deepEqual(Object.values(manifest.calls).map(({ level }) => level).sort(), ["info", "warn"]);
});

test("leaves console calls alone unless interception is enabled", () => {
  const result = ts.transpileModule('console.error("boom");', {
    fileName: "/project/src/plain.ts",
    compilerOptions: { module: ts.ModuleKind.ESNext },
    transformers: { before: [createLogTransformer()] },
  });
  assert.match(result.outputText, /console\.error\("boom"\)/);
  assert.doesNotMatch(result.outputText, /stampy/);
});
