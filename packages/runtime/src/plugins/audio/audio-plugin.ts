import type { AudioBackend, GameSettings, JsonValue, Plugin } from '@rose/plugin-sdk';
import { SettingsServiceToken } from '@rose/plugin-sdk';

function readArgs(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function createAudioPlugin(): Plugin {
  let backend: AudioBackend | null = null;

  return {
    id: 'audio',
    order: 20,
    setup(context) {
      const audio = context.host.audio;
      backend = audio;

      const settings = context.services.tryGet(SettingsServiceToken);
      const applySettings = (value: GameSettings): void => {
        audio.setMuted(value.muted);
        audio.setBusVolume('master', value.masterVolume);
        audio.setBusVolume('bgm', value.bgmVolume);
        audio.setBusVolume('se', value.seVolume);
        audio.setBusVolume('voice', value.voiceVolume);
      };

      if (settings) applySettings(settings.get());

      context.track(
        context.hooks.on('settings:change', (payload) => {
          applySettings(payload as GameSettings);
        }),
      );

      context.track(context.host.env.onFirstUserGesture(() => void audio.unlock().catch(() => {})));
      context.track(
        context.commands.register('audio.bgm', async (raw) => {
          const args = readArgs(raw as JsonValue);
          const asset = readString(args.asset);
          if (!asset) {
            context.log.warn('audio.bgm: missing asset');
            return;
          }
          const fadeMs = readNumber(args.fadeMs);
          const loop = typeof args.loop === 'boolean' ? args.loop : undefined;
          await audio
            .playBgm(asset, {
              ...(fadeMs === undefined ? {} : { fadeMs }),
              ...(loop === undefined ? {} : { loop }),
            })
            .catch((error) => {
              context.log.warn('audio.bgm failed', error);
            });
        }),
      );

      context.track(
        context.commands.register('audio.se', async (raw) => {
          const args = readArgs(raw as JsonValue);
          const asset = readString(args.asset);
          if (!asset) {
            context.log.warn('audio.se: missing asset');
            return;
          }
          const volume = readNumber(args.volume);
          await audio
            .playSe(asset, volume === undefined ? undefined : { volume })
            .catch((error) => {
              context.log.warn('audio.se failed', error);
            });
        }),
      );

      context.track(
        context.commands.register('audio.voice', async (raw) => {
          const args = readArgs(raw as JsonValue);
          const asset = readString(args.asset);
          if (!asset) {
            context.log.warn('audio.voice: missing asset');
            return;
          }
          await audio.playVoice(asset).catch((error) => {
            context.log.warn('audio.voice failed', error);
          });
        }),
      );

      context.track(
        context.commands.register('audio.stop', async (raw) => {
          const args = readArgs(raw as JsonValue);
          const channel = readString(args.channel);
          const fadeMs = readNumber(args.fadeMs);
          if (channel === 'bgm') {
            await audio.stopBgm(fadeMs === undefined ? undefined : { fadeMs }).catch(() => {});
          } else if (channel === 'se') {
            audio.stopSe();
          } else if (channel === 'voice') {
            audio.stopVoice();
          }
        }),
      );
    },
    teardown() {
      backend?.dispose();
      backend = null;
    },
  };
}
