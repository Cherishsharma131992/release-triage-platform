import { useState } from 'react';
import { knownOpenDefectCount, type Assessment } from '../api';
import { Collapsible } from './Collapsible';

export type FailureFilter =
  | 'ALL'
  | 'KNOWN_OPEN_DEFECT'
  | 'NEW_NO_JIRA'
  | 'GENUINE'
  | 'AUTOMATION_FLAKY'
  | 'ENVIRONMENT'
  | 'TEST_DATA'
  | 'INCONCLUSIVE';

type Card = { key: FailureFilter; label: string; value: number; tone: string };

/** The kinds of "new failure without Jira", shown under that category. */
const NEW_FAILURE_KINDS: FailureFilter[] = ['GENUINE', 'AUTOMATION_FLAKY', 'ENVIRONMENT', 'TEST_DATA', 'INCONCLUSIVE'];

export function ClassificationPanel({
  a,
  filter,
  onFilter,
  open,
  onToggle,
}: {
  a: Assessment;
  filter: FailureFilter;
  onFilter: (f: FailureFilter) => void;
  open: boolean;
  onToggle: () => void;
}) {
  const c = a.categoryCounts;
  const known = knownOpenDefectCount(c);
  const kinds: Card[] = [
    { key: 'GENUINE', label: 'Potential genuine app defects', value: c.potentialGenuineDefects, tone: 'red' },
    { key: 'AUTOMATION_FLAKY', label: 'Automation / flaky / timing', value: c.automationOrFlaky, tone: 'amber' },
    { key: 'ENVIRONMENT', label: 'Environment / infrastructure', value: c.environment, tone: 'purple' },
    { key: 'TEST_DATA', label: 'Test data', value: c.testData, tone: 'teal' },
    { key: 'INCONCLUSIVE', label: 'Inconclusive', value: c.inconclusive, tone: 'gray' },
  ];
  const [showKinds, setShowKinds] = useState(false);
  // A selected kind keeps its breakdown open.
  const kindsOpen = showKinds || NEW_FAILURE_KINDS.includes(filter);

  const pick = (key: FailureFilter) => onFilter(filter === key ? 'ALL' : key);
  const pickNew = () => {
    if (filter === 'NEW_NO_JIRA') {
      onFilter('ALL');
      setShowKinds(false);
    } else {
      onFilter('NEW_NO_JIRA');
      setShowKinds(true);
    }
  };

  return (
    <Collapsible
      id="classification"
      title="Failure classification"
      summary={`${known} known open Jira ${known === 1 ? 'defect' : 'defects'} · ${c.newWithoutJira} new without Jira`}
      open={open}
      onToggle={onToggle}
    >
      <div className="classtop">
        <button
          className={`classcard tone-blue ${filter === 'KNOWN_OPEN_DEFECT' ? 'active' : ''}`}
          onClick={() => pick('KNOWN_OPEN_DEFECT')}
          data-testid="class-KNOWN_OPEN_DEFECT"
          title="Failures already tracked by an open Jira defect. Click to list them in Failures."
        >
          <span className="classval">{known}</span>
          <span className="classlabel">Known open Jira defects</span>
        </button>
        <div className={`classnew ${kindsOpen ? 'expanded' : ''}`}>
          <div className="classnew-head">
            <button
              className={`classcard tone-slate ${filter === 'NEW_NO_JIRA' ? 'active' : ''}`}
              onClick={pickNew}
              data-testid="class-NEW_NO_JIRA"
              title="Failures with no Jira issue yet. Click to list them in Failures and see what kind of failure they are."
            >
              <span className="classval">{c.newWithoutJira}</span>
              <span className="classlabel">New failures without Jira</span>
            </button>
            <button
              type="button"
              className="btn ghost small classnew-toggle"
              aria-expanded={kindsOpen}
              aria-controls="new-failure-kinds"
              onClick={() => setShowKinds(!kindsOpen)}
              disabled={NEW_FAILURE_KINDS.includes(filter)}
              data-testid="class-new-toggle"
            >
              <span className="chevron" aria-hidden="true">▸</span> {kindsOpen ? 'Hide breakdown' : 'Show breakdown'}
            </button>
          </div>
          {kindsOpen && (
            <div id="new-failure-kinds" className="classkinds" data-testid="class-kinds">
              {kinds.map((card) => (
                <button
                  key={card.key}
                  className={`classcard sub tone-${card.tone} ${filter === card.key ? 'active' : ''}`}
                  onClick={() => pick(card.key)}
                  data-testid={`class-${card.key}`}
                >
                  <span className="classval">{card.value}</span>
                  <span className="classlabel">{card.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </Collapsible>
  );
}
