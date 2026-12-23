import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChatStore } from "./chatStore";
import type { AiSystem } from "./useAiSystem";

export function useChat(system: AiSystem) {
  const ref = useRef(system);
  ref.current = system;
  const [store] = useState(() => new ChatStore(() => ref.current));
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => () => store.stopAll(), [store]);
  return { store, ...state };
}
