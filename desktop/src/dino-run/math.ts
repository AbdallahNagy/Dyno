export const TAU = Math.PI * 2;
export const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);
export const lerp = (from: number, to: number, t: number) => from + (to - from) * t;
