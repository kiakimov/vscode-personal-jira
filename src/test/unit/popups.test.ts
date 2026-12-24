import { describe, expect, it, vi } from 'vitest';
import { CollectionBuilder } from '../../core/collections';
import { emptyDoc, recordUpdates, type PersonalDoc } from '../../core/personal';
import { NotificationPopups, type PopupHost } from '../../providers/NotificationPopups';
import { emptyCache } from '../../store/cache';

function setup() {
  const state = {
    doc: emptyDoc() as PersonalDoc,
    generation: 1,
    profile: 'p1',
    enabled: true,
    popups: true,
    focused: true,
  };
  const shown: string[] = [];
  let answer: string | undefined;
  const open = vi.fn();
  const host: PopupHost = {
    app: {
      get store() {
        return { personal: { current: state.doc } } as never;
      },
      get profileKey() {
        return state.profile;
      },
      get generation() {
        return state.generation;
      },
      get updatesEnabled() {
        return state.enabled;
      },
      builder: () => new CollectionBuilder(state.doc, emptyCache()),
    },
    popupsEnabled: () => state.popups,
    focused: () => state.focused,
    show: (text) => {
      shown.push(text);
      return Promise.resolve(answer);
    },
    open,
  };
  const popups = new NotificationPopups(host);
  const change = (issueId: string, id: string, at: string) =>
    recordUpdates(state.doc, {
      [issueId]: [{ id, at, field: 'status', from: 'A', to: 'B', author: 'Ada' }],
    });
  return { state, shown, open, popups, change, answer: (value: string) => (answer = value) };
}

describe('NotificationPopups', () => {
  it('stays quiet on the first look, then announces new events once', () => {
    const { shown, popups, change } = setup();
    change('1', 'a', '2026-12-20T00:00:00Z');
    popups.update();
    expect(shown).toEqual([]);

    change('2', 'b', '2026-12-21T00:00:00Z');
    popups.update();
    popups.update();
    expect(shown).toEqual(['Personal Jira: 2 — Status: A → B (Ada)']);
  });

  it('does not announce an entry marked unread again or a change while unfocused', () => {
    const { state, shown, popups, change } = setup();
    change('1', 'a', '2026-12-20T00:00:00Z');
    state.doc.updates['1'].unread = false;
    popups.update();
    state.doc.updates['1'].unread = true;
    popups.update();
    state.focused = false;
    change('1', 'b', '2026-12-21T00:00:00Z');
    popups.update();
    state.focused = true;
    popups.update();
    expect(shown).toEqual([]);
  });

  it('respects the settings and counts several new events', () => {
    const { state, shown, popups, change } = setup();
    popups.update();
    state.popups = false;
    change('1', 'a', '2026-12-20T00:00:00Z');
    popups.update();
    state.popups = true;
    change('2', 'b', '2026-12-21T00:00:00Z');
    change('3', 'c', '2026-12-21T00:00:00Z');
    popups.update();
    expect(shown).toEqual(['Personal Jira: 2 new notifications']);
  });

  it('opens the issue only for the same account and while Notifications are on', async () => {
    const { state, open, popups, change, answer } = setup();
    answer('Open');
    popups.update();
    change('1', 'a', '2026-12-20T00:00:00Z');
    popups.update();
    await Promise.resolve();
    await Promise.resolve();
    expect(open).toHaveBeenCalledWith('1');

    open.mockClear();
    change('2', 'b', '2026-12-21T00:00:00Z');
    popups.update();
    state.generation = 2;
    await Promise.resolve();
    await Promise.resolve();
    expect(open).not.toHaveBeenCalled();
  });

  it('starts over after an account switch', () => {
    const { state, shown, popups, change } = setup();
    popups.update();
    state.profile = 'p2';
    state.doc = emptyDoc();
    change('9', 'z', '2026-12-20T00:00:00Z');
    popups.update();
    expect(shown).toEqual([]);
  });
});
