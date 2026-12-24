/**
 * Bridge between the webview and the extension host: posting messages,
 * persisted webview state and messages from the host.
 */

export interface VsCodeMessage {
  type: string;
  [key: string]: unknown;
}

interface VsCodeApi {
  postMessage: (message: VsCodeMessage) => void;
  getState: <T>() => T | undefined;
  setState: <T>(state: T) => T;
}

// Declare the global acquireVsCodeApi function that VS Code injects
declare function acquireVsCodeApi(): VsCodeApi;

/**
 * Get the VS Code API instance. VS Code, and the Playwright mock, define
 * acquireVsCodeApi(), which can only be called once.
 */
function getVsCodeApi(): VsCodeApi {
  if (typeof acquireVsCodeApi === 'function') {
    return acquireVsCodeApi();
  }

  // Development fallback (vite dev server) - log messages to console
  console.warn('[vscode.svelte.ts] No VS Code API available, using console fallback');
  return {
    postMessage: (message: VsCodeMessage) => {
      console.log('[vscode-mock] postMessage:', message);
    },
    getState: () => undefined,
    setState: (state) => state,
  };
}

// Singleton VS Code API instance
let vsCodeApiInstance: VsCodeApi | null = null;

function getApi(): VsCodeApi {
  if (!vsCodeApiInstance) {
    vsCodeApiInstance = getVsCodeApi();
  }
  return vsCodeApiInstance;
}

/**
 * VS Code API wrapper with reactive state management
 */
export const vscode = {
  /**
   * Send a message to the extension host
   */
  postMessage(message: VsCodeMessage): void {
    getApi().postMessage(message);
  },

  /**
   * Get persisted webview state
   */
  getState<T>(): T | undefined {
    return getApi().getState<T>();
  },

  /**
   * Persist webview state (survives webview being hidden/shown)
   */
  setState<T>(state: T): T {
    return getApi().setState(state);
  },
};

// Message listeners
type MessageHandler = (message: VsCodeMessage) => void;
const messageHandlers: Set<MessageHandler> = new Set();
let isListenerInstalled = false;

/**
 * Install the global message listener (called once)
 */
function installMessageListener(): void {
  if (isListenerInstalled) return;
  isListenerInstalled = true;

  window.addEventListener('message', (event: MessageEvent<VsCodeMessage>) => {
    const message = event.data;
    messageHandlers.forEach((handler) => {
      try {
        handler(message);
      } catch (error) {
        console.error('[vscode.svelte.ts] Error in message handler:', error);
      }
    });
  });
}

/**
 * Register a handler for messages from the extension host.
 * Returns an unsubscribe function.
 */
export function onMessage(handler: MessageHandler): () => void {
  installMessageListener();
  messageHandlers.add(handler);

  return () => {
    messageHandlers.delete(handler);
  };
}
