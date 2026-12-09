import { useLocation, useNavigate } from 'react-router';

export type BuilderTab = 'chat' | 'preview';

/** Tab state lives in the URL hash so the back button returns to chat (F6.3.3). */
export function useTabHash(): [BuilderTab, (tab: BuilderTab) => void] {
  const location = useLocation();
  const navigate = useNavigate();
  const tab: BuilderTab = location.hash === '#preview' ? 'preview' : 'chat';

  const setTab = (next: BuilderTab) => {
    void navigate(
      { ...location, hash: next === 'preview' ? '#preview' : '' },
      { replace: next === 'chat' },
    );
  };

  return [tab, setTab];
}
