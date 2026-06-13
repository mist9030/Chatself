import { useNavigate } from "react-router-dom";

export default function NotFound() {
  const navigate = useNavigate();
  return (
    <div style={{
      height:"100dvh", display:"flex", flexDirection:"column",
      alignItems:"center", justifyContent:"center",
      background:"var(--bg)",
      backgroundImage:"var(--aurora-1),var(--aurora-3)",
      padding:32, textAlign:"center", gap:16,
    }}>
      <div style={{
        width:88, height:88, borderRadius:28,
        background:"var(--glass)",
        border:"1px solid var(--glass-border)",
        display:"flex", alignItems:"center", justifyContent:"center",
        fontSize:38, boxShadow:"0 8px 32px rgba(99,102,241,0.12)",
      }}>🧭</div>
      <p style={{fontSize:26,fontWeight:900,color:"var(--text)",letterSpacing:"-0.6px"}}>404</p>
      <p style={{fontSize:16,fontWeight:700,color:"var(--text2)"}}>Page not found</p>
      <p style={{fontSize:14,color:"var(--text3)",lineHeight:1.6,maxWidth:260}}>
        This page doesn't exist or the link may have expired.
      </p>
      <button onClick={()=>navigate("/",{replace:true})} style={{
        padding:"14px 36px",
        background:"linear-gradient(135deg, var(--green), var(--green-deep))",
        color:"#fff", border:"none", borderRadius:"var(--r-sm)",
        fontSize:15, fontWeight:700, cursor:"pointer",
        boxShadow:"0 4px 20px rgba(5,150,105,0.40)", marginTop:8,
      }}>Go Home</button>
    </div>
  );
}
