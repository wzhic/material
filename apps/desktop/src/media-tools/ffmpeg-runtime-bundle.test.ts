import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  FFMPEG_RUNTIME_MANIFEST_NAME,
  FfmpegRuntimeBundleError,
  parseFfmpegRuntimeBundleManifest,
  resolveFfmpegRuntimeBundle,
} from './ffmpeg-runtime-bundle';

const roots: string[] = [];

const sha256 = (value: Buffer): string =>
  createHash('sha256').update(value).digest('hex');

const makeBundle = async (): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'material-ffmpeg-runtime-'));
  roots.push(root);
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const contents: Record<string, Buffer> = {
    [`bin/ffmpeg${suffix}`]: Buffer.from('ffmpeg'),
    [`bin/ffprobe${suffix}`]: Buffer.from('ffprobe'),
    'notices/BUILD-CONFIGURATION.txt': Buffer.from('--disable-gpl --disable-nonfree'),
    'notices/COPYING.LGPLv2.1': Buffer.from('GNU LESSER GENERAL PUBLIC LICENSE'),
    'notices/changes.diff': Buffer.alloc(0),
    'source/ffmpeg-9.0.1.tar.xz': Buffer.from('source'),
    'THIRD_PARTY_NOTICES.json': Buffer.from('{}'),
  };
  for (const [relative, content] of Object.entries(contents)) {
    const absolute = path.join(root, ...relative.split('/'));
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, content);
    if (relative.startsWith('bin/') && process.platform !== 'win32') await chmod(absolute, 0o755);
  }
  const files = Object.entries(contents).map(([filePath, content]) => ({
    bytes: content.byteLength,
    executable: process.platform !== 'win32' && filePath.startsWith('bin/'),
    path: filePath,
    sha256: sha256(content),
  }));
  const manifest = {
    bundleVersion: '2026.08.31.1',
    component: {
      license: 'LGPL-2.1-or-later',
      name: 'FFmpeg',
      source: 'https://ffmpeg.org/releases/ffmpeg-9.0.1.tar.xz',
      sourceSha256: sha256(contents['source/ffmpeg-9.0.1.tar.xz']),
      version: '9.0.1',
    },
    files,
    runtime: {
      buildConfiguration: 'notices/BUILD-CONFIGURATION.txt',
      changes: 'notices/changes.diff',
      ffmpeg: `bin/ffmpeg${suffix}`,
      ffprobe: `bin/ffprobe${suffix}`,
      license: 'notices/COPYING.LGPLv2.1',
      sourceArchive: 'source/ffmpeg-9.0.1.tar.xz',
    },
    schemaVersion: 1,
    target: { arch: process.arch, platform: process.platform },
  };
  await writeFile(
    path.join(root, FFMPEG_RUNTIME_MANIFEST_NAME),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return root;
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

describe('FFmpeg runtime bundle', () => {
  it('validates the complete file set and resolves only bundle-contained executables', async () => {
    const root = await makeBundle();
    const configuration = await resolveFfmpegRuntimeBundle({
      arch: process.arch,
      platform: process.platform,
      root,
    });

    expect(configuration).toMatchObject({
      bundleVersion: '2026.08.31.1',
      ffmpegPath: path.join(root, 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'),
      ffprobePath: path.join(root, 'bin', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'),
      pathValue: '',
    });
    expect(configuration.verifyIntegrity).toEqual(expect.any(Function));
  });

  it('fails closed for changed, extra and symbolic-link files', async () => {
    const changed = await makeBundle();
    await writeFile(
      path.join(changed, 'notices', 'BUILD-CONFIGURATION.txt'),
      '--enable-gpl',
    );
    await expect(resolveFfmpegRuntimeBundle({
      arch: process.arch, platform: process.platform, root: changed,
    })).rejects.toMatchObject({ reason: 'FILE_METADATA' });

    const extra = await makeBundle();
    await writeFile(path.join(extra, 'unexpected.txt'), 'extra');
    await expect(resolveFfmpegRuntimeBundle({
      arch: process.arch, platform: process.platform, root: extra,
    })).rejects.toMatchObject({ reason: 'FILE_SET' });

    const linked = await makeBundle();
    await symlink(
      path.join(linked, 'notices', 'COPYING.LGPLv2.1'),
      path.join(linked, 'notices', 'linked-license'),
    );
    const error = await resolveFfmpegRuntimeBundle({
      arch: process.arch, platform: process.platform, root: linked,
    }).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(FfmpegRuntimeBundleError);
    expect(String(error)).not.toContain(linked);
  });

  it('rejects target, license, source hash and schema mismatches', async () => {
    const root = await makeBundle();
    await expect(resolveFfmpegRuntimeBundle({
      arch: process.arch === 'arm64' ? 'x64' : 'arm64',
      platform: process.platform,
      root,
    })).rejects.toMatchObject({ reason: 'TARGET_MISMATCH' });

    const manifestPath = path.join(root, FFMPEG_RUNTIME_MANIFEST_NAME);
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
    expect(() => parseFfmpegRuntimeBundleManifest({ ...manifest, extra: true }))
      .toThrow(/MANIFEST_SCHEMA/);
    const component = manifest.component as Record<string, unknown>;
    expect(() => parseFfmpegRuntimeBundleManifest({
      ...manifest,
      component: { ...component, license: 'GPL-3.0-or-later' },
    })).toThrow(/COMPONENT_LICENSE/);
    expect(() => parseFfmpegRuntimeBundleManifest({
      ...manifest,
      component: { ...component, sourceSha256: '0'.repeat(64) },
    })).toThrow(/SOURCE_HASH/);
  });
});
