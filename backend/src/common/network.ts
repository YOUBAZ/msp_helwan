import { createHash } from 'node:crypto';

/**
 * A short, non-reversible label for "the network this request came from":
 * the IPv4 address, or the /64 prefix of an IPv6 address (one home or phone
 * gets a whole /64, so the rest of the address is free to change).
 */
export function networkKey(ip: string | undefined): string | null {
  const raw = (ip ?? '').trim().toLowerCase();
  if (!raw) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(raw);
  const address = mapped ? mapped[1] : raw;
  const network = address.includes(':') ? ipv6Prefix(address) : address;
  return createHash('sha256').update(network).digest('hex').slice(0, 32);
}

/** First four groups (the /64) of an IPv6 address, written out in full. */
function ipv6Prefix(address: string): string {
  const [head, tail] = address.split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups =
    tail === undefined
      ? left
      : [
          ...left,
          ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill(
            '0',
          ),
          ...right,
        ];
  return groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':');
}
