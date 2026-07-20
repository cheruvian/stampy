import path from "node:path";
import ts from "typescript";

export const MANIFEST_VERSION = 1 as const;

export interface Callsite {
  file: string;
  line: number;
  column: number;
  level: string;
}

export interface CallsiteManifest {
  version: typeof MANIFEST_VERSION;
  calls: Record<string, Callsite>;
}

export interface TransformOptions {
  moduleName?: string;
  projectRoot?: string;
  manifest?: CallsiteManifest;
  location?: LocationMode;
  interceptConsole?: boolean;
}

export type LocationMode = "id" | "full";

const levels = new Set(["debug", "info", "warn", "error"]);

export function createManifest(): CallsiteManifest {
  return { version: MANIFEST_VERSION, calls: {} };
}

// FNV-1a gives us a compact, deterministic unsigned 32-bit ID. Collisions fail the build.
export function callsiteId(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function createLogTransformer(
  options: TransformOptions = {},
): ts.TransformerFactory<ts.SourceFile> {
  const moduleName = options.moduleName ?? "@cheruvian/stampy";
  const root = path.resolve(options.projectRoot ?? process.cwd());
  const manifest = options.manifest ?? createManifest();
  const location = options.location ?? "id";

  return (context) => (sourceFile) => {
    const loggerBindings = findLoggerBindings(sourceFile, moduleName);
    const interceptConsole = options.interceptConsole ?? false;
    if ((loggerBindings.size === 0 && !interceptConsole) || sourceFile.isDeclarationFile) return sourceFile;
    const consoleLogger = context.factory.createUniqueName("stampyConsole");
    let usedConsoleLogger = false;

    const visit = (node: ts.Node): ts.VisitResult<ts.Node> => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const receiver = node.expression.expression;
        const method = node.expression.name.text;
        const level = method === "log" ? "info" : method;
        if (ts.isIdentifier(receiver) && loggerBindings.has(receiver.text) && levels.has(level)) {
          return rewriteCall(node, receiver, level);
        }
        if (interceptConsole && ts.isIdentifier(receiver) && receiver.text === "console" && levels.has(level)) {
          usedConsoleLogger = true;
          return rewriteCall(node, consoleLogger, level);
        }
      }
      return ts.visitEachChild(node, visit, context);
    };

    const transformed = ts.visitNode(sourceFile, visit) as ts.SourceFile;
    if (!usedConsoleLogger) return transformed;
    const loggerImport = context.factory.createImportDeclaration(
      undefined,
      context.factory.createImportClause(
        false,
        undefined,
        context.factory.createNamedImports([
          context.factory.createImportSpecifier(false, context.factory.createIdentifier("log"), consoleLogger),
        ]),
      ),
      context.factory.createStringLiteral(moduleName),
    );
    return context.factory.updateSourceFile(transformed, [loggerImport, ...transformed.statements]);

    function rewriteCall(node: ts.CallExpression, receiver: ts.Expression, level: string): ts.CallExpression {
      const start = node.getStart(sourceFile);
      const position = sourceFile.getLineAndCharacterOfPosition(start);
      const file = normalizePath(path.relative(root, sourceFile.fileName));
      const callsite: Callsite = {
        file,
        line: position.line + 1,
        column: position.character + 1,
        level,
      };
      const key = `${file}:${callsite.line}:${callsite.column}:${level}`;
      const id = callsiteId(key);
      const manifestKey = String(id);
      const previous = manifest.calls[manifestKey];
      if (previous && !sameCallsite(previous, callsite)) {
        throw new Error(`Stampy call-site ID collision for ${manifestKey}: ${format(previous)} and ${format(callsite)}`);
      }
      manifest.calls[manifestKey] = callsite;

      return context.factory.updateCallExpression(
        node,
        context.factory.createPropertyAccessExpression(receiver, "__emit"),
        node.typeArguments,
        [
          context.factory.createStringLiteral(level),
          createLocationExpression(context.factory, location, id, callsite),
          ...node.arguments,
        ],
      );
    }
  };
}

function createLocationExpression(
  factory: ts.NodeFactory,
  mode: LocationMode,
  id: number,
  callsite: Callsite,
): ts.Expression {
  if (mode === "id") return factory.createNumericLiteral(id);
  return factory.createObjectLiteralExpression([
    factory.createPropertyAssignment("id", factory.createNumericLiteral(id)),
    factory.createPropertyAssignment("file", factory.createStringLiteral(callsite.file)),
    factory.createPropertyAssignment("line", factory.createNumericLiteral(callsite.line)),
    factory.createPropertyAssignment("column", factory.createNumericLiteral(callsite.column)),
  ]);
}

function findLoggerBindings(sourceFile: ts.SourceFile, moduleName: string): Set<string> {
  const bindings = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== moduleName) continue;
    const imports = statement.importClause?.namedBindings;
    if (!imports || !ts.isNamedImports(imports)) continue;
    for (const element of imports.elements) {
      if ((element.propertyName?.text ?? element.name.text) === "log") bindings.add(element.name.text);
    }
  }
  return bindings;
}

function normalizePath(file: string): string {
  return file.split(path.sep).join("/");
}

function sameCallsite(left: Callsite, right: Callsite): boolean {
  return left.file === right.file && left.line === right.line &&
    left.column === right.column && left.level === right.level;
}

function format(callsite: Callsite): string {
  return `${callsite.file}:${callsite.line}:${callsite.column}`;
}
