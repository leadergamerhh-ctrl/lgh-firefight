export const REPO: string;
export const NO_NOTES: string;
export const INSTALLER_NAME: RegExp;
export function whatsNew(messages: string[]): string;
export function checkVersion(v: string): string;
export interface Entry { signature: string; url: string }
export interface Manifest { version: string; notes: string; pub_date: string; platforms: Record<string, Entry> }
export function manifest(o: { version: string; installer: string; signature: string; notes: string; date: string }): Manifest;
export function releaseBody(notes: string, head: string): string;
export function builtFrom(body: string | null | undefined): string | null;
