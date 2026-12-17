// The fee row of the host a release was copied from (docs/studio-parity.md).
//
// Studio (rc.41): "When the source host takes a fee, Review names the fee and
// offers Leave out the fee." MSP does the same after an import: it names each
// fee row it knows, and the artist chooses. Nothing changes without a press.
//
// What counts as a host's fee row comes from real feeds (the move tour's
// survey, 2026-12-06, and Music Index Studio's Wavlake guide):
// - Wavlake: a lightning address row "wavlake@wavlake.com" (10 % in the guide).
//   The older Wavlake row "<artist> via Wavlake" at 100 % to Wavlake's node is
//   NOT a fee: it is the artist's own payment route, so it is never touched here.
// - Fountain: "boostbot@fountain.fm".
// - Epoch Radio: "epochhosting@epochwallet.xyz", "epoch-radio-features@epochwallet.xyz".
// - Any row a feed marks fee="true".
//
// Pure and node-safe.
import type { Album, ValueBlock, ValueRecipient } from '../../types/feed';

interface FeeHost {
  label: string;
  /** Fee addresses, lower case. */
  addresses: string[];
  /** Row names that are the host's own fee row, lower case and exact. */
  names: string[];
}

export const FEE_HOSTS: FeeHost[] = [
  { label: 'Wavlake', addresses: ['wavlake@wavlake.com'], names: ['wavlake'] },
  { label: 'Fountain', addresses: ['boostbot@fountain.fm'], names: ['fountain'] },
  {
    label: 'Epoch Radio',
    addresses: ['epochhosting@epochwallet.xyz', 'epoch-radio-features@epochwallet.xyz'],
    names: ['epoch radio hosting', 'epoch radio services'],
  },
];

/** The host whose fee row this is, "a fee row" for fee="true" from another source, or null. */
export function feeRowHost(recipient: ValueRecipient): string | null {
  const address = recipient.address.trim().toLowerCase();
  const name = recipient.name.trim().toLowerCase();
  const host = FEE_HOSTS.find(h => h.addresses.includes(address) || h.names.includes(name));
  if (host) return host.label;
  return recipient.fee ? (recipient.name.trim() || 'Fee') : null;
}

/** One fee row, found in the album block and in each track block that has it. */
export interface HostFee {
  host: string;
  name: string;
  address: string;
  /** The share of each block it is in, as a percent of that block's total, rounded. */
  percents: number[];
  inAlbum: boolean;
  trackIds: string[];
}

function sharePercent(block: ValueBlock, recipient: ValueRecipient): number {
  const total = block.recipients.reduce((sum, r) => sum + (Number.isFinite(r.split) ? r.split : 0), 0);
  return total > 0 ? Math.round((recipient.split / total) * 100) : 0;
}

function isEffective(block: ValueBlock | undefined): block is ValueBlock {
  return !!block && block.recipients.length > 0;
}

/** Every host fee row in the album and its tracks, one entry per address. */
export function findHostFees(album: Pick<Album, 'value' | 'tracks'>): HostFee[] {
  const byKey = new Map<string, HostFee>();
  const visit = (block: ValueBlock | undefined, trackId: string | null) => {
    if (!isEffective(block)) return;
    for (const recipient of block.recipients) {
      const host = feeRowHost(recipient);
      if (!host) continue;
      const key = `${recipient.address.trim().toLowerCase()}|${recipient.name.trim().toLowerCase()}`;
      const fee = byKey.get(key) ?? {
        host,
        name: recipient.name,
        address: recipient.address,
        percents: [],
        inAlbum: false,
        trackIds: [],
      };
      const percent = sharePercent(block, recipient);
      if (!fee.percents.includes(percent)) fee.percents.push(percent);
      if (trackId === null) fee.inAlbum = true;
      else if (!fee.trackIds.includes(trackId)) fee.trackIds.push(trackId);
      byKey.set(key, fee);
    }
  };
  visit(album.value, null);
  for (const track of album.tracks) {
    if (track.overrideValue) visit(track.value, track.id);
  }
  return [...byKey.values()];
}

/** "Wavlake fee, 10 %" or "Wavlake fee, 5–10 %". */
export function describeFee(fee: HostFee): string {
  const sorted = [...fee.percents].sort((a, b) => a - b);
  const range = sorted.length > 1 ? `${sorted[0]}–${sorted[sorted.length - 1]} %` : `${sorted[0] ?? 0} %`;
  return `${fee.host} fee, ${range}`;
}

function withoutFees(block: ValueBlock | undefined): { block: ValueBlock | undefined; kept: boolean } {
  if (!isEffective(block)) return { block, kept: false };
  const rest = block.recipients.filter(r => !feeRowHost(r));
  if (rest.length === block.recipients.length) return { block, kept: false };
  // Never leave a block with no one to pay: a block of only fee rows stays as it is.
  if (rest.length === 0) return { block, kept: true };
  return { block: { ...block, recipients: rest }, kept: false };
}

/**
 * The album with every host fee row left out, in the album block and in each
 * track's own block. The other rows keep their splits (a split is a share, so
 * the rest take the fee's part). Returns how many blocks were left as they
 * are because the fee was the only row.
 */
export function leaveOutHostFees<T extends Pick<Album, 'value' | 'tracks'>>(album: T): { album: T; keptBlocks: number } {
  let keptBlocks = 0;
  const top = withoutFees(album.value);
  if (top.kept) keptBlocks++;
  const tracks = album.tracks.map(track => {
    if (!track.overrideValue) return track;
    const result = withoutFees(track.value);
    if (result.kept) keptBlocks++;
    return result.block === track.value ? track : { ...track, value: result.block };
  });
  return { album: { ...album, value: top.block ?? album.value, tracks }, keptBlocks };
}
