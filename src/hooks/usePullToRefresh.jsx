import { useRef, useState, useCallback } from "react";

/**
 * usePullToRefresh — attach to a scrollable container.
 * Returns { pullProps, PullIndicator }
 */
export default function usePullToRefresh(onRefresh) {
  const startY    = useRef(null);
  const [pull, setPull] = useState(0);   // 0..80 px of pull
  const [refreshing, setRefreshing] = useState(false);
  const containerRef = useRef(null);

  const onTouchStart = useCallback(e => {
    const el = containerRef.current;
    if (el && el.scrollTop === 0) startY.current = e.touches[0].clientY;
  }, []);

  const onTouchMove = useCallback(e => {
    if (startY.current === null) return;
    const dy = e.touches[0].clientY - startY.current;
    if (dy > 0) setPull(Math.min(dy * 0.4, 80));
  }, []);

  const onTouchEnd = useCallback(async () => {
    if (pull >= 60 && !refreshing) {
      setRefreshing(true);
      setPull(60);
      await onRefresh?.();
      setRefreshing(false);
    }
    setPull(0);
    startY.current = null;
  }, [pull, refreshing, onRefresh]);

  const PullIndicator = () => (
    (pull > 0 || refreshing) ? (
      <div style={{
        position:"absolute", top:0, left:0, right:0,
        height: refreshing ? 48 : pull,
        display:"flex", alignItems:"center", justifyContent:"center",
        background:"var(--bg)", zIndex:10,
        transition: refreshing ? "none" : "height 0.05s",
        overflow:"hidden",
      }}>
        {refreshing
          ? <div className="splash-spinner" style={{width:20,height:20,borderWidth:2}}/>
          : <div style={{opacity: pull/60, transform:`scale(${pull/60})`, transition:"none", fontSize:18}}>↓</div>
        }
      </div>
    ) : null
  );

  return {
    containerRef,
    pullProps: { onTouchStart, onTouchMove, onTouchEnd },
    PullIndicator,
    refreshing,
  };
}
