import { DemoBar } from './parts';

export function IndexPage() {
  return (
    <div className="start-page">
      <DemoBar index />
      <main className="ws-main ws-narrow">
        <h1>MSP for beginners: the try-outs</h1>
        <p className="start-lead">Start with number 1: it has the new storage step. MSP hosts nothing, and the artist hosts the music without knowing the word.</p>
        <div className="start-cards">
          <a className="start-card ws-door" href="/drop"><h2>1. Drop your songs</h2><p>Start with the files on your computer. MSP fills in the rest.</p><span>Open ›</span></a>
          <a className="start-card ws-door" href="/sample"><h2>2. Change a finished album</h2><p>Start with a sample that plays. Click each part and make it yours.</p><span>Open ›</span></a>
        </div>
        <h2>To compare</h2>
        <ul className="ws-links">
          <li><a href="https://msp-2-0-git-start-preview-chadfs-projects.vercel.app/start" target="_blank" rel="noopener noreferrer">Six short pages (the first release setup, #253) ↗</a></li>
          <li><a href="/editor">The present editor, as a try-out copy that sends nothing</a></li>
          <li><a href="https://musicsideproject.com" target="_blank" rel="noopener noreferrer">The real MSP ↗</a></li>
        </ul>
      </main>
    </div>
  );
}
