import { musicFolderUrl, MUSIC_FOLDER, releaseNoun } from '../../utils/dropRelease';
import { onlineFiles } from '../../utils/dropOnline';
import type { StartDraft } from '../../utils/startFeeds';
import { TextField } from '../start/fields';
import type { DropStepProps } from './SongsStep';

/** Page 2: one address from the artist, and MSP writes all the others. */
export function PlaceStep({ r, set, draft, error, wrong }: DropStepProps & { draft: StartDraft; error?: string; wrong: boolean }) {
  return (
    <>
      <p className="start-lead">Your music goes on your own website. You upload one folder, and MSP does not keep a copy.</p>
      <TextField name="site" label="What is the address of your website?" kind="url" value={r.site} error={error} placeholder="https://yourwebsite.com"
        hint="Or the address of a folder there, if your website gives you one for your files." onChange={site => set({ site })} />
      {!wrong && (
        <section className="start-card drop-addresses">
          <h2>Your folder <code>{MUSIC_FOLDER}</code> will be at</h2>
          <p><code>{musicFolderUrl(r.site)}</code></p>
          <details>
            <summary>See the address of each file</summary>
            <ul>{onlineFiles(draft).map(({ url, label }) => <li key={url}><span>{label}</span><code>{url}</code></li>)}</ul>
          </details>
        </section>
      )}
      <details className="start-details">
        <summary>No website yet?</summary>
        <p>You can use storage that you own, with your own web name. Cloudflare R2 is one, and the first 10 GB are free. <a href="/start/r2" target="_blank" rel="noopener noreferrer">Read the guide for R2</a>, then come back with your address. Keep this page open: your {releaseNoun(r)} is only here until you download it.</p>
      </details>
    </>
  );
}
