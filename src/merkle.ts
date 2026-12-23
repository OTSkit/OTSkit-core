// src/merkle.ts
import { coded } from './coded.js';
import { Timestamp, type Changes, addBranch, atomically, linkBranch } from './timestamp.js';
import { OpAppend, OpPrepend, OpSHA256 } from './ops.js';
import { EmptyMerkleTreeError } from './errors.js';

/**
 * Joins two timestamps into a shared concatenation node and returns the tip
 * `SHA256(left.msg ++ right.msg)`.
 *
 * `left` and `right` are mutated in-place: both end up pointing at the SAME
 * concatenation object (left via `OpAppend(right.msg)`, right via `OpPrepend(left.msg)`),
 * so any attestation sealed above it is reachable from both leaves. Every change is noted
 * in `changes`, for the caller to take back if the batch fails; on its own, a pair that fails
 * is taken back here.
 */
export function catSha256(left: Timestamp, right: Timestamp, changes?: Changes): Timestamp {
  if (!(left instanceof Timestamp) || !(right instanceof Timestamp)) {
    throw coded(new TypeError('catSha256 requires two Timestamps'), 'OTS_INVALID_ARGUMENT');
  }
  if (changes === undefined) {
    return atomically((own) => catSha256(left, right, own));
  }
  // right gets OpPrepend(left.msg) → concatenation node (msg = left.msg ++ right.msg)
  const concat = addBranch(right, new OpPrepend(left.msg), changes);
  // left gets OpAppend(right.msg) pointing at the SAME concat node (cross-link)
  linkBranch(left, new OpAppend(right.msg), concat, changes);
  // SHA256 over the concatenation; this tip moves up to the next round of the tree
  return addBranch(concat, new OpSHA256(), changes);
}

/**
 * Builds a Merkle tree (Merkle-Mountain-Range) from a list of timestamps and
 * returns the root. The input timestamps are mutated in-place: once an
 * attestation is sealed at the root, every leaf holds the full path to it.
 * If the batch fails, every timestamp is left as it was.
 *
 * The pairing algorithm is consensus-critical: do NOT change it. It reproduces
 * the MMR of the original `merkle.js` (each round pairs adjacent elements; an
 * odd leftover passes through untouched to the next round).
 *
 * Throws `OTS_EMPTY_MERKLE_TREE` if the list is empty, and a `TypeError` (`OTS_INVALID_ARGUMENT`)
 * if the argument is not an array of timestamps.
 */
export function makeMerkleTree(timestamps: readonly Timestamp[]): Timestamp {
  const given: unknown = timestamps;
  if (!Array.isArray(given)) {
    throw coded(new TypeError('makeMerkleTree requires an array of Timestamps'), 'OTS_INVALID_ARGUMENT');
  }
  if (timestamps.length === 0) {
    throw new EmptyMerkleTreeError('makeMerkleTree requires at least one timestamp');
  }
  for (const stamp of timestamps) {
    if (!(stamp instanceof Timestamp)) {
      throw coded(new TypeError('makeMerkleTree requires an array of Timestamps'), 'OTS_INVALID_ARGUMENT');
    }
  }

  return atomically((changes) => {
    let round: Timestamp[] = [...timestamps];
    while (round.length > 1) {
      const next: Timestamp[] = [];
      for (let i = 0; i < round.length; i += 2) {
        if (i + 1 < round.length) {
          next.push(catSha256(round[i]!, round[i + 1]!, changes));
        } else {
          next.push(round[i]!); // odd leftover: passes through untouched to the next round
        }
      }
      round = next;
    }
    return round[0]!;
  });
}
