#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import ts from "typescript";
import { createLogTransformer, createManifest, type LocationMode } from "./transform.js";

interface Arguments {
  project: string;
  manifest?: string;
  moduleName: string;
  location: LocationMode;
  interceptConsole: boolean;
}

function main(): void {
  const args = parseArguments(process.argv.slice(2));
  const configPath = ts.findConfigFile(process.cwd(), ts.sys.fileExists, args.project);
  if (!configPath) fail(`Cannot find TypeScript project: ${args.project}`);

  const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
  if (configFile.error) reportAndExit([configFile.error]);
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, path.dirname(configPath));
  if (parsed.errors.length) reportAndExit(parsed.errors);

  const projectRoot = path.dirname(configPath);
  const manifest = createManifest();
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const preEmit = ts.getPreEmitDiagnostics(program);
  if (preEmit.length) reportAndExit(preEmit);

  const result = program.emit(undefined, undefined, undefined, undefined, {
    before: [createLogTransformer({
      moduleName: args.moduleName,
      projectRoot,
      manifest,
      location: args.location,
      interceptConsole: args.interceptConsole,
    })],
  });
  if (result.emitSkipped || result.diagnostics.length) reportAndExit(result.diagnostics);

  const output = path.resolve(projectRoot, args.manifest ?? defaultManifestPath(parsed.options));
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(`Stampy: wrote ${Object.keys(manifest.calls).length} call sites to ${output}\n`);
}

function parseArguments(argv: string[]): Arguments {
  let project = "tsconfig.json";
  let manifest: string | undefined;
  let moduleName = "@cheruvian/stampy";
  let location: LocationMode | "auto" = "auto";
  let interceptConsole = false;
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    const value = argv[index + 1];
    if ((argument === "-p" || argument === "--project") && value) { project = value; index++; }
    else if (argument === "--manifest" && value) { manifest = value; index++; }
    else if (argument === "--module" && value) { moduleName = value; index++; }
    else if (argument === "--location" && value && ["auto", "full", "id"].includes(value)) {
      location = value as LocationMode | "auto";
      index++;
    }
    else if (argument === "--console") interceptConsole = true;
    else if (argument === "-h" || argument === "--help") usage();
    else fail(`Unknown or incomplete argument: ${argument ?? ""}`);
  }
  const resolvedLocation = location === "auto"
    ? (process.env.NODE_ENV === "production" ? "id" : "full")
    : location;
  return {
    project,
    moduleName,
    location: resolvedLocation,
    interceptConsole,
    ...(manifest === undefined ? {} : { manifest }),
  };
}

function defaultManifestPath(options: ts.CompilerOptions): string {
  return path.join(options.outDir ?? ".", "stampy-manifest.json");
}

function reportAndExit(diagnostics: readonly ts.Diagnostic[]): never {
  process.stderr.write(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: (file) => file,
    getCurrentDirectory: process.cwd,
    getNewLine: () => "\n",
  }));
  process.exit(1);
}

function usage(): never {
  process.stdout.write("Usage: stampy [-p tsconfig.json] [--manifest path] [--module @cheruvian/stampy] [--location auto|full|id] [--console]\n");
  process.exit(0);
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

main();
