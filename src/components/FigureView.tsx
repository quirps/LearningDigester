import { useEffect, useRef, useState } from "react";
import type { FigureSpec } from "../types";

interface FigureViewProps {
  spec: FigureSpec;
}

export function FigureView({ spec }: FigureViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setError("");
    (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "base",
          fontFamily: '"Segoe UI", system-ui, sans-serif',
          themeVariables: {
            background: "#fbfaf6",
            primaryColor: "#eaf1f7",
            primaryBorderColor: "#5b84a8",
            primaryTextColor: "#1e242b",
            lineColor: "#7b8794",
            secondaryColor: "#f6efe2",
            tertiaryColor: "#f1ede5",
            fontSize: "13px",
          },
          flowchart: { curve: "basis", htmlLabels: true, padding: 12, nodeSpacing: 28, rankSpacing: 34 },
        });
        const id = `fig-${spec.id}-${Math.random().toString(36).slice(2)}`;
        const { svg } = await mermaid.render(id, spec.mermaid);
        if (cancelled || !hostRef.current) return;
        hostRef.current.innerHTML = svg;
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [spec]);

  return (
    <article className="figure-card">
      <header className="figure-head">
        <div>
          <div className="eyebrow">Generated figure</div>
          <h3>{spec.title}</h3>
        </div>
      </header>
      <div className="mermaid-host" ref={hostRef} aria-label={spec.title} />
      {error && (
        <div className="figure-fallback">
          <p>Diagram renderer failed; showing the source instead.</p>
          <pre>{spec.mermaid}</pre>
        </div>
      )}
      <p className="figure-caption">{spec.caption}</p>
    </article>
  );
}
