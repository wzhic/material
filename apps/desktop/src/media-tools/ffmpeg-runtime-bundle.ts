import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import type { FfmpegRuntimeConfiguration } from './ffmpeg';

export const FFMPEG_RUNTIME_MANIFEST_NAME = 'ffmpeg-runtime-manifest.json';

type SupportedPlatform = 'darwin' | 'win32';
type SupportedArchitecture = 'arm64' | 'x64';

interface BundleFile {
  bytes: number;
  executable: boolean;
  path: string;
  sha256: string;
}

export interface FfmpegRuntimeBundleManifest {
  bundleVersion: string;
  component: {
    license: 'LGPL-2.1-or-later';
    name: 'FFmpeg';
    source: string;
    sourceSha256: string;
    version: string;
  };
  files: readonly BundleFile[];
  runtime: {
    buildConfiguration: string;
    changes: string;
    ffmpeg: string;
    ffprobe: string;
    license: string;
    sourceArchive: string;
  };
  schemaVersion: 1;
  target: {
    arch: SupportedArchitecture;
    platform: SupportedPlatform;
  };
}

export class FfmpegRuntimeBundleError extends Error {
  constructor(readonly reason: string) {
    super(`FFmpeg 媒体运行时包无效（${reason}）`);
    this.name = 'FfmpegRuntimeBundleError';
  }
}

const object = (value: unknown, reason: string): Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new FfmpegRuntimeBundleError(reason);
  }
  return value as Record<string, unknown>;
};

const exactKeys = (
  value: Record<string, unknown>,
  keys: readonly string[],
  reason: string,
): void => {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new FfmpegRuntimeBundleError(reason);
  }
};

const boundedString = (
  value: unknown,
  reason: string,
  pattern = /^[^\r\n]{1,240}$/,
): string => {
  if (typeof value !== 'string' || value.includes(String.fromCharCode(0)) || !pattern.test(value)) {
    throw new FfmpegRuntimeBundleError(reason);
  }
  return value;
};

const relativePath = (value: unknown, reason: string): string => {
  const candidate = boundedString(value, reason, /^[^\\\r\n]{1,500}$/);
  if (
    candidate.startsWith('/')
    || candidate === '.'
    || candidate === '..'
    || candidate.split('/').some((part) => !part || part === '.' || part === '..')
    || path.posix.normalize(candidate) !== candidate
  ) {
    throw new FfmpegRuntimeBundleError(reason);
  }
  return candidate;
};

export const parseFfmpegRuntimeBundleManifest = (
  value: unknown,
): FfmpegRuntimeBundleManifest => {
  const manifest = object(value, 'MANIFEST_SCHEMA');
  exactKeys(
    manifest,
    ['bundleVersion', 'component', 'files', 'runtime', 'schemaVersion', 'target'],
    'MANIFEST_SCHEMA',
  );
  if (manifest.schemaVersion !== 1) throw new FfmpegRuntimeBundleError('MANIFEST_VERSION');

  const target = object(manifest.target, 'TARGET_SCHEMA');
  exactKeys(target, ['arch', 'platform'], 'TARGET_SCHEMA');
  const platform = boundedString(target.platform, 'TARGET_PLATFORM');
  const arch = boundedString(target.arch, 'TARGET_ARCH');
  if (!['darwin', 'win32'].includes(platform) || !['arm64', 'x64'].includes(arch)) {
    throw new FfmpegRuntimeBundleError('TARGET_UNSUPPORTED');
  }

  const component = object(manifest.component, 'COMPONENT_SCHEMA');
  exactKeys(
    component,
    ['license', 'name', 'source', 'sourceSha256', 'version'],
    'COMPONENT_SCHEMA',
  );
  if (component.name !== 'FFmpeg' || component.license !== 'LGPL-2.1-or-later') {
    throw new FfmpegRuntimeBundleError('COMPONENT_LICENSE');
  }
  const parsedComponent = {
    license: 'LGPL-2.1-or-later' as const,
    name: 'FFmpeg' as const,
    source: boundedString(
      component.source,
      'COMPONENT_SOURCE',
      /^https:\/\/ffmpeg\.org\/[^\r\n]{1,440}$/,
    ),
    sourceSha256: boundedString(component.sourceSha256, 'SOURCE_HASH', /^[a-f0-9]{64}$/),
    version: boundedString(component.version, 'COMPONENT_VERSION', /^\d+\.\d+(?:\.\d+)?$/),
  };

  const runtime = object(manifest.runtime, 'RUNTIME_SCHEMA');
  exactKeys(
    runtime,
    ['buildConfiguration', 'changes', 'ffmpeg', 'ffprobe', 'license', 'sourceArchive'],
    'RUNTIME_SCHEMA',
  );
  const parsedRuntime = {
    buildConfiguration: relativePath(runtime.buildConfiguration, 'BUILD_CONFIGURATION_PATH'),
    changes: relativePath(runtime.changes, 'CHANGES_PATH'),
    ffmpeg: relativePath(runtime.ffmpeg, 'FFMPEG_PATH'),
    ffprobe: relativePath(runtime.ffprobe, 'FFPROBE_PATH'),
    license: relativePath(runtime.license, 'LICENSE_PATH'),
    sourceArchive: relativePath(runtime.sourceArchive, 'SOURCE_ARCHIVE_PATH'),
  };

  if (!Array.isArray(manifest.files) || manifest.files.length < 6) {
    throw new FfmpegRuntimeBundleError('FILES_SCHEMA');
  }
  const seen = new Set<string>();
  const files = manifest.files.map((fileValue) => {
    const file = object(fileValue, 'FILE_SCHEMA');
    exactKeys(file, ['bytes', 'executable', 'path', 'sha256'], 'FILE_SCHEMA');
    const filePath = relativePath(file.path, 'FILE_PATH');
    if (seen.has(filePath)) throw new FfmpegRuntimeBundleError('FILE_DUPLICATE');
    seen.add(filePath);
    if (
      !Number.isSafeInteger(file.bytes)
      || Number(file.bytes) < 0
      || typeof file.executable !== 'boolean'
    ) {
      throw new FfmpegRuntimeBundleError('FILE_METADATA');
    }
    return {
      bytes: Number(file.bytes),
      executable: file.executable,
      path: filePath,
      sha256: boundedString(file.sha256, 'FILE_HASH', /^[a-f0-9]{64}$/),
    };
  });

  for (const required of Object.values(parsedRuntime)) {
    if (!seen.has(required)) throw new FfmpegRuntimeBundleError('REQUIRED_FILE_UNDECLARED');
  }
  const sourceFile = files.find((file) => file.path === parsedRuntime.sourceArchive);
  if (sourceFile?.sha256 !== parsedComponent.sourceSha256) {
    throw new FfmpegRuntimeBundleError('SOURCE_HASH');
  }
  for (const executable of [parsedRuntime.ffmpeg, parsedRuntime.ffprobe]) {
    if (!files.find((file) => file.path === executable)?.executable && platform !== 'win32') {
      throw new FfmpegRuntimeBundleError('FILE_EXECUTABLE');
    }
  }

  return {
    bundleVersion: boundedString(manifest.bundleVersion, 'BUNDLE_VERSION'),
    component: parsedComponent,
    files,
    runtime: parsedRuntime,
    schemaVersion: 1,
    target: {
      arch: arch as SupportedArchitecture,
      platform: platform as SupportedPlatform,
    },
  };
};

const sha256File = async (filePath: string): Promise<string> => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
};

const containedPath = (root: string, relative: string): string => {
  const candidate = path.resolve(root, ...relative.split('/'));
  const fromRoot = path.relative(root, candidate);
  if (!fromRoot || fromRoot.startsWith('..') || path.isAbsolute(fromRoot)) {
    throw new FfmpegRuntimeBundleError('PATH_BOUNDARY');
  }
  return candidate;
};

const listBundleFiles = async (root: string, directory = root): Promise<string[]> => {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new FfmpegRuntimeBundleError('SYMLINK');
    if (entry.isDirectory()) files.push(...await listBundleFiles(root, entryPath));
    else if (entry.isFile()) files.push(path.relative(root, entryPath).split(path.sep).join('/'));
    else throw new FfmpegRuntimeBundleError('FILE_TYPE');
  }
  return files;
};

export interface ResolveFfmpegRuntimeBundleOptions {
  arch: NodeJS.Architecture;
  platform: NodeJS.Platform;
  root: string;
}

export interface ResolvedFfmpegRuntimeBundle extends FfmpegRuntimeConfiguration {
  bundleVersion: string;
  verifyIntegrity(): Promise<void>;
}

export const resolveFfmpegRuntimeBundle = async (
  options: ResolveFfmpegRuntimeBundleOptions,
): Promise<ResolvedFfmpegRuntimeBundle> => {
  if (!path.isAbsolute(options.root)) throw new FfmpegRuntimeBundleError('ROOT_PATH');
  const rootMetadata = await lstat(options.root).catch(() => null);
  if (!rootMetadata?.isDirectory() || rootMetadata.isSymbolicLink()) {
    throw new FfmpegRuntimeBundleError('ROOT_TYPE');
  }

  let rawManifest: unknown;
  try {
    const manifestBytes = await readFile(path.join(options.root, FFMPEG_RUNTIME_MANIFEST_NAME));
    if (manifestBytes.byteLength > 2 * 1024 * 1024) {
      throw new FfmpegRuntimeBundleError('MANIFEST_SIZE');
    }
    rawManifest = JSON.parse(manifestBytes.toString('utf8'));
  } catch (error) {
    if (error instanceof FfmpegRuntimeBundleError) throw error;
    throw new FfmpegRuntimeBundleError('MANIFEST_READ');
  }
  const manifest = parseFfmpegRuntimeBundleManifest(rawManifest);
  if (manifest.target.platform !== options.platform || manifest.target.arch !== options.arch) {
    throw new FfmpegRuntimeBundleError('TARGET_MISMATCH');
  }

  const expected = [...manifest.files.map((file) => file.path)].sort();
  const actual = (await listBundleFiles(options.root))
    .filter((file) => file !== FFMPEG_RUNTIME_MANIFEST_NAME)
    .sort();
  if (actual.length !== expected.length || actual.some((file, index) => file !== expected[index])) {
    throw new FfmpegRuntimeBundleError('FILE_SET');
  }
  for (const file of manifest.files) {
    const absolutePath = containedPath(options.root, file.path);
    const metadata = await lstat(absolutePath);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size !== file.bytes) {
      throw new FfmpegRuntimeBundleError('FILE_METADATA');
    }
    if (file.executable && options.platform !== 'win32' && (metadata.mode & 0o111) === 0) {
      throw new FfmpegRuntimeBundleError('FILE_EXECUTABLE');
    }
    if (await sha256File(absolutePath) !== file.sha256) {
      throw new FfmpegRuntimeBundleError('FILE_INTEGRITY');
    }
  }

  return {
    bundleVersion: manifest.bundleVersion,
    ffmpegPath: containedPath(options.root, manifest.runtime.ffmpeg),
    ffprobePath: containedPath(options.root, manifest.runtime.ffprobe),
    pathValue: '',
    verifyIntegrity: async () => {
      await resolveFfmpegRuntimeBundle(options);
    },
  };
};
