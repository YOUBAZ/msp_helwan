import { networkKey } from './network';

describe('networkKey', () => {
  it('is stable per IPv4 address and differs between addresses', () => {
    expect(networkKey('203.0.113.7')).toBe(networkKey('203.0.113.7'));
    expect(networkKey('203.0.113.7')).not.toBe(networkKey('203.0.113.8'));
    expect(networkKey('203.0.113.7')).toMatch(/^[0-9a-f]{32}$/);
  });

  it('treats an IPv4-mapped IPv6 address as that IPv4 address', () => {
    expect(networkKey('::ffff:203.0.113.7')).toBe(networkKey('203.0.113.7'));
  });

  it('groups IPv6 addresses by their /64, however they are written', () => {
    const a = networkKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd');
    expect(networkKey('2001:db8:1:2::1')).toBe(a);
    expect(networkKey('2001:0DB8:0001:0002:0:0:0:9')).toBe(a);
    expect(networkKey('2001:db8:1:3::1')).not.toBe(a);
    expect(networkKey('2001:db8::1')).toBe(networkKey('2001:db8:0:0:5::'));
    expect(networkKey('::1')).toBe(networkKey('0:0:0:0:0:0:0:1'));
  });

  it('has no key without an address', () => {
    expect(networkKey(undefined)).toBeNull();
    expect(networkKey('  ')).toBeNull();
  });
});
