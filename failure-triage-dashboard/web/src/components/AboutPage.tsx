import type { ReactNode } from 'react';
import { APP_NAME, type AssessmentListItem } from '../api';

/** Landing page shown at launch: what the utility does, plus a shortcut to the latest saved report. Uploading starts from the top-right button. */

const icon = (path: ReactNode) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {path}
  </svg>
);

const FEATURES: Array<{ title: string; text: string; icon: ReactNode }> = [
  {
    title: 'One-click Allure upload',
    text: 'Drop in an allure-results folder or .zip. Every failure is picked up with its error message and steps.',
    icon: icon(<><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></>),
  },
  {
    title: 'AI failure triage',
    text: 'Each failure is classified as an application defect, automation / flaky, environment, test data or a known open defect.',
    icon: icon(<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></>),
  },
  {
    title: 'Playwright MCP re-validation',
    text: 'Approved test cases are re-run from their TestRail / Zephyr steps to tell real bugs from flaky automation.',
    icon: icon(<><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 4v5h-5" /><path d="m9 12 2 2 4-4" /></>),
  },
  {
    title: 'Jira, end to end',
    text: 'Matches failures to open Jira bugs, drafts new bug reports, adds comments and reopens closed bugs that came back.',
    icon: icon(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>),
  },
  {
    title: 'GO / NO-GO / HOLD decision',
    text: 'A release policy turns pass rate, risk score, blockers and business-critical impact into a clear recommendation.',
    icon: icon(<><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" /><path d="m9 12 2 2 4-4" /></>),
  },
  {
    title: 'Waivers & manual verification',
    text: 'Record business waivers or mark a test case as verified by hand; the decision updates instantly, without a re-run.',
    icon: icon(<><path d="M9 11 12 14 20 6" /><path d="M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h11" /></>),
  },
  {
    title: 'Linked test cases',
    text: 'Test case IDs open the case in TestRail; defect IDs open the bug in Jira, right from the dashboard.',
    icon: icon(<><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>),
  },
  {
    title: 'Shareable PDF report',
    text: 'Download the release decision, final outcome chart, blockers and criteria as a PDF for sign-off.',
    icon: icon(<><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8l-5-5Z" /><path d="M14 3v5h5" /><path d="M9 14h6M9 17h4" /></>),
  },
];

const STEPS = ['Upload Allure results', 'AI triages every failure', 'Playwright MCP re-validates', 'Release decision & report'];

export function AboutPage({ latest, reportCount = 0, onOpen }: {
  latest?: AssessmentListItem;
  reportCount?: number;
  onOpen?: (assessmentId: string) => void;
}) {
  return (
    <div className="about" data-testid="about-page">
      <section className="about-hero">
        <div className="about-hero-inner">
          <span className="about-kicker">{APP_NAME}</span>
          <h2>
            From red test runs to a <em>confident release decision</em>
          </h2>
          <p>
            Upload your automation results and get every failure triaged, re-validated with Playwright MCP, linked to Jira and TestRail,
            and rolled up into a GO, NO-GO or HOLD recommendation.
          </p>
          <ol className="about-steps">
            {STEPS.map((s, i) => (
              <li key={s}>
                <span className="about-step-no">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
          {latest && onOpen ? (
            <div className="about-cta about-open">
              <button className="btn about-open-btn" onClick={() => onOpen(latest.id)} data-testid="about-open-latest">
                Open latest report: {latest.build} · {latest.environment} · {latest.decision.replace('_', '-')}
              </button>
              <span>
                {reportCount > 1 ? `${reportCount} saved reports: pick any from the Assessment list at the top. ` : ''}
                Or click <strong>Upload Allure results</strong> for a new one.
              </span>
            </div>
          ) : (
            <p className="about-cta">
              To get started, click <strong>Upload Allure results</strong> at the top right.
            </p>
          )}
        </div>
      </section>
      <section className="about-features">
        {FEATURES.map((f) => (
          <article key={f.title} className="about-feature">
            <span className="about-icon">{f.icon}</span>
            <h3>{f.title}</h3>
            <p>{f.text}</p>
          </article>
        ))}
      </section>
    </div>
  );
}
