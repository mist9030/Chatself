/* Skeleton shimmer — uses design token CSS vars */

function S({ w, h, r = 8, style = {} }) {
  return (
    <div style={{
      width: w, height: h, borderRadius: r,
      background: "linear-gradient(90deg, var(--bg3) 25%, var(--bg4) 50%, var(--bg3) 75%)",
      backgroundSize: "200% 100%",
      animation: "shimmer 1.5s infinite",
      flexShrink: 0,
      ...style,
    }}/>
  );
}

export function TopicSkeleton() {
  return (
    <div style={{
      display:"flex", alignItems:"center", gap:13, padding:"12px 16px",
      borderBottom:"1px solid var(--border)",
    }}>
      <S w={50} h={50} r={14}/>
      <div style={{flex:1, display:"flex", flexDirection:"column", gap:7}}>
        <S w="52%" h={13}/>
        <S w="34%" h={11}/>
      </div>
      <S w={26} h={11} r={6}/>
    </div>
  );
}

export function ResourceSkeleton() {
  return (
    <div style={{
      alignSelf:"flex-end", maxWidth:"75%",
      padding:"10px 13px", borderRadius:18,
      background:"var(--bg3)",
      border:"1px solid var(--border)",
      display:"flex", flexDirection:"column", gap:7, minWidth:190,
    }}>
      <S w="78%" h={12}/>
      <S w="58%" h={12}/>
      <S w="22%" h={9} style={{alignSelf:"flex-end"}}/>
    </div>
  );
}

export function TopicSkeletonList({ count = 6 }) {
  return <>{Array.from({ length: count }).map((_, i) => <TopicSkeleton key={i}/>)}</>;
}

export function ResourceSkeletonList({ count = 5 }) {
  return <>{Array.from({ length: count }).map((_, i) => <ResourceSkeleton key={i}/>)}</>;
}
