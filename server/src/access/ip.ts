// Allowed networks for an exam ("only from the college lab"). Uses Node's built-in BlockList,
// which understands both single addresses (10.0.0.5) and ranges written as CIDR (10.0.0.0/24).
import { BlockList, isIP } from 'node:net';

/** The lines an admin typed, cleaned. Comments after # are ignored. */
export const ipLines = (text: string) => text.split(/[\n,]/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);

/** Lines that are not a valid address or range. Empty list = fine. */
export function badIpLines(text: string): string[] {
  return ipLines(text).filter((l) => !toRule(l));
}

function toRule(line: string): { address: string; prefix: number; family: 'ipv4' | 'ipv6' } | null {
  const [address, bits] = line.split('/');
  const v = isIP(address);
  if (!v) return null;
  const max = v === 4 ? 32 : 128;
  const prefix = bits === undefined ? max : Number(bits);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > max || (bits !== undefined && !/^\d+$/.test(bits))) return null;
  return { address, prefix, family: v === 4 ? 'ipv4' : 'ipv6' };
}

/** True when `ip` may start the exam. An empty list means anyone, anywhere. */
export function ipAllowed(allowed: string, ip: string | undefined): boolean {
  const lines = ipLines(allowed);
  if (!lines.length) return true;
  if (!ip) return false;
  const plain = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip; // IPv4 written the IPv6 way
  const list = new BlockList();
  for (const l of lines) {
    const r = toRule(l);
    if (r) list.addSubnet(r.address, r.prefix, r.family);
  }
  const family = isIP(plain) === 6 ? 'ipv6' : 'ipv4';
  return list.check(plain, family);
}
