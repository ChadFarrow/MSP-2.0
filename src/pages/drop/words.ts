export const clock = (seconds: number): string => {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = String(Math.floor(whole / 60) % 60);
  return `${hours ? `${hours}:${minutes.padStart(2, '0')}` : minutes}:${String(whole % 60).padStart(2, '0')}`;
};
export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
export const megabytes = (bytes: number): string => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);

/** Beside the button that sends the music, and the one that makes the ZIP. A friendly line: no checkbox (Chad, 2026-12-24). */
export const PERMISSION = 'Only add music that you have permission to release. That includes cover songs.';
