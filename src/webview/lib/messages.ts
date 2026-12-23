/**
 * Typed bridge for messages from the editor tab to the extension host.
 */
import type { WebviewToHost } from '../../shared/protocol';
import type { PersonalMeta } from '../../shared/types';
import { vscode, type VsCodeMessage } from '../stores/vscode.svelte';

/**
 * Personal data patch as sent by the webview.
 * `null` asks the host to clear the field, because JSON drops `undefined`.
 */
export type MetaPatch = { [K in keyof PersonalMeta]?: PersonalMeta[K] | null };

/** Sends a message to the host. The JSON copy removes Svelte state proxies. */
export function send(message: WebviewToHost): void {
  vscode.postMessage(JSON.parse(JSON.stringify(message)) as VsCodeMessage);
}

/** Sends a personal data change. `null` values clear fields on the host. */
export function sendMeta(issueIds: string[], patch: MetaPatch): void {
  send({ type: 'setMeta', issueIds, patch });
}
