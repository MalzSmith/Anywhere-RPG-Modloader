declare const __VERSION__: string | undefined;

// Replaced by the build; unit tests import the sources directly, where it stays undefined.
export const VERSION: string = typeof __VERSION__ === 'string' ? __VERSION__ : '0.0.0-dev';
