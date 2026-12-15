import type { Concept, ConceptEdge } from "../types";
import { conceptState, type ConceptStat } from "../lib/storage";

interface ConceptMapProps {
  concepts: Concept[];
  edges: ConceptEdge[];
  annotationCounts: Record<string, number>;
  stats: Record<string, ConceptStat>;
  selectedConceptId: string | null;
  onSelect: (id: string) => void;
}

function wrapLabel(label: string, maxChars = 15): string[] {
  const words = label.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if ((current + " " + word).length <= maxChars) {
      current += " " + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 2);
}

export function ConceptMap({
  concepts,
  edges,
  annotationCounts,
  stats,
  selectedConceptId,
  onSelect,
}: ConceptMapProps) {
  const byId = new Map(concepts.map((c) => [c.id, c]));

  return (
    <div className="concept-map">
      <svg viewBox="0 0 100 78" role="img" aria-label="Concept map of the paper's main ideas">
        <defs>
          <marker id="cm-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className="cm-arrowhead" />
          </marker>
        </defs>
        <g className="cm-edges">
          {edges.map((edge) => {
            const from = byId.get(edge.from);
            const to = byId.get(edge.to);
            if (!from || !to) return null;
            const mx = (from.x + to.x) / 2;
            const my = (from.y + to.y) / 2 - 1.6;
            const highlighted = selectedConceptId === edge.from || selectedConceptId === edge.to;
            return (
              <g key={`${edge.from}-${edge.to}`} className={`cm-edge${highlighted ? " is-related" : ""}`}>
                <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} markerEnd="url(#cm-arrow)" />
                <text x={mx} y={my} textAnchor="middle">
                  {edge.label}
                </text>
              </g>
            );
          })}
        </g>
        <g>
          {concepts.map((concept) => {
            const state = conceptState(stats[concept.id]);
            const selected = selectedConceptId === concept.id;
            const lines = wrapLabel(concept.label);
            const count = annotationCounts[concept.id] ?? 0;
            return (
              <g
                key={concept.id}
                className={`cm-node cm-${state}${selected ? " is-selected" : ""}`}
                transform={`translate(${concept.x} ${concept.y})`}
                role="button"
                tabIndex={0}
                aria-label={`${concept.label}. ${concept.short}`}
                aria-pressed={selected}
                onClick={() => onSelect(concept.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelect(concept.id);
                  }
                }}
              >
                <title>{`${concept.label}: ${concept.short}`}</title>
                <circle r="3.5" />
                <text className="cm-count" y="0.95" textAnchor="middle">
                  {count}
                </text>
                {lines.map((line, i) => (
                  <text
                    key={i}
                    className="cm-label"
                    x="0"
                    y={5.9 + i * 2.55}
                    textAnchor="middle"
                  >
                    {line}
                  </text>
                ))}
              </g>
            );
          })}
        </g>
      </svg>
      <div className="cm-legend">
        <span><i className="cm-key key-secure" /> secure</span>
        <span><i className="cm-key key-learning" /> learning</span>
        <span><i className="cm-key key-shaky" /> shaky</span>
        <span><i className="cm-key key-unseen" /> unseen</span>
      </div>
      <p className="cm-hint">
        Circle number = how many margin marks touch that concept. Click a node to filter the paper and notes; click again to clear.
      </p>
    </div>
  );
}
