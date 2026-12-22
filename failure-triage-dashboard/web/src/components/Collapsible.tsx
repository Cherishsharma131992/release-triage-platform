import type { ReactNode } from 'react';

export type SectionId = 'health' | 'validation' | 'classification' | 'failures' | 'defects';

/** Dashboard section that opens and closes from its header. The summary stays visible when it is closed. */
export function Collapsible({
  id,
  title,
  summary,
  open,
  onToggle,
  actions,
  children,
}: {
  id: SectionId;
  title: ReactNode;
  summary?: ReactNode;
  open: boolean;
  onToggle: () => void;
  /** Buttons on the right of the header; shown whether the section is open or not. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`card collapsible ${open ? 'open' : ''}`} data-testid={`section-${id}`}>
      <div className="collapsible-head">
        <h3>
          <button
            type="button"
            className="collapsible-toggle"
            aria-expanded={open}
            aria-controls={`section-body-${id}`}
            onClick={onToggle}
            data-testid={`section-toggle-${id}`}
            title={open ? 'Collapse' : 'Expand'}
          >
            <span className="chevron" aria-hidden="true">▸</span>
            <span>{title}</span>
          </button>
        </h3>
        {summary && <span className="collapsible-summary">{summary}</span>}
        {actions && <div className="card-actions">{actions}</div>}
      </div>
      {open && (
        <div id={`section-body-${id}`} className="collapsible-body">
          {children}
        </div>
      )}
    </section>
  );
}
