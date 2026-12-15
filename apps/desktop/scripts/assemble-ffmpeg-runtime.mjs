#!/usr/bin/env node

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const executeFile = promisify(execFile);
const MANIFEST_NAME = 'ffmpeg-runtime-manifest.json';

const fail = (reason) => {
  throw new Error(`ffmpeg runtime assembly failed: ${reason}`);
};

const object = (value, reason) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(reason);
  return value;
};

const text = (value, reason, pattern = /^[^\0\r\n]{1,1000}$/) => {
  if (typeof value !== 'string' || !pattern.test(value)) fail(reason);
  return value;
};

const sourceFile = async (value, reason) => {
  const candidate = path.resolve(text(value, reason));
  const metadata = await lstat(candidate).catch(() => null);
  if (!metadata?.isFile() || metadata.isSymbolicLink()) fail(reason);
  return candidate;
};

const hashFile = async (filePath) => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
};

const parseArguments = (argv) => {
  const values = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!['--output', '--spec'].includes(key) || !value) fail('USAGE');
    values[key.slice(2)] = value;
  }
  if (!values.output || !values.spec) fail('USAGE');
  return { output: path.resolve(values.output), spec: path.resolve(values.spec) };
};

const assertRuntimeIdentity = async (executable, name, version) => {
  let versionOutput;
  let licenseOutput;
  try {
    ({ stdout: versionOutput } = await executeFile(executable, ['-version'], {
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    }));
    ({ stdout: licenseOutput } = await executeFile(executable, ['-L'], {
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    }));
  } catch {
    fail('EXECUTABLE_PROBE');
  }
  if (!versionOutput.startsWith(`${name} version ${version}`)) fail('EXECUTABLE_VERSION');
  if (
    !versionOutput.includes('--disable-gpl')
    || !versionOutput.includes('--disable-nonfree')
    || versionOutput.includes('--enable-gpl')
    || versionOutput.includes('--enable-nonfree')
  ) fail('EXECUTABLE_CONFIGURATION');
  const normalizedLicenseOutput = licenseOutput.replace(/\s+/g, ' ');
  if (!normalizedLicenseOutput.includes('GNU Lesser General Public License')) {
    fail('EXECUTABLE_LICENSE');
  }
};

const fileEntry = async (root, absolute, executable) => {
  const metadata = await lstat(absolute);
  return {
    bytes: metadata.size,
    executable,
    path: path.relative(root, absolute).split(path.sep).join('/'),
    sha256: await hashFile(absolute),
  };
};

export const assembleFfmpegRuntime = async ({
  output,
  probeExecutable = assertRuntimeIdentity,
  spec: specPath,
}) => {
  if (await lstat(output).catch(() => null)) fail('OUTPUT_EXISTS');
  const spec = object(JSON.parse(await readFile(specPath, 'utf8')), 'SPEC_SCHEMA');
  if (spec.schemaVersion !== 1) fail('SPEC_VERSION');
  const target = object(spec.target, 'TARGET_SCHEMA');
  const platform = text(target.platform, 'TARGET_PLATFORM');
  const arch = text(target.arch, 'TARGET_ARCH');
  if (!['darwin', 'win32'].includes(platform) || !['arm64', 'x64'].includes(arch)) {
    fail('TARGET_UNSUPPORTED');
  }
  if (platform !== process.platform || arch !== process.arch) fail('TARGET_HOST_MISMATCH');

  const component = object(spec.component, 'COMPONENT_SCHEMA');
  const version = text(component.version, 'COMPONENT_VERSION', /^\d+\.\d+(?:\.\d+)?$/);
  if (component.name !== 'FFmpeg' || component.license !== 'LGPL-2.1-or-later') {
    fail('COMPONENT_LICENSE');
  }
  const source = text(
    component.source,
    'COMPONENT_SOURCE',
    /^https:\/\/ffmpeg\.org\/[^\r\n]{1,900}$/,
  );
  const sourceSha256 = text(component.sourceSha256, 'SOURCE_HASH', /^[a-f0-9]{64}$/);
  const artifacts = object(spec.artifacts, 'ARTIFACTS_SCHEMA');
  const ffmpegSource = await sourceFile(artifacts.ffmpeg, 'FFMPEG_SOURCE');
  const ffprobeSource = await sourceFile(artifacts.ffprobe, 'FFPROBE_SOURCE');
  const archiveSource = await sourceFile(artifacts.sourceArchive, 'SOURCE_ARCHIVE');
  const licenseSource = await sourceFile(artifacts.license, 'LICENSE_SOURCE');
  const buildConfigurationSource = await sourceFile(
    artifacts.buildConfiguration,
    'BUILD_CONFIGURATION_SOURCE',
  );
  const changesSource = await sourceFile(artifacts.changes, 'CHANGES_SOURCE');
  if (await hashFile(archiveSource) !== sourceSha256) fail('SOURCE_HASH');

  const buildConfiguration = await readFile(buildConfigurationSource, 'utf8');
  if (
    !buildConfiguration.includes('--disable-gpl')
    || !buildConfiguration.includes('--disable-nonfree')
    || buildConfiguration.includes('--enable-gpl')
    || buildConfiguration.includes('--enable-nonfree')
  ) fail('BUILD_CONFIGURATION');
  const license = await readFile(licenseSource, 'utf8');
  if (!license.includes('GNU LESSER GENERAL PUBLIC LICENSE')) fail('LICENSE_CONTENT');
  await Promise.all([
    probeExecutable(ffmpegSource, 'ffmpeg', version),
    probeExecutable(ffprobeSource, 'ffprobe', version),
  ]);

  const parent = path.dirname(output);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(path.join(parent, '.ffmpeg-runtime-staging-'));
  try {
    const executableSuffix = platform === 'win32' ? '.exe' : '';
    const destinations = {
      buildConfiguration: path.join(staging, 'notices', 'BUILD-CONFIGURATION.txt'),
      changes: path.join(staging, 'notices', 'changes.diff'),
      ffmpeg: path.join(staging, 'bin', `ffmpeg${executableSuffix}`),
      ffprobe: path.join(staging, 'bin', `ffprobe${executableSuffix}`),
      license: path.join(staging, 'notices', 'COPYING.LGPLv2.1'),
      sourceArchive: path.join(staging, 'source', `ffmpeg-${version}.tar.xz`),
    };
    await Promise.all([
      mkdir(path.join(staging, 'bin'), { recursive: true }),
      mkdir(path.join(staging, 'notices'), { recursive: true }),
      mkdir(path.join(staging, 'source'), { recursive: true }),
    ]);
    await Promise.all([
      copyFile(buildConfigurationSource, destinations.buildConfiguration),
      copyFile(changesSource, destinations.changes),
      copyFile(ffmpegSource, destinations.ffmpeg),
      copyFile(ffprobeSource, destinations.ffprobe),
      copyFile(licenseSource, destinations.license),
      copyFile(archiveSource, destinations.sourceArchive),
    ]);
    if (platform !== 'win32') {
      await Promise.all([chmod(destinations.ffmpeg, 0o755), chmod(destinations.ffprobe, 0o755)]);
    }
    const noticesPath = path.join(staging, 'THIRD_PARTY_NOTICES.json');
    await writeFile(noticesPath, `${JSON.stringify({
      components: [{
        license: 'LGPL-2.1-or-later',
        name: 'FFmpeg',
        source,
        sourceSha256,
        version,
      }],
      schemaVersion: 1,
    }, null, 2)}\n`);

    const files = [];
    for (const [key, absolute] of Object.entries({ ...destinations, notices: noticesPath })) {
      files.push(await fileEntry(
        staging,
        absolute,
        platform !== 'win32' && ['ffmpeg', 'ffprobe'].includes(key),
      ));
    }
    files.sort((left, right) => left.path.localeCompare(right.path));
    const runtime = Object.fromEntries(Object.entries(destinations).map(([key, absolute]) => [
      key,
      path.relative(staging, absolute).split(path.sep).join('/'),
    ]));
    const manifest = {
      bundleVersion: text(spec.bundleVersion, 'BUNDLE_VERSION'),
      component: {
        license: 'LGPL-2.1-or-later',
        name: 'FFmpeg',
        source,
        sourceSha256,
        version,
      },
      files,
      runtime,
      schemaVersion: 1,
      target: { arch, platform },
    };
    await writeFile(path.join(staging, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`);
    await rename(staging, output);
    return manifest;
  } catch (error) {
    await rm(staging, { force: true, recursive: true });
    throw error;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assembleFfmpegRuntime(parseArguments(process.argv.slice(2)))
    .then((manifest) => {
      process.stdout.write(`${JSON.stringify({
        bundleVersion: manifest.bundleVersion,
        files: manifest.files.length,
        target: manifest.target,
      })}\n`);
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : 'assembly failed'}\n`);
      process.exitCode = 1;
    });
}
