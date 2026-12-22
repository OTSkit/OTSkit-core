"""Writes manifest.json: what the reference implementation says about each .ots here.

The expected values must not come from @otskit/core, so this script uses
python-opentimestamps (the reference) and the raw Bitcoin block headers in
headers.json. Run it from this folder, with python-opentimestamps installed:

    pip install git+https://github.com/opentimestamps/python-opentimestamps@8c3dc6fbdf6fcba054e78643e9df5eccd8c9fce4
    python generate-manifest.py
"""
import hashlib
import json
import pathlib
import struct

from opentimestamps.core.notary import (
    BitcoinBlockHeaderAttestation,
    LitecoinBlockHeaderAttestation,
    PendingAttestation,
)
from opentimestamps.core.serialize import BytesDeserializationContext, BytesSerializationContext
from opentimestamps.core.timestamp import DetachedTimestampFile

HERE = pathlib.Path(__file__).parent
REFERENCE = 'python-opentimestamps@8c3dc6fbdf6fcba054e78643e9df5eccd8c9fce4'

# group folder -> (repository, commit, folder of the examples in that repository)
SOURCES = {
    'opentimestamps-client': (
        'https://github.com/opentimestamps/opentimestamps-client',
        'f3a9e92e4dcb89ed93396d71ec808b3290a438c4',
        'examples',
    ),
    'java-opentimestamps': (
        'https://github.com/opentimestamps/java-opentimestamps',
        '81863915ea218354e9c84cae0c522b85d1dc9f91',
        'examples',
    ),
    'javascript-opentimestamps': (
        'https://github.com/opentimestamps/javascript-opentimestamps',
        'c07ba8be0dae4e8721a84f32820abf7b2547a6ce',
        'examples',
    ),
}


def load_headers():
    headers = {}
    for height, entry in json.loads((HERE / 'headers.json').read_text()).items():
        raw = bytes.fromhex(entry['header'])
        block_hash = hashlib.sha256(hashlib.sha256(raw).digest()).digest()[::-1].hex()
        assert len(raw) == 80 and block_hash == entry['hash'], 'header %s does not hash to its block' % height
        headers[int(height)] = raw
    return headers


def describe(msg, attestation, headers):
    entry = {'msg': msg.hex()}
    if isinstance(attestation, (BitcoinBlockHeaderAttestation, LitecoinBlockHeaderAttestation)):
        entry['kind'] = 'bitcoin' if isinstance(attestation, BitcoinBlockHeaderAttestation) else 'litecoin'
        entry['height'] = attestation.height
        if entry['kind'] == 'bitcoin':
            header = headers[attestation.height]
            # merkle root: bytes 36..68 of the header; block time: bytes 68..72, little-endian
            entry['blockTime'] = struct.unpack('<I', header[68:72])[0] if msg == header[36:68] else None
    elif isinstance(attestation, PendingAttestation):
        entry['kind'] = 'pending'
        entry['uri'] = attestation.uri
    else:
        # anything else (Ethereum included) is opaque to @otskit/core: tag + payload AS THE REFERENCE
        # WRITES IT BACK, not the bytes of the file (it would drop padding inside an Ethereum height)
        out = BytesSerializationContext()
        attestation.serialize(out)
        ctx = BytesDeserializationContext(out.getbytes())
        entry['kind'] = 'unknown'
        entry['tag'] = ctx.read_bytes(8).hex()
        entry['payload'] = ctx.read_varbytes(8192).hex()
    return entry


def main():
    headers = load_headers()
    files = []
    for path in sorted(HERE.rglob('*.ots')):
        rel = path.relative_to(HERE).as_posix()
        group, _, rest = rel.partition('/')
        repository, commit, folder = SOURCES[group]
        raw = path.read_bytes()
        entry = {
            'path': rel,
            'source': {'repository': repository, 'commit': commit, 'path': folder + '/' + rest},
            'bytes': len(raw),
            'sha256': hashlib.sha256(raw).hexdigest(),
        }
        try:
            ctx = BytesDeserializationContext(raw)
            detached = DetachedTimestampFile.deserialize(ctx)
            ctx.assert_eof()
        except Exception as err:  # the reference rejects the file
            entry['valid'] = False
            entry['referenceError'] = type(err).__name__
        else:
            out = BytesSerializationContext()
            detached.serialize(out)
            entry['valid'] = True
            entry['fileHashOp'] = detached.file_hash_op.TAG_NAME
            entry['fileDigest'] = detached.file_digest.hex()
            # exact: the reference writes the same bytes back; canonical: it reorders them
            entry['roundtrip'] = 'exact' if out.getbytes() == raw else 'canonical'
            if entry['roundtrip'] == 'canonical':
                entry['canonicalSha256'] = hashlib.sha256(out.getbytes()).hexdigest()
            entry['attestations'] = sorted(
                (describe(msg, att, headers) for msg, att in detached.timestamp.all_attestations()),
                key=lambda e: json.dumps(e, sort_keys=True),
            )
        files.append(entry)
    manifest = {'reference': REFERENCE, 'files': files}
    (HERE / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')


main()
