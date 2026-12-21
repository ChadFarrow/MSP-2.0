/**
 * api/ runs as plain ES modules on Vercel, where an import needs its file extension. Vite,
 * tsc and vitest all accept one without, so a missing `.js` in a src/ module that api/
 * uses passes every other check and crashes the function in production
 * (ERR_MODULE_NOT_FOUND). This test walks the imports from every api/ file.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');
const apiFiles = readdirSync(join(ROOT, 'api'), { recursive: true, encoding: 'utf8' })
  .filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .map(file => join(ROOT, 'api', file));

/** The imports that are still there when the types are gone. */
function runtimeImports(file: string): string[] {
  const js = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: true, jsx: ts.JsxEmit.ReactJSX }
  }).outputText;
  return ts.preProcessFile(js).importedFiles.map(({ fileName }) => fileName).filter(name => name.startsWith('.'));
}

function walk(): { seen: Set<string>; bad: string[] } {
  const seen = new Set<string>();
  const bad: string[] = [];
  const todo = [...apiFiles];
  for (let file = todo.pop(); file; file = todo.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const name of runtimeImports(file)) {
      const target = resolve(dirname(file), name).replace(/\.js$/, '.ts');
      if (!name.endsWith('.js') || !existsSync(target)) bad.push(`${relative(ROOT, file)} imports ${name}`);
      else todo.push(target);
    }
  }
  return { seen, bad };
}

// The Desktop App fork has its own copies of some of these files and deploys no api/.
describe.skipIf(existsSync(join(ROOT, 'src-tauri')))('the imports that api/ needs at run time', () => {
  it('all have the extension .js', () => {
    const { seen, bad } = walk();
    expect(bad).toEqual([]);
    // The walk does reach src/.
    expect([...seen].map(file => relative(ROOT, file))).toContain('src/utils/xmlGenerator.ts');
  });
});
