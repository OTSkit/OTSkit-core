// test/hashes/keccak256.test.ts
import { describe, it, expect } from 'vitest';
import { keccak_256 } from '@noble/hashes/sha3.js'; // test oracle ONLY; not a runtime dependency
import { keccak256 } from '../../src/hashes/keccak256.js';
import { bytesToHex, hexToBytes, textToBytes } from '../../src/utils.js';

const hex = (msgHex: string) => bytesToHex(keccak256(hexToBytes(msgHex)));

// Official vectors: ShortMsgKAT_256.txt of the Keccak team's round-3 package
// (https://keccak.team/obsolete/KeccakKAT-3.zip). `Len` there is in bits.
describe('keccak256', () => {
  it('hashes the empty message to the original Keccak-256 digest, not the SHA3-256 one', () => {
    expect(hex('')).toBe('c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  });
  it('hashes a one-byte message (KAT Len = 8)', () => {
    expect(hex('cc')).toBe('eead6dbfc7340a56caedc044696a168870549a6a7f6f56961e84a54bd9970b8a');
  });
  it('hashes "abc"', () => {
    expect(bytesToHex(keccak256(textToBytes('abc')))).toBe(
      '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45',
    );
  });
  it('puts both padding bits in the same byte when the message is one byte short of a block (KAT Len = 1080)', () => {
    expect(
      hex(
        'b771d5cef5d1a41a93d15643d7181d2a2ef0a8e84d91812f20ed21f147bef732bf3a60ef4067c3734b85bc8cd471780f10dc9e8291b58339a677b960218f71e793f2797aea349406512829065d37bb55ea796fa4f56fd8896b49b2cd19b43215ad967c712b24e5032d065232e02c127409d2ed4146b9d75d763d52db98d949d3b0fed6a8052fbb',
      ),
    ).toBe('bd6f5492582a7c1b116304de28314df9fffe95b0da11af52fe9440a717a34859');
  });
  it('adds a whole padding block when the message fills a block exactly (KAT Len = 1088)', () => {
    expect(
      hex(
        'b32d95b0b9aad2a8816de6d06d1f86008505bd8c14124f6e9a163b5a2ade55f835d0ec3880ef50700d3b25e42cc0af050ccd1be5e555b23087e04d7bf9813622780c7313a1954f8740b6ee2d3f71f768dd417f520482bd3a08d4f222b4ee9dbd015447b33507dd50f3ab4247c5de9a8abd62a8decea01e3b87c8b927f5b08beb37674c6f8e380c04',
      ),
    ).toBe('e717a7769448abbe5fef8187954a88ac56ded1d22e63940ab80d029585a21921');
  });
  it('carries one byte over into a second block (KAT Len = 1096)', () => {
    expect(
      hex(
        '04410e31082a47584b406f051398a6abe74e4da59bb6f85e6b49e8a1f7f2ca00dfba5462c2cd2bfde8b64fb21d70c083f11318b56a52d03b81cac5eec29eb31bd0078b6156786da3d6d8c33098c5c47bb67ac64db14165af65b44544d806dde5f487d5373c7f9792c299e9686b7e5821e7c8e2458315b996b5677d926dac57b3f22da873c601016a0d',
      ),
    ).toBe('a95d50b50b4545f0947441df74a1e9d74622eb3baa49c1bbfc3a0cce6619c1aa');
  });
  it('hashes a two-block message (KAT Len = 2040)', () => {
    expect(
      hex(
        '3a3a819c48efde2ad914fbf00e18ab6bc4f14513ab27d0c178a188b61431e7f5623cb66b23346775d386b50e982c493adbbfc54b9a3cd383382336a1a0b2150a15358f336d03ae18f666c7573d55c4fd181c29e6ccfde63ea35f0adf5885cfc0a3d84a2b2e4dd24496db789e663170cef74798aa1bbcd4574ea0bba40489d764b2f83aadc66b148b4a0cd95246c127d5871c4f11418690a5ddf01246a0c80a43c70088b6183639dcfda4125bd113a8f49ee23ed306faac576c3fb0c1e256671d817fc2534a52f5b439f72e424de376f4c565cca82307dd9ef76da5b7c4eb7e085172e328807c02d011ffbf33785378d79dc266f6a5be6bb0e4a92eceebaeb1',
      ),
    ).toBe('348fb774adc970a16b1105669442625e6adaa8257a89effdb5a802f161b862ea');
  });
  // A tree operation hashes messages of up to 4096 bytes, 31 blocks: the vectors above stop at two.
  it('gives the digest of an independent implementation for every length from 0 to 4096 bytes', () => {
    for (let length = 0; length <= 4096; length++) {
      const msg = Uint8Array.from({ length }, (_, i) => (i * 131 + length * 7) & 0xff);
      expect(bytesToHex(keccak256(msg)), `${length} bytes`).toBe(bytesToHex(keccak_256(msg)));
    }
  });
  it('hashes only the bytes of a view, not the buffer behind it', () => {
    const buffer = new Uint8Array([0xff, 0xff, 0xcc, 0xff]);
    expect(bytesToHex(keccak256(buffer.subarray(2, 3)))).toBe(
      'eead6dbfc7340a56caedc044696a168870549a6a7f6f56961e84a54bd9970b8a',
    );
  });
  it('leaves the input untouched and returns a fresh 32-byte array each time', () => {
    const msg = new Uint8Array([1, 2, 3]);
    const first = keccak256(msg);
    expect(first.length).toBe(32);
    expect(first).not.toBe(keccak256(msg));
    expect(Array.from(msg)).toEqual([1, 2, 3]);
  });
});
