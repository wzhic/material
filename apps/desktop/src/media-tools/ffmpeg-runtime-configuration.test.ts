import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { resolveFfmpegRuntimeConfiguration } from './ffmpeg-runtime-configuration';

const executableSearchPath = ['/usr/local/bin', '/usr/bin'].join(path.delimiter);

describe('FFmpeg runtime application configuration', () => {
  it('never reads developer executable or PATH overrides in a packaged client', async () => {
    const resourcesPath = path.resolve('missing-packaged-resources');
    const configuration = await resolveFfmpegRuntimeConfiguration({
      arch: process.arch,
      environment: {
        MATERIAL_FFMPEG_PATH: path.resolve('manual/ffmpeg'),
        MATERIAL_FFPROBE_PATH: path.resolve('manual/ffprobe'),
        PATH: executableSearchPath,
      },
      executableSearchPath,
      isPackaged: true,
      platform: process.platform,
      resourcesPath,
    });

    expect(configuration).toMatchObject({
      ffmpegPath: path.join(
        resourcesPath,
        'ffmpeg-runtime',
        'bin',
        process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
      ),
      pathValue: '',
    });
  });

  it('retains explicit executable and PATH overrides only for developer runs', async () => {
    const configuration = await resolveFfmpegRuntimeConfiguration({
      arch: process.arch,
      environment: {
        MATERIAL_FFMPEG_PATH: path.resolve('manual/ffmpeg'),
        MATERIAL_FFPROBE_PATH: path.resolve('manual/ffprobe'),
      },
      executableSearchPath,
      isPackaged: false,
      platform: process.platform,
      resourcesPath: path.resolve('resources'),
    });

    expect(configuration).toMatchObject({
      ffmpegPath: path.resolve('manual/ffmpeg'),
      ffprobePath: path.resolve('manual/ffprobe'),
      pathValue: executableSearchPath,
    });
  });

  it('fails closed instead of falling back when an explicit developer bundle is invalid', async () => {
    const resourcesPath = path.resolve('resources');
    const configuration = await resolveFfmpegRuntimeConfiguration({
      arch: process.arch,
      environment: { MATERIAL_FFMPEG_RUNTIME_ROOT: path.resolve('missing-bundle') },
      executableSearchPath,
      isPackaged: false,
      platform: process.platform,
      resourcesPath,
    });

    expect(configuration.pathValue).toBe('');
    expect(configuration.ffmpegPath).toContain(path.join('resources', 'ffmpeg-runtime'));
  });
});
