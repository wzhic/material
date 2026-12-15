import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolveFfmpegRuntimeBundle } from './ffmpeg-runtime-bundle';

interface AssemblerModule {
  assembleFfmpegRuntime(options: {
    output: string;
    probeExecutable: (executable: string, name: string, version: string) => Promise<void>;
    spec: string;
  }): Promise<unknown>;
}

const roots: string[] = [];
const sha256 = (value: Buffer): string => createHash('sha256').update(value).digest('hex');

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

describe('FFmpeg runtime assembler', () => {
  it('assembles a self-describing LGPL bundle accepted by the production verifier', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'material-ffmpeg-builder-'));
    roots.push(root);
    const input = path.join(root, 'input');
    await mkdir(input, { recursive: true });
    const sourceArchive = Buffer.from('official-source');
    const values: Record<string, string | Buffer> = {
      'ffmpeg': 'binary',
      'ffprobe': 'binary',
      'ffmpeg-9.0.1.tar.xz': sourceArchive,
      'COPYING.LGPLv2.1': 'GNU LESSER GENERAL PUBLIC LICENSE',
      'BUILD-CONFIGURATION.txt': './configure --disable-gpl --disable-nonfree',
      'changes.diff': '',
    };
    for (const [name, value] of Object.entries(values)) {
      await writeFile(path.join(input, name), value);
    }
    const specPath = path.join(root, 'build-spec.json');
    await writeFile(specPath, JSON.stringify({
      artifacts: {
        buildConfiguration: path.join(input, 'BUILD-CONFIGURATION.txt'),
        changes: path.join(input, 'changes.diff'),
        ffmpeg: path.join(input, 'ffmpeg'),
        ffprobe: path.join(input, 'ffprobe'),
        license: path.join(input, 'COPYING.LGPLv2.1'),
        sourceArchive: path.join(input, 'ffmpeg-9.0.1.tar.xz'),
      },
      bundleVersion: '2026.08.31.1',
      component: {
        license: 'LGPL-2.1-or-later',
        name: 'FFmpeg',
        source: 'https://ffmpeg.org/releases/ffmpeg-9.0.1.tar.xz',
        sourceSha256: sha256(sourceArchive),
        version: '9.0.1',
      },
      schemaVersion: 1,
      target: { arch: process.arch, platform: process.platform },
    }));
    const output = path.join(root, 'ffmpeg-runtime');
    const probeExecutable = vi.fn(async () => undefined);
    const assembler = await import(pathToFileURL(
      path.resolve('scripts', 'assemble-ffmpeg-runtime.mjs'),
    ).href) as AssemblerModule;

    await assembler.assembleFfmpegRuntime({ output, probeExecutable, spec: specPath });

    expect(probeExecutable).toHaveBeenCalledTimes(2);
    await expect(resolveFfmpegRuntimeBundle({
      arch: process.arch,
      platform: process.platform,
      root: output,
    })).resolves.toMatchObject({
      ffmpegPath: expect.stringContaining(path.join('ffmpeg-runtime', 'bin', 'ffmpeg')),
    });
    await expect(assembler.assembleFfmpegRuntime({ output, probeExecutable, spec: specPath }))
      .rejects.toThrow(/OUTPUT_EXISTS/);
  });

  it('rejects GPL, nonfree and mismatched source inputs before writing output', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'material-ffmpeg-builder-invalid-'));
    roots.push(root);
    const names = [
      'ffmpeg',
      'ffprobe',
      'ffmpeg-9.0.1.tar.xz',
      'COPYING.LGPLv2.1',
      'BUILD-CONFIGURATION.txt',
      'changes.diff',
    ];
    await Promise.all(names.map((name) => writeFile(path.join(root, name),
      name === 'COPYING.LGPLv2.1'
        ? 'GNU LESSER GENERAL PUBLIC LICENSE'
        : name === 'BUILD-CONFIGURATION.txt' ? '--enable-gpl --disable-nonfree' : name)));
    const specPath = path.join(root, 'spec.json');
    await writeFile(specPath, JSON.stringify({
      artifacts: Object.fromEntries([
        ['buildConfiguration', 'BUILD-CONFIGURATION.txt'],
        ['changes', 'changes.diff'],
        ['ffmpeg', 'ffmpeg'],
        ['ffprobe', 'ffprobe'],
        ['license', 'COPYING.LGPLv2.1'],
        ['sourceArchive', 'ffmpeg-9.0.1.tar.xz'],
      ].map(([key, value]) => [key, path.join(root, value)])),
      bundleVersion: '1',
      component: {
        license: 'LGPL-2.1-or-later',
        name: 'FFmpeg',
        source: 'https://ffmpeg.org/releases/ffmpeg-9.0.1.tar.xz',
        sourceSha256: '0'.repeat(64),
        version: '9.0.1',
      },
      schemaVersion: 1,
      target: { arch: process.arch, platform: process.platform },
    }));
    const assembler = await import(pathToFileURL(
      path.resolve('scripts', 'assemble-ffmpeg-runtime.mjs'),
    ).href) as AssemblerModule;

    await expect(assembler.assembleFfmpegRuntime({
      output: path.join(root, 'ffmpeg-runtime'),
      probeExecutable: vi.fn(async () => undefined),
      spec: specPath,
    })).rejects.toThrow(/SOURCE_HASH|BUILD_CONFIGURATION/);
  });
});
