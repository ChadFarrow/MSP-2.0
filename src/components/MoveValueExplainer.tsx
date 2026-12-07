import type { MoveValueOutcome } from '../utils/moveTour';
import '../pages/move.css';

/**
 * Tells the artist what the move tour did to the Value Block, in the Value Block section. Shown only
 * when the tour changed it. The wording is Chad's (2026-12-06), adjusted when no wallet was left or
 * when there are several wallets.
 */
export function MoveValueExplainer({ outcome, cleared = 0, hostLabel }: { outcome: MoveValueOutcome; cleared?: number; hostLabel: string }) {
  if (outcome === 'unchanged') return null;
  return (
    <div className="move-explainer" role="note">
      <p className="move-explainer-title">Your value block has been updated.</p>
      {outcome === 'single' && (
        <p>
          We removed your previous host splits, if there were any, and set your wallet to 98%. We added two
          optional 1% splits, one for Music Side Project and one for podcastindex.org. You can add more
          recipient splits. To remove either 1% split, click its red X.
        </p>
      )}
      {outcome === 'wallet' && (
        <p>
          We removed your previous host splits. No wallet of yours was left, so add yours below. When you add
          your first wallet, MSP adds two optional 1% splits, one for Music Side Project and one for
          podcastindex.org. You can remove either one with its red X.
        </p>
      )}
      {outcome === 'multi' && (
        <p>
          We removed your previous host splits, and we added two optional 1% splits, one for Music Side Project
          and one for podcastindex.org. We did not change the percentages of your own wallets. Change them so they
          add up to 98%. You can add more recipient splits. To remove either 1% split, click its red X.
        </p>
      )}
      {cleared > 0 && (
        <p>
          {cleared === 1 ? 'One wallet was' : `${cleared} wallets were`} on a {hostLabel} address. That address stops working once your feed leaves {hostLabel}, so we
          cleared it and kept its split. Add a new address in the orange row{cleared === 1 ? '' : 's'}.
        </p>
      )}
    </div>
  );
}
