/**
 * @rose/avg-plugins
 *
 * Optional AVG feature plugins built only on public contracts
 * (`PluginContext`, commands, text transforms, hooks, services). Each
 * plugin is opt-in: register the ones a game needs through
 * `createWebRuntime({ plugins })` or `createRuntime({ plugins })`.
 */

export {
  createVarsExtrasPlugin,
  VARS_EXTRAS_COMMAND_METADATA,
  type VarsExtrasOptions,
} from './vars-extras';
export { createSeenTrackerPlugin, SeenServiceToken, type SeenService } from './seen-tracker';
export { createAutoVoicePlugin, type AutoVoiceOptions } from './auto-voice';
export { createCameraPlugin, CAMERA_COMMAND_METADATA, type CameraOptions } from './camera';
export { createScreenEffectsPlugin, type ScreenEffectsOptions } from './screen-effects';
export { createCinematicPlugin, type CinematicOptions } from './cinematic';
export {
  createMinigameSlotPlugin,
  type MinigameSlotOptions,
  type QuizSpec,
  type QuizOption,
} from './minigame-slot';
