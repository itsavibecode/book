// Loads every `*.editor.tsx` file in this folder (and below) once, so each can register itself
// with registry.ts. Adding an editor never means editing this file.
import.meta.glob('./**/*.editor.tsx', { eager: true });

export * from './registry';
