/**
 * Runtime errors carry a stable machine-readable code.
 * Callers can switch on `error.code` instead of matching messages.
 */

export class RuntimeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'RuntimeError';
    this.code = code;
  }
}
