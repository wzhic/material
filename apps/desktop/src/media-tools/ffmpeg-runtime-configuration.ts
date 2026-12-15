import path from 'node:path';

import type { FfmpegRuntimeConfiguration } from './ffmpeg';
import { resolveFfmpegRuntimeBundle } from './ffmpeg-runtime-bundle';

export interface FfmpegRuntimeApplicationContext {
  arch: NodeJS.Architecture;
  environment: NodeJS.ProcessEnv;
  executableSearchPath: string;
  isPackaged: boolean;
  platform: NodeJS.Platform;
  resourcesPath: string;
}

const unavailable = (
  resourcesPath: string,
  platform: NodeJS.Platform,
): FfmpegRuntimeConfiguration => {
  const executableSuffix = platform === 'win32' ? '.exe' : '';
  return {
    ffmpegPath: path.join(resourcesPath, 'ffmpeg-runtime', 'bin', `ffmpeg${executableSuffix}`),
    ffprobePath: path.join(resourcesPath, 'ffmpeg-runtime', 'bin', `ffprobe${executableSuffix}`),
    pathValue: '',
  };
};

export const resolveFfmpegRuntimeConfiguration = async (
  context: FfmpegRuntimeApplicationContext,
): Promise<FfmpegRuntimeConfiguration> => {
  if (context.isPackaged) {
    try {
      return await resolveFfmpegRuntimeBundle({
        arch: context.arch,
        platform: context.platform,
        root: path.join(context.resourcesPath, 'ffmpeg-runtime'),
      });
    } catch {
      return unavailable(context.resourcesPath, context.platform);
    }
  }

  const configuredBundle = context.environment.MATERIAL_FFMPEG_RUNTIME_ROOT;
  if (configuredBundle) {
    try {
      return await resolveFfmpegRuntimeBundle({
        arch: context.arch,
        platform: context.platform,
        root: configuredBundle,
      });
    } catch {
      return unavailable(context.resourcesPath, context.platform);
    }
  }

  return {
    ffmpegPath: context.environment.MATERIAL_FFMPEG_PATH,
    ffprobePath: context.environment.MATERIAL_FFPROBE_PATH,
    pathValue: context.executableSearchPath,
  };
};
