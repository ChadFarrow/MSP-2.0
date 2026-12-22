import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createStartDraft, editDraft, furthestStep, START_STEPS, stepProblems, type StartDraft, type StartStep } from '../utils/startFeeds';
import { startDraftStorage } from '../utils/storage';
import type { StepProps } from './start/fields';
import { CheckStep, OnlineStep } from './start/finish';
import { NeedStep, SongStep, SupportStep, YouStep } from './start/steps';
import './start.css';

// The 192px logo in public/, never assets/msp-logo.png (1.8 MB, see CLAUDE.md).
const mspLogo = '/msp-logo-192.png';

const TITLES: Record<StartStep, string> = {
  need: 'What you need',
  you: 'Artist info',
  song: 'Your song',
  support: 'Support',
  check: 'Check and download',
  online: 'Put them online'
};

const stepIndex = (step: StartStep): number => START_STEPS.indexOf(step);
const hashStep = (): StartStep | undefined => START_STEPS.find(step => step === window.location.hash.slice(1));

/** The page that was asked for, but never one past the first page that still needs an answer. */
const reachable = (asked: StartStep, draft: StartDraft): StartStep => {
  const furthest = furthestStep(draft);
  return stepIndex(asked) > stepIndex(furthest) ? furthest : asked;
};

/**
 * The first release setup: one song, in six short pages, to a song feed and a publisher
 * feed ("your artist page") that the artist puts online. MSP stores nothing and asks for
 * no sign-in. Hidden for now: nothing links here.
 * Design: docs/superpowers/specs/2026-12-21-first-release-setup-design.md.
 */
export function StartPage() {
  const [draft, setDraft] = useState<StartDraft>(() => startDraftStorage.load() ?? createStartDraft(navigator.language));
  // Chosen when the address changes, not at each render: an answer must not move the page.
  const [step, setStep] = useState<StartStep>(() => reachable(hashStep() ?? draft.step, draft));
  const [tried, setTried] = useState<StartStep | null>(null);
  const [stored, setStored] = useState(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstDraft = useRef(draft);

  const furthest = furthestStep(draft);
  const number = stepIndex(step) + 1;

  const update = useCallback<StepProps['update']>(change =>
    setDraft(now => editDraft(now, typeof change === 'function' ? change(now) : change)), []);

  useEffect(() => {
    // A visitor who only looks gets a new draft, with a new date, next time.
    if (draft === firstDraft.current && step === 'need') return;
    const timer = window.setTimeout(() => setStored(startDraftStorage.save({ ...draft, step })));
    return () => window.clearTimeout(timer);
  }, [draft, step]);

  useEffect(() => {
    const onHash = () => {
      const target = reachable(hashStep() ?? 'need', draft);
      if (window.location.hash !== `#${target}`) window.history.replaceState(null, '', `#${target}`);
      setStep(target);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [draft]);

  const done = step === 'online' && draft.told.song !== 'no' && draft.told.artist !== 'no';
  const sure = draft.told.song === 'yes' && draft.told.artist === 'yes';
  const title = done ? (sure ? 'Done' : 'Sent, but not certain') : TITLES[step];
  const shown = useRef(title);
  useEffect(() => {
    document.title = `${title} - Your first song - MSP 2.0`;
    if (window.location.hash !== `#${step}`) window.history.replaceState(null, '', `#${step}`);
    if (shown.current === title) return;
    shown.current = title;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [step, title]);

  const problems = stepProblems(draft, step);
  const errors = tried === step ? Object.fromEntries(problems.map(({ field, message }) => [field, message]).reverse()) : {};

  const attempt = () => {
    if (problems.length === 0) return true;
    setTried(step);
    // After the render: a field can appear only now.
    window.requestAnimationFrame(() => document.getElementById(`start-${problems[0].field}`)?.focus());
    return false;
  };

  const next = (event: FormEvent) => {
    event.preventDefault();
    if (step === 'online' || !attempt()) return;
    window.location.hash = START_STEPS[number];
  };

  const startAgain = () => {
    if (!window.confirm('Take out all your answers? A new start makes a new artist page. If you have one online already, do not upload the new one over it: your first song would lose its artist page.')) return;
    startDraftStorage.clear();
    const fresh = createStartDraft(navigator.language);
    firstDraft.current = fresh;
    setDraft(fresh);
    setTried(null);
    // At once: from the "Done" page the new heading would write the old step into the address again.
    setStep('need');
    window.location.hash = 'need';
  };

  const props: StepProps = { draft, update, errors, attempt };
  return (
    <div className="start-page">
      <header className="start-header">
        <img src={mspLogo} alt="" width={40} height={40} />
        <span className="start-brand">Your first song</span>
        <a href="/">Go to the full editor</a>
      </header>
      <main className="start-main">
        <nav aria-label="Pages">
          <ol className="start-steps">
            {START_STEPS.map((name, i) => {
              const state = i + 1 < number ? 'done' : i + 1 === number ? 'now' : 'next';
              const open = i <= stepIndex(furthest);
              return (
                <li key={name} className={`start-step-${state}`}>
                  {open ? <a href={`#${name}`} aria-current={state === 'now' ? 'step' : undefined}>{TITLES[name]}</a> : <span>{TITLES[name]}</span>}
                </li>
              );
            })}
          </ol>
        </nav>
        <form onSubmit={next} noValidate>
          <p className="start-count">Step {number} of {START_STEPS.length}</p>
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          {!stored && <p className="start-note" role="alert">This browser does not keep your answers. Finish before you close the page.</p>}
          {step === 'need' && <NeedStep />}
          {step === 'you' && <YouStep {...props} />}
          {step === 'song' && <SongStep {...props} />}
          {step === 'support' && <SupportStep {...props} />}
          {step === 'check' && <CheckStep {...props} />}
          {step === 'online' && <OnlineStep {...props} />}
          <div className="start-nav">
            {step !== 'need' && <a className="btn btn-secondary" href={`#${START_STEPS[number - 2]}`}>Back</a>}
            {step !== 'online' && <button type="submit" className="btn btn-primary">Next</button>}
          </div>
        </form>
        <footer className="start-footer">
          {step !== 'need' && <button type="button" className="start-link" onClick={startAgain}>Start again with empty answers</button>}
        </footer>
      </main>
    </div>
  );
}
