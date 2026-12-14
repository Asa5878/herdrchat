import { router } from 'expo-router';

import { isSplitDevice } from '@/components/AdaptiveColumns';
import type { TerminalRowParams } from '@/lib/terminal/listRows';
import { chatSelectionOf, terminalOf, useChatSelection } from '@/state/chatSelection';

/**
 * What `app/chat/terminal` is opened with. The same fields a terminal row
 * hands over (`terminalRowParams` in `src/lib/terminal/listRows.ts`).
 */
export type TerminalRouteParams = TerminalRowParams;

/**
 * Opens a pane's terminal. On a phone it is pushed over what opened it: a
 * chat, or the chats. On iPad and an iPhone Duo (`isSplitDevice`) it is the
 * detail beside the chats, as a chat is
 * (`openChat`), even in a narrow window: it replaces whatever detail was open,
 * and remembers the chat it replaced so its Back brings that chat back. A
 * terminal that replaces a terminal (its own row tapped again, or another
 * pane's) carries that one's chat forward: a tap that changes nothing on
 * screen must not erase where Back goes. Read
 * from the store here, so a caller (a row, a chat's header) need not know.
 */
export function openTerminal(params: TerminalRouteParams) {
  if (isSplitDevice()) {
    const selection = useChatSelection.getState();
    selection.showTerminal({
      connectionId: params.connectionId,
      paneId: params.paneId,
      terminalId: terminalIdParam(params.terminalId),
      paneKind: params.kind,
      title: params.title,
      from: terminalOf(selection.detail)?.from ?? chatSelectionOf(selection.detail),
    });
    // Also dismiss a sheet or a deep-linked screen above the root chats.
    router.dismissTo('/');
  }
  else router.push({ pathname: '/chat/terminal', params: { ...params } });
}

/** The route's terminal id back as the screen takes it: `''` (none sent) is null. */
export function terminalIdParam(value: string | undefined): string | null {
  return value !== undefined && value !== '' ? value : null;
}
