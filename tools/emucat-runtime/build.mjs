import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  artifacts, baseline, pack, profiles, qualification, recipeId, releasePattern, sha256, toolchain,
} from './package-runtime.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));
const repo = resolve(root, '..', '..');
const recipeFiles = [
  '.gitattributes', 'NOTICE.txt', 'build.mjs', 'engine-hooks.js', 'package-lock.json', 'package-runtime.mjs',
  'package.json', 'runtime.css', 'runtime.html', 'runtime.mjs', 'runtime.test.mjs', 'verify.mjs',
];
const auxiliaries = [
  'LICENSE.txt', 'gulpfile.js', 'machines/machines.json', 'package.json',
];
const recipePath = 'tools/emucat-runtime/';
const [mode, release, outputPath] = process.argv.slice(2);
const construction = mode === '--construction-harness';
assert(process.argv.length === 5 && ['--preview', '--release', '--construction-harness'].includes(mode) && releasePattern.test(release),
  'Usage: npm run build -- --preview|--release|--construction-harness pcx86-emucat-<version> <new-output-directory>');
if (construction) {
  assert(release === 'pcx86-emucat-construction-preview', 'Use the construction harness preview identifier');
} else {
  assert.equal(release.endsWith('-preview'), mode === '--preview', 'Preview identifiers must end in -preview');
  assert.equal(process.versions.node, toolchain.node);
  assert.equal(`${process.platform}-${process.arch}`, toolchain.platform);
}
assert(process.env.npm_execpath, construction ? 'Run through npm' : 'Run through the pinned npm CLI');
const npmVersion = execFileSync(process.execPath, [process.env.npm_execpath, '--version'], { encoding: 'utf8' }).trim();
const java = spawnSync('java', ['-XshowSettings:properties', '-version'], { encoding: 'utf8' });
if (java.error) throw java.error;
assert.equal(java.status, 0, java.stderr);
if (!construction) {
  assert.equal(npmVersion, toolchain.npm);
  assert(java.stderr.includes(`java.runtime.version = ${toolchain.java}`), 'Unexpected Java runtime');
} else {
  console.log(`Unpackaged construction harness: ${process.platform}-${process.arch}, Node ${process.versions.node}, npm ${npmVersion}, ${java.stderr.match(/java\.runtime\.version = (.*)/)?.[1]}`);
}

const git = (...args) => execFileSync('git',
  ['--no-pager', '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', '-C', repo, ...args],
  { maxBuffer: 32 * 1024 * 1024 });
const inputBaseline = construction ? '3f4b8fb08c8552256623b9ab93916beda1fa375c' : baseline;
const sourceCommit = mode === '--release' ? git('rev-parse', 'HEAD').toString().trim() : inputBaseline;
if (mode === '--release') {
  assert.equal(git('status', '--porcelain=v1', '--untracked-files=all').length, 0, 'Release source must be clean');
  assert.equal(git('merge-base', baseline, sourceCommit).toString().trim(), baseline, 'Release must descend from the B0.2 baseline');
}
const recipe = Object.fromEntries(await Promise.all(recipeFiles.map(async name => {
  const data = await readFile(join(root, name));
  if (mode === '--release') assert(data.equals(git('show', `${sourceCommit}:${recipePath}${name}`)), `Uncommitted recipe: ${name}`);
  return [name, data];
})));
const lock = JSON.parse(recipe['package-lock.json']);
for (const [name, entry] of Object.entries(lock.packages)) {
  if (name) assert(name.startsWith('node_modules/') && entry.resolved?.startsWith('https://registry.npmjs.org/') && entry.integrity,
    `Dependency outside the registry lock: ${name}`);
}
const installed = JSON.parse(await readFile(join(root, 'node_modules', '.package-lock.json')));
for (const [name, entry] of Object.entries(installed.packages)) {
  assert.equal(entry.integrity, lock.packages[name]?.integrity, `Unexpected installed dependency: ${name}`);
}
for (const [name, wanted] of [['gulp', toolchain.gulp], ['gulp-cli', toolchain.gulpCli],
    ['google-closure-compiler', toolchain.closure], ['google-closure-compiler-java', toolchain.closure]]) {
  assert.equal(JSON.parse(await readFile(join(root, 'node_modules', name, 'package.json'))).version, wanted);
}

const manifest = JSON.parse(git('show', `${sourceCommit}:machines/machines.json`));
const machine = manifest.pcx86;
assert.equal(machine.version, '2.30');
const modules = machine.modules.filter(path => ![
  './machines/modules/v2/embed.js', './machines/modules/v2/save.js',
].includes(path));
const enginePaths = [...modules, ...manifest.shared.externs].map(path => {
  assert.match(path, /^\.\/machines\/(?:pcx86\/)?modules\/v2\/[a-z0-9]+\.js$/);
  return path.slice(2);
});
assert.equal(new Set(enginePaths).size, enginePaths.length, 'Duplicate compiler input');
const inputPaths = [...auxiliaries, ...enginePaths];
const digestEntries = entries => sha256(JSON.stringify(Object.keys(entries).sort().map(name => [name, sha256(entries[name])])));
const stage = await mkdtemp(join(tmpdir(), 'pcjs-emucat-'));
const output = resolve(outputPath);
try {
  const tar = join(stage, 'source.tar');
  git('archive', '--format=tar', '-o', tar, sourceCommit, '--', ...inputPaths);
  execFileSync(construction && process.platform !== 'win32' ? 'tar' : 'tar.exe', ['-xf', tar, '-C', stage]);
  const inputs = Object.fromEntries(await Promise.all(inputPaths.map(async name => {
    const data = await readFile(join(stage, name));
    assert(data.equals(git('show', `${inputBaseline}:${name}`)), `Compiler input differs from pinned baseline: ${name}`);
    return [name, data];
  })));
  await symlink(join(root, 'node_modules'), join(stage, 'node_modules'), 'junction');
  const hook = 'machines/pcx86/modules/v2/emucat-runtime.js';
  machine.modules = [...modules, `./${hook}`];
  await writeFile(join(stage, 'machines', 'machines.json'), JSON.stringify({ shared: manifest.shared, pcx86: machine }));
  for (const name of enginePaths) {
    const original = inputs[name].toString();
    let strict = original.replace(/\beval\(/g, 'parseEmuCatJSON(');
    if (construction && name === 'machines/pcx86/modules/v2/disk.js') {
      // Preserve the native RAW sector decoder for caller-authorized drive geometry.
      const signature = '    buildDisk(buffer, fModified, message)';
      const geometry = '        if (nCylinders) {';
      const infer = 'let diskFormat = DiskAPI.GEOMETRIES[cbDiskData];';
      assert.equal(strict.split(signature).length, 2, 'Unexpected Disk.buildDisk signature');
      assert.equal(strict.split(geometry).length, 2, 'Unexpected Disk.buildDisk geometry branch');
      assert.equal(strict.split(infer).length, 2, 'Unexpected Disk.buildDisk length fallback');
      strict = strict.replace(signature, `${signature.slice(0, -1)}, exactDriveGeometry = false)`)
        .replace(geometry, '        if (!exactDriveGeometry && nCylinders) {')
        .replace(infer, 'let diskFormat = exactDriveGeometry ? undefined : DiskAPI.GEOMETRIES[cbDiskData];');
    }
    if (original !== strict) await writeFile(join(stage, name), strict);
  }
  let hooks = recipe['engine-hooks.js'].toString();
  if (construction) {
    const names = ['fixtures/schema.json', 'definition.mjs', 'prepare.mjs', 'registry.js'];
    const [schema, definition, preparation, registry] = await Promise.all(names.map(name =>
      readFile(join(root, 'construction', name), 'utf8')));
    const end = '\n})();';
    assert.equal(hooks.split(end).length, 2, 'Unexpected engine hook closure');
    const javascript = (definition + '\n' + preparation).replace(/^import .*;\r?\n|^export /gm, '');
    hooks = hooks.replace(end, () => `\nconst constructionSchema = JSON.parse(${JSON.stringify(schema)});\n${javascript}\n${registry}${end}`);
  }
  await writeFile(join(stage, hook),
    'function parseEmuCatJSON(s) { return JSON.parse(s[0] === "(" && s.endsWith(")") ? s.slice(1, -1) : s); }\n' + hooks);
  const gulp = inputs['gulpfile.js'].toString();
  const compilerAnchor = '                  }))                                           // gulp-sourcemaps';
  const siteTasks = '\nlet combineTask = true;';
  const menuImport = 'import { writeMenus } from "./tools/misc/diskmenus.js";\n';
  const pcjsImport = 'import pcjslib from "./tools/modules/pcjslib.js";\n';
  const args = 'let argv = pcjslib.getArgs()[1];';
  for (const anchor of [compilerAnchor, siteTasks, menuImport, pcjsImport, args]) {
    assert.equal(gulp.split(anchor).length, 2, `Unexpected Gulp recipe near ${anchor.trim()}`);
  }
  await writeFile(join(stage, 'gulpfile.js'), gulp.split(siteTasks)[0].replace(menuImport, '')
    .replace(pcjsImport, '').replace(args, 'let argv = {};')
    .replace(compilerAnchor, '                  }, {platform: "java"}))                       // gulp-sourcemaps'));
  for (const task of ['concat/pcx86', 'compile/pcx86']) {
    execFileSync(process.execPath, [join(root, 'node_modules', 'gulp-cli', 'bin', 'gulp.js'), task],
      { cwd: stage, stdio: 'inherit' });
  }
  const bundle = (await readFile(join(stage, 'machines', 'pcx86', 'releases', '2.30', 'pcx86.js'), 'utf8'))
    .replace(/\r\n/g, '\n').replace(/\n\/\/# sourceMappingURL=[^\n]+\n?$/, '\n');
  assert(bundle.length > 100_000 && !/\beval\s*\(|\bnew Function\s*\(|sourceMappingURL=/.test(bundle),
    'Unexpected executable legacy parser or sourcemap in runtime');
  if (construction) {
    assert(bundle.includes('emuCatPCx86ConstructionHarness'), 'Generic harness export was not retained');
    await mkdir(output);
    await writeFile(join(output, 'pcx86.js'), bundle, { flag: 'wx' });
    console.log(`Construction harness pcx86.js: SHA-256 ${sha256(bundle)}`);
  } else {
    assert(!bundle.includes('emuCatPCx86ConstructionHarness'), 'Generic harness leaked into ABI 2 build');
    const files = {
      'LICENSE.txt': inputs['LICENSE.txt'], 'pcx86.js': Buffer.from(bundle),
      ...Object.fromEntries(artifacts.filter(name => name in recipe).map(name => [name, recipe[name]])),
    };
    const result = {
      schemaVersion: 2, engine: 'pcx86', release, sourceRepository: 'davidfriscia/pcjs', sourceCommit,
      engineVersion: '2.30', bridgeProtocol: 2, adapterCompatibility: 2, profiles,
      toolchain, recipe: { id: recipeId, sha256: digestEntries(recipe) }, lockSha256: sha256(recipe['package-lock.json']),
      inputsSha256: digestEntries(inputs),
      artifacts: Object.fromEntries(artifacts.map(name => [name, { size: files[name].length, sha256: sha256(files[name]) }])),
      qualification, license: 'LICENSE.txt', notice: 'NOTICE.txt',
    };
    const archive = pack(result, files);
    await mkdir(output);
    for (const [name, data] of Object.entries({ ...files, 'manifest.json': archive.manifest })) {
      await writeFile(join(output, name), data, { flag: 'wx' });
    }
    const name = `${release}.tar`;
    await writeFile(join(output, name), archive.bytes, { flag: 'wx' });
    await writeFile(join(output, `${name}.sha256`), `${sha256(archive.bytes)}  ${name}\n`, { flag: 'wx' });
    console.log(`${name}: ${archive.bytes.length} bytes, SHA-256 ${sha256(archive.bytes)}`);
  }
} finally {
  await rm(stage, { recursive: true, force: true });
}
