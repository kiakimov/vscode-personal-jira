/**
 * Centralized vscode module mock for unit tests.
 *
 * This file provides a comprehensive mock of the vscode API used throughout
 * the extension. By centralizing mocks here, test files can be cleaner and
 * the mock implementations can be maintained in one place.
 *
 * The mock is automatically applied via the vitest.config.mts alias:
 *   alias: { vscode: path.resolve(__dirname, 'src/test/mocks/vscode.ts') }
 *
 * This means test files don't need to call vi.mock('vscode') - imports of
 * 'vscode' are automatically resolved to this file.
 *
 * To customize mock behavior in individual tests:
 *   import * as vscode from 'vscode';
 *   import { Mock } from 'vitest';
 *   (vscode.window.showErrorMessage as Mock).mockResolvedValue('Yes');
 */

import { vi } from 'vitest';

// Uri mock implementation
export const Uri = {
  file: (path: string) => ({ fsPath: path, scheme: 'file', path }),
  joinPath: (base: { fsPath: string }, ...segments: string[]) => ({
    fsPath: [base.fsPath, ...segments].join('/'),
    scheme: 'file',
    path: [base.fsPath, ...segments].join('/'),
  }),
  parse: (value: string) => ({
    fsPath: value,
    scheme: 'file',
    path: value,
  }),
};

// Window mock implementation
export const window = {
  createWebviewPanel: vi.fn(),
  showErrorMessage: vi.fn().mockResolvedValue(undefined),
  showWarningMessage: vi.fn().mockResolvedValue(undefined),
  showInformationMessage: vi.fn().mockResolvedValue(undefined),
  showQuickPick: vi.fn(),
  showInputBox: vi.fn(),
  withProgress: vi.fn((options, task) => task({ report: vi.fn() })),
  registerFileDecorationProvider: vi.fn(() => ({ dispose: vi.fn() })),
};

// Commands mock implementation
export const commands = {
  registerCommand: vi.fn(() => ({ dispose: vi.fn() })),
  executeCommand: vi.fn(),
  getCommands: vi.fn(() => Promise.resolve([])),
};

// Env mock implementation
export const env = {
  openExternal: vi.fn(),
  clipboard: { writeText: vi.fn() },
};

// Workspace mock implementation
export const workspace = {
  getConfiguration: vi.fn(() => ({
    get: vi.fn(),
  })),
  onDidChangeConfiguration: vi.fn(() => ({ dispose: vi.fn() })),
};

// ViewColumn enum (the members in use)
export enum ViewColumn {
  Active = -1,
}

// TreeItemCollapsibleState enum
export enum TreeItemCollapsibleState {
  None = 0,
  Collapsed = 1,
  Expanded = 2,
}

// ProgressLocation enum
export enum ProgressLocation {
  Notification = 15,
}

// EventEmitter class mock
export class EventEmitter<T> {
  private listeners: ((e: T) => void)[] = [];

  event = (listener: (e: T) => void) => {
    this.listeners.push(listener);
    return { dispose: () => this.listeners.splice(this.listeners.indexOf(listener), 1) };
  };

  fire(data: T) {
    this.listeners.forEach((listener) => listener(data));
  }

  dispose() {
    this.listeners = [];
  }
}

// ThemeColor class mock
export class ThemeColor {
  constructor(public id: string) {}
}

// FileDecoration class mock
export class FileDecoration {
  constructor(
    public badge?: string,
    public tooltip?: string,
    public color?: ThemeColor
  ) {}
}

// ThemeIcon class mock
export class ThemeIcon {
  constructor(
    public readonly id: string,
    public readonly color?: { id: string }
  ) {}
}

// TreeItem class mock
export class TreeItem {
  label?: string;
  description?: string;
  tooltip?: string;
  collapsibleState?: TreeItemCollapsibleState;
  iconPath?: string | ThemeIcon;
  command?: { command: string; title: string; arguments?: unknown[] };
  contextValue?: string;

  constructor(label: string, collapsibleState?: TreeItemCollapsibleState) {
    this.label = label;
    this.collapsibleState = collapsibleState;
  }
}
