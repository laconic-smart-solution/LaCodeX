import { createContext, useContext, type ReactNode } from 'react';

export interface ChatPreviewHandlers {
  onOpenFile?: (path: string) => void;
  onOpenLink?: (url: string) => void;
}

const ChatPreviewContext = createContext<ChatPreviewHandlers>({});

export function ChatPreviewProvider({
  onOpenFile,
  onOpenLink,
  children,
}: ChatPreviewHandlers & { children: ReactNode }) {
  return (
    <ChatPreviewContext.Provider value={{ onOpenFile, onOpenLink }}>{children}</ChatPreviewContext.Provider>
  );
}

export function useChatPreview(): ChatPreviewHandlers {
  return useContext(ChatPreviewContext);
}
