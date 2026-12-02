// src/app/use-placed.ts
//
// A pop-up placed on the screen (position: fixed) while it is shown, so no
// panel's scroll or strip clips it, and placed again as anything scrolls or
// the window resizes, once a frame at most. place reads the layout and sets
// the pop-up's style; deps say what else moves it. FIND's list (find.tsx)
// and a source tag's detail (source-tag.tsx) use it.

import { useLayoutEffect, type DependencyList } from 'react';

export function usePlaced(shown: boolean, place: () => void, deps: DependencyList = []): void {
  useLayoutEffect(() => {
    if (!shown) return;
    place();
    let raf = 0;
    const soon = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
    window.addEventListener('scroll', soon, true);
    window.addEventListener('resize', soon);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', soon, true); window.removeEventListener('resize', soon); };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the caller's deps say when its place changes; place itself is new each render
  }, [shown, ...deps]);
}
