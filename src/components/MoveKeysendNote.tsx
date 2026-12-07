import { useState } from 'react';
import { isLightningAddress, type MoveKeysendWallet } from '../utils/moveTour';
import '../pages/move.css';

/**
 * The move tour's suggestion for a keysend wallet (a node public key with a custom key and value). It
 * changes nothing by itself: the artist may type a Lightning address, or leave the wallet as it is
 * (Chad, 2026-12-06).
 */
export function MoveKeysendNote({ wallets, onApply }: { wallets: MoveKeysendWallet[]; onApply: (nodeKey: string, address: string) => void }) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  if (wallets.length === 0) return null;
  return (
    <div className="move-explainer move-keysend" role="note">
      <p className="move-explainer-title">We prefer a Lightning address.</p>
      <p>
        {wallets.length === 1 ? 'One wallet in this feed uses' : `${wallets.length} wallets in this feed use`} a node
        public key (keysend). It works, and we did not change it. A Lightning address, like one from Alby Hub, is
        easier for apps to use. If you have one, enter it below. Its name and split stay the same. Or leave the
        wallet as it is.
      </p>
      {wallets.map(w => {
        const value = typed[w.address] ?? '';
        const valid = isLightningAddress(value);
        const id = `move-keysend-${w.address.slice(0, 12)}`;
        return (
          <div key={w.address} className="move-keysend-row">
            <label className="move-label" htmlFor={id}>
              Lightning address for {w.name || 'this wallet'} <span className="move-keysend-key">({w.address.slice(0, 8)}…{w.address.slice(-6)})</span>
            </label>
            <div className="move-keysend-inputs">
              <input
                id={id}
                className="form-input"
                type="text"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="you@getalby.com"
                value={value}
                onChange={e => setTyped(prev => ({ ...prev, [w.address]: e.target.value }))}
              />
              <button type="button" className="btn btn-secondary" disabled={!valid} onClick={() => onApply(w.address, value.trim())}>
                Use this address
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
