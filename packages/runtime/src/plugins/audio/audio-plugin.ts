/**
 * Built-in audio plugin (order 20).
 *
 * Maps compiled `audio.*` commands to the host audio port and keeps bus
 * volumes in sync with the settings plugin.
 */

import type {
  AudioBackend,
  GameSettings,
  JsonValue,
  Plugin,
  SettingsService,
} from '@rose/plugin-sdk';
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

      const applySettings = (value: GameSettings): void => {
        // The backend does its own clamping; settings are already sanitized.
        audio.setMuted(value.muted);
        audio.setBusVolume('master', value.masterVolume);
        audio.setBusVolume('bgm', value.bgmVolume);
        audio.setBusVolume('se', value.seVolume);
        audio.setBusVolume('voice', value.voiceVolume);
      };

      // Watch fires immediately when the settings plugin already ran, and
      // again on later provides; either way the current settings are applied
      // exactly once at setup.
      context.services.watch(SettingsServiceToken, (service: SettingsService) => {
        applySettings(service.get());
      });
      context.hooks.on('settings:change', (payload) => {
        applySettings(payload as GameSettings);
      });

      // Browsers only allow audio after a user gesture.
      context.track(context.host.env.onFirstUserGesture(() => void audio.unlock().catch(() => {})));

      // The compiler turns audio.* opcodes into generic commands; these handlers
      // validate arguments at runtime because story data may be hand-written.
      // Registry disposers are collected automatically; only non-registry
      // resources need an explicit track().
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
      });

      context.commands.register('audio.se', async (raw) => {
        const args = readArgs(raw as JsonValue);
        const asset = readString(args.asset);
        if (!asset) {
          context.log.warn('audio.se: missing asset');
          return;
        }
        const volume = readNumber(args.volume);
        await audio.playSe(asset, volume === undefined ? undefined : { volume }).catch((error) => {
          context.log.warn('audio.se failed', error);
        });
      });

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
      });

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
      });
    },
    teardown() {
      backend?.dispose();
      backend = null;
    },
  };
}
