import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  artifacts, baseline, pack, profiles, qualification, recipeId, releasePattern, sha256, toolchain,
} from './package-runtime.mjs';
import { wire } from './abi3/contract.mjs';
import { generatedNvramVideo, nvramCodec } from './abi3/nvram.mjs';
import { rawNvramBindings, rawNvramCodec } from './abi3/raw-nvram.mjs';
import { digestProfile, packAbi3, runtimeFiles, verifyRawBindings } from './abi3/package.mjs';
import { abi3ConstructionVersions, engineBaseline } from './construction/definition.mjs';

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
const abi3GuestTest = mode === '--abi3-guest-test';
const abi3Preview = mode === '--abi3-integration-preview';
const abi3Release = mode === '--abi3-release';
const abi3 = abi3GuestTest || abi3Preview || abi3Release;
const generic = construction || abi3;
const releaseBuild = mode === '--release' || abi3Release;
assert(process.argv.length === 5 &&
  (generic || ['--preview', '--release'].includes(mode)) && releasePattern.test(release),
  'Usage: npm run build -- <mode> pcx86-emucat-<version> <new-output-directory>');
const constructionFiles = ['construction/fixtures/schema.json', 'construction/fixtures/schema-v2.json', 'construction/definition.mjs',
  'construction/prepare.mjs', 'construction/registry.js'];
if (abi3) recipeFiles.push(...constructionFiles, ...['bridge.js', 'contract.mjs', 'nvram.mjs', 'raw-nvram.mjs', 'package.mjs', 'runtime.html', 'validate.mjs']
  .map(name => `abi3/${name}`));
if (abi3GuestTest) recipeFiles.push('abi3/guest-test.js');
if (construction) {
  assert(release === 'pcx86-emucat-construction-preview', 'Use the construction harness preview identifier');
} else if (abi3GuestTest) {
  assert(release === 'pcx86-emucat-abi3-guest-test-preview', 'Use the ABI 3 guest test identifier');
} else if (abi3Preview) {
  assert.equal(`${process.platform}-${process.arch}`, 'linux-x64');
} else {
  assert.equal(release.endsWith('-preview'), mode === '--preview', 'Preview identifiers must end in -preview');
  assert.equal(process.versions.node, toolchain.node);
  assert.equal(`${process.platform}-${process.arch}`, toolchain.platform);
}
if (abi3) {
  assert(release.startsWith('pcx86-emucat-abi3-'), 'Use an ABI 3 release identifier');
  assert.equal(release.endsWith('-preview'), abi3Preview || abi3GuestTest, 'Preview identifiers must end in -preview');
}
const bindings = abi3GuestTest ? JSON.parse(await readFile(process.env.PCJS_ABI3_GUEST_TEST_BINDINGS, 'utf8')) : rawNvramBindings;
const generatedRawNvram = bindings.length ? { codec: rawNvramCodec, bindings } : undefined;
if (abi3GuestTest || generatedRawNvram) verifyRawBindings(generatedRawNvram);
assert(process.env.npm_execpath, generic ? 'Run through npm' : 'Run through the pinned npm CLI');
const npmVersion = execFileSync(process.execPath, [process.env.npm_execpath, '--version'], { encoding: 'utf8' }).trim();
const java = spawnSync('java', ['-XshowSettings:properties', '-version'], { encoding: 'utf8' });
if (java.error) throw java.error;
assert.equal(java.status, 0, java.stderr);
const javaRuntime = java.stderr.match(/java\.runtime\.version = (.*)/)?.[1];
if (releaseBuild || mode === '--preview') {
  assert.equal(npmVersion, toolchain.npm);
  assert(java.stderr.includes(`java.runtime.version = ${toolchain.java}`), 'Unexpected Java runtime');
} else {
  console.log(`${mode}: ${process.platform}-${process.arch}, Node ${process.versions.node}, npm ${npmVersion}, Java ${javaRuntime}`);
}

const git = (...args) => execFileSync('git',
  ['--no-pager', '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', '-C', repo, ...args],
  { maxBuffer: 32 * 1024 * 1024 });
const inputBaseline = generic ? engineBaseline : baseline;
const sourceCommit = releaseBuild || abi3Preview ? git('rev-parse', 'HEAD').toString().trim() : inputBaseline;
const videoPath = 'machines/pcx86/modules/v2/video.js';
const videoCommit = abi3GuestTest ? git('rev-parse', 'HEAD').toString().trim() : abi3 ? sourceCommit : inputBaseline;
if (releaseBuild || abi3Preview) {
  assert.equal(git('status', '--porcelain=v1', '--untracked-files=all').length, 0, 'Packaging requires a clean source commit');
  assert.equal(git('merge-base', inputBaseline, sourceCommit).toString().trim(), inputBaseline, 'Source must descend from the engine baseline');
}
const recipe = Object.fromEntries(await Promise.all(recipeFiles.map(async name => {
  const data = await readFile(join(root, name));
  if (releaseBuild || abi3Preview) assert(data.equals(git('show', `${sourceCommit}:${recipePath}${name}`)), `Uncommitted recipe: ${name}`);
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
  execFileSync(generic && process.platform !== 'win32' ? 'tar' : 'tar.exe', ['-xf', tar, '-C', stage]);
  const inputs = Object.fromEntries(await Promise.all(inputPaths.map(async name => {
    if (name === videoPath) {
      // Only ABI 3 advances the native video source. ABI 2 and the v1-only harness retain their pinned device.
      const data = git('show', `${videoCommit}:${name}`);
      await writeFile(join(stage, name), data);
      return [name, data];
    }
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
    if (generic && name === 'machines/pcx86/modules/v2/disk.js') {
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
    if (abi3 && name === 'machines/pcx86/modules/v2/hdc.js') {
      const readPacket = "        case HDC.ATC.PACKET.COMMAND.READ:       // 0x28";
      const ataCommand = "        let bCmd = this.regCommand;";
      const ataReset = "        this.printIO(port, bOut, addrFrom, \"FDR\");";
      assert.equal(strict.split(readPacket).length, 2, 'Unexpected ATAPI READ(10) dispatch');
      assert.equal(strict.split(ataCommand).length, 2, 'Unexpected ATA command dispatch');
      assert.equal(strict.split(ataReset).length, 2, 'Unexpected ATA reset dispatch');
      strict = strict.replace(ataCommand, `${ataCommand}
        if (this.emucatManagedOptical) {
            this.emucatOpticalEpoch = (this.emucatOpticalEpoch || 0) + 1;
            this.emucatOptical?.cancel();
            if (![0x08, 0x90, 0xa0, 0xa1, 0xec].includes(bCmd)) {
                this.regStatus = HDC.ATC.STATUS.READY | HDC.ATC.STATUS.ERROR;
                this.regError = HDC.ATC.ERROR.CMD_ABORT;
                this.setATCIRR();
                return;
            }
        }`);
      strict = strict.replace(ataReset, `${ataReset}
        if (this.emucatManagedOptical && (bOut & HDC.ATC.FDR.RESET)) {
            this.emucatOpticalEpoch = (this.emucatOpticalEpoch || 0) + 1;
            this.emucatOptical?.cancel();
        }`);
      strict = strict.replace(readPacket, `${readPacket}
            if (this.emucatOptical) {
                lba = getLongBE(2) >>> 0;
                num = getWordBE(7);
                limit = num * 2048;
                const source = this.emucatOptical;
                const epoch = this.emucatOpticalEpoch;
                if (!num) return done(false);
                if (limit > 0xf800 || lba * 2048 > source.size - limit)
                    return done(false, setSense(HDC.ATC.PACKET.SENSE.ILLEGAL_REQ, 0x21));
                this.initBuffer(drive, limit);
                this.regStatus = HDC.ATC.STATUS.BUSY;
                source.read(lba * 2048, limit).then(bytes => {
                    if (this.emucatOptical !== source || this.emucatOpticalEpoch !== epoch ||
                        this.regStatus !== HDC.ATC.STATUS.BUSY) return;
                    if (!bytes || bytes.byteLength !== limit)
                        return done(false, setSense(HDC.ATC.PACKET.SENSE.MEDIUM_ERROR, 0x11));
                    const view = new Uint8Array(bytes);
                    for (let i = 0; i < limit; i++) setByte(i, view[i]);
                    done(true);
                });
                return;
            }`);
    }
    if (original !== strict) await writeFile(join(stage, name), strict);
  }
  let hooks = recipe['engine-hooks.js'].toString();
  if (generic) {
    const [schemaV1, schemaV2, definition, preparation, harness] = await Promise.all(constructionFiles.map(name =>
      abi3 ? recipe[name].toString() : readFile(join(root, name), 'utf8')));
    const end = '\n})();';
    const stripModules = source => source.replace(/^import .*;\r?\n|^export /gm, '');
    const javascript = stripModules(definition + '\n' + preparation);
    let registry = harness;
    if (abi3) {
      const legacy = "    window['emuCatPCx86'] = {";
      const development = '/* Development harness exports. */';
      assert.equal(hooks.split(legacy).length, 2, 'Unexpected legacy export');
      assert.equal(harness.split(development).length, 2, 'Unexpected harness export');
      hooks = hooks.split(legacy)[0] + end;
      const identity = { protocol: 3, adapter: 3, release, profileSha256: digestProfile().sha256 };
      registry = harness.split(development)[0] + stripModules(recipe['abi3/validate.mjs'].toString()) +
        stripModules(recipe['abi3/nvram.mjs'].toString()) +
        stripModules(recipe['abi3/raw-nvram.mjs'].toString()) +
        (abi3GuestTest ? recipe['abi3/guest-test.js'].toString() : '') +
        recipe['abi3/bridge.js'].toString() +
        `\nstartProductionBridge(JSON.parse(${JSON.stringify(JSON.stringify(identity))}), JSON.parse(${JSON.stringify(JSON.stringify(wire))}), JSON.parse(${JSON.stringify(JSON.stringify(bindings))}));`;
    }
    assert.equal(hooks.split(end).length, 2, 'Unexpected engine hook closure');
    hooks = hooks.replace(end, () => `\nconst constructionSchemaV1 = JSON.parse(${JSON.stringify(schemaV1)});\n` +
      `const constructionSchemaV2 = ${abi3 ? `JSON.parse(${JSON.stringify(schemaV2)})` : 'undefined'};\n${javascript}\n${registry}${end}`);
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
  } else if (abi3GuestTest) {
    assert(bundle.includes('pcjsGuestTest'), 'Guest observation hook was not retained');
    await mkdir(output);
    const metadata = { release, constructionVersions: abi3ConstructionVersions,
      constructionProfile: digestProfile(), generatedRawNvram };
    for (const [name, data] of Object.entries({
      'pcx86.js': bundle, 'runtime.css': recipe['runtime.css'], 'runtime.html': recipe['abi3/runtime.html'],
      'guest-test.json': JSON.stringify(metadata), 'LICENSE.txt': inputs['LICENSE.txt'], 'NOTICE.txt': recipe['NOTICE.txt'],
    })) await writeFile(join(output, name), data, { flag: 'wx' });
  } else {
    assert(!bundle.includes('emuCatPCx86ConstructionHarness'), 'Generic harness leaked into ABI 2 build');
    if (abi3) assert(bundle.includes('pcjs-connect') && !/emuCatPCx86|pcjsGuestTest/.test(bundle), 'Unexpected public runtime surface');
    const files = abi3 ? {
      'LICENSE.txt': inputs['LICENSE.txt'], 'pcx86.js': Buffer.from(bundle),
      'NOTICE.txt': recipe['NOTICE.txt'], 'runtime.css': recipe['runtime.css'], 'runtime.html': recipe['abi3/runtime.html'],
    } : {
      'LICENSE.txt': inputs['LICENSE.txt'], 'pcx86.js': Buffer.from(bundle),
      ...Object.fromEntries(artifacts.filter(name => name in recipe).map(name => [name, recipe[name]])),
    };
    const artifactMetadata = names => Object.fromEntries(names.map(name =>
      [name, { size: files[name].length, sha256: sha256(files[name]) }]));
    const result = abi3 ? {
      schemaVersion: 3, engine: 'pcx86', engineVersion: '2.30', engineBaseline, sourceRepository: 'davidfriscia/pcjs', sourceCommit,
      release, bridgeProtocol: 3, adapterCompatibility: 3, constructionVersions: abi3ConstructionVersions, constructionProfile: digestProfile(),
      nvramCodec, generatedNvram: true, generatedNvramVideo,
      ...(generatedRawNvram && { generatedRawNvram }),
      buildMode: abi3Preview ? 'integration-preview' : 'production',
      toolchain: abi3Preview ? { ...toolchain, node: process.versions.node, npm: npmVersion,
        platform: `${process.platform}-${process.arch}`, java: javaRuntime } : toolchain,
      recipe: { id: 'pcjs-emucat-gulp-advanced-v3', sha256: digestEntries(recipe) }, lockSha256: sha256(recipe['package-lock.json']),
      inputsSha256: digestEntries(inputs), artifacts: artifactMetadata(runtimeFiles), license: 'LICENSE.txt', notice: 'NOTICE.txt',
    } : {
      schemaVersion: 2, engine: 'pcx86', release, sourceRepository: 'davidfriscia/pcjs', sourceCommit,
      engineVersion: '2.30', bridgeProtocol: 2, adapterCompatibility: 2, profiles,
      toolchain, recipe: { id: recipeId, sha256: digestEntries(recipe) }, lockSha256: sha256(recipe['package-lock.json']),
      inputsSha256: digestEntries(inputs),
      artifacts: artifactMetadata(artifacts),
      qualification, license: 'LICENSE.txt', notice: 'NOTICE.txt',
    };
    const archive = abi3 ? packAbi3(result, files) : pack(result, files);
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
