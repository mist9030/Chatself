import { Component } from "react";

export default class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError:false, error:null, info:null }; }
  static getDerivedStateFromError(error) { return { hasError:true, error }; }
  componentDidCatch(error, info) {
    console.error("Chatself ErrorBoundary:", error, info);
    this.setState({ info });
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div style={{
        height:"100dvh", display:"flex", flexDirection:"column",
        alignItems:"center", justifyContent:"center",
        background:"var(--bg)",
        backgroundImage:"var(--aurora-1),var(--aurora-2)",
        padding:32, textAlign:"center", gap:18, overflowY:"auto",
      }}>
        <div style={{
          width:88, height:88, borderRadius:28,
          background:"var(--red-bg)",
          border:"1px solid rgba(239,68,68,0.20)",
          display:"flex", alignItems:"center", justifyContent:"center", fontSize:38,
          boxShadow:"0 8px 32px rgba(239,68,68,0.15)",
        }}>⚠️</div>
        <p style={{fontSize:22,fontWeight:900,color:"var(--text)",letterSpacing:"-0.5px"}}>Something went wrong</p>
        <p style={{fontSize:14,color:"var(--text3)",lineHeight:1.65,maxWidth:280}}>
          An unexpected error occurred. Your data is safe.
        </p>
        <button onClick={()=>window.location.reload()} style={{
          padding:"13px 32px",
          background:"linear-gradient(135deg, var(--green), var(--green-deep))",
          color:"#fff", border:"none", borderRadius:"var(--r-sm)",
          fontSize:15, fontWeight:700, cursor:"pointer",
          boxShadow:"0 4px 20px rgba(5,150,105,0.40)",
          marginTop:4,
        }}>Reload App</button>
        <button onClick={()=>this.setState({hasError:false,error:null,info:null})} style={{
          padding:"10px 24px", background:"var(--glass)",
          color:"var(--text3)", border:"1.5px solid var(--glass-border)",
          borderRadius:"var(--r-sm)", fontSize:14, fontWeight:600, cursor:"pointer",
        }}>Try Again</button>

        {/* Temporary debug panel — shows the real error so a crash can be
            diagnosed from a screenshot on mobile, where devtools aren't
            available. Safe to remove once the underlying bugs are fixed. */}
        <details style={{marginTop:10,maxWidth:340,width:"100%",textAlign:"left"}}>
          <summary style={{fontSize:12,color:"var(--text4)",cursor:"pointer",fontWeight:600}}>
            Show error details (for debugging)
          </summary>
          <div style={{marginTop:8,padding:"10px 12px",background:"var(--bg2)",
            border:"1px solid var(--border)",borderRadius:10,fontSize:11,
            color:"var(--red)",fontFamily:"monospace",whiteSpace:"pre-wrap",
            maxHeight:200,overflowY:"auto",wordBreak:"break-word"}}>
            {String(this.state.error?.message || this.state.error || "Unknown error")}
            {this.state.error?.stack ? "\n\n" + this.state.error.stack : ""}
          </div>
        </details>
      </div>
    );
  }
}