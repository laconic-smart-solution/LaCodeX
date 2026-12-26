import { createContext, useContext } from 'react';
import type { SessionEventEnvelope } from '@/realtime/types';

/** What the page around a transcript can do with one message. A missing action is not in the menu. */
export interface MessageActions {
  attach?: (content: string) => void;
  focusComposer?: () => void;
  togglePin?: (event: SessionEventEnvelope, label: string) => void;
  pinned?: ReadonlySet<string>;
  fork?: (event: SessionEventEnvelope) => void;
  forking?: boolean;
  /** The one message that Tab stops at. */
  tabStop?: string;
}

export const MessageActionsContext = createContext<MessageActions>({});

export const useMessageActionsContext = () => useContext(MessageActionsContext);
